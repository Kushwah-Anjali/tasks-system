require("dotenv").config({ quiet: true });

const fs = require("node:fs");
const path = require("node:path");
const { normalizeCustomerPhone } = require("../src/services/leadPolicy");

const MIGRATION_PATH = path.join(__dirname, "..", "migrations", "20261203_customer_mobile_guard.sql");
const EXPECTED_TRIGGERS = {
  leads_mobile_insert: ["INSERT", "BEFORE"],
  leads_mobile_update: ["UPDATE", "BEFORE"],
  leads_mobile_register: ["INSERT", "AFTER"],
  leads_mobile_delete: ["DELETE", "AFTER"],
};
const TRIGGER_SIGNATURES = {
  leads_mobile_insert: [
    "update lead_mobile_mutex set revision = revision + 1 where id = 1",
    "customer_mobile_key(new.customer_phone)",
    "customer_mobile_key(new.customer_alternate_phone)",
    "from lead_customer_mobiles where mobile = p",
    "from lead_customer_mobiles where mobile = a",
    "signal sqlstate '45000'",
  ],
  leads_mobile_update: [
    "update lead_mobile_mutex set revision = revision + 1 where id = 1",
    "delete from lead_customer_mobiles where lead_id = old.id",
    "insert ignore into lead_customer_mobiles",
    "signal sqlstate '45000'",
  ],
  leads_mobile_register: [
    "insert ignore into lead_customer_mobiles",
    "customer_mobile_key(new.customer_phone)",
    "customer_mobile_key(new.customer_alternate_phone)",
  ],
  leads_mobile_delete: [
    "update lead_mobile_mutex set revision = revision + 1 where id = 1",
    "delete from lead_customer_mobiles where lead_id = old.id",
  ],
};

class MaintenanceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const fail = (code) => { throw new MaintenanceError(code); };

function parseArgs(argv) {
  const options = {
    mode: "inspect",
    expectedHost: "",
    expectedSchema: "",
    expectedAccount: "",
    targetVerified: false,
    backupVerified: false,
    leadWritesStopped: false,
    compatibilityVerified: false,
  };
  for (const argument of argv) {
    if (argument === "--help") options.mode = "help";
    else if (argument === "--repair") options.mode = "repair";
    else if (argument === "--target-verified-in-godaddy") options.targetVerified = true;
    else if (argument === "--backup-verified") options.backupVerified = true;
    else if (argument === "--lead-writes-stopped") options.leadWritesStopped = true;
    else if (argument === "--compatibility-verified") options.compatibilityVerified = true;
    else if (argument.startsWith("--expected-host=")) options.expectedHost = argument.slice("--expected-host=".length);
    else if (argument.startsWith("--expected-schema=")) options.expectedSchema = argument.slice("--expected-schema=".length);
    else if (argument.startsWith("--expected-account=")) options.expectedAccount = argument.slice("--expected-account=".length);
    else fail("INVALID_ARGUMENT");
  }
  if (options.mode === "repair" && (
    !options.expectedHost
    || !options.expectedSchema
    || !options.expectedAccount
    || !options.targetVerified
    || !options.backupVerified
    || !options.leadWritesStopped
    || !options.compatibilityVerified
  )) fail("REPAIR_CONFIRMATIONS_REQUIRED");
  return options;
}

function splitMigrationStatements(source) {
  let delimiter = ";";
  let pending = "";
  const statements = [];
  for (const line of source.split(/\r?\n/)) {
    const directive = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (directive) {
      if (pending.trim()) fail("MIGRATION_DELIMITER_PARSE_FAILED");
      delimiter = directive[1];
      continue;
    }
    pending += `${line}\n`;
    const trimmed = pending.trimEnd();
    if (trimmed.endsWith(delimiter)) {
      const statement = trimmed.slice(0, -delimiter.length).trim();
      if (statement && !/^--[^\S\r\n]*$/m.test(statement)) statements.push(statement);
      pending = "";
    }
  }
  if (pending.trim()) fail("MIGRATION_DELIMITER_PARSE_FAILED");
  return statements;
}

