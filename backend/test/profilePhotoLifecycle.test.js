const test = require("node:test");
const assert = require("node:assert/strict");
const { mock } = require("node:test");
const profileService = require("../src/services/profileService");
const controller = require("../src/controllers/profileController");
const roleMiddleware = require("../src/middleware/roleMiddleware");
const { processProfilePhotoCleanup } = require("../src/services/profilePhotoCleanupService");

function fakeDatabase(initialKey = null, { failUpdate = false, failAfterCommit = false } = {}) {
  const state = { row: { avatar_preset_id: "face-04", profile_photo_key: initialKey, profile_photo_content_type: initialKey ? "image/webp" : null, profile_photo_size: initialKey ? 42 : null, profile_photo_updated_at: null }, queue: [] };
  const query = async (sql, params = []) => {
    if (sql.includes("SELECT avatar_preset_id")) return [[{ ...state.row }], []];
    if (sql.includes("SELECT avatar_preset_id, profile_photo_key FROM users WHERE id = ? LIMIT 1")) return [state.row ? [{ avatar_preset_id: state.row.avatar_preset_id, profile_photo_key: state.row.profile_photo_key }] : [], []];
    if (sql.includes("SELECT profile_photo_key FROM users WHERE id = ? LIMIT 1")) return [state.row ? [{ profile_photo_key: state.row.profile_photo_key }] : [], []];
    if (sql.includes("SELECT profile_photo_key FROM users WHERE id = ? FOR UPDATE")) return [state.row ? [{ profile_photo_key: state.row.profile_photo_key }] : [], []];
    if (sql.includes("SELECT id, object_key, attempt_count FROM profile_photo_cleanup")) return [state.queue.filter((item) => item.nextAttempt <= Date.now()).slice(0, params[0]).map(({ id, object_key, attempt_count }) => ({ id, object_key, attempt_count })), []];
    if (sql.includes("DELETE FROM profile_photo_cleanup")) { state.queue = state.queue.filter((item) => item.id !== params[0]); return [{ affectedRows: 1 }, []]; }
    if (sql.includes("UPDATE profile_photo_cleanup")) { const item = state.queue.find((entry) => entry.id === params[2]); if (item) { item.attempt_count += 1; item.nextAttempt = Date.now() + Number(params[0]) * 1000; item.last_error_code = params[1]; } return [{ affectedRows: 1 }, []]; }
    if (sql.includes("INSERT IGNORE INTO profile_photo_cleanup")) { if (!state.queue.some((item) => item.object_key === params[0])) state.queue.push({ id: state.queue.length + 1, object_key: params[0], attempt_count: 0, nextAttempt: 0 }); return [{ affectedRows: 1 }, []]; }
    if (sql.includes("UPDATE users SET avatar_preset_id = ?")) {
      if (failUpdate) throw new Error("database failure");
      Object.assign(state.row, { avatar_preset_id: params[0], profile_photo_key: null, profile_photo_content_type: null, profile_photo_size: null, profile_photo_updated_at: null });
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes("UPDATE users SET profile_photo_key = NULL")) { if (failUpdate) throw new Error("database failure"); Object.assign(state.row, { profile_photo_key: null, profile_photo_content_type: null, profile_photo_size: null, profile_photo_updated_at: null }); return [{ affectedRows: 1 }, []]; }
    if (sql.includes("UPDATE users SET profile_photo_key = ?")) { if (failUpdate) throw new Error("database failure"); Object.assign(state.row, { profile_photo_key: params[0], profile_photo_content_type: params[1], profile_photo_size: params[2] }); return [{ affectedRows: 1 }, []]; }
    throw new Error(`Unexpected database query in test: ${sql}`);
  };
  const connection = {
    query,
    beginTransaction: async () => {},
    commit: async () => { if (failAfterCommit) throw new Error("connection lost after commit"); },
    rollback: async () => {},
    release: () => {},
  };
  return { state, promise: () => ({ query, getConnection: async () => connection }) };
}

