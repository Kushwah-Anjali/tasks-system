const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const maintenance = require("../scripts/customerMobileGuardMaintenance");

const migrationPath = path.join(__dirname, "..", "migrations", "20261203_customer_mobile_guard.sql");

test("customer mobile maintenance defaults to read-only and requires explicit repair confirmations", () => {
  assert.equal(maintenance.parseArgs([]).mode, "inspect");
  assert.throws(() => maintenance.parseArgs(["--repair"]), { code: "REPAIR_CONFIRMATIONS_REQUIRED" });
  const options = maintenance.parseArgs([
    "--repair",
    "--expected-host=verified-host",
    "--expected-schema=verified-schema",
    "--expected-account=verified-account",
    "--target-verified-in-godaddy",
    "--backup-verified",
    "--lead-writes-stopped",
    "--compatibility-verified",
  ]);
  assert.equal(options.mode, "repair");
});

test("migration parser keeps compound routine and trigger statements intact", () => {
  const statements = maintenance.splitMigrationStatements(fs.readFileSync(migrationPath, "utf8"));
  assert.equal(statements.length, 14);
  assert.equal(statements.filter((statement) => /^CREATE TRIGGER\b/i.test(statement)).length, 4);
  assert.equal(statements.filter((statement) => /^CREATE FUNCTION\b/i.test(statement)).length, 1);
  assert.equal(statements.some((statement) => /^DELIMITER\b/i.test(statement)), false);
});

test("guard definition signatures match the reviewed migration", () => {
  const statements = maintenance.splitMigrationStatements(fs.readFileSync(migrationPath, "utf8"));
  const functionSql = statements.find((statement) => /^CREATE FUNCTION\b/i.test(statement));
  const routineDefinition = functionSql.slice(functionSql.indexOf("\nBEGIN") + 1);
  assert.equal(maintenance.functionMatchesMigration({
    ROUTINE_TYPE: "FUNCTION",
    SQL_DATA_ACCESS: "NO SQL",
    ROUTINE_DEFINITION: routineDefinition,
  }), true);

  const triggerStatements = statements.filter((statement) => /^CREATE TRIGGER\b/i.test(statement));
  for (const statement of triggerStatements) {
    const [, name, timing, event, body] = statement.match(
      /^CREATE TRIGGER\s+(\w+)\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+leads\s+FOR EACH ROW\s+([\s\S]+)$/i
    );
    assert.equal(maintenance.triggerMatchesMigration({
      TRIGGER_NAME: name,
      ACTION_STATEMENT: body,
    }), true, name);
    assert.match(statement, new RegExp(`^CREATE TRIGGER ${name} ${timing} ${event}`, "i"));
  }
});
