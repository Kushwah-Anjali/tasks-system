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
const REQUIRED_TABLES = ["leads", "lead_mobile_mutex"];
const RELEASE_SCHEMA = {
  tables: [
    "task_events", "task_submission_rounds", "user_reporting_relationships", "user_role_reporting_events",
    "leads", "lead_assignments", "lead_activities", "lead_assignment_events", "lead_sales_followups", "lead_sales_followup_events",
    "lead_mobile_mutex", "lead_customer_mobiles",
    "daily_expenses", "daily_expense_versions", "daily_expense_events", "daily_expense_receipts", "profile_photo_cleanup",
  ],
  columns: [
    ["users", "can_manage_team_attendance"], ["users", "can_review_team_expenses"], ["users", "can_add_team_employees"],
    ["users", "role"],
    ["tasks", "priority"], ["tasks", "due_date"], ["tasks", "created_at_utc"], ["tasks", "updated_at_utc"], ["tasks", "responded_at_utc"], ["tasks", "completed_at_utc"],
    ["task_events", "task_id"], ["task_events", "event_type"], ["task_events", "actor_user_id"], ["task_events", "created_at_utc"],
    ["task_handoffs", "created_at_utc"], ["task_handoffs", "responded_at_utc"],
    ["task_submission_rounds", "task_id"], ["task_submission_rounds", "round_number"], ["task_submission_rounds", "summary"],
    ["task_submission_rounds", "submitted_at_utc"], ["task_submission_rounds", "reviewed_at_utc"],
    ["user_reporting_relationships", "user_id"], ["user_reporting_relationships", "reports_to_user_id"],
    ["user_role_reporting_events", "user_id"], ["user_role_reporting_events", "actor_user_id"], ["user_role_reporting_events", "event_type"],
    ["daily_expenses", "submitted_by_user_id"], ["daily_expenses", "current_version"], ["daily_expenses", "expense_date"],
    ["daily_expenses", "work_description"], ["daily_expenses", "kilometres"], ["daily_expenses", "fuel_amount"],
    ["daily_expenses", "other_amount"], ["daily_expenses", "other_explanation"], ["daily_expenses", "status"],
    ["daily_expenses", "review_stage"], ["daily_expenses", "team_reviewer_user_id"], ["daily_expenses", "routing_reason"],
    ["daily_expenses", "created_at"], ["daily_expenses", "updated_at"], ["daily_expenses", "deleted_by_user_id"], ["daily_expenses", "deleted_at"],
    ["daily_expense_versions", "expense_id"], ["daily_expense_versions", "version_number"], ["daily_expense_versions", "actor_user_id"],
    ["daily_expense_events", "expense_id"], ["daily_expense_events", "actor_user_id"], ["daily_expense_events", "action"], ["daily_expense_events", "created_at"],
    ["daily_expense_receipts", "expense_id"], ["daily_expense_receipts", "uploaded_by_user_id"], ["daily_expense_receipts", "contents"],
    ["users", "avatar_preset_id"], ["users", "profile_photo_key"], ["users", "profile_photo_content_type"], ["users", "profile_photo_size"], ["users", "profile_photo_updated_at"],
    ["leads", "customer_alternate_phone"], ["leads", "suryamitra"], ["leads", "lead_type"], ["leads", "held_from_status"],
    ["leads", "source_detail"], ["leads", "source_team_member_user_id"], ["leads", "source_schema_version"],
    ["lead_assignments", "work_status"], ["lead_assignments", "latest_update"], ["lead_assignments", "submitted_at"],
    ["lead_assignments", "reviewed_at"], ["lead_assignments", "reviewed_by_user_id"], ["lead_assignments", "review_instruction"],
    ["lead_assignments", "active_execution_user_id"], ["lead_assignments", "active_sales_lead_id"],
    ["lead_sales_followup_events", "review_closed_at"], ["lead_sales_followup_events", "review_close_reason"],
    ["lead_sales_followup_events", "previous_action"],
    ["lead_customer_mobiles", "mobile"], ["lead_customer_mobiles", "lead_id"], ["lead_mobile_mutex", "id"], ["lead_mobile_mutex", "revision"],
  ],
  indexes: [
    ["task_events", "idx_task_events_timeline"], ["task_submission_rounds", "uq_task_submission_round"], ["task_submission_rounds", "idx_task_submission_latest"],
    ["user_reporting_relationships", "idx_reporting_parent"], ["user_role_reporting_events", "idx_role_reporting_events_user"],
    ["daily_expenses", "uq_daily_expenses_owner_date"], ["daily_expenses", "idx_daily_expenses_owner_date"], ["daily_expenses", "idx_daily_expenses_review_queue"], ["daily_expenses", "idx_daily_expenses_deleted_at"],
    ["daily_expense_versions", "uq_daily_expense_version"], ["daily_expense_events", "idx_daily_expense_events_history"],
    ["daily_expense_receipts", "uq_expense_receipt_upload_token"], ["daily_expense_receipts", "uq_expense_receipt_version"], ["daily_expense_receipts", "idx_expense_receipt_uploaded_by"],
    ["leads", "uq_leads_create_request"], ["leads", "idx_leads_status_followup"], ["leads", "idx_leads_assignee_status"],
    ["leads", "idx_leads_creator_review"], ["leads", "idx_leads_created_at"], ["leads", "idx_leads_source_team_member"],
    ["lead_assignments", "uq_lead_active_execution_employee"], ["lead_assignments", "uq_lead_active_sales_assignment"], ["lead_assignments", "idx_lead_assignments_active_status"],
    ["lead_assignment_events", "uq_lead_assignment_event_request"], ["lead_assignment_events", "idx_lead_assignment_events_timeline"],
    ["lead_sales_followups", "uq_sales_followup_pending_assignment"], ["lead_sales_followups", "uq_sales_followup_pending_unassigned_lead"],
    ["lead_sales_followups", "idx_sales_followup_date_status"], ["lead_sales_followups", "idx_sales_followup_lead"],
    ["lead_sales_followup_events", "uq_sales_followup_event_request"], ["lead_sales_followup_events", "idx_sales_followup_event_review"], ["lead_sales_followup_events", "idx_sales_followup_event_schedule"],
  ],
  foreignKeys: [
    ["task_events", "fk_task_events_task"], ["task_events", "fk_task_events_source_handoff"], ["task_submission_rounds", "fk_task_submission_round_task"],
    ["user_reporting_relationships", "fk_reporting_user"], ["user_reporting_relationships", "fk_reporting_parent"],
    ["user_role_reporting_events", "fk_role_reporting_event_user"], ["user_role_reporting_events", "fk_role_reporting_event_actor"],
    ["user_role_reporting_events", "fk_role_reporting_event_old_parent"], ["user_role_reporting_events", "fk_role_reporting_event_new_parent"],
    ["daily_expenses", "fk_daily_expenses_submitter"], ["daily_expenses", "fk_daily_expenses_team_reviewer"], ["daily_expenses", "fk_daily_expenses_deleted_by"],
    ["daily_expense_versions", "fk_daily_expense_versions_expense"], ["daily_expense_versions", "fk_daily_expense_versions_actor"],
    ["daily_expense_events", "fk_daily_expense_events_expense"], ["daily_expense_events", "fk_daily_expense_events_actor"],
    ["daily_expense_receipts", "fk_expense_receipt_expense"], ["daily_expense_receipts", "fk_expense_receipt_uploader"],
    ["leads", "fk_leads_department"], ["leads", "fk_leads_current_department"], ["leads", "fk_leads_assigned_department"],
    ["leads", "fk_leads_creator"], ["leads", "fk_leads_assignee"], ["leads", "fk_leads_final_confirmer"], ["leads", "fk_leads_completer"],
    ["lead_assignments", "fk_lead_assignments_lead"], ["lead_assignments", "fk_lead_assignments_user"], ["lead_assignments", "fk_lead_assignments_department"],
    ["lead_assignments", "fk_lead_assignments_actor"], ["lead_assignments", "fk_lead_assignment_reviewer"],
    ["lead_activities", "fk_lead_activities_lead"], ["lead_activities", "fk_lead_activities_actor"],
    ["lead_assignment_events", "fk_lead_assignment_events_assignment"], ["lead_assignment_events", "fk_lead_assignment_events_lead"], ["lead_assignment_events", "fk_lead_assignment_events_actor"],
    ["lead_sales_followups", "fk_sales_followup_lead"], ["lead_sales_followups", "fk_sales_followup_assignment"],
    ["lead_sales_followups", "fk_sales_followup_creator"], ["lead_sales_followups", "fk_sales_followup_updater"],
    ["lead_sales_followup_events", "fk_sales_followup_event_schedule"], ["lead_sales_followup_events", "fk_sales_followup_event_lead"],
    ["lead_sales_followup_events", "fk_sales_followup_event_assignment"], ["lead_sales_followup_events", "fk_sales_followup_event_actor"],
    ["lead_sales_followup_events", "fk_sales_followup_event_acknowledger"],
  ],
};

