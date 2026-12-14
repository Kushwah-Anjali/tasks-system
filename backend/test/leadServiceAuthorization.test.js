const assert = require("node:assert/strict");
const test = require("node:test");

const dbPath = require.resolve("../src/config/db");
const servicePath = require.resolve("../src/services/leadService");

const loadServiceWithDb = (query) => {
  const calls = [];
  let rolledBack = false;
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() { rolledBack = true; }, release() {},
    async query(sql, params) { if (sql.includes("SELECT TABLE_NAME FROM information_schema.TABLES")) return [[{ TABLE_NAME: "leads" }, { TABLE_NAME: "lead_mobile_mutex" }]]; if (sql.includes("SELECT id, customer_name, status, customer_phone, customer_alternate_phone FROM leads")) return [[]]; if (sql.includes("information_schema.TRIGGERS")) return [[{ installed: 4, leads_ready: 1, mutex_ready: 1, mutex_columns: 2, registry_ready: 1, registry_columns: 2, normalizer_ready: 1 }]]; if (sql.includes("FROM lead_mobile_mutex")) return [[{ id: 1 }]]; calls.push({ sql, params }); return [await query(sql, params)]; },
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { promise: () => ({ getConnection: async () => connection, query: async (sql, params) => [await query(sql, params)] }) } };
  delete require.cache[servicePath];
  return { service: require(servicePath), calls, didRollback: () => rolledBack };
};

test("team member source directory returns only active eligible account fields", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    assert.match(sql, /u\.role IN \('employee', 'manager'\)/);
    assert.match(sql, /u\.status = 'approved' AND u\.is_active = 1/);
    assert.match(sql, /e\.user_id IS NOT NULL/);
    assert.doesNotMatch(sql, /password|session/i);
    return [{ id: 9, fullName: "Sam Person", email: "sam@example.test", role: "employee", department: "Sales", password: "secret" }];
  });
  const members = await service.getLeadSourceMembers();
  assert.deepEqual(members, [{ id: 9, fullName: "Sam Person", email: "sam@example.test", role: "employee", department: "Sales" }]);
  assert.deepEqual(Object.keys(members[0]).sort(), ["department", "email", "fullName", "id", "role"]);
  assert.equal(calls.length, 0);
});

test("Team Member source account is revalidated before lead insertion", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT id, customer_name, status, customer_phone, customer_alternate_phone FROM leads")) return [];
    if (sql.includes("SELECT id FROM leads WHERE created_by_user_id")) return [];
    if (sql.includes("FROM departments WHERE LOWER(TRIM(name)) = 'sales'")) return [{ id: 3, name: "Sales" }];
    if (sql.includes("SELECT u.id FROM users u WHERE u.id = ?")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(service.createLead({
    customerName: "Source customer", phone: "9876543210", address: "Address", source: "Team Member", sourceTeamMemberId: 999,
    leadType: "Residential", leadDate: require("../src/services/leadPolicy").todayInKolkata(), initialRemark: "Initial",
  }, { id: 1, role: "manager" }, "source_member_invalid_1"), { code: "INVALID_SOURCE_MEMBER", field: "sourceTeamMemberId" });
  assert.equal(calls.some(({ sql }) => sql.startsWith("INSERT INTO leads")), false);
});

test("new non-Channel Sales leads reject later CP/SM fill while legacy leads retain the locked fill-once path", async () => {
  const lead = { id: 25, status: "Pending", source: "Referral", source_schema_version: 2, channel_partner: null, suryamitra: null, created_by_user_id: 1 };
  const rejected = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...lead }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(rejected.service.updateBusinessDetails("25", { channelPartner: "Late CP" }, { id: 1, role: "manager" }, "new_source_fill_123"), { code: "SOURCE_FIELD_NOT_ALLOWED" });
  assert.equal(rejected.calls.some(({ sql }) => sql.startsWith("UPDATE leads SET channel_partner")), false);

  const legacyLead = { ...lead, source: null, source_schema_version: null, channel_partner: null, suryamitra: "Existing SM" };
  const updatedLeadRow = { id: 25, customer_name: "Customer", customer_phone: "9876543210", address: "Address", source: null, source_detail: null, source_team_member_user_id: null, source_schema_version: null, referred_by: null, referrer_phone: null, channel_partner: "Legacy CP", suryamitra: "Existing SM", lead_type: "Residential", lead_date: "2026-01-01", status: "Pending", initial_remark: "Initial", latest_remark: "Initial", created_by_user_id: 1, created_at: new Date(), creator_name: "Manager", schedule_review_count: 0, version: 2 };
  const legacy = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...legacyLead }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [];
    if (sql.startsWith("UPDATE leads SET channel_partner = ?")) return { affectedRows: 1 };
    if (sql.startsWith("INSERT INTO lead_activities")) return { insertId: 1 };
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ ...updatedLeadRow }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const result = await legacy.service.updateBusinessDetails("25", { channelPartner: " Legacy CP " }, { id: 1, role: "manager" }, "legacy_source_fill_123");
  assert.equal(result.channelPartner, "Legacy CP");
  const cpWrite = legacy.calls.find(({ sql }) => sql.startsWith("UPDATE leads SET channel_partner = ?"));
  assert.deepEqual(cpWrite.params, ["Legacy CP", 25]);
  assert.doesNotMatch(cpWrite.sql, /suryamitra\s*=/i, "filling CP must not rewrite the existing SM field");
});

