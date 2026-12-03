const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const crypto = require("node:crypto");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

test("local scheduling creation, rollback, transfer, review, ownership, and legacy preservation", { skip: process.env.LEADS_SCHEDULING_DB_INTEGRATION !== "1" }, async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST));
  assert.equal(process.env.DB_NAME, "employee_management");
  const db = require("../src/config/db");
  const service = require("../src/services/leadService");
  const policy = require("../src/services/leadPolicy");
  const ids = [];
  const marker = `SCHEDULE-TEST-${crypto.randomUUID()}`;
  const key = () => crypto.randomUUID();
  const pool = db.promise();
  let restoreConnection;
  try {
    const [[identity]] = await pool.query("SELECT @@hostname AS hostname");
    assert.match(identity.hostname, /^DESKTOP-/i);
    const [[manager]] = await pool.query("SELECT id, role, full_name FROM users WHERE role = 'manager' AND is_active = 1 AND status = 'approved' ORDER BY id LIMIT 1");
    const [[sales]] = await pool.query("SELECT u.id, u.role, u.full_name FROM users u JOIN employees e ON e.user_id = u.id JOIN departments d ON d.id = e.department_id WHERE u.role = 'employee' AND u.is_active = 1 AND u.status = 'approved' AND LOWER(TRIM(d.name)) = 'sales' ORDER BY u.id LIMIT 1");
    assert.ok(manager && sales);
    const tomorrow = new Date(`${policy.todayInKolkata()}T00:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const date = tomorrow.toISOString().slice(0, 10);
    const input = { customerName: marker, phone: "9876543210", address: "Temporary integration fixture", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Do not rewrite Follow-up in user text." };
    const create = async (extra = {}, requestKey = key()) => { const lead = await service.createLead({ ...input, ...extra }, manager, requestKey); ids.push(Number(lead.id)); return lead; };
    const plain = await create();
    assert.equal(plain.schedules.length, 0);
    assert.equal(plain.nextFollowUp, null);
    const requestKey = key();
    const unassigned = await create({ firstContact: { action: "visit", date, note: "Meet customer" } }, requestKey);
    assert.equal(unassigned.status, "Pending");
    assert.equal(unassigned.assignments.length, 0);
    assert.equal(unassigned.schedules.length, 1);
    assert.equal(unassigned.schedules[0].assignmentId, null);
    assert.equal(unassigned.schedules[0].employeeName, manager.full_name);
    await assert.rejects(service.createLead({ ...input, firstContact: { action: "visit", date } }, manager, requestKey), { code: "DUPLICATE_REQUEST" });
    const assigned = await create({ assignedToId: sales.id, firstContact: { action: "call", date } });
    assert.equal(assigned.status, "Follow-up");
    assert.equal(assigned.schedules[0].assignmentId, assigned.currentAssignmentId);
    assert.equal(assigned.nextFollowUp, date);
    const listed = await service.listLeads({ search: marker, page: 1, pageSize: 10 }, manager.id);
    assert.equal(listed.leads.find((l) => l.id === assigned.id).nextFollowUp, date);
    const scheduleId = unassigned.schedules[0].id;
    const transferred = await service.assignSalesLead(unassigned.id, { assigneeId: sales.id, scheduleDisposition: "transfer" }, manager, key());
    assert.equal(transferred.schedules.length, 1);
    assert.equal(transferred.schedules[0].id, scheduleId);
    assert.equal(transferred.schedules[0].assignmentId, transferred.currentAssignmentId);
    const schedule = transferred.schedules[0];
    const employeeChanged = await service.scheduleLeadFollowup(transferred.id, { action: "visit", date, time: "14:30", note: "Employee changed", reason: "Confirmed time", expectedVersion: schedule.version }, sales, transferred.currentAssignmentId, key(), schedule.id);
    assert.equal(employeeChanged.lead.scheduleReviewCount, 1);
    assert.equal(employeeChanged.lead.needsAssignmentReviewCount, 0);
    assert.equal(employeeChanged.lead.leadDate, input.leadDate);
    const event = employeeChanged.lead.schedules[0].events.find((e) => !e.acknowledged);
    assert.ok(event);
    await service.acknowledgeSalesFollowupEvent(transferred.id, event.id, manager, key());
    const current = employeeChanged.lead.schedules[0];
    await assert.rejects(service.scheduleLeadFollowup(transferred.id, { action: "visit", date, time: "15:00", reason: "Stale", expectedVersion: schedule.version }, manager, null, key(), schedule.id), { code: "STALE_SCHEDULE" });
    await assert.rejects(service.scheduleLeadFollowup(transferred.id, { action: "visit", date, expectedVersion: current.version }, { ...sales, id: manager.id }, transferred.currentAssignmentId, key(), schedule.id), { code: "STALE_ASSIGNMENT" });
    const changed = await service.scheduleLeadFollowup(transferred.id, { action: "visit", date, time: "15:30", reason: "Manager confirmation", expectedVersion: current.version }, manager, null, key(), schedule.id);
    assert.equal(changed.lead.schedules[0].time, "15:30");
    const [[notices]] = await pool.query("SELECT COUNT(*) AS count FROM notifications WHERE reference_id = ? AND type IN ('lead_schedule_changed','lead_schedule_review')", [unassigned.id]);
    assert.ok(Number(notices.count) >= 3);
    for (const bucket of ["tomorrow", "upcoming", "all"]) {
      const result = await service.listSalesSchedules({ bucket, search: marker }, manager);
      assert.ok(result.schedules.some((s) => s.id === scheduleId), `${bucket} includes tomorrow's appointment`);
    }
    // Set a legacy value only on our own fixture to prove it never wins over schedules.
    await pool.query("UPDATE leads SET next_follow_up_date = '2020-01-01' WHERE id = ? AND customer_name = ?", [assigned.id, marker]);
    assert.equal((await service.getLead(assigned.id, manager)).nextFollowUp, date);
    const afterRemark = await service.getLead(assigned.id, manager);
    assert.equal(afterRemark.schedules[0].id, assigned.schedules[0].id);
    assert.equal(afterRemark.nextFollowUp, date);
    await service.completeSalesFollowup(assigned.id, assigned.schedules[0].id, { outcome: "Contact completed", expectedVersion: assigned.schedules[0].version }, sales, assigned.currentAssignmentId, key());
    const historical = await service.getLead(assigned.id, manager);
    assert.equal(historical.nextFollowUp, null);
    assert.equal(historical.schedules.length, 1);
    assert.equal(historical.schedules[0].status, "completed");
    assert.equal((await service.getLead(assigned.id, manager)).schedules.length, 1);
    // Inject a storage failure after actual lead/assignment writes, then prove DB rollback.
    const originalGetConnection = db.promise;
    let failNext = true;
    db.promise = function () { const promisePool = originalGetConnection.call(db); const getConnection = promisePool.getConnection.bind(promisePool); promisePool.getConnection = async () => { const connection = await getConnection(); const query = connection.query.bind(connection); connection.query = async (sql, params) => { if (failNext && sql.startsWith("INSERT INTO lead_sales_followups")) { failNext = false; throw new Error("Injected schedule storage failure"); } return query(sql, params); }; return connection; }; return promisePool; };
    restoreConnection = () => { db.promise = originalGetConnection; };
    const failedKey = key();
    await assert.rejects(service.createLead({ ...input, assignedToId: sales.id, firstContact: { action: "call", date } }, manager, failedKey), /Injected schedule storage failure/);
    restoreConnection(); restoreConnection = null;
    const [[failed]] = await pool.query("SELECT COUNT(*) AS count FROM leads WHERE create_request_key = ?", [failedKey]);
    assert.equal(Number(failed.count), 0);
    const [[duplicates]] = await pool.query("SELECT COUNT(*) AS count FROM lead_sales_followups WHERE lead_id = ?", [unassigned.id]);
    assert.equal(Number(duplicates.count), 1);
  } finally {
    restoreConnection?.();
    const [[manager]] = await pool.query("SELECT id, role FROM users WHERE role = 'manager' AND is_active = 1 ORDER BY id LIMIT 1");
    const [fixtures] = await pool.query("SELECT id FROM leads WHERE customer_name = ?", [marker]);
    for (const row of fixtures) {
      assert.ok(ids.includes(Number(row.id)), "cleanup is limited to successfully created fixtures");
      await service.deleteLead(row.id, manager);
    }
    await pool.end();
  }
});
