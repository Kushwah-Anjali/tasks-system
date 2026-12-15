const crypto = require("node:crypto");
const db = require("../config/db");
const r2Storage = require("./r2StorageService");
const { normalizeProfilePhoto } = require("./profilePhotoImage");
const { processProfilePhotoCleanup } = require("./profilePhotoCleanupService");

const AVATAR_PRESET_IDS = Object.freeze([
  "face-01", "face-02", "face-03", "face-04", "face-05", "face-06",
  "face-07", "face-08", "face-09", "face-10", "face-11", "face-12",
]);
const ALLOWED = new Set(AVATAR_PRESET_IDS);
const PHOTO_URL_TTL_SECONDS = 300;

const validateAvatarPreset = (value) => {
  if (typeof value !== "string" || !ALLOWED.has(value)) {
    const error = new Error("Choose one of the available profile avatars.");
    error.statusCode = 400;
    error.code = "INVALID_AVATAR_PRESET";
    throw error;
  }
  return value;
};

const validatePatch = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, "avatarPresetId")) {
    const error = new Error("Only your profile avatar preset can be changed.");
    error.statusCode = 400;
    error.code = "INVALID_PROFILE_UPDATE";
    throw error;
  }
  return validateAvatarPreset(body.avatarPresetId);
};

function accountNotFound() {
  const error = new Error("Account not found.");
  error.statusCode = 404;
  error.code = "ACCOUNT_NOT_FOUND";
  return error;
}

async function enqueueCleanup(connection, objectKey) {
  if (!objectKey) return;
  await connection.query(
    "INSERT IGNORE INTO profile_photo_cleanup (object_key) VALUES (?)",
    [objectKey],
  );
}

async function bestEffortDelete(storage, database, objectKey) {
  if (!objectKey) return;
  try {
    await storage.deleteObject({ key: objectKey });
  } catch {
    try {
      await database.promise().query("INSERT IGNORE INTO profile_photo_cleanup (object_key) VALUES (?)", [objectKey]);
    } catch {
      // The caller returns a generic operation error; never log object keys or storage errors.
    }
  }
}

async function getMyProfile(userId, { database = db, storage = r2Storage } = {}) {
  const [rows] = await database.promise().query(
    "SELECT avatar_preset_id, profile_photo_key, profile_photo_content_type, profile_photo_size, profile_photo_updated_at FROM users WHERE id = ? LIMIT 1",
    [userId],
  );
  if (!rows.length) throw accountNotFound();
  const row = rows[0];
  let photoUrl = null;
  let photoUrlExpiresAt = null;
  if (row.profile_photo_key) {
    try {
      photoUrl = await storage.createDownloadUrl({ key: row.profile_photo_key, expiresInSeconds: PHOTO_URL_TTL_SECONDS });
      photoUrlExpiresAt = new Date(Date.now() + PHOTO_URL_TTL_SECONDS * 1000).toISOString();
    } catch {
      // Do not fail account settings if R2 is temporarily unavailable; the client keeps its preset fallback.
    }
  }
  return {
    avatarPresetId: row.avatar_preset_id || null,
    photoUrl,
    photoUrlExpiresAt,
    hasPhoto: Boolean(row.profile_photo_key),
    photoContentType: row.profile_photo_content_type || null,
    photoSize: row.profile_photo_size === null ? null : Number(row.profile_photo_size),
    photoUpdatedAt: row.profile_photo_updated_at || null,
    photoUploadsAvailable: true,
  };
}

async function updateMyAvatar(userId, body, {
  database = db,
  storage = r2Storage,
  cleanup = processProfilePhotoCleanup,
} = {}) {
  const avatarPresetId = validatePatch(body);
  const connection = await database.promise().getConnection();
  let commitAttempted = false;
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query("SELECT profile_photo_key FROM users WHERE id = ? FOR UPDATE", [userId]);
    if (!rows.length) throw accountNotFound();
    await connection.query(
      "UPDATE users SET avatar_preset_id = ?, profile_photo_key = NULL, profile_photo_content_type = NULL, profile_photo_size = NULL, profile_photo_updated_at = NULL WHERE id = ?",
      [avatarPresetId, userId],
    );
    await enqueueCleanup(connection, rows[0].profile_photo_key);
    commitAttempted = true;
    await connection.commit();
    committed = true;
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original safe failure. */ }
    if (commitAttempted) {
      try {
        const [rows] = await database.promise().query(
          "SELECT avatar_preset_id, profile_photo_key FROM users WHERE id = ? LIMIT 1",
          [userId],
        );
        committed = rows.length > 0 && rows[0].avatar_preset_id === avatarPresetId && rows[0].profile_photo_key === null;
      } catch {
        // Do not claim failure or delete the old photo when the commit outcome cannot be determined.
      }
    }
    if (!committed) {
      if (error.statusCode) throw error;
      const safeError = new Error("Unable to save your profile avatar. Please try again.");
      safeError.statusCode = 503;
      safeError.code = "PROFILE_AVATAR_SAVE_FAILED";
      throw safeError;
    }
  } finally {
    connection.release();
  }

  try { await cleanup({ limit: 10, database, storage }); } catch { /* Queued work remains available to the maintenance script. */ }
  return getMyProfile(userId, { database, storage });
}