test("a saved CP/SM name cannot be replaced or cleared and writes lock the lead row first", async () => {
  const calls = [];
  const { service } = loadServiceWithDb(async (sql) => {
    calls.push(sql);
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Follow-up", source: "Channel Sales", source_schema_version: 2, channel_partner: "Saved CP", suryamitra: null, created_by_user_id: 1 }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(service.updateBusinessDetails("25", { channelPartner: "Replacement CP" }, { id: 1, role: "manager" }, "cp_replace_123"), { code: "FIELD_LOCKED", field: "channelPartner" });
  await assert.rejects(service.updateBusinessDetails("25", { channelPartner: "" }, { id: 1, role: "manager" }, "cp_clear_123"), { code: "FIELD_LOCKED", field: "channelPartner" });
  assert.equal(calls.filter((sql) => sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")).length, 2);
  assert.equal(calls.some((sql) => sql.startsWith("UPDATE leads SET channel_partner")), false);
});

test("every lead mutation rejects a completed lead with the shared read-only error", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Completed" }];
    throw new Error(`Unexpected query ${sql}`);
  });
  const expected = { statusCode: 409, code: "LEAD_COMPLETED", message: "This lead is completed and can no longer be changed." };
  const manager = { id: 1, role: "manager" };
  const employee = { id: 2, role: "employee" };
  const mutations = [
    () => service.updateBusinessDetails("25", { channelPartner: "CP" }, manager, "terms_request_123"),
    () => service.assignSalesLead("25", { assigneeId: 3 }, manager, "sales_request_123"),
    () => service.assignExecution("25", { employeeId: 3, instruction: "Work" }, manager, "execution_request_123"),
    () => service.reviewExecutionAssignment("25", 7, { decision: "approve", expectedVersion: 1 }, manager, "review_request_123"),
    () => service.submitEmployeeUpdate("25", { remark: "Update" }, employee, 7, "submission_request_123"),
    () => service.reviewEmployeeUpdate("25", 7, { decision: "acknowledge", expectedVersion: 1, updateActivityId: 9 }, manager, "update_review_request_123"),
    () => service.setManagerLeadStatus("25", { status: "Cancelled", remark: "Reason" }, manager, "status_request_123"),
    () => service.returnFinalToSales("25", { assigneeId: 3, instruction: "Follow up" }, manager, "return_request_123"),
    () => service.completeLead("25", { completionRemark: "Done" }, manager, "complete_request_123"),
    () => service.scheduleLeadFollowup("25", { action: "call", date: "2099-01-01" }, manager, null, "schedule_request_123"),
    () => service.scheduleLeadFollowup("25", { action: "call", date: "2099-01-01" }, employee, 7, "employee_schedule_request_123"),
    () => service.completeSalesFollowup("25", 8, { outcome: "Done" }, employee, 7, "outcome_request_123"),
    () => service.cancelSalesFollowup("25", 8, { reason: "Reason" }, manager, "cancel_schedule_request_123"),
  ];
  for (const mutate of mutations) await assert.rejects(mutate(), expected);
  assert.equal(calls.filter(({ sql }) => sql.startsWith("DELETE FROM")).length, 0);
  assert.equal(calls.filter(({ sql }) => sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")).length, mutations.length);
});

test("completed leads can be permanently deleted by managers only", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Completed" }];
    if (sql.includes("SELECT id FROM lead_assignments")) return [];
    if (sql.includes("SELECT id FROM lead_sales_followups")) return [];
    if (sql.startsWith("DELETE FROM leads")) return { affectedRows: 1 };
    if (sql.startsWith("DELETE FROM")) return { affectedRows: 0 };
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(service.deleteLead("25", { id: 9, role: "employee" }), { code: "FORBIDDEN" });
  await assert.rejects(service.deleteLead("25", { id: 10, role: "admin" }), { code: "FORBIDDEN" });
  await service.deleteLead("25", { id: 1, role: "manager" });
  assert.equal(calls.filter(({ sql }) => sql.startsWith("DELETE FROM leads")).length, 1);
});

test("lead deletion is manager-only and rolls back if a child deletion fails", async () => {
  const { service, calls, didRollback } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Working" }];
    if (sql.includes("SELECT id FROM lead_assignments")) return [{ id: 70 }, { id: 71 }];
    if (sql.includes("SELECT id FROM lead_sales_followups")) return [{ id: 80 }];
    if (sql.startsWith("DELETE FROM lead_assignment_events")) throw new Error("simulated database constraint failure");
    return { affectedRows: 1 };
  });
  await assert.rejects(service.deleteLead("25", { id: 42, role: "employee" }), { code: "FORBIDDEN" });
  assert.equal(calls.length, 0, "non-managers are rejected before opening a transaction");
  await assert.rejects(service.deleteLead("25", { id: 1, role: "manager" }), /simulated database constraint failure/);
  assert.equal(didRollback(), true, "a failed child deletion rolls back all preceding deletes");
  const statementOrder = calls.map(({ sql }) => sql);
  assert.ok(statementOrder.indexOf("DELETE FROM notifications WHERE reference_id = ? AND type IN (") < statementOrder.findIndex((sql) => sql.startsWith("DELETE FROM lead_assignment_events")));
  assert.equal(statementOrder.some((sql) => sql.startsWith("DELETE FROM leads")), false, "a failed child cleanup never reaches lead deletion");
});

test("creation rejects forged assignee fields", async () => {
  const { service, calls } = loadServiceWithDb(async () => { throw new Error("Validation must reject before database access"); });
  const input = { customerName: "Customer", phone: "9876543210", address: "Address", leadType: "Commercial", initialRemark: "Call", assignedToId: 77 };
  await assert.rejects(service.createLead(input, { id: 1, role: "manager" }, "request_123"), { code: "LEAD_INVALID" });
  assert.equal(calls.length, 0);
});

const createLeadAuthInput = {
  customerName: "Authorization check",
  phone: "9876543210",
  address: "Address",
  leadType: "Commercial",
  initialRemark: "Initial contact",
};

const createLeadAuthProbe = (salesProfileEligible) => {
  let eligibilitySql = "";
  let eligibilityParams = null;
  const { service, calls, didRollback } = loadServiceWithDb(async (sql, params) => {
    if (sql.includes("FROM users u") && sql.includes("INNER JOIN employees e ON e.user_id = u.id")) {
      eligibilitySql = sql;
      eligibilityParams = params;
      return salesProfileEligible ? [{ id: params[0] }] : [];
    }
    if (sql.includes("SELECT id FROM leads WHERE created_by_user_id = ?")) throw new Error("CREATE_AUTHORIZATION_PASSED");
    throw new Error(`Unexpected query ${sql}`);
  });
  return { service, calls, didRollback, getEligibilitySql: () => eligibilitySql, getEligibilityParams: () => eligibilityParams };
};