const SCHEMA_CLASSIFICATION = {
  runtime: "Required by current runtime",
  integrity: "Required integrity protection",
  optional: "Optional diagnostic",
  legacy: "Superseded legacy object",
};

function classifySchemaObject(category, name) {
  if (name.startsWith("lead_customer_mobiles.") || name === "lead_customer_mobiles") return SCHEMA_CLASSIFICATION.legacy;
  if (name === "lead_mobile_mutex" || name === "lead_mobile_mutex.id") return SCHEMA_CLASSIFICATION.runtime;
  if (name === "lead_mobile_mutex.revision") return SCHEMA_CLASSIFICATION.legacy;
  if (name === "lead_assignments.active_sales_lead_id" || name === "lead_assignments.uq_lead_active_sales_assignment") return SCHEMA_CLASSIFICATION.integrity;
  if (category === "foreignKeys" || (category === "indexes" && name.split(".").at(-1).startsWith("uq_"))) return SCHEMA_CLASSIFICATION.integrity;
  if (category === "indexes") return SCHEMA_CLASSIFICATION.optional;
  return SCHEMA_CLASSIFICATION.runtime;
}

async function runReleaseSchemaPreflight(pool) {
  const report = {};
  let columnRows = [];
  const inspect = async (category, sql, keyOf) => {
    try {
      const rows = await queryRows(pool, sql);
      if (category === "columns") columnRows = rows;
      const present = new Set(rows.map(keyOf));
      report[category] = RELEASE_SCHEMA[category].map((item) => {
        const name = Array.isArray(item) ? item.join(".") : item;
        const column = category === "columns" ? rows.find((row) => `${row.TABLE_NAME}.${row.COLUMN_NAME}` === name) : null;
        return {
          name,
          status: present.has(name) ? "present" : "missing",
          classification: classifySchemaObject(category, name),
          ...(column ? { columnType: column.COLUMN_TYPE, nullable: column.IS_NULLABLE === "YES" } : {}),
        };
      });
    } catch (error) {
      report[category] = { status: "unavailable", code: sanitizeFailure(error).code };
    }
  };
  await Promise.all([
    inspect("tables", `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`, (row) => row.TABLE_NAME),
    inspect("columns", `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()`, (row) => `${row.TABLE_NAME}.${row.COLUMN_NAME}`),
    inspect("indexes", `SELECT DISTINCT TABLE_NAME, INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()`, (row) => `${row.TABLE_NAME}.${row.INDEX_NAME}`),
    inspect("foreignKeys", `SELECT TABLE_NAME, CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY'`, (row) => `${row.TABLE_NAME}.${row.CONSTRAINT_NAME}`),
  ]);
  const roleColumn = columnRows.find((row) => row.TABLE_NAME === "users" && row.COLUMN_NAME === "role");
  const roleType = String(roleColumn?.COLUMN_TYPE || "").toLowerCase();
  const enumRolesPresent = ["employee", "manager", "department_manager", "admin"].every((role) => roleType.includes(`'${role}'`));
  report.departmentManagerRoleSupport = {
    status: !roleColumn ? "missing" : roleType.startsWith("varchar") || (roleType.startsWith("enum(") && enumRolesPresent) ? "compatible" : "verify",
    type: roleColumn?.COLUMN_TYPE || null,
  };
  const dueDate = columnRows.find((row) => row.TABLE_NAME === "tasks" && row.COLUMN_NAME === "due_date");
  report.optionalTaskDueDate = { status: !dueDate ? "missing" : dueDate.IS_NULLABLE === "YES" ? "compatible" : "verify", nullable: dueDate?.IS_NULLABLE === "YES" };
  const followupAction = columnRows.find((row) => row.TABLE_NAME === "lead_sales_followups" && row.COLUMN_NAME === "action");
  report.optionalLeadScheduleAction = { status: !followupAction ? "missing" : followupAction.IS_NULLABLE === "YES" ? "compatible" : "verify", nullable: followupAction?.IS_NULLABLE === "YES" };
  console.log(`[DB diagnostics] Release schema preflight: ${JSON.stringify(report)}`);
  return report;
}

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
    classification: SCHEMA_CLASSIFICATION.runtime,
  }));
  const checksKnown = Boolean(tableProbe && columnProbe);
  let applicationGuardFailureCategories = null;
  if (checksKnown) {
    applicationGuardFailureCategories = [];
    if (tableMap.get("leads")?.ENGINE !== "InnoDB") applicationGuardFailureCategories.push("leads_engine");
    if (tableMap.get("lead_mobile_mutex")?.ENGINE !== "InnoDB"
        || !columnSet.has("lead_mobile_mutex.id")) {
      applicationGuardFailureCategories.push("mutex_table");
    }
  }

  const report = {
    requiredTables,
    protectionMode: "backend_transaction_mutex",
    legacyObjectsRequired: false,
    customerMobileKeyFunction: { classification: SCHEMA_CLASSIFICATION.legacy, visible: routineVisible },
    expectedTriggers: triggerReport,
    legacyRegistry: { classification: SCHEMA_CLASSIFICATION.legacy, status: "not required by current runtime" },
  };
  for (const trigger of report.expectedTriggers) trigger.classification = SCHEMA_CLASSIFICATION.legacy;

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
        classification: SCHEMA_CLASSIFICATION.legacy,
        ready: Object.values(coverage).every((count) => count === 0),
        counts: coverage,
      };
    }
  }

  const requiredProbeUnavailable = failures.some((failure) => ["guard_tables", "guard_columns", "mutex_row_id_1"].includes(failure.probe));
  report.runtimeReadiness = {
    status: requiredProbeUnavailable || applicationGuardFailureCategories === null
      ? "unknown"
      : applicationGuardFailureCategories.length > 0 ? "blocked" : "ready",
    failures: applicationGuardFailureCategories,
  };
  report.applicationGuardFailureCategories = applicationGuardFailureCategories;
  report.probeFailures = failures.map((failure) => ({
    ...failure,
    classification: ["guard_tables", "guard_columns", "mutex_row_id_1"].includes(failure.probe)
      ? SCHEMA_CLASSIFICATION.runtime
      : failure.probe === "registry_readiness" ? SCHEMA_CLASSIFICATION.legacy : SCHEMA_CLASSIFICATION.optional,
  }));
  console.log(`[DB diagnostics] Customer mobile guard inspection: ${JSON.stringify(report)}`);
}

