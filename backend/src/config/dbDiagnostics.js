function sanitizeFailure(error) {
  const code = String(error?.code || "DB_DIAGNOSTIC_FAILED");
  // Keep only stack frame locations, never the error message or source text.
  const frames = String(error?.stack || "").split("\n")
    .filter((line) => /^\s+at /.test(line))
    .map((line) => line.match(/(?:\(|\s)([^()]+:\d+:\d+)\)?\s*$/)?.[1])
    .filter(Boolean)
    .map((location) => `    at ${location}`);
  let stack = frames.join("\n") || "    <no stack frame locations available>";
  for (const [key, value] of Object.entries(process.env)) {
    if (value && /PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|CONNECTION_STRING|DATABASE_URL/i.test(key)) {
      stack = stack.split(value).join("[REDACTED]");
    }
  }
  return { code: /^[A-Z0-9_]{1,100}$/.test(code) ? code : "DB_DIAGNOSTIC_FAILED", stack };
}

function runDatabaseDiagnostics(pool) {
  if (process.env.DB_DIAGNOSTICS !== "true") return;

  console.log(`[DB diagnostics] Node version: ${process.version}`);
  console.log(`[DB diagnostics] mysql2 version: ${require("mysql2/package.json").version}`);
  console.log(`[DB diagnostics] mysql2 module: ${require.resolve("mysql2")}`);
  console.log(`[DB diagnostics] Working directory: ${process.cwd()}`);
  console.log(`[DB diagnostics] TLS configured: ${Boolean(pool.config.connectionConfig.ssl)}`);

  const reportFailure = (error) => {
    const failure = sanitizeFailure(error);
    console.error(`[DB diagnostics] SELECT 1 failed; code=${failure.code}\n${failure.stack}`);
  };
  try {
    // Callback API retains the driver's originating stack. Never end the shared pool.
    pool.query({ sql: "SELECT 1 AS connection_ok", timeout: 10000 }, (error, rows) => {
      if (error) return reportFailure(error);
      if (rows?.[0]?.connection_ok !== 1) return reportFailure(new Error("Unexpected probe result"));
      console.log("[DB diagnostics] SELECT 1 succeeded; database connectivity verified for this process.");
    });
  } catch (error) {
    reportFailure(error);
  }
}

module.exports = { runDatabaseDiagnostics, sanitizeFailure };