test("main managers and eligible Sales employees and Department Managers pass lead creation authorization", async () => {
  const cases = [
    { id: 1, role: "manager" },
    { id: 2, role: "employee" },
    { id: 3, role: "department_manager" },
  ];
  for (const user of cases) {
    const probe = createLeadAuthProbe(true);
    await assert.rejects(
      probe.service.createLead(createLeadAuthInput, user, `create_auth_${user.id}`),
      /CREATE_AUTHORIZATION_PASSED/,
      `${user.role} must pass authorization and reach the next create step`
    );
    if (user.role !== "manager") {
      const sql = probe.getEligibilitySql();
      assert.match(sql, /INNER JOIN employees e ON e\.user_id = u\.id/);
      assert.match(sql, /INNER JOIN departments d ON d\.id = e\.department_id/);
      assert.match(sql, /u\.role IN \('employee', 'department_manager'\)/);
      assert.match(sql, /u\.status = 'approved'/);
      assert.match(sql, /u\.is_active = 1/);
      assert.match(sql, /LOWER\(TRIM\(d\.name\)\) = 'sales'/);
      assert.deepEqual(probe.getEligibilityParams(), [user.id]);
    } else {
      assert.equal(probe.getEligibilitySql(), "", "main managers retain the eligibility bypass");
    }
  }
});

test("lead creation denies other-department accounts and Department Managers without active approved Sales profiles", async () => {
  const deniedUsers = [
    { id: 4, role: "employee", reason: "other-department employee" },
    { id: 5, role: "department_manager", reason: "other-department manager" },
    { id: 6, role: "department_manager", reason: "inactive Sales Department Manager" },
    { id: 7, role: "department_manager", reason: "unapproved Sales Department Manager" },
    { id: 8, role: "department_manager", reason: "Department Manager without employee profile" },
  ];
  for (const user of deniedUsers) {
    const probe = createLeadAuthProbe(false);
    await assert.rejects(
      probe.service.createLead(createLeadAuthInput, user, `create_auth_${user.id}`),
      { statusCode: 403, code: "FORBIDDEN" },
      `${user.reason} must be denied`
    );
    assert.equal(probe.calls.some(({ sql }) => sql.startsWith("INSERT INTO leads")), false, `${user.reason} must not insert a lead`);
    assert.equal(probe.didRollback(), true, `${user.reason} must roll back the create transaction`);
  }
});

test("Created by Me returns only the authenticated Sales creator's leads for Employees and Department Managers", async () => {
  const completedLead = {
    id: 25, customer_name: "Completed customer", customer_phone: "9876543210", customer_alternate_phone: null,
    address: "Address", source: null, source_detail: null, referred_by: null, referrer_phone: null,
    channel_partner: null, suryamitra: null, lead_type: "Residential", status: "Completed",
    intake_review_status: "reviewed", created_at: "2026-12-01 10:00:00", assigned_to: "Installer",
  };
  for (const user of [{ id: 22, role: "employee" }, { id: 23, role: "department_manager" }]) {
    const observed = [];
    const { service } = loadServiceWithDb(async (sql, params) => {
      observed.push({ sql, params });
      if (sql.includes("FROM users u") && sql.includes("INNER JOIN employees e ON e.user_id = u.id")) return [{ id: user.id }];
      if (sql.startsWith("SELECT COUNT(*) AS total FROM leads l")) return [{ total: 1 }];
      if (sql.includes("SELECT l.id, l.customer_name") && sql.includes("FROM leads l")) return [completedLead];
      throw new Error(`Unexpected query ${sql}`);
    });
    const result = await service.listMyCreatedLeads(user, {
      page: 2, pageSize: 10, search: "customer", leadType: "Residential", sortBy: "customerName", sortDirection: "asc",
    });
    const eligibility = observed.find(({ sql }) => sql.includes("FROM users u"));
    assert.match(eligibility.sql, /u\.role IN \('employee', 'department_manager'\)/);
    assert.match(eligibility.sql, /u\.status = 'approved'/);
    assert.match(eligibility.sql, /u\.is_active = 1/);
    assert.match(eligibility.sql, /INNER JOIN employees e ON e\.user_id = u\.id/);
    assert.match(eligibility.sql, /LOWER\(TRIM\(d\.name\)\) = 'sales'/);
    const leadQueries = observed.filter(({ sql }) => sql.includes("FROM leads l"));
    assert.equal(leadQueries.length, 2, "the page and count use the same creator-scoped result set");
    for (const { sql, params } of leadQueries) {
      assert.match(sql, /WHERE l\.created_by_user_id = \?/);
      assert.deepEqual(params.slice(0, 3), [user.id, "Residential", "%customer%"]);
      assert.equal(params.includes(1), false, "the query must not substitute another user's ID");
    }
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].status, "Completed", "completed leads remain visible");
    assert.equal(result.total, 1);
    assert.equal(result.count, 1);
    assert.equal(result.page, 2);
    assert.equal(result.pageSize, 10);
    assert.equal(leadQueries.find(({ sql }) => sql.startsWith("SELECT l.id")).params.at(-1), 10);
    assert.equal(leadQueries.find(({ sql }) => sql.startsWith("SELECT l.id")).params.at(-2), 10);
  }
});

