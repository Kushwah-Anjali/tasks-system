const assert = require("node:assert/strict");
const test = require("node:test");

const dbPath = require.resolve("../src/config/db");
const servicePath = require.resolve("../src/services/leadService");
const manager = { id: 1, role: "manager", full_name: "Manager" };

const makeHarness = ({ status = "Final", assignments = [], employees = [] } = {}) => {
  const calls = [];
  let nextAssignmentId = Math.max(0, ...assignments.map((item) => Number(item.id))) + 1;
  let nextEventId = 1;
  let nextActivityId = 1;
  let lockQueue = Promise.resolve();
  const lead = {
    id: 25, customer_name: "Customer", customer_phone: "9876543210", customer_alternate_phone: null,
    address: "Address", source: null, referred_by: null, referrer_phone: null, channel_partner: null, suryamitra: null,
    lead_type: "Residential", initial_department_name: "Sales", current_department_name: "Operations",
    department_id: 3, current_department_id: 4, lead_date: "2026-01-01", status, initial_remark: "Initial",
    latest_remark: null, effective_next_follow_up_date: null, created_at: new Date(), created_by_user_id: 1,
    creator_name: "Manager", assigned_to_user_id: null, assignee_name: null, assigned_department_id: null,
    needs_creator_review: 0, review_kind: null, held_from_status: null, finalized_at: null, cancelled_at: null,
    completed_at: null, completed_by_user_id: null, completer_name: null, work_started_at: null,
    work_review_submitted_at: null, version: 1, schedule_review_count: 0,
  };
  const history = assignments.map((item) => ({ ...item, lead_id: 25, assignment_type: item.assignment_type || "execution", department_id: item.department_id || 4, assigned_by_user_id: 1 }));
  const assignmentEvents = [];
  const activities = [];
  const notifications = [];
  const findAssignment = (id) => history.find((item) => Number(item.id) === Number(id));
  const query = async (sql, params = []) => {
    if (sql.includes("SELECT TABLE_NAME FROM information_schema.TABLES")) return [[{ TABLE_NAME: "leads" }, { TABLE_NAME: "lead_mobile_mutex" }]];
    if (sql.includes("FROM lead_mobile_mutex")) return [[{ id: 1 }]];
    calls.push({ sql, params });
    if (sql.includes("FROM leads l") && sql.includes("FOR UPDATE")) {
      const previousLock = lockQueue;
      let release;
      lockQueue = new Promise((resolve) => { release = resolve; });
      await previousLock;
      return [[lead], release];
    }
    if (sql.includes("SELECT a.*") && sql.includes("FROM lead_assignments a INNER JOIN departments") && sql.includes("a.ended_at IS NULL")) {
      return [history.filter((item) => !item.ended_at).map((item) => ({ ...item, department_name: "Operations" }))];
    }
    if (sql.includes("WHERE a.id = ? AND a.lead_id = ?")) {
      const row = findAssignment(params[0]);
      return [row ? [{ ...row, department_name: "Operations" }] : []];
    }
    if (sql.includes("SELECT id, work_status FROM lead_assignments")) {
      const row = [...history].sort((a, b) => Number(b.id) - Number(a.id))[0];
      return [row ? [{ id: row.id, work_status: row.work_status }] : []];
    }
    if (sql.includes("SELECT COUNT(*) AS pending_count FROM lead_assignments")) {
      return [[{ pending_count: history.filter((item) => item.assignment_type === "sales" && !item.ended_at && item.work_status === "submitted").length }]];
    }
    if (sql.includes("assignment_type = 'sales' ORDER BY id DESC LIMIT 1 FOR UPDATE")) {
      const previous = history.filter((item) => item.assignment_type === "sales").sort((a, b) => Number(b.id) - Number(a.id))[0];
      return [previous ? [{ id: previous.id, work_status: previous.work_status, ended_at: previous.ended_at }] : []];
    }
    if (sql.includes("SELECT id, work_status, ended_at FROM lead_assignments")) {
      return [history.map(({ id, work_status, ended_at }) => ({ id, work_status, ended_at }))];
    }
    if (sql.includes("SELECT id FROM lead_activities WHERE lead_id = ? AND event_type = 'employee_update_submitted'")) {
      const activity = activities.filter((item) => item.event_type === "employee_update_submitted" && Number(JSON.parse(item.metadata || "{}").assignmentId) === Number(params[1])).sort((a, b) => Number(b.id) - Number(a.id))[0];
      return [activity ? [{ id: activity.id }] : []];
    }
    if (sql.includes("SELECT id FROM lead_activities WHERE request_key")) return [[]];
    if (sql.includes("SELECT id, name FROM departments WHERE LOWER(TRIM(name)) = 'sales'")) return [[{ id: 3, name: "Sales" }]];
    if (sql.includes("FROM lead_sales_followups") && sql.includes("status = 'pending' FOR UPDATE")) return [[]];
    if (sql.includes("FROM users u") && sql.includes("WHERE u.id = ?")) {
      const employee = employees.find((item) => Number(item.id) === Number(params[0]));
      return [employee ? [{ ...employee, department_id: employee.department_id || 4, department_name: employee.department_name || "Operations" }] : []];
    }
    if (sql.includes("SELECT role FROM users")) return [[{ role: Number(params[0]) === 1 ? "manager" : "employee" }]];
    if (sql.includes("FROM leads l") && sql.includes("WHERE l.id = ? LIMIT 1")) return [[lead]];
    if (sql.includes("FROM lead_assignments a INNER JOIN users u") && sql.includes("WHERE a.lead_id = ?")) {
      return [history.map((item) => ({ ...item, employee_name: item.employee_name || employees.find((employee) => Number(employee.id) === Number(item.user_id))?.full_name || "Employee", employee_email: "", department_name: item.department_name || "Operations", assigned_by_name: "Manager", reviewed_by_name: item.reviewed_by_user_id ? "Manager" : null }))];
    }
    if (sql.includes("FROM lead_assignment_events e")) return [assignmentEvents.map((item) => ({ ...item, actor_name: Number(item.actor_user_id) === 1 ? "Manager" : "Employee" }))];
    if (sql.includes("FROM lead_activities a INNER JOIN users")) return [activities.map((item) => ({ ...item, actor_name: Number(item.actor_user_id) === 1 ? "Manager" : "Employee" }))];
    if (sql.includes("FROM lead_sales_followups s")) return [[]];
    if (sql.startsWith("INSERT INTO lead_assignments")) {
      const row = {
        id: nextAssignmentId++, lead_id: Number(params[0]), user_id: Number(params[1]), department_id: Number(params[2]),
        assignment_type: params[3], assigned_by_user_id: Number(params[4]), instruction: params[5], work_status: "assigned",
        started_at: new Date(), ended_at: null, ended_reason: null, latest_update: null, submitted_at: null,
        reviewed_at: null, reviewed_by_user_id: null, review_instruction: null,
      };
      history.push(row);
      return [{ insertId: row.id, affectedRows: 1 }];
    }
    if (sql.startsWith("INSERT INTO lead_assignment_events")) {
      assignmentEvents.push({ id: nextEventId++, assignment_id: Number(params[0]), lead_id: Number(params[1]), actor_user_id: Number(params[2]), event_type: params[3], message: params[4], metadata: params[5], created_at: new Date() });
      return [{ insertId: nextEventId - 1, affectedRows: 1 }];
    }
    if (sql.startsWith("INSERT INTO lead_activities")) {
      activities.push({ id: nextActivityId++, lead_id: Number(params[0]), actor_user_id: Number(params[1]), event_type: params[2], message: params[3], metadata: params[4], created_at: new Date() });
      return [{ insertId: nextActivityId - 1, affectedRows: 1 }];
    }
    if (sql.startsWith("INSERT INTO notifications")) {
      notifications.push({ recipientId: Number(params[0]), type: params[1], link: params[5] });
      return [{ insertId: notifications.length, affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE lead_assignments SET work_status = 'submitted'")) {
      const assignment = findAssignment(params[1]);
      assignment.work_status = "submitted";
      assignment.latest_update = params[0];
      assignment.submitted_at = new Date();
      assignment.review_instruction = null;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE lead_assignments SET work_status = ?, reviewed_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 330 MINUTE)")) {
      const assignment = findAssignment(params[3]);
      assignment.work_status = params[0];
      assignment.reviewed_by_user_id = Number(params[1]);
      assignment.review_instruction = params[2];
      assignment.reviewed_at = new Date();
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET assigned_to_user_id = NULL")) {
      if (!history.some((item) => item.assignment_type === "sales" && !item.ended_at)) {
        lead.assigned_to_user_id = null;
        lead.assigned_department_id = null;
      }
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE lead_assignments SET work_status=?")) {
      const assignment = findAssignment(params[6]);
      assignment.work_status = params[0];
      assignment.reviewed_by_user_id = Number(params[1]);
      assignment.review_instruction = params[2];
      assignment.reviewed_at = new Date();
      if (params[0] === "approved") {
        assignment.ended_at = new Date();
        assignment.ended_reason = params[5];
      }
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE lead_assignments SET work_status = 'ended'")) {
      const assignment = findAssignment(params[0]);
      assignment.work_status = "ended";
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE lead_assignments SET ended_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 330 MINUTE)")) {
      const assignment = findAssignment(params[1]);
      assignment.ended_at = new Date();
      assignment.ended_reason = params[0];
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET status='Working'")) {
      lead.status = "Working";
      lead.current_department_id = Number(params[0]);
      lead.current_department_name = "Operations";
      lead.work_started_at = lead.work_started_at || new Date();
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET status = 'Follow-up'")) {
      lead.status = "Follow-up";
      lead.assigned_to_user_id = Number(params[0]);
      lead.assigned_department_id = Number(params[1]);
      lead.current_department_id = Number(params[2]);
      lead.needs_creator_review = 0;
      lead.review_kind = null;
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET needs_creator_review = ?")) {
      lead.needs_creator_review = Number(params[0]);
      lead.review_kind = params[1];
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET status = ?")) {
      lead.status = params[0];
      lead.assigned_to_user_id = params[1] == null ? null : Number(params[1]);
      lead.assigned_department_id = params[2] == null ? null : Number(params[2]);
      if (params[3] != null) lead.current_department_id = Number(params[3]);
      lead.latest_remark = params[4];
      lead.held_from_status = params[5];
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET current_department_id=?")) {
      lead.current_department_id = Number(params[0]);
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET version=version+1") || sql.startsWith("UPDATE leads SET version = version + 1")) {
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE leads SET latest_remark")) {
      lead.latest_remark = params[0];
      lead.needs_creator_review = 1;
      lead.review_kind = "manager_update";
      lead.version += 1;
      return [{ affectedRows: 1 }];
    }
    return [[]];
  };
  const database = {
    promise: () => ({
      query: async (sql, params) => query(sql, params),
      getConnection: async () => {
        let releaseLock = null;
        const connection = {
          beginTransaction: async () => {},
          query: async (sql, params) => {
            const result = await query(sql, params);
            if (sql.includes("FROM leads l") && sql.includes("FOR UPDATE")) releaseLock = result[1];
            return Array.isArray(result) && result.length === 2 && typeof result[1] === "function" ? [result[0]] : result;
          },
          commit: async () => { releaseLock?.(); releaseLock = null; },
          rollback: async () => { releaseLock?.(); releaseLock = null; },
          release: () => {},
        };
        return connection;
      },
    }),
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: database };
  delete require.cache[servicePath];
  return { service: require(servicePath), calls, lead, history, assignmentEvents, activities, notifications };
};

