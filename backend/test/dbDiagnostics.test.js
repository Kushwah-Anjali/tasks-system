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

test("startup diagnostic is opt-in and never closes the application pool", async () => {
  const previous = process.env.DB_DIAGNOSTICS;
  const originalLog = console.log;
  const originalError = console.error;
  const logs = [];
  let queries = 0;
  const pool = {
    config: { connectionConfig: { ssl: false } },
    query(options, callback) {
      queries++;
      if (options.sql === "SELECT 1 AS connection_ok") callback(null, [{ connection_ok: 1 }]);
      else callback(null, []);
    },
    end() { assert.fail("Shared pool must stay open"); },
  };
  try {
    console.log = (line) => logs.push(line);
    console.error = (line) => logs.push(line);
    delete process.env.DB_DIAGNOSTICS;
    await runDatabaseDiagnostics(pool);
    assert.equal(queries, 0);
    assert.equal(logs.length, 0);
    process.env.DB_DIAGNOSTICS = "true";
    await runDatabaseDiagnostics(pool);
    assert.equal(queries, 5);
    assert.ok(logs.some((line) => line.includes("SELECT 1 succeeded")));
    assert.ok(logs.some((line) => line.includes("Customer mobile guard inspection")));
    pool.query = (_, callback) => callback({ code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED", stack: "Error: hidden\n    at /app/node_modules/mysql2/auth.js:1:2" });
    await runDatabaseDiagnostics(pool);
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

test("guard inspection reports missing objects independently without exposing database records", async () => {
  const { runCustomerMobileGuardDiagnostics } = require("../src/config/dbDiagnostics");
  const originalLog = console.log;
  const logs = [];
  const pool = {
    config: { connectionConfig: { ssl: false } },
    query({ sql }, callback) {
      if (sql.includes("information_schema.TABLES")) {
        callback(null, [
          { TABLE_NAME: "leads", ENGINE: "InnoDB" },
          { TABLE_NAME: "lead_mobile_mutex", ENGINE: "InnoDB" },
        ]);
      } else if (sql.includes("information_schema.COLUMNS")) {
        callback(null, [
          { TABLE_NAME: "leads", COLUMN_NAME: "id" },
          { TABLE_NAME: "leads", COLUMN_NAME: "customer_phone" },
          { TABLE_NAME: "leads", COLUMN_NAME: "customer_alternate_phone" },
          { TABLE_NAME: "lead_mobile_mutex", COLUMN_NAME: "id" },
          { TABLE_NAME: "lead_mobile_mutex", COLUMN_NAME: "revision" },
        ]);
      } else if (sql.includes("information_schema.ROUTINES")) {
        callback(null, []);
      } else if (sql.includes("information_schema.TRIGGERS")) {
        callback(null, [
          { TRIGGER_NAME: "leads_mobile_insert", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "INSERT", ACTION_TIMING: "BEFORE" },
          { TRIGGER_NAME: "leads_mobile_update", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "UPDATE", ACTION_TIMING: "BEFORE" },
          { TRIGGER_NAME: "leads_mobile_register", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "INSERT", ACTION_TIMING: "AFTER" },
          { TRIGGER_NAME: "leads_mobile_delete", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "DELETE", ACTION_TIMING: "AFTER" },
        ]);
      } else if (sql.includes("lead_mobile_mutex")) {
        callback(null, [{ rowCount: 0 }]);
      } else {
        assert.fail("Registry inspection must be skipped when its table is absent");
      }
    },
  };
  try {
    console.log = (line) => logs.push(line);
    await runCustomerMobileGuardDiagnostics(pool);
    const reportLine = logs.find((line) => line.includes("Customer mobile guard inspection"));
    assert.ok(reportLine);
    const report = JSON.parse(reportLine.slice(reportLine.indexOf("{")));
    assert.deepEqual(report.requiredTables, [
      { name: "leads", exists: true, engine: "InnoDB" },
      { name: "lead_mobile_mutex", exists: true, engine: "InnoDB" },
      { name: "lead_customer_mobiles", exists: false, engine: null },
    ]);
    assert.equal(report.customerMobileKeyFunctionVisible, false);
    assert.equal(report.expectedTriggers.length, 4);
    assert.equal(report.mutexRowId1Present, false);
    assert.equal(Object.prototype.hasOwnProperty.call(report, "registryReadiness"), false);
    assert.deepEqual(report.applicationGuardFailureCategories, ["registry_table", "normalizer_function"]);
    assert.ok(!JSON.stringify(report).includes("customer_phone_value"));
  } finally {
    console.log = originalLog;
  }
});

test("guard inspection reports aggregate registry readiness when prerequisites exist", async () => {
  const { runCustomerMobileGuardDiagnostics } = require("../src/config/dbDiagnostics");
  const originalLog = console.log;
  const logs = [];
  const statements = [];
  const pool = {
    config: { connectionConfig: { ssl: false } },
    query({ sql }, callback) {
      statements.push(sql);
      if (sql.includes("information_schema.TABLES")) {
        callback(null, [
          { TABLE_NAME: "leads", ENGINE: "InnoDB" },
          { TABLE_NAME: "lead_mobile_mutex", ENGINE: "InnoDB" },
          { TABLE_NAME: "lead_customer_mobiles", ENGINE: "InnoDB" },
        ]);
      } else if (sql.includes("information_schema.COLUMNS")) {
        callback(null, [
          { TABLE_NAME: "leads", COLUMN_NAME: "id" },
          { TABLE_NAME: "leads", COLUMN_NAME: "customer_phone" },
          { TABLE_NAME: "leads", COLUMN_NAME: "customer_alternate_phone" },
          { TABLE_NAME: "lead_mobile_mutex", COLUMN_NAME: "id" },
          { TABLE_NAME: "lead_mobile_mutex", COLUMN_NAME: "revision" },
          { TABLE_NAME: "lead_customer_mobiles", COLUMN_NAME: "mobile" },
          { TABLE_NAME: "lead_customer_mobiles", COLUMN_NAME: "lead_id" },
        ]);
      } else if (sql.includes("information_schema.ROUTINES")) {
        callback(null, [{ ROUTINE_NAME: "customer_mobile_key", ROUTINE_TYPE: "FUNCTION" }]);
      } else if (sql.includes("information_schema.TRIGGERS")) {
        callback(null, [
          { TRIGGER_NAME: "leads_mobile_insert", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "INSERT", ACTION_TIMING: "BEFORE" },
          { TRIGGER_NAME: "leads_mobile_update", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "UPDATE", ACTION_TIMING: "BEFORE" },
          { TRIGGER_NAME: "leads_mobile_register", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "INSERT", ACTION_TIMING: "AFTER" },
          { TRIGGER_NAME: "leads_mobile_delete", EVENT_OBJECT_TABLE: "leads", EVENT_MANIPULATION: "DELETE", ACTION_TIMING: "AFTER" },
        ]);
      } else if (sql.includes("lead_mobile_mutex")) {
        callback(null, [{ rowCount: 1 }]);
      } else if (sql.includes("AS missingPrimary")) {
        callback(null, [{
          missingPrimary: 1,
          missingAlternate: 0,
          orphanRows: 0,
          unmatchedRows: 0,
        }]);
      } else {
        assert.fail("Unexpected guard diagnostic query");
      }
    },
  };
  try {
    console.log = (line) => logs.push(line);
    await runCustomerMobileGuardDiagnostics(pool);
    const reportLine = logs.find((line) => line.includes("Customer mobile guard inspection"));
    const report = JSON.parse(reportLine.slice(reportLine.indexOf("{")));
    assert.equal(report.customerMobileKeyFunctionVisible, true);
    assert.deepEqual(report.registryReadiness, {
      ready: false,
      counts: { missingPrimary: 1, missingAlternate: 0, orphanRows: 0, unmatchedRows: 0 },
    });
    assert.deepEqual(report.applicationGuardFailureCategories, []);
    assert.ok(statements.every((statement) => /^\s*SELECT\b/i.test(statement)));
    assert.ok(!JSON.stringify(report).includes("987"));
  } finally {
    console.log = originalLog;
  }
});