test("Created by Me preserves manager denial and rejects non-Sales Employee and Department Manager accounts", async () => {
  for (const user of [{ id: 1, role: "manager" }, { id: 24, role: "employee" }, { id: 25, role: "department_manager" }]) {
    const observed = [];
    const { service } = loadServiceWithDb(async (sql) => {
      observed.push(sql);
      if (sql.includes("FROM users u") && sql.includes("INNER JOIN employees e ON e.user_id = u.id")) return [];
      throw new Error(`Unexpected query ${sql}`);
    });
    await assert.rejects(service.listMyCreatedLeads(user, { page: 1, pageSize: 10 }), { statusCode: 403, code: "FORBIDDEN" });
    assert.equal(observed.some((sql) => sql.includes("FROM leads l")), false, `${user.role} cannot query created leads without access`);
  }
});

test("execution assignment rejects an inactive employee without assigning anyone", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*")) return [{ id: 5, status: "Final", final_confirmed_at: null, assigned_to_user_id: null, current_department_id: 3 }];
    if (sql.includes("SELECT a.*")) return [];
    if (sql.includes("SELECT id FROM lead_activities")) return [];
    if (sql.includes("FROM users u") && sql.includes("WHERE u.id = ?")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(service.assignExecution("5", { employeeId: 88, instruction: "Start installation" }, { id: 1, role: "manager" }, "request_456"), { code: "INVALID_ASSIGNEES" });
  const eligibilityQuery = calls.find(({ sql }) => sql.includes("WHERE u.id = ?")).sql;
  assert.match(eligibilityQuery, /u\.status\s*=\s*'approved'/);
  assert.match(eligibilityQuery, /u\.is_active\s*=\s*1/);
  assert.match(eligibilityQuery, /u\.role='employee'/);
  assert.equal(calls.some(({ sql }) => sql.startsWith("INSERT INTO lead_assignments")), false);
});

test("a second execution assignment is rejected while another employee is active", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 5, status: "Working", version: 3 }];
    if (sql.includes("SELECT a.*") && sql.includes("a.ended_at IS NULL")) return [{ id: 70, assignment_type: "execution", work_status: "assigned", ended_at: null }];
    throw new Error(`Unexpected query ${sql}`);
  });
  await assert.rejects(service.assignExecution("5", { employeeId: 88 }, { id: 1, role: "manager" }, "second_employee_123"), { code: "ACTIVE_EXECUTION_ASSIGNMENT" });
  assert.equal(calls.some(({ sql }) => sql.includes("FROM users u")), false, "the active-work guard rejects before employee selection");
  assert.equal(calls.some(({ sql }) => sql.startsWith("INSERT INTO lead_assignments")), false);
});

test("cancelled leads reject normal edits and submissions", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Cancelled" }];
    throw new Error(`Unexpected query ${sql}`);
  });
  const expected = { statusCode: 409, code: "LEAD_CANCELLED", message: "This lead is cancelled and can no longer be changed." };
  await assert.rejects(service.assignExecution("25", { employeeId: 3 }, { id: 1, role: "manager" }, "cancelled_assign_123"), expected);
  await assert.rejects(service.submitEmployeeUpdate("25", { remark: "Attempt" }, { id: 2, role: "employee" }, 7, "cancelled_submission_123"), expected);
  assert.equal(calls.filter(({ sql }) => sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")).length, 2);
});

test("schedule acknowledgements are event-scoped and idempotent across managers", async () => {
  const events = [
    { id: 50, schedule_id: 44, lead_id: 25, event_type: "outcome", actor_user_id: 2, actor_name: "Employee", action: "visit", new_date: "2026-11-30", new_time: "10:00", created_at: "2026-11-30 04:00:00", manager_acknowledged_at: null, manager_acknowledged_by_user_id: null, manager_acknowledged_by: null, review_close_reason: null },
    { id: 51, schedule_id: 44, lead_id: 25, event_type: "changed", actor_user_id: 2, actor_name: "Employee", action: "call", previous_date: "2026-11-30", new_date: "2026-12-01", created_at: "2026-11-30 04:01:00", manager_acknowledged_at: null, manager_acknowledged_by_user_id: null, manager_acknowledged_by: null, review_close_reason: null },
  ];
  const { service, calls } = loadServiceWithDb(async (sql, params) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Follow-up" }];
    if (sql.includes("SELECT id, schedule_id, manager_acknowledged_at")) return events.filter((event) => event.id === Number(params[0]) && event.lead_id === Number(params[1]));
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [];
    if (sql.includes("SELECT id FROM lead_sales_followup_events WHERE request_key")) return [];
    if (sql.startsWith("UPDATE lead_sales_followup_events SET manager_acknowledged_by_user_id")) {
      const event = events.find((item) => item.id === Number(params[1]));
      event.manager_acknowledged_by_user_id = params[0]; event.manager_acknowledged_at = "2026-11-30 04:02:00"; event.manager_acknowledged_by = "Manager One";
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE notifications SET is_read = 1")) return { affectedRows: 1 };
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ id: 25, status: "Follow-up", created_at: "2026-11-01 00:00:00", lead_date: "2026-11-01", version: 8, schedule_review_count: events.filter((event) => !event.manager_acknowledged_at && !event.review_close_reason).length }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [{ id: 44, lead_id: 25, action: "call", scheduled_date: "2026-11-30", status: "completed", version: 2 }];
    if (sql.includes("FROM lead_sales_followup_events e LEFT JOIN users actor")) return events;
    throw new Error(`Unexpected query ${sql}`);
  });
  const firstReview = await service.acknowledgeSalesFollowupEvent("25", 50, { id: 1, role: "manager" }, "ack_schedule_event_50");
  assert.equal(firstReview.scheduleReviewCount, 1, "reviewing one of two events reduces the count by one");
  assert.equal(firstReview.schedules[0].events.find((event) => event.id === 50).acknowledgedBy, "Manager One");
  assert.equal(firstReview.schedules[0].events.find((event) => event.id === 51).acknowledged, false, "the sibling event remains pending");
  const noticeUpdate = calls.find(({ sql }) => sql.startsWith("UPDATE notifications SET is_read = 1"));
  assert.deepEqual(noticeUpdate.params, [25, "%reviewScheduleId=50&scheduleId=44%"], "only the notification linked to this event and schedule is resolved");
  const secondReview = await service.acknowledgeSalesFollowupEvent("25", 50, { id: 3, role: "manager" }, "ack_schedule_event_50_race");
  assert.equal(secondReview.scheduleReviewCount, 1);
  assert.equal(calls.filter(({ sql }) => sql.startsWith("UPDATE lead_sales_followup_events SET manager_acknowledged_by_user_id")).length, 1, "a second manager receives the existing review state without duplicate history");
});