async function uploadMyPhoto(userId, inputBuffer, {
  database = db,
  storage = r2Storage,
  normalizeImage = normalizeProfilePhoto,
  cleanup = processProfilePhotoCleanup,
  makeId = crypto.randomUUID,
} = {}) {
  const normalized = await normalizeImage(inputBuffer);
  const objectKey = `profile-photos/${userId}/${makeId()}.webp`;
  try {
    await storage.uploadObject({
      key: objectKey,
      body: normalized.buffer,
      contentType: normalized.contentType,
    });
  } catch {
    const error = new Error("Unable to upload your profile photo. Please try again.");
    error.statusCode = 503;
    error.code = "PROFILE_PHOTO_STORAGE_UNAVAILABLE";
    throw error;
  }

  let connection;
  try {
    connection = await database.promise().getConnection();
  } catch {
    await bestEffortDelete(storage, database, objectKey);
    const error = new Error("Unable to save your profile photo. Please try again.");
    error.statusCode = 503;
    error.code = "PROFILE_PHOTO_SAVE_FAILED";
    throw error;
  }
  let committed = false;
  let commitAttempted = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query("SELECT profile_photo_key FROM users WHERE id = ? FOR UPDATE", [userId]);
    if (!rows.length) throw accountNotFound();
    await connection.query(
      "UPDATE users SET profile_photo_key = ?, profile_photo_content_type = ?, profile_photo_size = ?, profile_photo_updated_at = NOW(3) WHERE id = ?",
      [objectKey, normalized.contentType, normalized.buffer.length, userId],
    );
    await enqueueCleanup(connection, rows[0].profile_photo_key);
    commitAttempted = true;
    await connection.commit();
    committed = true;
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original safe failure. */ }
    let safeToDeleteNewObject = !commitAttempted;
    if (commitAttempted) {
      try {
        const [currentRows] = await database.promise().query("SELECT profile_photo_key FROM users WHERE id = ? LIMIT 1", [userId]);
        safeToDeleteNewObject = !currentRows.length || currentRows[0].profile_photo_key !== objectKey;
      } catch {
        // A lost connection makes commit outcome uncertain; preserve the image rather than risk a dangling DB reference.
      }
    }
    if (safeToDeleteNewObject) await bestEffortDelete(storage, database, objectKey);
    if (error.statusCode) throw error;
    const safeError = new Error("Unable to save your profile photo. Please try again.");
    safeError.statusCode = 503;
    safeError.code = "PROFILE_PHOTO_SAVE_FAILED";
    throw safeError;
  } finally {
    connection.release();
  }

  if (!committed) throw new Error("Unable to save your profile photo.");
  try { await cleanup({ limit: 10, database, storage }); } catch { /* Queued work remains available to the maintenance script. */ }
  return getMyProfile(userId, { database, storage });
}

async function removeMyPhoto(userId, { database = db, storage = r2Storage, cleanup = processProfilePhotoCleanup } = {}) {
  const connection = await database.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query("SELECT profile_photo_key FROM users WHERE id = ? FOR UPDATE", [userId]);
    if (!rows.length) throw accountNotFound();
    await connection.query(
      "UPDATE users SET profile_photo_key = NULL, profile_photo_content_type = NULL, profile_photo_size = NULL, profile_photo_updated_at = NULL WHERE id = ?",
      [userId],
    );
    await enqueueCleanup(connection, rows[0].profile_photo_key);
    await connection.commit();
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original safe failure. */ }
    if (error.statusCode) throw error;
    const safeError = new Error("Unable to remove your profile photo. Please try again.");
    safeError.statusCode = 503;
    safeError.code = "PROFILE_PHOTO_REMOVE_FAILED";
    throw safeError;
  } finally {
    connection.release();
  }
  try { await cleanup({ limit: 10, database, storage }); } catch { /* Queued work remains available to the maintenance script. */ }
  return getMyProfile(userId, { database, storage });
}

module.exports = {
  AVATAR_PRESET_IDS,
  getMyProfile,
  removeMyPhoto,
  updateMyAvatar,
  uploadMyPhoto,
  validateAvatarPreset,
  validatePatch,
};
