// Run as a separate, read-only process so the deployed HTTP listener is untouched.
require("dotenv").config({ quiet: true });

if (process.env.DB_DIAGNOSTICS !== "true") {
  console.error("Set DB_DIAGNOSTICS=true to run database diagnostics.");
  process.exitCode = 1;
} else {
  const db = require("../src/config/db");
  const { runDatabaseDiagnostics } = require("../src/config/dbDiagnostics");
  runDatabaseDiagnostics(db)
    .catch((error) => {
      console.error("Database diagnostics failed; code=" + (/^[A-Z0-9_]+$/.test(error?.code || "") ? error.code : "DB_DIAGNOSTIC_FAILED"));
      process.exitCode = 1;
    })
    .finally(() => db.promise().end());
}