test("stale schedule acknowledgement after completion returns the system-closed state unchanged", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ id: 25, status: "Completed" }];
    if (sql.includes("SELECT id, schedule_id, manager_acknowledged_at")) return [{ id: 50, schedule_id: 44, manager_acknowledged_at: null, review_close_reason: "lead_completed" }];
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ id: 25, status: "Completed", completed_at: "2026-11-30 04:00:00", created_at: "2026-11-01 00:00:00", lead_date: "2026-11-01", version: 9, schedule_review_count: 0 }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const result = await service.acknowledgeSalesFollowupEvent("25", 50, { id: 1, role: "manager" }, "stale_completed_ack_123");
  assert.equal(result.status, "Completed");
  assert.equal(calls.some(({ sql }) => sql.startsWith("UPDATE lead_sales_followup_events")), false, "completion resolution is not overwritten as manager-reviewed");
});

test("Department Manager update submission is current-assignment scoped and does not update business status", async () => {
  const leadRow = { id: 5, customer_name: "Customer", customer_phone: "9876543210", address: "Address", source: null, referred_by: null, referrer_phone: null, channel_partner: "CP", suryamitra: "SM", initial_department_name: "Sales", current_department_name: "Sales", department_id: 3, current_department_id: 3, lead_date: "2026-01-01", status: "Follow-up", initial_remark: "Initial", latest_remark: "Old", next_follow_up_date: null, created_at: new Date(), created_by_user_id: 1, creator_name: "Manager", assigned_to_user_id: 42, assignee_name: "Employee", assigned_department_id: 3, needs_creator_review: 0, review_kind: null, final_confirmed_at: null, version: 2 };
  const assignment = { id: 7, lead_id: 5, user_id: 42, department_id: 3, assignment_type: "sales", work_status: "assigned", employee_name: "Employee", department_name: "Sales", started_at: new Date(Date.now() - 1000), ended_at: null };
  const calls = [];
  const { service } = loadServiceWithDb(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith("UPDATE lead_assignments SET work_status = 'submitted'")) { assignment.work_status = "submitted"; assignment.latest_update = params[0]; assignment.submitted_at = new Date(); }
    if (sql.startsWith("UPDATE leads SET latest_remark")) { leadRow.latest_remark = params[0]; leadRow.needs_creator_review = 1; leadRow.review_kind = "manager_update"; }
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...leadRow, department_id: 3 }];
    if (sql.includes("SELECT a.*") && sql.includes("WHERE a.id = ? AND a.lead_id = ?")) return [{ ...assignment }];
    if (sql.includes("SELECT id FROM lead_activities")) return [];
    if (sql.includes("FROM users WHERE id = ?")) return [{ role: "manager" }];
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [leadRow];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [assignment];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a INNER JOIN users")) return [{ id: 18, actor_user_id: 42, actor_name: "Employee", event_type: "employee_update_submitted", message: "Called customer", metadata: JSON.stringify({ assignmentId: 7 }), created_at: new Date() }];
    return [];
  });
  const result = await service.submitEmployeeUpdate("5", { remark: "Called customer" }, { id: 42, role: "department_manager" }, "7", "request_789");
  assert.equal(result.status, "Follow-up");
  assert.equal(result.needsCreatorReview, true);
  assert.equal(result.reviewKind, "manager_update");
  assert.equal(Object.hasOwn(result, "creatorId"), false, "employee detail responses omit manager-only creator identity fields");
  assert.equal(result.assignments.length, 1, "employee detail responses include only the current assignment");
  await assert.rejects(service.submitEmployeeUpdate("5", { remark: "Called customer again" }, { id: 42, role: "department_manager" }, "7", "request_duplicate"), { code: "DUPLICATE_SUBMISSION" });
  await assert.rejects(service.submitEmployeeUpdate("5", { remark: "No status edits", status: "Final" }, { id: 42, role: "department_manager" }, "7", "request_790"), { code: "LEAD_INVALID" });
  const update = calls.find(({ sql }) => sql.startsWith("UPDATE leads SET latest_remark"));
  assert.ok(update);
  assert.doesNotMatch(update.sql, /status\s*=/i);
  assert.doesNotMatch(update.sql, /assigned_to_user_id\s*=/i);
  assert.ok(calls.some(({ sql }) => sql.includes("INSERT INTO notifications")));
});

test("employees cannot edit CP/SM through the service", async () => {
  const { service } = loadServiceWithDb(async () => { throw new Error("Employee must be rejected before database access"); });
  await assert.rejects(service.updateBusinessDetails("5", { channelPartner: "Changed" }, { id: 42, role: "employee" }, "request_123"), { code: "FORBIDDEN" });
});

