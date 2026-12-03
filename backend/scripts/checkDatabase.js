// Read-only diagnostic. Run from the same working directory and environment
// as the deployed server: node scripts/checkDatabase.js (from backend).
require("dotenv").config({ quiet: true });

async function main() {
  let pool;
  try {
    console.log(`mysql2 version: ${require("mysql2/package.json").version}`);
    console.log(`TLS requested: ${Boolean(process.env.DB_SSL_CA_PATH?.trim())}`);
    // Reuse the application's actual pool options, including certificate checks.
    pool = require("../src/config/db").promise();
    const [rows] = await pool.query({ sql: "SELECT 1 AS connection_ok", timeout: 10000 });
    if (rows[0]?.connection_ok !== 1) throw new Error("Unexpected result");
    console.log("SELECT 1 succeeded: database connectivity verified for this execution environment.");
  } catch (error) {
    // Do not print messages, stacks, connection options, or environment values:
    // driver errors can contain database credentials or connection details.
    const code = String(error.code || "CHECK_FAILED");
    console.error(`Database connectivity NOT verified; code=${/^[A-Z0-9_]+$/.test(code) ? code : "CHECK_FAILED"}`);
    process.exitCode = 1;
  } finally {
    if (pool) await pool.end();
  }
}

main().catch(() => {
  console.error("Database check failed during cleanup.");
  process.exitCode = 1;
});