function normalizeSql(value) {
  return String(value || "").toLowerCase().replace(/`/g, "").replace(/\s+/g, " ").trim();
}

function functionMatchesMigration(routine) {
  if (!routine || routine.ROUTINE_TYPE !== "FUNCTION" || routine.SQL_DATA_ACCESS !== "NO SQL") return false;
  const definition = normalizeSql(routine.ROUTINE_DEFINITION);
  return definition.includes("replace(replace(replace(replace(trim(coalesce(value_text,'')")
    && definition.includes("regexp '^([+]91|0091|91)[6-9][0-9]{9}$'")
    && definition.includes("right(v,10)")
    && definition.includes("return v");
}

function triggerMatchesMigration(trigger) {
  const required = TRIGGER_SIGNATURES[trigger.TRIGGER_NAME];
  if (!required) return false;
  const statement = normalizeSql(trigger.ACTION_STATEMENT);
  return required.every((fragment) => statement.includes(fragment));
}

async function duplicateSummary(connection, leadsReady) {
  if (!leadsReady) return null;
  const [rows] = await connection.query({
    sql: "SELECT id, customer_phone, customer_alternate_phone FROM leads",
    timeout: 120000,
  });
  const leadsByMobile = new Map();
  for (const row of rows) {
    const mobiles = new Set([
      normalizeCustomerPhone(row.customer_phone || ""),
      normalizeCustomerPhone(row.customer_alternate_phone || ""),
    ].filter(Boolean));
    for (const mobile of mobiles) {
      if (!leadsByMobile.has(mobile)) leadsByMobile.set(mobile, new Set());
      leadsByMobile.get(mobile).add(String(row.id));
    }
  }
  const groups = [...leadsByMobile.values()].filter((leadIds) => leadIds.size > 1);
  return {
    leadCount: rows.length,
    duplicateNumberGroups: groups.length,
    largestGroupSize: Math.max(0, ...groups.map((leadIds) => leadIds.size)),
  };
}

async function inspect(connection) {
  const [[identity]] = await connection.query(`
    SELECT DATABASE() AS schemaName, @@hostname AS serverHost, @@port AS serverPort,
      CURRENT_USER() AS applicationAccount, VERSION() AS mysqlVersion,
      @@read_only AS readOnly, @@collation_database AS databaseCollation,
      @@collation_connection AS connectionCollation
  `);
  if (!identity?.schemaName) fail("NO_DATABASE_SELECTED");

  const [tables] = await connection.query(`
    SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('leads', 'lead_mobile_mutex', 'lead_customer_mobiles')
  `);
  const [columns] = await connection.query(`
    SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND (
        (TABLE_NAME = 'leads' AND COLUMN_NAME IN ('id', 'customer_phone', 'customer_alternate_phone'))
        OR (TABLE_NAME = 'lead_mobile_mutex' AND COLUMN_NAME IN ('id', 'revision'))
        OR (TABLE_NAME = 'lead_customer_mobiles' AND COLUMN_NAME IN ('mobile', 'lead_id'))
      )
  `);
  const [routines] = await connection.query(`
    SELECT ROUTINE_NAME, ROUTINE_TYPE, DEFINER, SECURITY_TYPE, SQL_DATA_ACCESS, ROUTINE_DEFINITION
    FROM information_schema.ROUTINES
    WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'customer_mobile_key'
  `);
  const [triggers] = await connection.query(`
    SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, EVENT_MANIPULATION, ACTION_TIMING, DEFINER, ACTION_STATEMENT
    FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME LIKE 'leads_mobile_%'
  `);
  const [grantRows] = await connection.query("SHOW GRANTS");

  const tableMap = new Map(tables.map((table) => [table.TABLE_NAME, table]));
  const columnSet = new Set(columns.map((column) => `${column.TABLE_NAME}.${column.COLUMN_NAME}`));
  const routine = routines.find((item) => item.ROUTINE_NAME === "customer_mobile_key") || null;
  const triggerMap = new Map(triggers.map((trigger) => [trigger.TRIGGER_NAME, trigger]));
  const leadsReady = tableMap.get("leads")?.ENGINE === "InnoDB"
    && ["id", "customer_phone", "customer_alternate_phone"].every((name) => columnSet.has(`leads.${name}`));
  const objectSetComplete = tableMap.get("lead_mobile_mutex")?.ENGINE === "InnoDB"
    && tableMap.get("lead_customer_mobiles")?.ENGINE === "InnoDB"
    && ["id", "revision"].every((name) => columnSet.has(`lead_mobile_mutex.${name}`))
    && ["mobile", "lead_id"].every((name) => columnSet.has(`lead_customer_mobiles.${name}`))
    && functionMatchesMigration(routine)
    && triggers.length === 4
    && Object.entries(EXPECTED_TRIGGERS).every(([name, [event, timing]]) => {
      const trigger = triggerMap.get(name);
      return trigger?.EVENT_OBJECT_TABLE === "leads"
        && trigger.EVENT_MANIPULATION === event
        && trigger.ACTION_TIMING === timing
        && triggerMatchesMigration(trigger);
    });

  let mutex = null;
  if (tableMap.has("lead_mobile_mutex")) {
    const [[row]] = await connection.query(`
      SELECT COUNT(*) AS rowCount, COALESCE(SUM(id = 1), 0) AS requiredRowCount
      FROM lead_mobile_mutex
    `);
    mutex = row;
  }

  let normalizerTest = null;
  let registryCoverage = null;
  if (objectSetComplete) {
    const [[normalizer]] = await connection.query(`
      SELECT customer_mobile_key('+91 98765-43210') = '9876543210' AS normalizationReady
    `);
    normalizerTest = Number(normalizer.normalizationReady) === 1;
    const [[coverage]] = await connection.query(`
      SELECT
        (SELECT COUNT(*) FROM leads l
         LEFT JOIN lead_customer_mobiles r
           ON r.lead_id = l.id AND r.mobile = customer_mobile_key(l.customer_phone)
         WHERE customer_mobile_key(l.customer_phone) <> '' AND r.lead_id IS NULL) AS missingPrimary,
        (SELECT COUNT(*) FROM leads l
         LEFT JOIN lead_customer_mobiles r
           ON r.lead_id = l.id AND r.mobile = customer_mobile_key(l.customer_alternate_phone)
         WHERE customer_mobile_key(l.customer_alternate_phone) <> '' AND r.lead_id IS NULL) AS missingAlternate,
        (SELECT COUNT(*) FROM lead_customer_mobiles r
         LEFT JOIN leads l ON l.id = r.lead_id WHERE l.id IS NULL) AS orphanRows,
        (SELECT COUNT(*) FROM lead_customer_mobiles r
         JOIN leads l ON l.id = r.lead_id
         WHERE r.mobile <> customer_mobile_key(l.customer_phone)
           AND r.mobile <> customer_mobile_key(l.customer_alternate_phone)) AS unmatchedRows,
        (SELECT COUNT(*) FROM (
          SELECT mobile FROM (
            SELECT customer_mobile_key(customer_phone) AS mobile, id AS lead_id FROM leads
            UNION ALL
            SELECT customer_mobile_key(customer_alternate_phone) AS mobile, id AS lead_id FROM leads
          ) normalized
          WHERE mobile <> '' GROUP BY mobile
          HAVING COUNT(DISTINCT lead_id) > 1
        ) duplicate_groups) AS duplicateGroups
    `);
    registryCoverage = coverage;
  }

  const grantText = grantRows.map((row) => Object.values(row)[0]).join("\n");
  const hasPrivilege = (privilege) => /\bALL PRIVILEGES\b/i.test(grantText)
    || new RegExp(`\\b${privilege.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(grantText);
  const privileges = {
    create: hasPrivilege("CREATE"),
    createRoutine: hasPrivilege("CREATE ROUTINE"),
    trigger: hasPrivilege("TRIGGER"),
    select: hasPrivilege("SELECT"),
    insert: hasPrivilege("INSERT"),
    update: hasPrivilege("UPDATE"),
    delete: hasPrivilege("DELETE"),
    execute: hasPrivilege("EXECUTE"),
  };
  const anyGuardObject = tableMap.has("lead_mobile_mutex")
    || tableMap.has("lead_customer_mobiles")
    || Boolean(routine)
    || triggers.length > 0;
  const ready = Boolean(leadsReady && objectSetComplete && Number(mutex?.requiredRowCount) === 1);
  const duplicateAudit = await duplicateSummary(connection, Boolean(leadsReady));

  return {
    target: identity,
    objects: { tables, columns, routine, triggers },
    privileges,
    state: {
      leadsReady: Boolean(leadsReady),
      guardObjectsComplete: Boolean(objectSetComplete),
      anyGuardObject: Boolean(anyGuardObject),
      mutex,
      normalizerTest,
      registryCoverage,
      ready,
    },
    duplicateAudit,
  };
}

function assertRepairTarget(options, target) {
  if (target.serverHost !== options.expectedHost
      || target.schemaName !== options.expectedSchema
      || target.applicationAccount !== options.expectedAccount) {
    fail("TARGET_IDENTITY_MISMATCH");
  }
  if (Number(target.readOnly) !== 0) fail("DATABASE_READ_ONLY");
}

function assertInstallPrivileges(privileges) {
  if (!privileges.create || !privileges.createRoutine || !privileges.trigger
      || !privileges.select || !privileges.insert || !privileges.update
      || !privileges.delete || !privileges.execute) {
    fail("REQUIRED_PRIVILEGE_MISSING");
  }
}

async function applyMigration(connection) {
  const source = fs.readFileSync(MIGRATION_PATH, "utf8");
  const statements = splitMigrationStatements(source);
  for (const statement of statements) await connection.query(statement);
}

async function repair(connection, options, report) {
  assertRepairTarget(options, report.target);
  if (!report.state.leadsReady) fail("LEADS_SCHEMA_INCOMPATIBLE");

  if (!report.state.anyGuardObject) {
    assertInstallPrivileges(report.privileges);
    await applyMigration(connection);
    return "fresh guard migration applied";
  }

  if (!report.state.guardObjectsComplete) fail("PARTIAL_INSTALLATION_REQUIRES_MANUAL_REVIEW");
  if (!report.state.normalizerTest) fail("NORMALIZER_FUNCTION_FAILED");
  const coverage = report.state.registryCoverage || {};
  if (Number(coverage.orphanRows) !== 0 || Number(coverage.unmatchedRows) !== 0) {
    fail("REGISTRY_CONFLICT_REQUIRES_MANUAL_REVIEW");
  }
  const mutexMissing = Number(report.state.mutex?.requiredRowCount) !== 1;
  const registryMissing = Number(coverage.missingPrimary) > 0 || Number(coverage.missingAlternate) > 0;
  if (!mutexMissing && !registryMissing) return "guard already ready; no writes needed";

  assertInstallPrivileges(report.privileges);
  if (mutexMissing) await connection.query("INSERT IGNORE INTO lead_mobile_mutex (id) VALUES (1)");
  if (registryMissing) {
    await connection.query(`
      INSERT IGNORE INTO lead_customer_mobiles (mobile, lead_id)
      SELECT customer_mobile_key(customer_phone), id
      FROM leads WHERE customer_mobile_key(customer_phone) <> ''
    `);
    await connection.query(`
      INSERT IGNORE INTO lead_customer_mobiles (mobile, lead_id)
      SELECT customer_mobile_key(customer_alternate_phone), id
      FROM leads WHERE customer_mobile_key(customer_alternate_phone) <> ''
    `);
  }
  return "missing mutex row and/or registry entries repaired";
}

async function main(argv = process.argv.slice(2)) {
  let pool;
  let connection;
  try {
    const options = parseArgs(argv);
    if (options.mode === "help") {
      console.log("Read-only by default: node scripts/customerMobileGuardMaintenance.js");
      console.log("Repair requires --repair, target identity, backup, compatibility and lead-write confirmations.");
      return;
    }
    pool = require("../src/config/db").promise();
    connection = await pool.getConnection();
    const before = await inspect(connection);
    console.log(JSON.stringify({ mode: options.mode, inspection: before }));
    if (options.mode === "repair") {
      const outcome = await repair(connection, options, before);
      const after = await inspect(connection);
      if (!after.state.ready
          || !after.state.normalizerTest
          || Number(after.state.registryCoverage?.missingPrimary) !== 0
          || Number(after.state.registryCoverage?.missingAlternate) !== 0
          || Number(after.state.registryCoverage?.orphanRows) !== 0
          || Number(after.state.registryCoverage?.unmatchedRows) !== 0) {
        fail("POST_REPAIR_VERIFICATION_FAILED");
      }
      console.log(JSON.stringify({ repair: outcome, verified: after.state }));
    }
  } catch (error) {
    const code = /^[A-Z0-9_]{1,100}$/.test(error?.code || "") ? error.code : "MAINTENANCE_FAILED";
    console.error(`Customer mobile guard maintenance failed; code=${code}`);
    process.exitCode = 1;
  } finally {
    if (connection) connection.release();
    if (pool) await pool.end();
  }
}

if (require.main === module) main();

module.exports = { parseArgs, splitMigrationStatements, normalizeSql, functionMatchesMigration, triggerMatchesMigration };
