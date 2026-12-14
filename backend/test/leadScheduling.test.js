const assert = require("node:assert/strict");
const test = require("node:test");
const policy = require("../src/services/leadPolicy");
const { leadStatusLabel, contactActionLabel } = require("../src/services/leadPresentation");
const dbPath = require.resolve("../src/config/db");
const servicePath = require.resolve("../src/services/leadService");
const manager = { id: 1, role: "manager", full_name: "Manager" };
const input = { customerName: "Customer", phone: "9876543210", address: "Address", leadType: "Residential", initialRemark: "Keep Follow-up in this user text." };

function fixture({ assigned = false, failSchedule = false, duplicate = false, duplicateRows = null, legacy = null, pending = [], sourceMember = null, guardInstalled = 4, guardObjectsReady = true, mutexPresent = true, salesEligible = false, intakeStatus = "not_required" } = {}) {
  const calls = [];
  let committed = false; let rolledBack = false;
  const row = { id: 25, status: assigned ? "Follow-up" : "Pending", intake_review_status: intakeStatus, lead_date: input.leadDate, created_by_user_id: 1, creator_name: "Manager", next_follow_up_date: legacy, effective_next_follow_up_date: null, assigned_to_user_id: assigned ? 2 : null };
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes("SELECT TABLE_NAME FROM information_schema.TABLES")) return [[{ TABLE_NAME: "leads" }, { TABLE_NAME: "lead_mobile_mutex" }]]; if (sql.includes("SELECT id, customer_name, status, customer_phone, customer_alternate_phone FROM leads")) return [duplicateRows || []]; if (sql.includes("information_schema.TRIGGERS")) return [[{ installed: guardInstalled, leads_ready: 1, mutex_ready: 1, mutex_columns: 2, registry_ready: guardObjectsReady ? 1 : 0, registry_columns: 2, normalizer_ready: 1 }]];
    if (sql.includes("FROM lead_mobile_mutex")) return [mutexPresent ? [{ id: 1 }] : []];
    if (sql.startsWith("UPDATE leads SET intake_review_status = 'reviewed'")) { row.intake_review_status = "reviewed"; return [{ affectedRows: 1 }]; }
    if (sql.includes("WHERE u.id = ? AND u.role IN ('employee', 'department_manager')")) {
      const targetId = Number(params?.[0]);
      if (targetId === 4 || targetId === 5) return [salesEligible ? [{ id: targetId, full_name: "Sales user", department_id: 3 }] : []];
      return [[{ id: targetId, full_name: "Sales", department_id: 3 }]];
    }
    if (sql.includes("FROM leads WHERE created_by_user_id")) return [duplicate ? [{ id: 25 }] : []];
    if (sql.includes("SELECT id, name FROM departments")) return [[{ id: 3, name: "Sales" }]];
    if (sql.includes("SELECT u.id FROM users u WHERE u.id = ?")) return [sourceMember ? [{ id: sourceMember.id }] : []];
    if (sql.includes("SELECT l.*")) return [[row]];
    if (sql.startsWith("SELECT role FROM users")) return [[{ role: "employee" }]];
    if (sql.includes("FROM lead_sales_followups WHERE lead_id") && sql.includes("FOR UPDATE")) return [pending];
    if (sql.startsWith("INSERT INTO lead_sales_followups")) {
      if (failSchedule) throw new Error("Schedule storage failed");
      return [{ insertId: 8 }];
    }
    if (sql.startsWith("INSERT INTO leads")) return [{ insertId: 25 }];
    if (sql.includes("INSERT INTO lead_assignments")) return [{ insertId: 7 }];
    if (/^\s*SELECT/.test(sql)) return [[]];
    return [{ affectedRows: 1, insertId: 10 }];
  };
  const connection = { query, beginTransaction: async () => {}, commit: async () => { committed = true; }, rollback: async () => { rolledBack = true; }, release() {} };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { promise: () => ({ getConnection: async () => connection, query }) } };
  delete require.cache[servicePath];
  return { service: require(servicePath), calls, row, committed: () => committed, rolledBack: () => rolledBack };
}