function fakeStorage({ failDeletes = false } = {}) {
  const objects = new Map();
  const calls = { signedExpiry: [], uploadKeys: [] };
  return {
    objects,
    calls,
    async uploadObject({ key, body }) { objects.set(key, body); calls.uploadKeys.push(key); },
    async deleteObject({ key }) { if (failDeletes) { const error = new Error("R2 failed"); error.failureCategory = "AccessDenied"; throw error; } objects.delete(key); },
    async createDownloadUrl({ key, expiresInSeconds }) { calls.signedExpiry.push(expiresInSeconds); return `https://private.example/${encodeURIComponent(key)}?expires=${expiresInSeconds}`; },
  };
}

test("all existing application roles pass profile role authorization and unknown roles are denied", () => {
  const middleware = roleMiddleware("admin", "manager", "employee", "department_manager");
  for (const role of ["admin", "manager", "employee", "department_manager"]) {
    let next = false;
    const response = { status() { return this; }, json() { throw new Error("authorized role was rejected"); } };
    middleware({ user: { role } }, response, () => { next = true; });
    assert.equal(next, true, role);
  }
  let status;
  middleware({ user: { role: "guest" } }, { status(code) { status = code; return this; }, json() {} }, () => assert.fail("guest role must not pass"));
  assert.equal(status, 403);
});

test("photo controller derives the target exclusively from the authenticated session", async (t) => {
  const upload = t.mock.method(profileService, "uploadMyPhoto", async () => ({ photoUrl: null }));
  let statusCode;
  let responseBody;
  const response = { set() { return this; }, status(code) { statusCode = code; return this; }, json(body) { responseBody = body; return this; } };
  await controller.uploadMyPhoto({ user: { id: 12 }, body: { userId: 999 }, file: { buffer: Buffer.from("x") } }, response);
  assert.deepEqual(upload.mock.calls[0].arguments, [12, Buffer.from("x")]);
  assert.equal(statusCode, 200);
  assert.deepEqual(responseBody, { profile: { photoUrl: null } });
});

test("upload replacement and removal update only the caller's reference and expire signed URLs", async () => {
  const database = fakeDatabase("profile-photos/5/old.webp");
  const storage = fakeStorage();
  storage.objects.set("profile-photos/5/old.webp", Buffer.from("old"));
  const normalizeImage = async () => ({ buffer: Buffer.from("normalized-webp"), contentType: "image/webp" });
  let id = 0;
  const cleanup = (options) => processProfilePhotoCleanup(options);
  const profile = await profileService.uploadMyPhoto(5, Buffer.from("input"), { database, storage, normalizeImage, cleanup, makeId: () => `new-${++id}` });
  assert.equal(database.state.row.profile_photo_key, "profile-photos/5/new-1.webp");
  assert.equal(profile.photoUrlExpiresAt !== null, true);
  assert.deepEqual(storage.calls.signedExpiry, [300]);
  assert.equal(storage.objects.has("profile-photos/5/old.webp"), false);
  assert.equal(profile.avatarPresetId, "face-04");

  const removed = await profileService.removeMyPhoto(5, { database, storage, cleanup });
  assert.equal(database.state.row.profile_photo_key, null);
  assert.equal(removed.photoUrl, null);
  assert.equal(removed.hasPhoto, false);
  assert.equal(removed.avatarPresetId, "face-04");
  assert.equal(storage.objects.size, 0);
});

test("saving a preset transactionally clears the photo and deletes it through the cleanup queue", async () => {
  const oldKey = "profile-photos/5/old.webp";
  const database = fakeDatabase(oldKey);
  const storage = fakeStorage();
  storage.objects.set(oldKey, Buffer.from("old photo"));
  const updated = await profileService.updateMyAvatar(5, { avatarPresetId: "face-08" }, {
    database,
    storage,
    cleanup: processProfilePhotoCleanup,
  });

  assert.equal(database.state.row.avatar_preset_id, "face-08");
  assert.equal(database.state.row.profile_photo_key, null);
  assert.equal(database.state.row.profile_photo_content_type, null);
  assert.equal(database.state.row.profile_photo_size, null);
  assert.equal(database.state.queue.length, 0);
  assert.equal(storage.objects.has(oldKey), false);
  assert.equal(updated.avatarPresetId, "face-08");
  assert.equal(updated.hasPhoto, false);
  assert.equal(updated.photoUrl, null);
});