test("saving a daily progress remark adds activity without changing submission or assignment state", async () => {
  const leadRow = { id: 5, customer_name: "Customer", customer_phone: "9876543210", address: "Address", source: null, initial_department_name: "Operations", current_department_name: "Operations", department_id: 4, current_department_id: 4, lead_date: "2026-01-01", status: "Working", initial_remark: "Initial", latest_remark: "Submitted remark", next_follow_up_date: null, created_at: new Date(), created_by_user_id: 1, creator_name: "Manager", needs_creator_review: 0, review_kind: null, version: 2 };
  const assignment = { id: 7, lead_id: 5, user_id: 42, department_id: 4, assignment_type: "execution", work_status: "assigned", employee_name: "Employee", department_name: "Operations", instruction: "Install equipment", latest_update: "Submitted remark", submitted_at: new Date(Date.now() - 1000), started_at: new Date(Date.now() - 86400000), ended_at: null };
  const calls = [];
  const { service } = loadServiceWithDb(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...leadRow }];
    if (sql.includes("SELECT a.*") && sql.includes("WHERE a.id = ? AND a.lead_id = ?")) return [{ ...assignment }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [];
    if (sql.startsWith("INSERT INTO lead_activities")) return { insertId: 19 };
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ ...leadRow }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [{ ...assignment, assigned_by_name: "Manager" }];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [{ id: 19, actor_user_id: 42, actor_name: "Employee", event_type: "employee_progress_remark", message: "Waiting for the survey", metadata: JSON.stringify({ assignmentId: 7 }), created_at: new Date() }];
    if (sql.includes("FROM lead_sales_followups s")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const result = await service.saveEmployeeProgressRemark("5", { remark: " Waiting for the survey " }, { id: 42, role: "employee" }, "7", "progress_remark_123");
  assert.equal(result.status, "Working");
  assert.equal(result.assignments[0].workStatus, "assigned");
  assert.equal(result.assignments[0].latestUpdate, "Submitted remark");
  assert.equal(result.activities[0].type, "employee_progress_remark");
  assert.equal(result.activities[0].text, "Waiting for the survey");
  assert.equal(calls.filter(({ sql }) => sql.startsWith("UPDATE leads") || sql.startsWith("UPDATE lead_assignments")).length, 0);
  assert.equal(calls.filter(({ sql }) => sql.startsWith("INSERT INTO lead_activities")).length, 1);
});

test("a Department Manager in Sales selects a method with the existing assignment history", async () => {
  const leadRow = { id: 5, customer_name: "Customer", customer_phone: "9876543210", address: "Address", source: null, lead_type: "Residential", initial_department_name: "Sales", current_department_name: "Sales", department_id: 3, current_department_id: 3, lead_date: "2026-01-01", status: "Follow-up", initial_remark: "Initial", latest_remark: "Initial", next_follow_up_date: null, created_at: new Date(), created_by_user_id: 1, creator_name: "Manager", needs_creator_review: 0, review_kind: null, version: 2 };
  const assignment = { id: 7, lead_id: 5, user_id: 42, department_id: 3, assignment_type: "sales", work_status: "assigned", employee_name: "Employee", employee_email: "employee@example.test", department_name: "Sales", assigned_by_name: "Manager", started_at: new Date(Date.now() - 86400000), ended_at: null };
  const schedule = { id: 8, lead_id: 5, assignment_id: 7, action: null, scheduled_date: "2099-01-02", scheduled_time: null, note: null, status: "pending", version: 2, created_by_name: "Manager", updated_by_name: "Manager", pending_review_count: 1 };
  const calls = [];
  const { service } = loadServiceWithDb(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...leadRow }];
    if (sql.startsWith("SELECT u.id, u.full_name, e.department_id")) return [{ id: 42, full_name: "Employee", department_id: 3, department_name: "Sales" }];
    if (sql.includes("SELECT a.*") && sql.includes("WHERE a.id = ? AND a.lead_id = ?")) return [{ ...assignment }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key") || sql.includes("SELECT id FROM lead_sales_followup_events WHERE request_key")) return [];
    if (sql.startsWith("SELECT * FROM lead_sales_followups WHERE id = ?")) return [{ ...schedule }];
    if (sql.startsWith("UPDATE lead_sales_followups SET action =")) { schedule.action = params[0]; schedule.version++; return { affectedRows: 1 }; }
    if (sql.includes("INSERT INTO lead_sales_followup_events")) return { insertId: 90 };
    if (sql.startsWith("INSERT INTO lead_activities")) return { insertId: 91 };
    if (sql.startsWith("UPDATE leads SET") && sql.includes("version = version + 1")) return { affectedRows: 1 };
    if (sql.includes("SELECT role FROM users")) return [{ role: "manager" }];
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ ...leadRow }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [{ ...assignment }];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [{ id: 91, actor_user_id: 42, actor_name: "Employee", event_type: "schedule_method_changed", message: "Communication method changed from Not selected to Visit.", metadata: JSON.stringify({ assignmentId: 7, scheduleId: 8, oldValue: null, newValue: "visit" }), created_at: new Date() }];
    if (sql.includes("FROM lead_sales_followups s")) return [{ ...schedule, assigned_user_id: 42, employee_name: "Employee" }];
    if (sql.includes("FROM lead_sales_followup_events e")) return [{ id: 90, schedule_id: 8, actor_user_id: 42, actor_name: "Employee", event_type: "changed", previous_date: "2099-01-02", previous_action: "undecided", new_date: "2099-01-02", action: "visit", created_at: new Date() }];
    if (sql.startsWith("INSERT INTO notifications")) return { insertId: 1 };
    throw new Error(`Unexpected query ${sql}`);
  });
  const result = await service.selectScheduleMethod("5", 8, { action: "visit", expectedVersion: 2 }, { id: 42, role: "department_manager", full_name: "Employee" }, "7", "schedule_method_123");
  assert.equal(result.schedules[0].action, "visit");
  assert.equal(schedule.scheduled_date, "2099-01-02");
  const methodEvent = calls.find(({ sql }) => sql.includes("INSERT INTO lead_sales_followup_events"));
  assert.equal(methodEvent.params[7], "undecided");
  assert.equal(methodEvent.params[10], "visit");
  const activity = calls.find(({ sql }) => sql.startsWith("INSERT INTO lead_activities"));
  assert.equal(activity.params[2], "schedule_method_changed");
  assert.match(activity.params[3], /Not selected to Visit/);
  assert.equal(calls.some(({ sql }) => sql.includes("UPDATE leads SET status")), false);
});

