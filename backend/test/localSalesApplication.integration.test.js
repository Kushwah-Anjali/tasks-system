const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

// Deliberately calls the already-running application, never app.listen(0).
test("running local application: creation, mobile guard and sequential Sales workflow", {
  skip: process.env.LOCAL_APPLICATION_TEST !== "1",
}, async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(String(process.env.DB_HOST).toLowerCase()));
  assert.equal(process.env.DB_NAME, "employee_management");
  const pool = require("../src/config/db").promise();
  const marker = `LOCAL-APPLICATION-TEST-${crypto.randomUUID()}`;
  const sessions = [];
  const checks = [];
  let managerId;
  async function session(userId) {
    const token = crypto.randomBytes(32).toString("hex");
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    await pool.query("INSERT INTO sessions(user_id,session_token,expires_at) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 15 MINUTE))", [userId, hash]);
    sessions.push(hash); return token;
  }
  async function api(token, route, body, expected = 200, assignmentId) {
    const response = await fetch(`http://localhost:5000/api/leads${route}`, {
      method: body ? "POST" : "GET",
      headers: { Cookie: `session=${token}`, Origin: "http://localhost:5173", "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), ...(assignmentId ? { "X-Lead-Assignment-Id": String(assignmentId) } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${route}: ${response.status} ${data.code || ""} ${data.message || ""}`);
    return data;
  }
  try {
    const [[identity]] = await pool.query("SELECT DATABASE() db, @@hostname serverHost");
    assert.equal(identity.db, "employee_management");
    assert.equal(identity.serverHost.toLowerCase(), require("node:os").hostname().toLowerCase());
    const [[manager]] = await pool.query("SELECT id FROM users WHERE role='manager' AND status='approved' AND is_active=1 ORDER BY id LIMIT 1");
    assert.ok(manager); managerId = manager.id;
    const managerToken = await session(manager.id);
    const { employees } = await api(managerToken, "/sales-assignees");
    assert.ok(employees.length >= 2, "two active Sales employees are needed for sequential/concurrent tests");
    const employeeTokens = new Map();
    for (const employee of employees) employeeTokens.set(Number(employee.id), await session(employee.id));
    const reserved = new Set();
    async function phone() {
      for (;;) {
        const value = "9" + String(crypto.randomInt(1e9)).padStart(9, "0");
        if (reserved.has(value)) continue;
        const [existing] = await pool.query("SELECT lead_id FROM lead_customer_mobiles WHERE mobile=?", [value]);
        if (!existing.length) { reserved.add(value); return value; }
      }
    }
    const input = (primary, alternate = "") => ({ customerName: marker, phone: primary, alternatePhone: alternate, address: "Isolated running-application test", leadType: "Residential", initialRemark: marker });
    const create = async () => api(managerToken, "", input(await phone()), 201);
    const primary = await phone(), alternate = await phone();
    await api(managerToken, "", input(primary, alternate), 201);
    for (const [p, a, field] of [[primary, "", "phone"], [alternate, "", "phone"], [await phone(), primary, "alternatePhone"], [await phone(), alternate, "alternatePhone"], [`+91 ${primary}`, "", "phone"]]) {
      const error = await api(managerToken, "", input(p, a), 409);
      assert.equal(error.code, "CUSTOMER_MOBILE_DUPLICATE"); assert.equal(error.field, field);
    }
    checks.push("creation 201; all four mobile combinations and equivalent formats 409");
    const assigned = [];
    for (const employee of employees) {
      const lead = await create();
      const result = await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(employee.id), instruction: marker });
      const current = result.assignments.filter(a => a.type === "sales" && !a.endedAt);
      assert.equal(current.length, 1); assert.equal(current[0].userId, Number(employee.id));
      assigned.push(result);
    }
    checks.push(`each of ${employees.length} eligible Sales user IDs assigned successfully`);
    const first = employees[0], second = employees[1];
    let lead = assigned[0];
    const initialAssignment = lead.assignments.find(a => !a.endedAt);
    const initialStarted = initialAssignment.startedAt;
    const blocked = await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(second.id) }, 409);
    assert.equal(blocked.code, "ACTIVE_SALES_ASSIGNMENT");
    async function submit(employee, assignmentId) {
      await api(employeeTokens.get(Number(employee.id)), `/${lead.id}/update-submission`, { remark: marker }, 200, assignmentId);
      lead = await api(managerToken, `/${lead.id}`);
    }
    async function review(assignmentId, decision) {
      const update = lead.activities.filter(a => a.type === "employee_update_submitted" && Number(a.metadata?.assignmentId) === assignmentId).sort((a,b) => Number(b.id.replace(/^lead-/, "")) - Number(a.id.replace(/^lead-/, "")))[0];
      assert.ok(update);
      lead = await api(managerToken, `/${lead.id}/update-review`, { decision, remark: marker, expectedVersion: lead.version, updateActivityId: Number(update.id.replace(/^lead-/, "")) }, 200, assignmentId);
    }
    await submit(first, initialAssignment.id);
    assert.equal((await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(second.id) }, 409)).code, "ACTIVE_SALES_ASSIGNMENT");
    await review(initialAssignment.id, "acknowledge");
    const closed = lead.assignments.find(a => a.id === initialAssignment.id);
    assert.equal(closed.workStatus, "approved"); assert.ok(closed.endedAt); assert.equal(closed.startedAt, initialStarted);
    assert.equal(lead.status, "Follow-up");
    const refreshed = await api(managerToken, "/sales-assignees");
    assert.ok(refreshed.employees.some(e => Number(e.id) === Number(second.id)));
    lead = await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(second.id) });
    checks.push("assigned/submitted work blocks reassignment; acknowledgment ends only reviewed assignment and permits another employee");
    const nextAssignment = lead.assignments.find(a => !a.endedAt);
    await submit(second, nextAssignment.id);
    await review(nextAssignment.id, "return");
    assert.equal(lead.assignments.find(a => a.id === nextAssignment.id).workStatus, "rework_requested");
    assert.equal((await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(first.id) }, 409)).code, "ACTIVE_SALES_ASSIGNMENT");
    await submit(second, nextAssignment.id); await review(nextAssignment.id, "acknowledge");
    lead = await api(managerToken, `/${lead.id}/sales-assignment`, { assigneeId: String(first.id) });
    assert.equal(lead.assignments.length, 3);
    assert.equal(lead.assignments.filter(a => !a.endedAt).length, 1);
    assert.equal(lead.assignments.find(a => a.id === initialAssignment.id).startedAt, initialStarted);
    assert.ok(lead.assignments.find(a => a.id === initialAssignment.id).submittedAt);
    checks.push("rework keeps same assignment unresolved; historical acknowledged work and other-lead assignments do not disqualify employees; history/timestamps retained");
    const concurrentLead = await create();
    const responses = await Promise.all([first, second].map(async employee => {
      const response = await fetch(`http://localhost:5000/api/leads/${concurrentLead.id}/sales-assignment`, { method: "POST", headers: { Cookie: `session=${managerToken}`, Origin: "http://localhost:5173", "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ assigneeId: String(employee.id) }) });
      return { status: response.status, body: await response.json() };
    }));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    assert.equal(responses.find(r => r.status === 409).body.code, "ACTIVE_SALES_ASSIGNMENT");
    const final = await api(managerToken, `/${concurrentLead.id}`);
    assert.equal(final.assignments.filter(a => a.type === "sales" && !a.endedAt).length, 1);
    checks.push("concurrent assignment requests produce exactly one active Sales assignment");
  } finally {
    if (managerId) {
      const [rows] = await pool.query("SELECT id FROM leads WHERE initial_remark=? AND customer_name=? AND created_by_user_id=?", [marker, marker, managerId]);
      for (const { id } of rows) {
        for (const table of ["lead_sales_followup_events", "lead_sales_followups", "lead_assignment_events", "lead_activities", "lead_assignments"]) await pool.query(`DELETE FROM ${table} WHERE lead_id=?`, [id]);
        await pool.query("DELETE FROM notifications WHERE reference_id=? AND type LIKE 'lead_%'", [id]);
        await pool.query("DELETE FROM leads WHERE id=? AND initial_remark=? AND customer_name=? AND created_by_user_id=?", [id, marker, marker, managerId]);
      }
      for (const hash of sessions) await pool.query("DELETE FROM sessions WHERE session_token=?", [hash]);
      const [[remaining]] = await pool.query("SELECT COUNT(*) count FROM leads WHERE initial_remark=? AND customer_name=?", [marker, marker]);
      assert.equal(Number(remaining.count), 0);
      console.log(JSON.stringify({ target: "existing localhost:5000 application", checks, cleanup: "only this run's marked leads/workflow records and temporary sessions removed" }));
    }
    await pool.end();
  }
});
