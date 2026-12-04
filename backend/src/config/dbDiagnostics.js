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

const EXPECTED_TRIGGERS = {
  leads_mobile_insert: ["INSERT", "BEFORE"],
  leads_mobile_update: ["UPDATE", "BEFORE"],
  leads_mobile_register: ["INSERT", "AFTER"],
  leads_mobile_delete: ["DELETE", "AFTER"],
};
const REQUIRED_TABLES = ["leads", "lead_mobile_mutex", "lead_customer_mobiles"];

function queryRows(pool, sql, timeout = 10000) {
  return new Promise((resolve, reject) => {
    try {
      pool.query({ sql, timeout }, (error, rows) => {
        if (error) reject(error);
        else resolve(rows || []);
      });
    } catch (error) {
      reject(error);
    }
  });
}

async function runCustomerMobileGuardDiagnostics(pool) {
  const failures = [];
  const probe = async (name, sql, timeout) => {
    try {
      return { rows: await queryRows(pool, sql, timeout) };
    } catch (error) {
      failures.push({ probe: name, code: sanitizeFailure(error).code });
      return null;
    }
  };

  const [tableProbe, columnProbe, routineProbe, triggerProbe] = await Promise.all([
    probe("guard_tables", `
      SELECT TABLE_NAME, ENGINE
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME IN ('leads', 'lead_mobile_mutex', 'lead_customer_mobiles')
    `),
    probe("guard_columns", `
      SELECT TABLE_NAME, COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND (
          (TABLE_NAME = 'leads' AND COLUMN_NAME IN ('id', 'customer_phone', 'customer_alternate_phone'))
          OR (TABLE_NAME = 'lead_mobile_mutex' AND COLUMN_NAME IN ('id', 'revision'))
          OR (TABLE_NAME = 'lead_customer_mobiles' AND COLUMN_NAME IN ('mobile', 'lead_id'))
        )
    `),
    probe("normalizer_function", `
      SELECT ROUTINE_NAME, ROUTINE_TYPE
      FROM information_schema.ROUTINES
      WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'customer_mobile_key'
    `),
    probe("guard_triggers", `
      SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, EVENT_MANIPULATION, ACTION_TIMING
      FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA = DATABASE()
        AND TRIGGER_NAME IN (
          'leads_mobile_insert', 'leads_mobile_update',
          'leads_mobile_register', 'leads_mobile_delete'
        )
    `),
  ]);

  const tables = tableProbe?.rows || [];
  const columns = columnProbe?.rows || [];
  const routines = routineProbe?.rows || [];
  const triggers = triggerProbe?.rows || [];
  const tableMap = new Map(tables.map((table) => [table.TABLE_NAME, table]));
  const columnSet = new Set(columns.map((column) => `${column.TABLE_NAME}.${column.COLUMN_NAME}`));
  const routineVisible = routineProbe
    ? routines.some((routine) =>
      routine.ROUTINE_NAME === "customer_mobile_key" && routine.ROUTINE_TYPE === "FUNCTION")
    : null;
  const triggerMap = new Map(triggers.map((trigger) => [trigger.TRIGGER_NAME, trigger]));
  const triggerReport = Object.entries(EXPECTED_TRIGGERS).map(([name, [event, timing]]) => {
    const trigger = triggerMap.get(name);
    return {
      name,
      visible: triggerProbe ? Boolean(trigger) : null,
      table: trigger?.EVENT_OBJECT_TABLE || null,
      event: trigger?.EVENT_MANIPULATION || null,
      timing: trigger?.ACTION_TIMING || null,
    };
  });
  const requiredTables = REQUIRED_TABLES.map((name) => ({
    name,
    exists: tableProbe ? tableMap.has(name) : null,
    engine: tableMap.get(name)?.ENGINE || null,
  }));
  const checksKnown = Boolean(tableProbe && columnProbe && routineProbe && triggerProbe);
  let applicationGuardFailureCategories = null;
  if (checksKnown) {
    const installedTriggerCount = triggerReport.filter((trigger) => {
      const [event, timing] = EXPECTED_TRIGGERS[trigger.name];
      return trigger.visible
        && trigger.table === "leads"
        && trigger.event === event
        && trigger.timing === timing;
    }).length;
    applicationGuardFailureCategories = [];
    if (installedTriggerCount !== 4) applicationGuardFailureCategories.push("trigger_set");
    if (tableMap.get("leads")?.ENGINE !== "InnoDB") applicationGuardFailureCategories.push("leads_engine");
    if (tableMap.get("lead_mobile_mutex")?.ENGINE !== "InnoDB"
        || !["id", "revision"].every((name) => columnSet.has(`lead_mobile_mutex.${name}`))) {
      applicationGuardFailureCategories.push("mutex_table");
    }
    if (tableMap.get("lead_customer_mobiles")?.ENGINE !== "InnoDB"
        || !["mobile", "lead_id"].every((name) => columnSet.has(`lead_customer_mobiles.${name}`))) {
      applicationGuardFailureCategories.push("registry_table");
    }
    if (!routineVisible) applicationGuardFailureCategories.push("normalizer_function");
  }

  const report = {
    requiredTables,
    customerMobileKeyFunctionVisible: routineVisible,
    expectedTriggers: triggerReport,
  };

  if (tableProbe && tableMap.has("lead_mobile_mutex")) {
    const mutexProbe = await probe(
      "mutex_row_id_1",
      "SELECT COUNT(*) AS rowCount FROM lead_mobile_mutex WHERE id = 1"
    );
    if (mutexProbe) {
      const present = Number(mutexProbe.rows[0]?.rowCount) > 0;
      report.mutexRowId1Present = present;
      if (applicationGuardFailureCategories && applicationGuardFailureCategories.length === 0 && !present) {
        applicationGuardFailureCategories.push("mutex_row");
      }
    } else if (applicationGuardFailureCategories?.length === 0) {
      applicationGuardFailureCategories = null;
    }
  }

  const registryPrerequisitesExist = tableProbe && columnProbe && routineProbe
    && tableMap.get("leads")?.ENGINE === "InnoDB"
    && tableMap.get("lead_customer_mobiles")?.ENGINE === "InnoDB"
    && ["id", "customer_phone", "customer_alternate_phone"].every((name) => columnSet.has(`leads.${name}`))
    && ["mobile", "lead_id"].every((name) => columnSet.has(`lead_customer_mobiles.${name}`))
    && routineVisible;
  if (registryPrerequisitesExist) {
    const registryProbe = await probe("registry_readiness", `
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
           AND r.mobile <> customer_mobile_key(l.customer_alternate_phone)) AS unmatchedRows
    `, 120000);
    if (registryProbe) {
      const counts = registryProbe.rows[0] || {};
      const coverage = {
        missingPrimary: Number(counts.missingPrimary),
        missingAlternate: Number(counts.missingAlternate),
        orphanRows: Number(counts.orphanRows),
        unmatchedRows: Number(counts.unmatchedRows),
      };
      report.registryReadiness = {
        ready: Object.values(coverage).every((count) => count === 0),
        counts: coverage,
      };
    }
  }

  report.applicationGuardFailureCategories = applicationGuardFailureCategories;
  report.probeFailures = failures;
  console.log(`[DB diagnostics] Customer mobile guard inspection: ${JSON.stringify(report)}`);
}

async function runDatabaseDiagnostics(pool) {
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
  let connectionRows;
  try {
    connectionRows = await queryRows(pool, "SELECT 1 AS connection_ok");
    if (connectionRows?.[0]?.connection_ok !== 1) throw new Error("Unexpected probe result");
  } catch (error) {
    reportFailure(error);
    return;
  }
  console.log("[DB diagnostics] SELECT 1 succeeded; database connectivity verified for this process.");
  try {
    await runCustomerMobileGuardDiagnostics(pool);
  } catch (error) {
    const failure = sanitizeFailure(error);
    console.error(`[DB diagnostics] Customer mobile guard inspection failed; code=${failure.code}`);
  }
}

module.exports = { runDatabaseDiagnostics, runCustomerMobileGuardDiagnostics, sanitizeFailure };