test("Sales schedule completion succeeds with the current version and rejects stale versions", async () => {
  const leadRow = { id: 5, customer_name: "Customer", customer_phone: "9876543210", address: "Address", source: null, lead_type: "Residential", initial_department_name: "Sales", current_department_name: "Sales", department_id: 3, current_department_id: 3, lead_date: "2026-01-01", status: "Follow-up", initial_remark: "Initial", latest_remark: "Initial", next_follow_up_date: null, created_at: new Date(), created_by_user_id: 1, creator_name: "Manager", needs_creator_review: 0, review_kind: null, version: 2 };
  const assignment = { id: 7, lead_id: 5, user_id: 42, department_id: 3, assignment_type: "sales", work_status: "assigned", employee_name: "Employee", employee_email: "employee@example.test", department_name: "Sales", assigned_by_name: "Manager", started_at: new Date(Date.now() - 86400000), ended_at: null };
  const schedule = { id: 8, lead_id: 5, assignment_id: 7, action: "visit", scheduled_date: "2099-01-02", scheduled_time: null, note: null, status: "pending", version: 3, created_by_name: "Manager", updated_by_name: "Manager", pending_review_count: 0 };
  const calls = [];
  const { service } = loadServiceWithDb(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT l.*") && sql.includes("FOR UPDATE")) return [{ ...leadRow }];
    if (sql.startsWith("SELECT u.id, u.full_name, e.department_id")) return [{ id: 42, full_name: "Employee", department_id: 3, department_name: "Sales" }];
    if (sql.includes("SELECT a.*") && sql.includes("WHERE a.id = ? AND a.lead_id = ?")) return [{ ...assignment }];
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key") || sql.includes("SELECT id FROM lead_sales_followup_events WHERE request_key")) return [];
    if (sql.startsWith("SELECT * FROM lead_sales_followups WHERE id = ?")) return [{ ...schedule }];
    if (sql.startsWith("UPDATE lead_sales_followups SET status = 'completed'")) { schedule.status = "completed"; schedule.version++; return { affectedRows: 1 }; }
    if (sql.includes("INSERT INTO lead_sales_followup_events")) return { insertId: 92 };
    if (sql.startsWith("INSERT INTO notifications")) return { insertId: 93 };
    if (sql.startsWith("UPDATE leads SET") && sql.includes("version = version + 1")) return { affectedRows: 1 };
    if (sql.includes("SELECT role FROM users")) return [{ role: "employee" }];
    if (sql.includes("WHERE l.id = ? LIMIT 1")) return [{ ...leadRow }];
    if (sql.includes("FROM lead_assignments a INNER JOIN users")) return [{ ...assignment }];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities a")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [{ ...schedule, assigned_user_id: 42, employee_name: "Employee" }];
    if (sql.includes("FROM lead_sales_followup_events e")) return [{ id: 92, schedule_id: 8, actor_user_id: 42, actor_name: "Employee", event_type: "outcome", new_date: "2099-01-02", action: "visit", outcome: "Customer confirmed", created_at: new Date() }];
    throw new Error(`Unexpected query ${sql}`);
  });

  await assert.rejects(
    service.completeSalesFollowup("5", 8, { outcome: "Customer confirmed", expectedVersion: 2 }, { id: 42, role: "employee", full_name: "Employee" }, "7", "schedule_outcome_stale"),
    { code: "STALE_SCHEDULE" },
  );
  assert.equal(schedule.status, "pending", "stale completion does not change the schedule");
  assert.equal(calls.some(({ sql }) => sql.startsWith("UPDATE lead_sales_followups SET status = 'completed'")), false);

  const result = await service.completeSalesFollowup("5", 8, { outcome: "Customer confirmed", expectedVersion: 3 }, { id: 42, role: "employee", full_name: "Employee" }, "7", "schedule_outcome_current");
  assert.equal(schedule.status, "completed");
  assert.equal(result.schedules[0].status, "completed");
  assert.equal(calls.filter(({ sql }) => sql.startsWith("UPDATE lead_sales_followups SET status = 'completed'")).length, 1);
});

test("employee history is scoped to an owned ended assignment and returns only its remarks and manager feedback", async () => {
  const assignment = { id: 7, lead_id: 5, user_id: 42, assignment_type: "execution", department_name: "Operations", instruction: "Install equipment", started_at: "2026-01-01 09:00:00", ended_at: "2026-01-03 10:00:00", ended_reason: "Reassigned to another employee", work_status: "ended", customer_name: "History customer", lead_date: "2025-12-01", lead_status: "Working" };
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT a.*, l.customer_name")) return [assignment];
    if (sql.includes("FROM lead_assignment_events e")) return [
      { id: 1, assignment_id: 7, actor_user_id: 42, actor_name: "Employee", event_type: "submitted", message: "My original work", created_at: "2026-01-02 09:00:00", metadata: null },
      { id: 2, assignment_id: 7, actor_user_id: 1, actor_name: "Manager", event_type: "reassigned", message: "Reassigned to balance workload", created_at: "2026-01-03 10:00:00", metadata: null },
    ];
    if (sql.includes("FROM lead_activities h")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [];
    if (sql.includes("FROM lead_sales_followup_events e")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const result = await service.getMyAssignmentHistory("5", "7", { id: 42, role: "department_manager" });
  assert.equal(result.assignment.outcome, "Reassigned (not completed)");
  assert.equal(result.overallLeadStatus, "Working");
  assert.equal(result.submittedRemarks[0].text, "My original work");
  assert.equal(result.managerFeedback[0].text, "Reassigned to balance workload");
  const ownedQuery = calls.find(({ sql }) => sql.includes("SELECT a.*, l.customer_name"));
  assert.deepEqual(ownedQuery.params, [42, 7, 5]);
});

test("another employee and manager cannot read an employee's assignment history", async () => {
  const { service } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT a.*, l.customer_name")) return [];
    throw new Error("No unrelated history query should be made");
  });
  await assert.rejects(service.getMyAssignmentHistory("5", "7", { id: 99, role: "employee" }), { code: "NOT_FOUND" });
  await assert.rejects(service.getMyAssignmentHistory("5", "7", { id: 1, role: "manager" }), { code: "FORBIDDEN" });
});

