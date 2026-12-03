const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runDatabaseDiagnostics, sanitizeFailure } = require("../src/config/dbDiagnostics");

test("failure logs retain originating module locations but omit messages and secrets", () => {
  process.env.DIAGNOSTIC_TEST_TOKEN = "sensitive-test-value";
  try {
    const result = sanitizeFailure({
      code: "unsafe code sensitive-test-value",
      stack: "Error: password=hidden\n    at authenticate (/app/node_modules/mysql2/lib/auth_plugins/caching_sha2_password.js:90:12)\n    at /app/sensitive-test-value/probe.js:4:2\npassword=hidden",
    });
    assert.equal(result.code, "DB_DIAGNOSTIC_FAILED");
    assert.match(result.stack, /mysql2\/lib\/auth_plugins\/caching_sha2_password.js:90:12/);
    assert.doesNotMatch(result.stack, /hidden|sensitive-test-value|Error:/);
  } finally {
    delete process.env.DIAGNOSTIC_TEST_TOKEN;
  }
});

test("startup diagnostic is opt-in and never closes the application pool", () => {
  const previous = process.env.DB_DIAGNOSTICS;
  const originalLog = console.log;
  const originalError = console.error;
  const logs = [];
  let queries = 0;
  const pool = {
    config: { connectionConfig: { ssl: false } },
    query(options, callback) {
      queries++;
      assert.equal(options.sql, "SELECT 1 AS connection_ok");
      callback(null, [{ connection_ok: 1 }]);
    },
    end() { assert.fail("Shared pool must stay open"); },
  };
  try {
    console.log = (line) => logs.push(line);
    console.error = (line) => logs.push(line);
    delete process.env.DB_DIAGNOSTICS;
    runDatabaseDiagnostics(pool);
    assert.equal(queries, 0);
    assert.equal(logs.length, 0);
    process.env.DB_DIAGNOSTICS = "true";
    runDatabaseDiagnostics(pool);
    assert.equal(queries, 1);
    assert.ok(logs.some((line) => line.includes("SELECT 1 succeeded")));
    pool.query = (_, callback) => callback({ code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED", stack: "Error: hidden\n    at /app/node_modules/mysql2/auth.js:1:2" });
    runDatabaseDiagnostics(pool);
    assert.ok(logs.some((line) => line.includes("SELECT 1 failed; code=PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED")));
    assert.ok(logs.some((line) => line.includes("/app/node_modules/mysql2/auth.js:1:2")));
    assert.ok(logs.every((line) => !line.includes("hidden")));
  } finally {
    console.log = originalLog;
    console.error = originalError;
    if (previous === undefined) delete process.env.DB_DIAGNOSTICS;
    else process.env.DB_DIAGNOSTICS = previous;
  }
});