const executionEmployee = (id, name) => ({ id, full_name: name, email: `${name.toLowerCase()}@example.test`, department_id: 4, department_name: "Operations" });
const salesEmployee = (id, name) => ({ id, full_name: name, email: `${name.toLowerCase()}@example.test`, department_id: 3, department_name: "Sales" });

test("lead row locking allows only one concurrent active execution assignment", async () => {
  const harness = makeHarness({ employees: [executionEmployee(2, "Employee One"), executionEmployee(3, "Employee Two")] });
  const results = await Promise.allSettled([
    harness.service.assignExecution("25", { employeeId: 2 }, manager, "assign_concurrent_a"),
    harness.service.assignExecution("25", { employeeId: 3 }, manager, "assign_concurrent_b"),
  ]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.equal(results.find((item) => item.status === "rejected").reason.code, "ACTIVE_EXECUTION_ASSIGNMENT");
  assert.equal(harness.history.filter((item) => !item.ended_at).length, 1);
  assert.ok(harness.calls.some(({ sql }) => sql.includes("FROM leads l") && sql.includes("FOR UPDATE")));
});

test("rework resubmission keeps one assignment and approval closes it before the next assignment", async () => {
  const harness = makeHarness({ employees: [executionEmployee(2, "Employee One"), executionEmployee(3, "Employee Two")] });
  const employee = { id: 2, role: "employee", full_name: "Employee One" };
  const assigned = await harness.service.assignExecution("25", { employeeId: 2 }, manager, "assign_first_employee");
  assert.equal(assigned.assignments.length, 1);
  const firstAssignmentId = assigned.assignments[0].id;
  assert.equal(assigned.assignments[0].instruction, null);

  const beforeFirstSubmissionVersion = assigned.version;
  await harness.service.submitEmployeeUpdate("25", { remark: "First submission." }, employee, firstAssignmentId, "submit_first_round");
  await assert.rejects(
    harness.service.reviewExecutionAssignment("25", firstAssignmentId, { decision: "rework", remark: "Add measurements.", expectedVersion: beforeFirstSubmissionVersion }, manager, "stale_first_review"),
    { code: "STALE_REVIEW" },
  );
  const rework = await harness.service.reviewExecutionAssignment("25", firstAssignmentId, { decision: "rework", remark: "Add measurements.", expectedVersion: harness.lead.version }, manager, "request_first_rework");
  assert.equal(rework.assignments[0].workStatus, "rework_requested");
  assert.equal(rework.assignments[0].endedAt, null);
  await harness.service.submitEmployeeUpdate("25", { remark: "Updated submission." }, employee, firstAssignmentId, "submit_second_round");
  const approved = await harness.service.reviewExecutionAssignment("25", firstAssignmentId, { decision: "approve", expectedVersion: harness.lead.version }, manager, "approve_first_work");
  const approvedAssignment = approved.assignments.find((item) => item.id === firstAssignmentId);
  assert.equal(approvedAssignment.workStatus, "approved");
  assert.ok(approvedAssignment.endedAt);
  assert.equal(approvedAssignment.rounds.length, 2);
  assert.equal(approvedAssignment.events.filter((item) => item.type === "submitted").length, 2);
  assert.equal(harness.history.length, 1);

  const next = await harness.service.assignExecution("25", { employeeId: 3, instruction: "Continue the work." }, manager, "assign_next_employee");
  assert.equal(next.assignments.length, 2);
  assert.equal(next.assignments.find((item) => item.id === firstAssignmentId).workStatus, "approved");
  assert.equal(next.assignments.find((item) => item.id !== firstAssignmentId).instruction, "Continue the work.");
});

test("completion rejects leads without approved execution and leads with active or unresolved work", async () => {
  const noApproval = makeHarness({ status: "Working" });
  await assert.rejects(noApproval.service.completeLead("25", { completionRemark: "Done" }, manager, "complete_no_approval"), { code: "NO_APPROVED_EXECUTION" });

  const activeWork = makeHarness({ status: "Working", assignments: [
    { id: 4, user_id: 2, work_status: "approved", ended_at: new Date(), employee_name: "Employee One", started_at: new Date() },
    { id: 5, user_id: 3, work_status: "assigned", ended_at: null, employee_name: "Employee Two", started_at: new Date() },
  ] });
  await assert.rejects(activeWork.service.completeLead("25", { completionRemark: "Done" }, manager, "complete_active"), { code: "ASSIGNMENTS_UNRESOLVED" });

  const unresolvedHistory = makeHarness({ status: "Working", assignments: [
    { id: 4, user_id: 2, work_status: "approved", ended_at: new Date(), employee_name: "Employee One", started_at: new Date() },
    { id: 5, user_id: 3, work_status: "assigned", ended_at: new Date(), employee_name: "Employee Two", started_at: new Date() },
  ] });
  await assert.rejects(unresolvedHistory.service.completeLead("25", { completionRemark: "Done" }, manager, "complete_unresolved"), { code: "ASSIGNMENTS_UNRESOLVED" });
});

test("Lead completion persists Kolkata workflow timestamps without relying on the MySQL session timezone", async () => {
  const employee = executionEmployee(2, "Employee One");
  const harness = makeHarness({ status: "Final", employees: [employee] });
  const assigned = await harness.service.assignExecution("25", { employeeId: employee.id }, manager, "assign_for_timestamp_completion");
  const assignmentId = assigned.assignments[0].id;
  assert.ok(harness.calls.some((call) => /work_started_at=COALESCE\(work_started_at,DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)\)/.test(call.sql)));
  await harness.service.submitEmployeeUpdate("25", { remark: "Work is complete." }, { id: employee.id, role: "employee", full_name: employee.full_name }, assignmentId, "submit_for_timestamp_completion");
  const approved = await harness.service.reviewExecutionAssignment("25", assignmentId, { decision: "approve", expectedVersion: harness.lead.version }, manager, "approve_for_timestamp_completion");
  assert.equal(approved.assignments[0].workStatus, "approved");
  await harness.service.completeLead("25", { completionRemark: "Completed." }, manager, "complete_timestamp_workflow");
  const completionWrite = harness.calls.find((call) => call.sql.includes("UPDATE leads SET status = 'Completed'"));
  assert.match(completionWrite.sql, /completed_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  assert.match(completionWrite.sql, /updated_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
});

test("Sales assignments are sequential and an acknowledged update approves and closes the assignment", async () => {
  const sunny = salesEmployee(2, "Sunny");
  const manisha = salesEmployee(3, "Manisha");
  const harness = makeHarness({ status: "Pending", employees: [sunny, manisha] });

  const first = await harness.service.assignSalesLead("25", { assigneeId: sunny.id, instruction: "Call about the estimate." }, manager, "assign_sunny_001");
  const assignmentInsert = harness.calls.find((call) => call.sql.includes("INSERT INTO lead_assignments")).sql;
  assert.match(assignmentInsert, /started_at\)/);
  assert.match(assignmentInsert, /DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  const sunnyAssignment = first.assignments.find((assignment) => assignment.userId === sunny.id);
  assert.equal(first.status, "Follow-up");
  assert.equal(first.assignments.filter((assignment) => !assignment.endedAt).length, 1);
  assert.equal(sunnyAssignment.instruction, "Call about the estimate.");
  await assert.rejects(
    harness.service.assignSalesLead("25", { assigneeId: manisha.id }, manager, "assign_manisha_01"),
    { code: "ACTIVE_SALES_ASSIGNMENT" },
  );
  assert.equal(harness.history.length, 1);

  await harness.service.submitEmployeeUpdate("25", { remark: "Customer is ready to proceed." }, { id: sunny.id, role: "employee" }, sunnyAssignment.id, "sunny_submit_01");
  assert.ok(harness.calls.some((call) => /submitted_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/.test(call.sql)));
  const submission = harness.activities.find((item) => item.event_type === "employee_update_submitted");
  const approved = await harness.service.reviewEmployeeUpdate("25", sunnyAssignment.id, {
    decision: "acknowledge", expectedVersion: harness.lead.version, updateActivityId: submission.id,
  }, manager, "sunny_approve_01");
  assert.ok(harness.calls.some((call) => /reviewed_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/.test(call.sql)));
  assert.ok(harness.calls.some((call) => /ended_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/.test(call.sql)));
  const approvedSunny = approved.assignments.find((assignment) => assignment.id === sunnyAssignment.id);
  assert.equal(approvedSunny.workStatus, "approved");
  assert.ok(approvedSunny.endedAt);
  await assert.rejects(
    harness.service.submitEmployeeUpdate("25", { remark: "Further update." }, { id: sunny.id, role: "employee" }, sunnyAssignment.id, "sunny_submit_after_approval"),
    { code: "STALE_ASSIGNMENT" },
  );

  const second = await harness.service.assignSalesLead("25", { assigneeId: manisha.id, instruction: "Continue the follow-up." }, manager, "assign_manisha_after_approval");
  const manishaAssignment = second.assignments.find((assignment) => assignment.userId === manisha.id);
  assert.equal(second.status, "Follow-up");
  assert.equal(second.assignments.filter((assignment) => !assignment.endedAt).length, 1);
  assert.ok(second.assignments.some((assignment) => assignment.id === sunnyAssignment.id && assignment.endedAt));
  assert.equal(manishaAssignment.instruction, "Continue the follow-up.");
  assert.equal(harness.history.length, 2);
});

test("Sales rework and status changes cannot release an unapproved active assignment", async () => {
  const sunny = salesEmployee(2, "Sunny");
  const manisha = salesEmployee(3, "Manisha");
  const harness = makeHarness({ status: "Pending", employees: [sunny, manisha] });
  const assigned = await harness.service.assignSalesLead("25", { assigneeId: sunny.id }, manager, "assign_sunny_rework");
  const assignmentId = assigned.assignments[0].id;
  await harness.service.submitEmployeeUpdate("25", { remark: "Initial update." }, { id: sunny.id, role: "employee" }, assignmentId, "sunny_submit_rework");
  const submission = harness.activities.find((item) => item.event_type === "employee_update_submitted");
  const returned = await harness.service.reviewEmployeeUpdate("25", assignmentId, {
    decision: "return", remark: "Please confirm the site visit.", expectedVersion: harness.lead.version,
    updateActivityId: submission.id,
  }, manager, "sunny_return_rework");
  assert.equal(returned.assignments[0].workStatus, "rework_requested");
  assert.equal(returned.assignments[0].endedAt, null);
  assert.equal(harness.history.length, 1);
  await assert.rejects(
    harness.service.assignSalesLead("25", { assigneeId: manisha.id }, manager, "assign_manisha_before_approval"),
    { code: "ACTIVE_SALES_ASSIGNMENT" },
  );
  await assert.rejects(
    harness.service.setManagerLeadStatus("25", { status: "Final", remark: "Proceed to execution." }, manager, "final_before_sales_approval"),
    { code: "ACTIVE_SALES_ASSIGNMENT" },
  );
});

test("holding a Sales lead keeps its assignment active and allows the same assignment to resume", async () => {
  const sunny = salesEmployee(2, "Sunny");
  const harness = makeHarness({ status: "Pending", employees: [sunny] });
  const assigned = await harness.service.assignSalesLead("25", { assigneeId: sunny.id }, manager, "assign_sunny_hold");
  const assignmentId = assigned.assignments[0].id;

  const held = await harness.service.setManagerLeadStatus("25", { status: "On Hold", remark: "Pause while the customer is unavailable." }, manager, "hold_sales_lead");
  assert.equal(held.status, "On Hold");
  assert.equal(held.assignments.find((assignment) => assignment.id === assignmentId).endedAt, null);
  assert.equal(held.assignments.filter((assignment) => !assignment.endedAt).length, 1);
  assert.equal(harness.lead.assigned_to_user_id, sunny.id);
  assert.equal(harness.notifications.at(-1).type, "lead_status_changed");
  await assert.rejects(
    harness.service.submitEmployeeUpdate("25", { remark: "Follow-up update." }, { id: sunny.id, role: "employee" }, assignmentId, "submit_while_held"),
    { code: "INVALID_TRANSITION" },
  );

  const resumed = await harness.service.setManagerLeadStatus("25", { status: "Follow-up", remark: "Resume Sales follow-up." }, manager, "resume_sales_lead");
  assert.equal(resumed.status, "Follow-up");
  assert.equal(resumed.assignments.length, 1);
  assert.equal(resumed.assignments[0].id, assignmentId);
  assert.equal(resumed.assignments[0].endedAt, null);
  assert.equal(resumed.assignments[0].userId, sunny.id);
  assert.equal(harness.history.length, 1);
  await harness.service.submitEmployeeUpdate("25", { remark: "Follow-up resumed." }, { id: sunny.id, role: "employee" }, assignmentId, "submit_after_resume");
});

test("cancelling an active Sales lead ends the assignment, preserves history, and blocks further updates", async () => {
  const sunny = salesEmployee(2, "Sunny");
  const harness = makeHarness({ status: "Pending", employees: [sunny] });
  const assigned = await harness.service.assignSalesLead("25", { assigneeId: sunny.id }, manager, "assign_sunny_cancel");
  const assignmentId = assigned.assignments[0].id;

  const cancelled = await harness.service.setManagerLeadStatus("25", { status: "Cancelled", remark: "Customer withdrew the request." }, manager, "cancel_sales_lead");
  const statusWrite = harness.calls.find((call) => call.sql.includes("finalized_at = CASE"));
  assert.match(statusWrite.sql, /cancelled_at = CASE WHEN \? = 'Cancelled' THEN DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  assert.match(statusWrite.sql, /updated_at = DATE_ADD\(UTC_TIMESTAMP\(3\), INTERVAL 330 MINUTE\)/);
  assert.equal(cancelled.status, "Cancelled");
  assert.equal(cancelled.assignments.find((assignment) => assignment.id === assignmentId).workStatus, "ended");
  assert.ok(cancelled.assignments.find((assignment) => assignment.id === assignmentId).endedAt);
  assert.equal(harness.history.length, 1);
  assert.equal(harness.history[0].ended_reason, "Customer withdrew the request.");
  assert.ok(harness.assignmentEvents.some((event) => event.assignment_id === assignmentId && event.event_type === "ended"));
  assert.equal(harness.lead.assigned_to_user_id, null);
  assert.equal(harness.notifications.at(-1).type, "lead_assignment_ended");
  await assert.rejects(
    harness.service.submitEmployeeUpdate("25", { remark: "Another update." }, { id: sunny.id, role: "employee" }, assignmentId, "submit_after_cancel"),
    { code: "LEAD_CANCELLED" },
  );

  const unrelatedLead = makeHarness({ status: "Pending", employees: [salesEmployee(3, "Manisha")] });
  const validAssignment = await unrelatedLead.service.assignSalesLead("25", { assigneeId: 3 }, manager, "assign_unrelated_pending");
  assert.equal(validAssignment.status, "Follow-up");
  assert.equal(unrelatedLead.history.filter((assignment) => !assignment.ended_at).length, 1);
});

test("an ended but unapproved Sales assignment cannot be followed by a new assignment", async () => {
  const harness = makeHarness({
    status: "Pending",
    assignments: [{ id: 8, user_id: 2, assignment_type: "sales", work_status: "ended", ended_at: new Date() }],
    employees: [salesEmployee(3, "Manisha")],
  });
  await assert.rejects(
    harness.service.assignSalesLead("25", { assigneeId: 3 }, manager, "assign_after_unapproved_sales"),
    { code: "PREVIOUS_SALES_UNRESOLVED" },
  );
  assert.equal(harness.history.length, 1);
  assert.equal(harness.history.filter((item) => item.assignment_type === "sales" && !item.ended_at).length, 0);
});

test("lead row locking allows only one concurrent active Sales assignment", async () => {
  const harness = makeHarness({ status: "Pending", employees: [salesEmployee(2, "Sunny"), salesEmployee(3, "Manisha")] });
  const results = await Promise.allSettled([
    harness.service.assignSalesLead("25", { assigneeId: 2 }, manager, "concurrent_sales_a"),
    harness.service.assignSalesLead("25", { assigneeId: 3 }, manager, "concurrent_sales_b"),
  ]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.equal(results.find((item) => item.status === "rejected").reason.code, "ACTIVE_SALES_ASSIGNMENT");
  assert.equal(harness.history.filter((item) => item.assignment_type === "sales" && !item.ended_at).length, 1);
  assert.equal(harness.history.length, 1);
  assert.ok(harness.calls.some(({ sql }) => sql.includes("FROM leads l") && sql.includes("FOR UPDATE")));
});

test("lead detail preserves referral and ownership fields and calculates age from creation date", async () => {
  const harness = makeHarness();
  Object.assign(harness.lead, {
    creator_name: "Recorded Creator",
    initial_department_name: "Initial Sales",
    referred_by: "Referral Name",
    referrer_phone: "9876543210",
    channel_partner: "Channel Partner",
    suryamitra: "Suryamitra Name",
    lead_date: "2020-01-01",
    created_at: new Date(),
  });
  const result = await harness.service.getLead("25", manager);
  assert.equal(result.createdBy, "Recorded Creator");
  assert.equal(result.initialDepartment, "Initial Sales");
  assert.equal(result.referredBy, "Referral Name");
  assert.equal(result.referrerPhone, "9876543210");
  assert.equal(result.channelPartner, "Channel Partner");
  assert.equal(result.suryamitra, "Suryamitra Name");
  assert.equal(result.ageDays, 0);
  assert.equal(harness.service.leadAgeDays({ status: "Pending", lead_date: "2020-01-01", created_at: "2026-04-10 23:59:00" }, new Date("2026-04-10T06:30:00Z")), 0);

  Object.assign(harness.lead, {
    creator_name: null, initial_department_name: null, referred_by: null, referrer_phone: null,
    channel_partner: null, suryamitra: null, created_at: "invalid", lead_date: "not-a-date",
  });
  const missing = await harness.service.getLead("25", manager);
  assert.equal(missing.createdBy, null);
  assert.equal(missing.initialDepartment, null);
  assert.equal(missing.referredBy, null);
  assert.equal(missing.referrerPhone, null);
  assert.equal(missing.channelPartner, null);
  assert.equal(missing.suryamitra, null);
  assert.equal(missing.ageDays, null);
});