test("employee current lead rows retain assignment ownership and only linked activity", async () => {
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT a.id AS assignment_id")) return [{
      assignment_id: 41, lead_id: 5, user_id: 42, assignment_type: "sales", work_status: "submitted",
      instruction: "Call on Monday", latest_update: "Employee update", submitted_at: "2026-03-02 10:00:00",
      reviewed_at: "2026-03-03 10:00:00", review_instruction: "Manager feedback",
      started_at: "2026-03-01 09:00:00", ended_at: null, ended_reason: null,
      customer_name: "Customer A", customer_phone: "9876543210", customer_alternate_phone: "9876543211",
      address: "Address A", referred_by: "Referrer", referrer_phone: "9876543212",
      channel_partner: "Partner", suryamitra: "Suryamitra", lead_type: "Residential",
      lead_date: "2026-03-01", created_at: "2026-03-01 08:00:00", completed_at: null,
      status: "Follow-up", creator_name: "Manager One", employee_name: "Sunny",
    }];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities h")) return [{
      id: 90, matched_assignment_id: 41, actor_user_id: 1, actor_name: "Manager One",
      event_type: "manager_update_returned", message: "Manager feedback",
      metadata: JSON.stringify({ assignmentId: 41 }), created_at: "2026-03-03 10:00:00",
    }];
    throw new Error(`Unexpected query ${sql}`);
  });
  const response = await service.listMyLeads(
    { id: 42, role: "department_manager" },
    { page: 1, pageSize: 10, sortBy: "customerName", sortDirection: "asc" }
  );
  assert.equal(response.total, 1);
  assert.equal(response.rows[0].assignmentId, 41);
  assert.equal(response.rows[0].assignedTo, "Sunny");
  assert.equal(response.rows[0].createdBy, "Manager One");
  assert.equal(response.rows[0].latestRemark, "Manager feedback");
  assert.equal(response.rows[0].dueDate, null);
  assert.equal(response.rows[0].phone, "9876543210");
  assert.equal(response.rows[0].referrerPhone, "9876543212");
  const assignmentQuery = calls.find(({ sql }) => sql.includes("SELECT a.id AS assignment_id"));
  assert.match(assignmentQuery.sql, /a\.user_id = \?/);
  assert.equal(assignmentQuery.params[0], 42);
  const activityQuery = calls.find(({ sql }) => sql.includes("FROM lead_activities h"));
  assert.deepEqual(activityQuery.params, [42, 41, 5], "activity retrieval is constrained to the employee's assignment and lead");
});

test("employee lead sorting is applied before server pagination", async () => {
  const assignments = Array.from({ length: 12 }, (_, index) => {
    const number = 12 - index;
    return {
      assignment_id: number + 100, lead_id: number, user_id: 42, assignment_type: "sales",
      work_status: "assigned", instruction: null, started_at: "2026-01-01 09:00:00",
      customer_name: `Customer ${number}`, customer_phone: "9876543210", customer_alternate_phone: null,
      address: "Address", lead_type: "Commercial", lead_date: "2026-01-01",
      created_at: "2026-01-01 08:00:00", status: "Follow-up", employee_name: "Employee",
    };
  });
  const { service } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT a.id AS assignment_id")) return assignments;
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities h")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const response = await service.listMyLeads({ id: 42, role: "employee" }, {
    page: 2, pageSize: 10, sortBy: "customerName", sortDirection: "asc",
  });
  assert.equal(response.total, 12);
  assert.deepEqual(response.rows.map((row) => row.customerName), ["Customer 11", "Customer 12"]);
});

test("employee history list presents each owned assignment with its own owner and due-date fallback", async () => {
  const assignment = {
    id: 7, lead_id: 5, user_id: 42, assignment_type: "execution", work_status: "ended",
    instruction: "Install equipment", started_at: "2026-01-01 09:00:00", ended_at: "2026-01-03 10:00:00",
    ended_reason: "Finished", customer_name: "History customer", customer_phone: "9876543210",
    customer_alternate_phone: null, address: "History address", referred_by: "Referrer",
    referrer_phone: "9876543212", channel_partner: "Partner", suryamitra: null,
    lead_type: "Commercial", lead_date: "2025-12-01", lead_status: "Working",
    lead_created_at: "2025-12-01 09:00:00", lead_completed_at: null, creator_name: "Manager",
    employee_name: "Historical owner", assigned_by_user_id: 1, assigned_by_name: "Manager",
  };
  const secondPeriod = {
    ...assignment,
    id: 8,
    instruction: "Second period",
    started_at: "2026-02-01 09:00:00",
    ended_at: "2026-02-03 10:00:00",
  };
  const { service, calls } = loadServiceWithDb(async (sql) => {
    if (sql.includes("SELECT a.*, l.customer_name")) return [assignment, secondPeriod];
    if (sql.includes("FROM lead_assignment_events e")) return [];
    if (sql.includes("FROM lead_activities h")) return [];
    if (sql.includes("FROM lead_sales_followups s")) return [];
    throw new Error(`Unexpected query ${sql}`);
  });
  const response = await service.listMyAssignmentHistory({ id: 42, role: "employee" }, {
    page: 1, pageSize: 10, sortBy: "customerName", sortDirection: "asc",
  });
  assert.equal(response.rows.length, 2);
  assert.equal(response.rows[0].leadId, 5);
  assert.deepEqual(response.rows.map((row) => row.assignmentId), [7, 8], "repeat assignments on one lead remain distinct");
  assert.equal(response.rows[0].assignedTo, "Historical owner");
  assert.equal(response.rows[0].createdBy, "Manager");
  assert.equal(response.rows[0].dueDate, null);
  assert.equal(response.rows[0].historical, true);
  const historyQuery = calls.find(({ sql }) => sql.includes("SELECT a.*, l.customer_name"));
  assert.deepEqual(historyQuery.params, [42]);
});