test("unassigned creation without first contact uses backend date and inserts no appointment", async () => {
  const f = fixture();
  const lead = await f.service.createLead(input, manager, "create_none_123");
  assert.equal(lead.status, "Pending");
  assert.equal(f.calls.some((c) => c.sql.startsWith("INSERT INTO lead_sales_followups")), false);
  const insert = f.calls.find((c) => c.sql.startsWith("INSERT INTO leads"));
  assert.equal(insert.params[18], null);
  assert.match(insert.params[24], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(insert.params[25], insert.params[24], "creation and update timestamps share the same Kolkata wall clock");
  const createdActivity = f.calls.find((call) => call.sql.startsWith("INSERT INTO lead_activities"));
  assert.match(createdActivity.sql, /created_at\)/);
  assert.match(createdActivity.sql, /DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  const createdAt = new Date(`${insert.params[24].replace(" ", "T")}Z`);
  assert.equal(insert.params[15], policy.todayInKolkata(createdAt));
  assert.equal(f.committed(), true);
});

test("creation rejects a forged assignment and always leaves new leads unassigned", async () => {
  const f = fixture();
  for (const field of ["assignedToId", "createdByUserId", "intakeReviewStatus", "intakeReviewedByUserId", "status"]) {
    await assert.rejects(f.service.createLead({ ...input, [field]: field === "status" ? "Working" : 2 }, manager, "create_assigned_123"), { code: "LEAD_INVALID" });
  }
  const lead = await f.service.createLead(input, manager, "create_unassigned_123");
  assert.equal(lead.status, "Pending");
  assert.equal(f.calls.some((c) => c.sql.includes("INSERT INTO lead_assignments")), false);
  assert.equal(f.committed(), true);
});

test("active approved Sales employees and Department Managers create pending unassigned intake while non-Sales accounts fail", async () => {
  const f = fixture({ salesEligible: true });
  await f.service.createLead(input, { id: 4, role: "employee" }, "sales_create_123");
  const insert = f.calls.find((call) => call.sql.startsWith("INSERT INTO leads"));
  assert.equal(insert.params[20], 4, "creator attribution comes from the session");
  assert.equal(insert.params[21], null, "employee creation cannot assign a lead");
  assert.equal(insert.params.at(-1), "pending");
  assert.ok(f.calls.some((call) => call.sql.includes("LOWER(TRIM(d.name)) = 'sales'") && call.sql.includes("u.is_active = 1")));

  const departmentManager = fixture({ salesEligible: true });
  const departmentManagerLead = await departmentManager.service.createLead(input, { id: 5, role: "department_manager" }, "sales_dm_create_123");
  const departmentManagerInsert = departmentManager.calls.find((call) => call.sql.startsWith("INSERT INTO leads"));
  assert.equal(departmentManagerInsert.params[20], 5, "creator attribution remains the Department Manager's session ID");
  assert.equal(departmentManagerInsert.params[21], null, "Department Manager creation cannot assign a lead");
  assert.equal(departmentManagerInsert.params.at(-1), "pending", "Sales Department Manager leads enter intake review");
  assert.equal(departmentManagerLead.status, "Pending");
  assert.equal(departmentManager.calls.some((call) => call.sql.includes("INSERT INTO lead_assignments")), false);
  assert.equal(departmentManager.committed(), true);

  const denied = fixture();
  await assert.rejects(denied.service.createLead(input, { id: 4, role: "employee" }, "non_sales_123"), { code: "FORBIDDEN" });
  await assert.rejects(denied.service.createLead(input, { id: 4, role: "department_manager" }, "non_sales_dm_123"), { code: "FORBIDDEN" });
});

test("duplicate matching checks both submitted numbers against both stored fields and returns deduplicated summaries", async () => {
  const duplicateRows = [
    { id: 7, customer_name: "First", status: "Working", customer_phone: "+91 9876543210", customer_alternate_phone: "9123456789" },
    { id: 8, customer_name: "Second", status: "Completed", customer_phone: "9123456789", customer_alternate_phone: null },
  ];
  const f = fixture({ duplicateRows });
  await assert.rejects(f.service.createLead({ ...input, alternatePhone: "9123456789" }, manager, "duplicate_match_123"), (error) => {
    assert.equal(error.code, "CUSTOMER_MOBILE_DUPLICATE");
    assert.equal(error.matches.length, 2);
    assert.deepEqual(error.matches[0].matchedNumbers.map((item) => item.field), ["phone", "alternatePhone"]);
    assert.equal(error.matches[1].status, "Completed");
    return true;
  });
  const sales = fixture({ duplicateRows, salesEligible: true });
  await assert.rejects(sales.service.createLead({ ...input, alternatePhone: "9123456789" }, { id: 4, role: "employee" }, "duplicate_sales_123"), (error) => {
    assert.deepEqual(Object.keys(error.matches[0]).sort(), ["customerName", "leadId", "leadReference", "matchedNumbers", "status"]);
    return true;
  });
});

test("marking intake reviewed leaves a lead unassigned and writes the intake audit event", async () => {
  const f = fixture({ intakeStatus: "pending" });
  await f.service.markIntakeReviewed(25, manager, "mark_reviewed_123");
  const update = f.calls.find((call) => call.sql.startsWith("UPDATE leads SET intake_review_status"));
  assert.ok(update, JSON.stringify(f.calls.map((call) => call.sql)));
  assert.match(update.sql, /DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  assert.deepEqual(update.params, [1, 25]);
  const event = f.calls.find((call) => call.params[2] === "intake_reviewed");
  assert.equal(event.params[1], 1);
  assert.equal(f.calls.some((call) => call.sql.startsWith("INSERT INTO lead_assignments")), false);
  await f.service.markIntakeReviewed(25, { id: 2, role: "manager" }, "mark_reviewed_again_123");
  assert.equal(f.calls.filter((call) => call.params[2] === "intake_reviewed").length, 1, "repeated concurrent-style decisions do not append another review event");
  assert.equal(f.committed(), true);
});

test("Team Member source attribution does not assign the lead or alter its status", async () => {
  const f = fixture({ sourceMember: { id: 99 } });
  const lead = await f.service.createLead({ ...input, source: "Team Member", sourceTeamMemberId: 99 }, manager, "create_team_source_123");
  const leadInsert = f.calls.find((call) => call.sql.startsWith("INSERT INTO leads"));
  assert.equal(leadInsert.params[4], "Team Member");
  assert.equal(leadInsert.params[6], 99, "source keeps the selected team member user ID");
  assert.equal(leadInsert.params[19], "Pending", "source attribution does not change lead status");
  assert.equal(f.calls.some((call) => call.sql.includes("INSERT INTO lead_assignments")), false, "source attribution does not create an assignment");
  assert.equal(lead.status, "Pending");
});

test("manager creates a date-only contact schedule without assigning the new lead", async () => {
  const f = fixture();
  const lead = await f.service.createLead({ ...input, firstContact: { date: "2099-01-02", note: "Initial contact" } }, manager, "create_contact_123");
  const schedule = f.calls.find((c) => c.sql.startsWith("INSERT INTO lead_sales_followups"));
  assert.deepEqual(schedule.params, [25, null, null, "2099-01-02", null, "Initial contact", 1, 1]);
  assert.equal(lead.status, "Pending", "scheduling does not create another lifecycle stage");
  assert.equal(f.calls.filter((c) => c.sql.includes("INSERT INTO lead_assignments")).length, 0);
  const event = f.calls.find((c) => c.sql.includes("INSERT INTO lead_sales_followup_events"));
  assert.match(event.sql, /created_at\)/);
  assert.match(event.sql, /DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  assert.equal(event.params[1], 25);
  assert.equal(event.params[14], 1, "manager schedule events are acknowledged without work-review changes");
  assert.equal(f.calls.filter((c) => c.sql.includes("INSERT INTO notifications")).length, 0);
  assert.equal(f.committed(), true);
});

test("a failed initial schedule rolls back the lead and optional assignment", async () => {
  const f = fixture({ failSchedule: true });
  await assert.rejects(f.service.createLead({ ...input, firstContact: { date: "2099-01-02" } }, manager, "create_fail_123"), /Schedule storage failed/);
  assert.equal(f.rolledBack(), true);
  assert.equal(f.committed(), false);
});

test("repeating a creation key returns the persisted lead without writing again", async () => {
  const f = fixture({ duplicate: true });
  const lead = await f.service.createLead({ ...input, firstContact: { date: "2099-01-02" } }, manager, "create_duplicate_123");
  assert.equal(lead.id, "25");
  assert.equal(f.calls.some((c) => c.sql.includes("INSERT INTO")), false);
});

test("initial contact validation uses Kolkata rules and rejects manager-selected methods", async () => {
  const f = fixture();
  for (const firstContact of [{ action: "follow-up", date: "2099-01-02" }, { action: "call", date: "2099-01-02" }, { date: "2020-01-01" }, { date: "2099-02-30" }, { date: "2099-01-02", time: "25:01" }]) {
    await assert.rejects(f.service.createLead({ ...input, firstContact }, manager, "invalid_contact_123"), { code: "LEAD_INVALID" });
  }
  assert.equal(f.calls.length, 0);
  assert.throws(() => policy.validateCreateLead({ ...input, nextFollowUp: "2099-01-02" }), { code: "LEGACY_SCHEDULING_DISABLED" });
  assert.equal(policy.validateCreateLead({ ...input, nextFollowUp: null }).firstContact, null);
});

test("a later Sales assignment transfers the same pending schedule rather than inserting one", async () => {
  const f = fixture({ intakeStatus: "pending", pending: [{ id: 8, assignment_id: null, action: "visit", scheduled_date: "2099-01-02", scheduled_time: null, note: "Keep me" }] });
  await f.service.assignSalesLead(25, { assigneeId: 2, scheduleDisposition: "transfer" }, manager, "transfer_schedule_123");
  assert.deepEqual(f.calls.find((c) => c.sql.startsWith("UPDATE lead_sales_followups SET assignment_id")).params, [7, 1, 8]);
  assert.equal(f.calls.some((c) => c.sql.startsWith("INSERT INTO lead_sales_followups")), false);
  assert.equal(f.calls.some((c) => c.sql.includes("INSERT INTO lead_sales_followup_events")), true);
  assert.equal(f.calls.some((c) => c.sql.includes("INSERT INTO notifications")), true);
  const intakeAssignment = f.calls.find((c) => c.sql.includes("intake_reviewed_by_user_id"));
  assert.ok(intakeAssignment, "the assignment transaction marks pending intake reviewed");
  assert.ok(f.calls.some((c) => c.params[2] === "intake_reviewed"), "the assignment transaction appends a review audit event");
});

test("Tomorrow has its own bucket and is included in Upcoming; All schedules is pending-only", async () => {
  const tomorrow = fixture();
  await tomorrow.service.listSalesSchedules({ bucket: "tomorrow" }, manager);
  assert.match(tomorrow.calls[0].sql, /s\.scheduled_date = \?/);
  assert.match(tomorrow.calls[0].params[0], /^\d{4}-\d{2}-\d{2}$/);
  const f = fixture();
  await f.service.listSalesSchedules({ bucket: "upcoming" }, manager);
  assert.match(f.calls[0].sql, /s.scheduled_date >= \?/);
  assert.match(f.calls[0].sql, /s.status = 'pending'/);
  assert.doesNotMatch(f.calls[0].sql, /next_follow_up_date/);
  const all = fixture();
  await all.service.listSalesSchedules({ bucket: "all" }, manager);
  assert.doesNotMatch(all.calls[0].sql, /s.scheduled_date [<>=]/);
  assert.match(all.calls[0].sql, /l.status IN \('Pending','Follow-up'\)/);
});

test("legacy dates and completed/cancelled history are never used as a scheduling source", async () => {
  const f = fixture({ legacy: "2020-01-01" });
  const lead = await f.service.getLead(25, manager);
  assert.equal(lead.nextFollowUp, null);
  const sql = f.calls.find((c) => c.sql.includes("effective_next_follow_up_date")).sql;
  assert.match(sql, /MIN\(active_schedule.scheduled_date\)/);
  assert.match(sql, /active_schedule.status = 'pending'/);
  assert.doesNotMatch(sql, /ELSE l.next_follow_up_date/);
  assert.equal(f.calls.some((c) => c.sql.startsWith("INSERT")), false);
});

test("status and legacy action labels change presentation without changing contracts or arbitrary text", () => {
  assert.equal(leadStatusLabel("Follow-up"), "In Sales");
  assert.equal(contactActionLabel("follow-up"), "Customer contact");
  assert.equal(leadStatusLabel("Follow-up with customer"), "Follow-up with customer");
  assert.deepEqual(policy.LEAD_VIEWS.map(leadStatusLabel), ["All", "New Leads to Review", "Unassigned", "In Sales", "On Hold", "Final", "Working", "Completed", "Cancelled"]);
  assert.equal(policy.LEAD_STATUSES.includes("Follow-up"), true);
});


test("creation fails closed when the mobile mutex row is missing", async () => {
 for (const options of [{ mutexPresent: false }]) {
  const f = fixture(options);
  await assert.rejects(f.service.createLead(input, manager, "guard_missing_123"), { code: "CUSTOMER_MOBILE_MUTEX_REQUIRED" });
  assert.equal(f.calls.some(call => /INSERT INTO leads/.test(call.sql)), false);
  assert.equal(f.rolledBack(), true);
 }
});
test("creation locks the mobile mutex before idempotency index and lead writes", async () => {
 const f = fixture(); await f.service.createLead(input, manager, "lock_order_123");
 const mutex = f.calls.findIndex(call => call.sql.includes("FROM lead_mobile_mutex"));
 const idempotency = f.calls.findIndex(call => call.sql.includes("FROM leads WHERE created_by_user_id"));
 const insert = f.calls.findIndex(call => call.sql.startsWith("INSERT INTO leads"));
 assert.ok(mutex >= 0 && mutex < idempotency && idempotency < insert);
});