test("failed preset save preserves the existing photo and does not enqueue its deletion", async () => {
  const oldKey = "profile-photos/5/old.webp";
  const database = fakeDatabase(oldKey, { failUpdate: true });
  const storage = fakeStorage();
  storage.objects.set(oldKey, Buffer.from("old photo"));

  await assert.rejects(
    profileService.updateMyAvatar(5, { avatarPresetId: "face-08" }, { database, storage }),
    { code: "PROFILE_AVATAR_SAVE_FAILED", statusCode: 503 },
  );
  assert.equal(database.state.row.avatar_preset_id, "face-04");
  assert.equal(database.state.row.profile_photo_key, oldKey);
  assert.equal(database.state.queue.length, 0);
  assert.equal(storage.objects.has(oldKey), true);
});

test("preset save confirms a committed change when the connection drops after commit", async () => {
  const oldKey = "profile-photos/5/old.webp";
  const database = fakeDatabase(oldKey, { failAfterCommit: true });
  const storage = fakeStorage();
  storage.objects.set(oldKey, Buffer.from("old photo"));

  const updated = await profileService.updateMyAvatar(5, { avatarPresetId: "face-08" }, {
    database,
    storage,
    cleanup: processProfilePhotoCleanup,
  });
  assert.equal(updated.avatarPresetId, "face-08");
  assert.equal(updated.hasPhoto, false);
  assert.equal(database.state.queue.length, 0);
  assert.equal(storage.objects.has(oldKey), false);
});

test("database failure after upload compensates by deleting the new object", async () => {
  const database = fakeDatabase(null, { failUpdate: true });
  const storage = fakeStorage();
  await assert.rejects(
    profileService.uploadMyPhoto(8, Buffer.from("input"), {
      database,
      storage,
      normalizeImage: async () => ({ buffer: Buffer.from("normalized"), contentType: "image/webp" }),
      makeId: () => "db-failure",
    }),
    { code: "PROFILE_PHOTO_SAVE_FAILED", statusCode: 503 },
  );
  assert.equal(storage.objects.size, 0);
});

test("uncertain commit preserves an object that the database now references", async () => {
  const database = fakeDatabase(null, { failAfterCommit: true });
  const storage = fakeStorage();
  await assert.rejects(
    profileService.uploadMyPhoto(8, Buffer.from("input"), {
      database,
      storage,
      normalizeImage: async () => ({ buffer: Buffer.from("normalized"), contentType: "image/webp" }),
      makeId: () => "commit-uncertain",
    }),
    { code: "PROFILE_PHOTO_SAVE_FAILED", statusCode: 503 },
  );
  assert.equal(database.state.row.profile_photo_key, "profile-photos/8/commit-uncertain.webp");
  assert.equal(storage.objects.has("profile-photos/8/commit-uncertain.webp"), true);
});

test("failed old-object deletion remains queued with a safe retry category", async () => {
  const database = fakeDatabase("profile-photos/9/old.webp");
  database.state.queue.push({ id: 1, object_key: "profile-photos/9/old.webp", attempt_count: 0, nextAttempt: 0 });
  const storage = fakeStorage({ failDeletes: true });
  const result = await processProfilePhotoCleanup({ database, storage });
  assert.deepEqual(result, { attempted: 1, deleted: 0, deferred: 1 });
  assert.equal(database.state.queue[0].last_error_code, "AccessDenied");
  assert.ok(database.state.queue[0].nextAttempt > Date.now());
});
