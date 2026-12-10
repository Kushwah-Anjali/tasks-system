require("dotenv").config();

const db = require("./config/db");
const runDatabaseDiagnostics = require("./config/dbDiagnostics").runDatabaseDiagnostics;

if (process.env.DB_DIAGNOSTICS_ONLY === "true") {
  if (process.env.DB_DIAGNOSTICS !== "true") {
    console.error("DB_DIAGNOSTICS_ONLY requires DB_DIAGNOSTICS=true.");
    process.exitCode = 1;
    void db.promise().end();
  } else {
    runDatabaseDiagnostics(db).finally(() => db.promise().end());
  }
} else {
  const app = require("./app");
  runDatabaseDiagnostics(db);

  const PORT = process.env.PORT || 5000;

  app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
  });
}
