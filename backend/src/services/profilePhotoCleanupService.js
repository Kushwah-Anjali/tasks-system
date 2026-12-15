const db = require("../config/db");
const r2Storage = require("./r2StorageService");

const MAX_RETRY_SECONDS = 24 * 60 * 60;

function safeFailureCode(error) {
  if (typeof error?.failureCategory === "string" && /^[A-Za-z0-9_]{1,64}$/.test(error.failureCategory)) {
    return error.failureCategory;
  }
  return "R2_OPERATION_FAILED";
}

async function processProfilePhotoCleanup({ limit = 25, database = db, storage = r2Storage } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 250) throw new RangeError("Cleanup limit must be between 1 and 250.");
  const [rows] = await database.promise().query(
    "SELECT id, object_key, attempt_count FROM profile_photo_cleanup WHERE next_attempt_at <= NOW(3) ORDER BY id LIMIT ?",
    [limit],
  );
  let deleted = 0;
  let deferred = 0;
  for (const row of rows) {
    try {
      await storage.deleteObject({ key: row.object_key });
      await database.promise().query("DELETE FROM profile_photo_cleanup WHERE id = ?", [row.id]);
      deleted += 1;
    } catch (error) {
      const retrySeconds = Math.min(MAX_RETRY_SECONDS, 30 * (2 ** Math.min(Number(row.attempt_count) || 0, 11)));
      await database.promise().query(
        "UPDATE profile_photo_cleanup SET attempt_count = attempt_count + 1, next_attempt_at = DATE_ADD(NOW(3), INTERVAL ? SECOND), last_error_code = ? WHERE id = ?",
        [retrySeconds, safeFailureCode(error), row.id],
      );
      deferred += 1;
    }
  }
  return { attempted: rows.length, deleted, deferred };
}

module.exports = { processProfilePhotoCleanup };