async function runDatabaseDiagnostics(pool) {
  if (process.env.DB_DIAGNOSTICS !== "true") return;

  console.log(`[DB diagnostics] Node version: ${process.version}`);
  console.log(`[DB diagnostics] Node timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone || "unavailable"}`);
  console.log(`[DB diagnostics] mysql2 version: ${require("mysql2/package.json").version}`);
  console.log(`[DB diagnostics] mysql2 module: ${require.resolve("mysql2")}`);
  console.log(`[DB diagnostics] Working directory: ${process.cwd()}`);
  console.log(`[DB diagnostics] TLS configured: ${Boolean(pool.config.connectionConfig.ssl)}`);

  try {
    const [identity] = await queryRows(pool, "SELECT DATABASE() AS schema_name, @@hostname AS host_name, @@read_only AS read_only");
    console.log(`[DB diagnostics] Connected target: ${JSON.stringify(identity || {})}`);
  } catch (error) {
    const failure = sanitizeFailure(error);
    console.error(`[DB diagnostics] Target identity query failed; code=${failure.code}`);
  }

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
    const [row] = await queryRows(pool, `
      SELECT @@session.time_zone AS session_timezone,
             @@global.time_zone AS global_timezone,
             NOW() AS session_now,
             UTC_TIMESTAMP() AS utc_now,
             TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS session_utc_offset_seconds
    `);
    if (!row) throw new Error("Timezone diagnostic returned no row");
    console.log(`[DB diagnostics] Timezone clock: ${JSON.stringify(row)}`);
  } catch (error) {
    const failure = sanitizeFailure(error);
    console.error(`[DB diagnostics] Timezone clock probe failed; code=${failure.code}`);
  }
  const releaseIdentifier = process.env.RELEASE_ID || process.env.SOURCE_VERSION || process.env.COMMIT_SHA;
  const safeReleaseIdentifier = typeof releaseIdentifier === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(releaseIdentifier)
    ? releaseIdentifier
    : "unavailable";
  console.log(`[DB diagnostics] Release identifier: ${safeReleaseIdentifier}`);
  await runReleaseSchemaPreflight(pool);
  try {
    await runCustomerMobileGuardDiagnostics(pool);
  } catch (error) {
    const failure = sanitizeFailure(error);
    console.error(`[DB diagnostics] Customer mobile guard inspection failed; code=${failure.code}`);
  }
}

module.exports = { runDatabaseDiagnostics, runCustomerMobileGuardDiagnostics, runReleaseSchemaPreflight, sanitizeFailure };
