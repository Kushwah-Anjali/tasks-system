const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const db = require("../src/config/db");

const isLoopback = (value) => /^(localhost|127(?:\.\d{1,3}){3}|::1|\[::1\])$/i.test(value || "");

async function applyMigration() {
  let connection;
  try {
    if (!isLoopback(process.env.DB_HOST)) throw new Error("DB_HOST is not a loopback address.");
    const [identityRows] = await db.promise().query("SELECT @@hostname AS server_host, DATABASE() AS schema_name, @@read_only AS read_only");
    const identity = identityRows[0];
    if (
      String(identity.server_host).toLowerCase() !== os.hostname().toLowerCase() ||
      identity.schema_name !== process.env.DB_NAME ||
      Number(identity.read_only) !== 0
    ) {
      throw new Error("MySQL identity did not match this local machine and configured writable schema.");
    }

    const migrationPath = path.resolve(__dirname, "../migrations/20261215_profile_photos.sql");
    const sql = fs.readFileSync(migrationPath, "utf8");
    const procedureMatch = sql.match(/CREATE PROCEDURE\s+add_profile_photo_storage_if_needed\(\)[\s\S]*?END\$\$/i);
    const tableStart = sql.indexOf("CREATE TABLE IF NOT EXISTS profile_photo_cleanup");
    if (!procedureMatch || tableStart < 0) throw new Error("Migration file structure was not recognized.");

    connection = await db.promise().getConnection();
    await connection.query("DROP PROCEDURE IF EXISTS add_profile_photo_storage_if_needed");
    await connection.query(procedureMatch[0].replace(/\$\$$/, ""));
    await connection.query("CALL add_profile_photo_storage_if_needed()");
    await connection.query("DROP PROCEDURE add_profile_photo_storage_if_needed");
    await connection.query(sql.slice(tableStart).trim());

    const [columns] = await connection.query(
      "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME IN ('profile_photo_key', 'profile_photo_content_type', 'profile_photo_size', 'profile_photo_updated_at')",
    );
    const [tables] = await connection.query(
      "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profile_photo_cleanup'",
    );
    if (columns.length !== 4 || tables.length !== 1) throw new Error("Post-migration schema verification failed.");
    console.log("Applied 20261215_profile_photos.sql to the verified local database; all four user columns and the cleanup queue are present.");
  } catch (error) {
    console.error(error.message === "DB_HOST is not a loopback address."
      ? "Migration refused: DB_HOST is not a loopback address."
      : error.message === "MySQL identity did not match this local machine and configured writable schema."
        ? "Migration refused: MySQL server, schema, or writable state did not match this local machine."
        : "Local profile photo migration failed. Inspect the local MySQL migration state before retrying.");
    process.exitCode = 1;
  } finally {
    if (connection) connection.release();
    await db.promise().end();
  }
}

applyMigration();
