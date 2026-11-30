const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const test = require("node:test");

require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const mysql = require("mysql2/promise");
const db = require("../src/config/db");
const policy = require("../src/services/leadPolicy");
const app = require("../src/app");

const enabled = process.env.LEADS_DB_INTEGRATION === "1";

test("authenticated local Leads API persists lifecycle, access, history, counts, filters, and notifications", { skip: !enabled }, async () => {
  const host = String(process.env.DB_HOST || "").toLowerCase();
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(host), "integration test only runs against a loopback database host");
  assert.equal(process.env.DB_NAME, "employee_management", "integration test requires the configured local development database");

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, connectTimeout: 5000,
  });
  const leadIds = [];
  const customerNames = [];
  const sessionHashes = [];
  let crossModuleNotificationId = null;
  const unique = `LOCAL-LEADS-TEST-${Date.now()}`;
  let managerUserId;
  let managerOriginalAvatar;
  let server;
  try {
    const [[identity]] = await connection.query("SELECT DATABASE() AS databaseName, @@hostname AS hostname, @@read_only AS readOnly");
    assert.equal(identity.databaseName, "employee_management");
    assert.equal(Number(identity.readOnly), 0);
    assert.match(identity.hostname, /^DESKTOP-/i, "database server should identify as this Windows development host");

    const [[manager]] = await connection.query("SELECT id, full_name FROM users WHERE role = 'manager' AND status = 'approved' AND is_active = 1 ORDER BY id LIMIT 1");
    managerUserId = manager?.id;
    const [[secondManager]] = await connection.query("SELECT id, full_name FROM users WHERE role = 'manager' AND status = 'approved' AND is_active = 1 AND id <> ? ORDER BY id LIMIT 1", [manager?.id || 0]);
    const [[sales]] = await connection.query(
      `SELECT u.id, d.id AS department_id FROM users u
       JOIN employees e ON e.user_id = u.id JOIN departments d ON d.id = e.department_id
       WHERE u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
         AND LOWER(TRIM(d.name)) = 'sales' ORDER BY u.id LIMIT 1`
    );
    const [allEmployeeRows] = await connection.query(
      `SELECT u.id, d.id AS department_id, d.name AS department FROM users u
       JOIN employees e ON e.user_id = u.id JOIN departments d ON d.id = e.department_id
       WHERE u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1 ORDER BY d.id, u.id`
    );
    const firstExecutionEmployee = allEmployeeRows.find((item) => Number(item.id) !== Number(sales.id));
    const secondExecutionEmployee = allEmployeeRows.find((item) => Number(item.id) !== Number(sales.id) && item.department_id !== firstExecutionEmployee?.department_id);
    const thirdExecutionEmployee = allEmployeeRows.find((item) => ![Number(sales.id), Number(firstExecutionEmployee?.id), Number(secondExecutionEmployee?.id)].includes(Number(item.id)));
    const executionEmployees = [firstExecutionEmployee, secondExecutionEmployee, thirdExecutionEmployee].filter(Boolean);
    const [[otherEmployee]] = await connection.query(
      "SELECT id FROM users WHERE role = 'employee' AND status = 'approved' AND is_active = 1 AND id <> ? ORDER BY id LIMIT 1", [sales.id]
    );
    assert.ok(manager && sales && executionEmployees.length === 3 && otherEmployee, "the local database needs an active manager, a Sales employee, three employee accounts across departments, and another employee");

    const managerToken = await createSession(connection, manager.id, sessionHashes);
    const secondManagerToken = secondManager ? await createSession(connection, secondManager.id, sessionHashes) : null;
    const salesToken = await createSession(connection, sales.id, sessionHashes);
    const executionToken = await createSession(connection, executionEmployees[0].id, sessionHashes);
    const nextExecutionToken = await createSession(connection, executionEmployees[1].id, sessionHashes);
    const thirdExecutionToken = await createSession(connection, executionEmployees[2].id, sessionHashes);
    const unrelatedToken = await createSession(connection, otherEmployee.id, sessionHashes);

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const managerApi = (url, options = {}) => apiRequest(origin, url, managerToken, options);
    const secondManagerApi = secondManagerToken ? (url, options = {}) => apiRequest(origin, url, secondManagerToken, options) : managerApi;
    const salesApi = (url, options = {}) => apiRequest(origin, url, salesToken, options);
    const executionApi = (url, options = {}) => apiRequest(origin, url, executionToken, options);
    const nextExecutionApi = (url, options = {}) => apiRequest(origin, url, nextExecutionToken, options);
    const thirdExecutionApi = (url, options = {}) => apiRequest(origin, url, thirdExecutionToken, options);
    const unrelatedApi = (url, options = {}) => apiRequest(origin, url, unrelatedToken, options);

    const [[profileBefore]] = await connection.query("SELECT avatar_preset_id FROM users WHERE id = ?", [manager.id]);
    managerOriginalAvatar = profileBefore.avatar_preset_id;
    const savedProfile = await managerApi("/api/profile/avatar", { method: "PATCH", body: { avatarPresetId: "face-12" }, mutation: true });
    assert.equal(savedProfile.profile.avatarPresetId, "face-12");
    assert.equal((await managerApi("/api/profile")).profile.avatarPresetId, "face-12", "preset selection persists after refresh");
    const [[otherAvatarBefore]] = await connection.query("SELECT avatar_preset_id FROM users WHERE id = ?", [sales.id]);
    await expectStatus(managerApi("/api/profile/avatar", { method: "PATCH", body: { userId: sales.id, avatarPresetId: "face-02" }, mutation: true }), 400);
    const [[otherAvatarAfter]] = await connection.query("SELECT avatar_preset_id FROM users WHERE id = ?", [sales.id]);
    assert.equal(otherAvatarAfter.avatar_preset_id, otherAvatarBefore.avatar_preset_id, "body account IDs cannot change another user's preset");
    await managerApi("/api/profile/avatar", { method: "PATCH", body: { avatarPresetId: managerOriginalAvatar || "face-01" }, mutation: true });

    const [untypedLeads] = await connection.query("SELECT id FROM leads WHERE lead_type IS NULL ORDER BY id LIMIT 1");
    if (untypedLeads.length) {
      const legacyLead = await managerApi(`/api/leads/${untypedLeads[0].id}`);
      assert.equal(legacyLead.leadType, "Not specified", "legacy records are not guessed into a Lead Type");
    }

    const salesAssignees = await managerApi("/api/leads/sales-assignees");
    assert.ok(salesAssignees.employees.some((item) => Number(item.id) === Number(sales.id)));
    const eligibleWorkforce = await managerApi("/api/leads/execution-assignees");
    assert.ok(eligibleWorkforce.employees.some((item) => Number(item.id) === Number(sales.id)), "execution workforce includes employee accounts in Sales too");
    assert.ok(executionEmployees.every((employee) => eligibleWorkforce.employees.some((item) => Number(item.id) === Number(employee.id))));

    const createBody = {
      customerName: unique, phone: "9876543210", address: "Temporary local integration test record",
      source: "Channel Sales", leadType: "Residential", referredBy: "", referrerPhone: " \t ", channelPartner: "", suryamitra: "",
      leadDate: policy.todayInKolkata(), nextFollowUp: null, initialRemark: "Temporary local API integration test.", assignedToId: null,
    };
    const invalidPhones = [undefined, "", "987654321", "98765432101", "1234567890", "abcdefghij", "98765 43210", "+91-9876543210", "987654321099"];
    for (const phone of invalidPhones) {
      const body = { ...createBody, customerName: `${unique}-INVALID`, phone };
      if (phone === undefined) delete body.phone;
      const error = await managerApi("/api/leads", { method: "POST", body, mutation: true, expectedStatus: 400 });
      assert.match(error.message, phone === undefined || phone === "" ? /Customer phone is required/ : /Enter a valid 10-digit customer mobile number/);
      assert.equal(error.code, "LEAD_INVALID");
      assert.equal(error.field, "phone");
    }
    const missingLeadType = { ...createBody, customerName: `${unique}-NO-TYPE` }; delete missingLeadType.leadType;
    const missingTypeError = await managerApi("/api/leads", { method: "POST", body: missingLeadType, mutation: true, expectedStatus: 400 });
    assert.equal(missingTypeError.field, "leadType");
    const invalidTypeError = await managerApi("/api/leads", { method: "POST", body: { ...createBody, customerName: `${unique}-BAD-TYPE`, leadType: "Industrial" }, mutation: true, expectedStatus: 400 });
    assert.equal(invalidTypeError.field, "leadType");
    const invalidReferrer = await managerApi("/api/leads", { method: "POST", body: { ...createBody, referrerPhone: "98765 43210" }, mutation: true, expectedStatus: 400 });
    assert.equal(invalidReferrer.message, "Enter a valid 10-digit referrer mobile number, or leave it blank");
    assert.equal(invalidReferrer.field, "referrerPhone");
    customerNames.push(unique);
    const pending = await managerApi("/api/leads", { method: "POST", body: createBody, mutation: true, expectedStatus: 201 });
    leadIds.push(pending.id);
    assert.equal(pending.status, "Pending");
    assert.ok(pending.referrerPhone === "" || pending.referrerPhone === null, "whitespace-only optional phone is normalized to blank");
    customerNames.push(`${unique}-REFERRER`);
    const validReferrer = await managerApi("/api/leads", { method: "POST", body: { ...createBody, customerName: `${unique}-REFERRER`, leadType: "Commercial", referrerPhone: "6789012345" }, mutation: true, expectedStatus: 201 });
    leadIds.push(validReferrer.id);
    assert.equal(validReferrer.referrerPhone, "6789012345");
    assert.equal(validReferrer.leadType, "Commercial");
    assert.equal((await managerApi(`/api/leads/${validReferrer.id}`)).leadType, "Commercial", "Commercial lead type persists after a fresh read");
    assert.equal(pending.creatorId, Number(manager.id));
    assert.equal(pending.assignedToId, null);

    const assigned = await managerApi(`/api/leads/${pending.id}/sales-assignment`, { method: "POST", body: { assigneeId: String(sales.id) }, mutation: true });
    assert.equal(assigned.status, "Follow-up");
    assert.equal(Number(assigned.assignedToId), Number(sales.id));
    assert.equal(assigned.assignments.length, 1);
    const salesAssignmentId = assigned.currentAssignmentId;

    const appointmentDate = new Date(`${policy.todayInKolkata()}T00:00:00Z`);
    appointmentDate.setUTCDate(appointmentDate.getUTCDate() + 1);
    const scheduleDate = appointmentDate.toISOString().slice(0, 10);
    const scheduled = await managerApi(`/api/leads/${pending.id}/schedules`, {
      method: "POST", body: { action: "call", date: scheduleDate, time: "10:30", note: "Temporary schedule integration test." }, mutation: true,
    });
    const scheduledItem = scheduled.schedules.find((item) => item.status === "pending");
    assert.ok(scheduledItem, "manager schedule persists and is returned in the lead response");
    assert.equal(scheduled.lead.status, "Follow-up", "scheduling does not change overall lead status");
    const scheduleList = await managerApi(`/api/leads/schedules?bucket=all&search=${encodeURIComponent(unique)}`);
    assert.equal(scheduleList.total, 1, "scheduled list filters and returns the appointment");
    const employeeSchedules = await salesApi(`/api/leads/${pending.id}/schedules`, { assignmentId: salesAssignmentId });
    assert.equal(employeeSchedules[0].id, scheduledItem.id, "current employee can read their own assignment schedule");
    const outcomeResult = await salesApi(`/api/leads/${pending.id}/schedules/${scheduledItem.id}/outcome`, {
      method: "POST", body: { outcome: "Temporary schedule outcome integration test." }, assignmentId: salesAssignmentId, mutation: true,
    });
    assert.equal(outcomeResult.lead.status, "Follow-up", "recording a schedule outcome does not complete the lead");
    const pendingScheduleReview = await managerApi(`/api/leads/${pending.id}`);
    const outcomeEvent = pendingScheduleReview.schedules[0].events.find((item) => item.type === "outcome");
    assert.ok(outcomeEvent && !outcomeEvent.acknowledged, "employee outcome awaits explicit manager acknowledgement");
    assert.equal(pendingScheduleReview.schedules[0].status, "completed", "a completed appointment can still have an outcome awaiting review");
    assert.equal(pendingScheduleReview.scheduleReviewCount, 1);
    const viewedWithoutReview = await managerApi(`/api/leads/${pending.id}`);
    assert.equal(viewedWithoutReview.scheduleReviewCount, 1, "viewing a lead does not acknowledge its outcome event");
    const duplicateAckKey = crypto.randomUUID();
    const concurrentOutcomeReviews = await Promise.all([
      managerApi(`/api/leads/${pending.id}/schedule-events/${outcomeEvent.id}/acknowledge`, { method: "POST", mutation: true, idempotencyKey: duplicateAckKey }),
      secondManagerApi(`/api/leads/${pending.id}/schedule-events/${outcomeEvent.id}/acknowledge`, { method: "POST", mutation: true, idempotencyKey: duplicateAckKey }),
    ]);
    assert.ok(concurrentOutcomeReviews.every((result) => result.scheduleReviewCount === 0), "concurrent manager reviews return the same resolved state");
    const [[outcomeAfterRace]] = await connection.query("SELECT manager_acknowledged_by_user_id, manager_acknowledged_at FROM lead_sales_followup_events WHERE id = ?", [outcomeEvent.id]);
    assert.ok(outcomeAfterRace.manager_acknowledged_at);
    assert.ok([Number(manager.id), ...(secondManager ? [Number(secondManager.id)] : [])].includes(Number(outcomeAfterRace.manager_acknowledged_by_user_id)), "only one manager's acknowledgment is stored for the event");
    const closingScheduleDate = new Date(`${policy.todayInKolkata()}T00:00:00Z`);
    closingScheduleDate.setUTCDate(closingScheduleDate.getUTCDate() + 2);
    const closingSchedule = await salesApi(`/api/leads/${pending.id}/schedules`, {
      method: "POST", body: { action: "call", date: closingScheduleDate.toISOString().slice(0, 10), time: "11:15", note: "Close this pending review on completion." },
      assignmentId: salesAssignmentId, mutation: true,
    });
    const closingEvent = closingSchedule.schedules.flatMap((item) => item.events).find((item) => item.type === "created" && item.note === "Close this pending review on completion.");
    assert.ok(closingEvent && !closingEvent.acknowledged, "a new employee schedule waits for explicit manager review");
    assert.equal(closingSchedule.lead.scheduleReviewCount, 1);
    const changedScheduleDate = new Date(closingScheduleDate); changedScheduleDate.setUTCDate(changedScheduleDate.getUTCDate() + 1);
    const changedSchedule = await salesApi(`/api/leads/${pending.id}/schedules/${closingSchedule.schedules[0].id}`, {
      method: "PATCH", body: { action: "call", date: changedScheduleDate.toISOString().slice(0, 10), time: "11:15", note: "Close this pending review on completion.", reason: "Customer requested a later visit.", expectedVersion: closingSchedule.schedules[0].version },
      assignmentId: salesAssignmentId, mutation: true,
    });
    const changedEvent = changedSchedule.schedules.flatMap((item) => item.events).find((item) => item.type === "changed" && item.reason === "Customer requested a later visit.");
    assert.ok(changedEvent && !changedEvent.acknowledged, "a later event on the same appointment remains a separate review item");
    assert.equal(changedSchedule.lead.scheduleReviewCount, 2);
    const oneAcknowledged = await managerApi(`/api/leads/${pending.id}/schedule-events/${closingEvent.id}/acknowledge`, { method: "POST", mutation: true });
    assert.equal(oneAcknowledged.scheduleReviewCount, 1, "reviewing one event reduces the lead count by exactly one");
    assert.equal(oneAcknowledged.schedules[0].events.find((item) => item.id === closingEvent.id).acknowledgedBy, manager.full_name);
    assert.equal(oneAcknowledged.schedules[0].events.find((item) => item.id === changedEvent.id).acknowledged, false, "reviewing an older event leaves the new event pending");
    assert.equal(oneAcknowledged.schedules.flatMap((item) => item.events).find((item) => item.id === outcomeEvent.id).acknowledged, true, "the completed appointment's outcome remains acknowledged after refresh");
    const [[eventNotices]] = await connection.query("SELECT SUM(link LIKE ? AND is_read = 1) AS firstRead, SUM(link LIKE ? AND is_read = 0) AS secondUnread FROM notifications WHERE reference_id = ? AND type = 'lead_schedule_review' AND is_read IN (0,1)", [`%reviewScheduleId=${closingEvent.id}&scheduleId=${closingSchedule.schedules[0].id}%`, `%reviewScheduleId=${changedEvent.id}&scheduleId=${closingSchedule.schedules[0].id}%`, pending.id]);
    assert.equal(Number(eventNotices.firstRead), 1, "the notification linked to the reviewed event is resolved");
    assert.equal(Number(eventNotices.secondUnread), 1, "the new event's notification remains unread");
    const needsScheduleReview = await managerApi(`/api/leads?view=Follow-up&needsReviewOnly=true&search=${encodeURIComponent(unique)}`);
    assert.equal(needsScheduleReview.total, 1, "an open lead with a pending schedule item appears in Needs review");
    const nextReviewDate = new Date(changedScheduleDate); nextReviewDate.setUTCDate(nextReviewDate.getUTCDate() + 1);
    const secondScheduleChange = await salesApi(`/api/leads/${pending.id}/schedules/${closingSchedule.schedules[0].id}`, {
      method: "PATCH", body: { action: "call", date: nextReviewDate.toISOString().slice(0, 10), time: "11:15", note: "Close this pending review on completion.", reason: "Customer asked for one more adjustment.", expectedVersion: changedSchedule.schedules[0].version },
      assignmentId: salesAssignmentId, mutation: true,
    });
    const secondChangedEvent = secondScheduleChange.schedules.flatMap((item) => item.events).find((item) => item.type === "changed" && item.reason === "Customer asked for one more adjustment.");
    assert.ok(secondChangedEvent && !secondChangedEvent.acknowledged);
    assert.equal(secondScheduleChange.lead.scheduleReviewCount, 2, "a new change creates a distinct pending review item");

    const filtered = await managerApi(`/api/leads?view=Follow-up&search=${encodeURIComponent(unique)}&assignedTo=${sales.id}&page=1&pageSize=10&sortBy=leadDate&sortDirection=desc`);
    assert.equal(filtered.total, 1);
    assert.equal(filtered.leads[0].id, pending.id);
    assert.ok(filtered.counts.All >= 1);

    const freshDetail = await managerApi(`/api/leads/${pending.id}`);
    assert.equal(freshDetail.status, "Follow-up", "a fresh API read must retrieve the persisted assignment after a simulated page refresh");
    assert.equal(freshDetail.leadType, "Residential", "lead type persists and reloads from the real API");
    assert.equal(freshDetail.assignments.length, 1);

    const commercialFinal = await managerApi(`/api/leads/${validReferrer.id}/status`, { method: "POST", body: { status: "Final", remark: "Commercial lead finalized." }, mutation: true });
    const commercialFinalizedAt = commercialFinal.finalizedAt;
    const heldFinal = await managerApi(`/api/leads/${validReferrer.id}/status`, { method: "POST", body: { status: "On Hold", remark: "Customer requested a pause." }, mutation: true });
    assert.equal(heldFinal.heldFromStatus, "Final");
    assert.equal(heldFinal.finalizedAt, commercialFinalizedAt);
    const returnedToSales = await managerApi(`/api/leads/${validReferrer.id}/return-to-sales`, { method: "POST", body: { assigneeId: String(sales.id), instruction: "Customer wants another Sales discussion." }, mutation: true });
    assert.equal(returnedToSales.status, "Follow-up");
    assert.equal(Number(returnedToSales.assignedToId), Number(sales.id));
    assert.equal(returnedToSales.finalizedAt, commercialFinalizedAt);
    assert.ok(returnedToSales.activities.some((item) => item.type === "final_returned_to_sales"));

    const termEdit = await managerApi(`/api/leads/${pending.id}/business-details`, { method: "PATCH", body: { channelPartner: "Local CP test", suryamitra: "Local SM test" }, mutation: true });
    assert.equal(termEdit.channelPartner, "Local CP test");
    assert.equal(termEdit.suryamitra, "Local SM test");
    assert.ok(termEdit.activities.some((item) => item.type === "business_details_updated"));
    const persistedTerms = await managerApi(`/api/leads/${pending.id}`);
    assert.equal(persistedTerms.suryamitra, "Local SM test", "SM must persist and reload from the database");
    await expectStatus(salesApi(`/api/leads/${pending.id}/business-details`, { method: "PATCH", body: { suryamitra: "Sales edited SM" }, mutation: true }), 403);
    await expectStatus(managerApi(`/api/leads/${pending.id}/business-details`, { method: "PATCH", body: { customerName: "Must remain locked" }, mutation: true }), 400);
    const immutable = await managerApi(`/api/leads/${pending.id}`);
    assert.equal(immutable.customerName, unique);
    assert.equal(immutable.phone, "9876543210");
    assert.equal(immutable.channelPartner, "Local CP test");
    const unrelatedRead = await unrelatedApi(`/api/leads/${pending.id}`, { expectedStatus: 403 });
    assert.ok(unrelatedRead.message);
    await expectStatus(unrelatedApi(`/api/leads/${pending.id}/sales-follow-up`, { method: "POST", body: { remark: "Wrong employee" }, assignmentId: salesAssignmentId, mutation: true }), 404);

    const employeeUpdate = await salesApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "Customer agreed in temporary test." }, assignmentId: salesAssignmentId, mutation: true });
    assert.equal(employeeUpdate.status, "Follow-up", "employee remarks do not change business status");
    assert.equal(employeeUpdate.needsCreatorReview, true);
    assert.equal(employeeUpdate.currentAssignmentId, salesAssignmentId);
    const pendingEmployeeReview = await managerApi(`/api/leads/${pending.id}`);
    const submittedActivity = pendingEmployeeReview.activities.find((item) => item.type === "employee_update_submitted");
    assert.ok(submittedActivity, "employee submission has an explicit review target");
    assert.equal(pendingEmployeeReview.needsAssignmentReviewCount, 1);
    const reviewedOneOfTwo = await managerApi(`/api/leads/${pending.id}/schedule-events/${changedEvent.id}/acknowledge`, { method: "POST", mutation: true });
    assert.equal(reviewedOneOfTwo.scheduleReviewCount, 1);
    assert.equal(reviewedOneOfTwo.needsAssignmentReviewCount, 1, "reviewing one schedule update leaves work review pending");
    assert.equal(reviewedOneOfTwo.schedules[0].events.find((item) => item.id === secondChangedEvent.id).acknowledged, false, "a newer event stays pending while the older event is reviewed");
    const reviewedFinalScheduleEvent = await managerApi(`/api/leads/${pending.id}/schedule-events/${secondChangedEvent.id}/acknowledge`, { method: "POST", mutation: true });
    assert.equal(reviewedFinalScheduleEvent.scheduleReviewCount, 0, "reviewing the last schedule event removes the schedule review count");
    assert.equal(reviewedFinalScheduleEvent.needsAssignmentReviewCount, 1, "work review remains pending independently after the schedule badge clears");
    await managerApi(`/api/leads/${pending.id}/update-review`, {
      method: "POST", body: { decision: "acknowledge", expectedVersion: pendingEmployeeReview.version, updateActivityId: Number(String(submittedActivity.id).replace(/^lead-/, "")) }, assignmentId: salesAssignmentId, mutation: true,
    });
    const finalScheduleDate = new Date(nextReviewDate); finalScheduleDate.setUTCDate(finalScheduleDate.getUTCDate() + 1);
    const lastPendingScheduleChange = await salesApi(`/api/leads/${pending.id}/schedules/${closingSchedule.schedules[0].id}`, {
      method: "PATCH", body: { action: "call", date: finalScheduleDate.toISOString().slice(0, 10), time: "11:15", note: "Close this pending review on completion.", reason: "Test pending review closed by lead completion.", expectedVersion: reviewedFinalScheduleEvent.schedules[0].version },
      assignmentId: salesAssignmentId, mutation: true,
    });
    const finalPendingEvent = lastPendingScheduleChange.schedules.flatMap((item) => item.events).find((item) => item.type === "changed" && item.reason === "Test pending review closed by lead completion.");
    assert.ok(finalPendingEvent && !finalPendingEvent.acknowledged);
    assert.equal(lastPendingScheduleChange.lead.scheduleReviewCount, 1);
    await expectStatus(salesApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "Try to set Final", status: "Final" }, assignmentId: salesAssignmentId, mutation: true }), 400);
    const final = await managerApi(`/api/leads/${pending.id}/status`, { method: "POST", body: { status: "Final", remark: "Customer agreement reviewed by manager." }, mutation: true });
    await expectStatus(salesApi(`/api/leads/${pending.id}/status`, { method: "POST", body: { status: "Cancelled", remark: "Employee cannot cancel." }, mutation: true }), 403);
    assert.equal(final.status, "Final");
    assert.equal(final.assignedToId, null);
    assert.equal(final.needsCreatorReview, false);
    assert.equal(final.leadType, "Residential");
    assert.ok(final.activities.some((item) => item.type === "manager_finalized" && item.actorId === Number(manager.id) && item.text === "Customer agreement reviewed by manager."));
    await expectStatus(managerApi(`/api/leads/${pending.id}/final-review`, { method: "POST", body: { decision: "confirm" }, mutation: true }), 404);
    await expectStatus(managerApi(`/api/leads/${pending.id}/manager-remark`, { method: "POST", body: { remark: "Standalone remarks are removed." }, mutation: true }), 404);
    const invalidBatch = await managerApi(`/api/leads/${pending.id}/execution`, { method: "POST", body: { employeeIds: [String(executionEmployees[0].id)], instruction: "Legacy batch input." }, mutation: true, expectedStatus: 400 });
    assert.equal(invalidBatch.code, "LEAD_INVALID");
    const working = await managerApi(`/api/leads/${pending.id}/execution`, {
      method: "POST", body: { employeeId: String(executionEmployees[0].id), instruction: "Begin local execution work." }, mutation: true,
    });
    assert.equal(working.status, "Working");
    const firstWork = working.assignments.find((item) => item.type === "execution" && item.userId === Number(executionEmployees[0].id));
    assert.ok(firstWork);
    assert.equal(firstWork.instruction, "Begin local execution work.");
    assert.equal(working.executionProgress.label, "0 of 1 approved");
    const secondBeforeApproval = await managerApi(`/api/leads/${pending.id}/execution`, { method: "POST", body: { employeeId: String(executionEmployees[1].id) }, mutation: true, expectedStatus: 409 });
    assert.equal(secondBeforeApproval.code, "ACTIVE_EXECUTION_ASSIGNMENT");
    const zeroApprovalCompletion = await managerApi(`/api/leads/${pending.id}/complete`, { method: "POST", body: { completionRemark: "Cannot complete without approved work." }, mutation: true, expectedStatus: 409 });
    assert.equal(zeroApprovalCompletion.code, "NO_APPROVED_EXECUTION");
    const employeeOneLead = await executionApi(`/api/leads/${pending.id}`);
    assert.equal(employeeOneLead.assignments.length, 1);
    assert.equal(employeeOneLead.assignments[0].id, firstWork.id);
    assert.equal(employeeOneLead.assignments[0].instruction, firstWork.instruction);
    const formerSalesHistory = await salesApi(`/api/leads/${pending.id}`);
    assert.equal(formerSalesHistory.isHistoricalAssignment, true, "a lead with no current assignment opens the employee's own read-only history");
    assert.equal(formerSalesHistory.assignment.id, salesAssignmentId);
    await expectStatus(salesApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "Historical work cannot be changed." }, assignmentId: salesAssignmentId, mutation: true }), 409);
    await expectStatus(executionApi(`/api/leads/${pending.id}/status`, { method: "POST", body: { status: "Cancelled", remark: "Unauthorized" }, mutation: true }), 403);
    await expectStatus(executionApi(`/api/leads/${pending.id}/complete`, { method: "POST", body: { completionRemark: "Employee cannot close lead." }, mutation: true }), 403);
    const assignedCounts = await managerApi(`/api/leads?view=Working&search=${encodeURIComponent(unique)}&assignedTo=${executionEmployees[0].id}&page=1&pageSize=10&sortBy=leadDate&sortDirection=desc`);
    assert.equal(assignedCounts.total, 1, "assignment filters count a lead only once");

    const submitted = await executionApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "First employee's work is ready." }, assignmentId: firstWork.id, mutation: true });
    assert.equal(submitted.status, "Working");
    assert.equal(submitted.assignments[0].workStatus, "submitted");
    const afterOneSubmit = await managerApi(`/api/leads/${pending.id}`);
    const rework = await managerApi(`/api/leads/${pending.id}/assignments/${firstWork.id}/review`, { method: "POST", body: { decision: "rework", remark: "Add a photo of the site.", expectedVersion: afterOneSubmit.version }, mutation: true });
    assert.equal(rework.assignments.find((item) => item.id === firstWork.id).workStatus, "rework_requested");
    assert.equal(rework.assignments.find((item) => item.id === firstWork.id).endedAt, null);
    assert.ok(rework.assignments.find((item) => item.id === firstWork.id).events.some((item) => item.type === "rework_requested"));
    const resubmitted = await executionApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "Photo added." }, assignmentId: firstWork.id, mutation: true });
    assert.equal(resubmitted.status, "Working");
    const resubmittedReview = await managerApi(`/api/leads/${pending.id}`);
    const approvedFirst = await managerApi(`/api/leads/${pending.id}/assignments/${firstWork.id}/review`, { method: "POST", body: { decision: "approve", remark: "First work approved.", expectedVersion: resubmittedReview.version }, mutation: true });
    const approvedFirstWork = approvedFirst.assignments.find((item) => item.id === firstWork.id);
    assert.equal(approvedFirstWork.workStatus, "approved");
    assert.ok(approvedFirstWork.endedAt, "approval closes the assignment in the same review transaction");
    assert.equal(approvedFirstWork.rounds.length, 2, "the rework submission and resubmission remain in assignment history");

    const concurrentAssignments = await Promise.allSettled([
      managerApi(`/api/leads/${pending.id}/execution`, { method: "POST", body: { employeeId: String(executionEmployees[1].id), instruction: "Next employee instructions." }, mutation: true }),
      managerApi(`/api/leads/${pending.id}/execution`, { method: "POST", body: { employeeId: String(executionEmployees[1].id), instruction: "Concurrent duplicate request." }, mutation: true }),
    ]);
    assert.equal(concurrentAssignments.filter((item) => item.status === "fulfilled").length, 1, "concurrent requests create one active assignment");
    assert.equal(concurrentAssignments.filter((item) => item.status === "rejected").length, 1);
    const winningAssignment = concurrentAssignments.find((item) => item.status === "fulfilled").value;
    const withSecond = await managerApi(`/api/leads/${pending.id}`);
    const secondWork = withSecond.assignments.find((item) => item.type === "execution" && item.userId === Number(executionEmployees[1].id) && !item.endedAt);
    assert.ok(secondWork);
    assert.equal(secondWork.instruction, winningAssignment.assignments.find((item) => item.id === secondWork.id).instruction, "the persisted instruction matches whichever concurrent request acquired the lead lock first");
    assert.equal(withSecond.assignments.find((item) => item.id === firstWork.id).workStatus, "approved");
    assert.equal(withSecond.executionProgress.label, "1 of 2 approved");
    const activeCompletion = await managerApi(`/api/leads/${pending.id}/complete`, { method: "POST", body: { completionRemark: "Cannot complete active work." }, mutation: true, expectedStatus: 409 });
    assert.equal(activeCompletion.code, "ASSIGNMENTS_UNRESOLVED");
    const secondSubmitted = await nextExecutionApi(`/api/leads/${pending.id}/update-submission`, { method: "POST", body: { remark: "Second employee report." }, assignmentId: secondWork.id, mutation: true });
    assert.equal(secondSubmitted.assignments[0].workStatus, "submitted");
    const secondPendingReview = await managerApi(`/api/leads/${pending.id}`);
    const approvedSecond = await managerApi(`/api/leads/${pending.id}/assignments/${secondWork.id}/review`, { method: "POST", body: { decision: "approve", expectedVersion: secondPendingReview.version }, mutation: true });
    assert.equal(approvedSecond.assignments.find((item) => item.id === secondWork.id).workStatus, "approved");
    assert.ok(approvedSecond.assignments.find((item) => item.id === secondWork.id).endedAt);
    assert.equal(approvedSecond.executionProgress.label, "2 of 2 approved");
    const [workReviewNotice] = await connection.query(
      "INSERT INTO notifications (user_id, type, title, message, reference_id, link) VALUES (?, 'lead_work_returned', 'Test work review', 'Must remain unread after schedule closure.', ?, ?)",
      [manager.id, pending.id, `/leads/${pending.id}`]
    );

    const completed = await managerApi(`/api/leads/${pending.id}/complete`, { method: "POST", body: { completionRemark: "Temporary integration work completed." }, mutation: true });
    assert.equal(completed.status, "Completed");
    const closedScheduleEvent = completed.schedules.flatMap((item) => item.events).find((item) => item.id === finalPendingEvent.id);
    assert.equal(closedScheduleEvent.reviewCloseReason, "lead_completed", "lead completion closes the pending schedule item with an explicit resolution reason");
    assert.ok(closedScheduleEvent.reviewClosedAt, "schedule resolution time is retained");
    assert.equal(closedScheduleEvent.acknowledged, false, "system closure is not falsely attributed as a manager acknowledgement");
    assert.equal(completed.scheduleReviewCount, 0, "the completed lead header receives no stale schedule review count");
    assert.equal(completed.schedules.find((item) => item.id === closingSchedule.schedules[0].id).pendingReviewCount, 0);
    const completedNeedsReview = await managerApi(`/api/leads?view=Completed&needsReviewOnly=true&search=${encodeURIComponent(unique)}`);
    assert.equal(completedNeedsReview.total, 0, "a completed lead no longer appears in actionable schedule review filtering");
    const [[unreadScheduleNotices]] = await connection.query("SELECT COUNT(*) AS count FROM notifications WHERE reference_id = ? AND is_read = 0 AND type IN ('lead_schedule_changed','lead_schedule_cancelled','lead_schedule_review')", [pending.id]);
    assert.equal(Number(unreadScheduleNotices.count), 0, "completion resolves only the lead's schedule notifications");
    const [[unreadWorkNotice]] = await connection.query("SELECT COUNT(*) AS count FROM notifications WHERE id = ? AND is_read = 0", [workReviewNotice.insertId]);
    assert.equal(Number(unreadWorkNotice.count), 1, "completion leaves unrelated work review notifications unchanged");
    const completedAssignmentHistory = await nextExecutionApi(`/api/leads/${pending.id}/history/${secondWork.id}`);
    assert.equal(completedAssignmentHistory.assignment.outcome, "Approved", "assignment outcome is separate from overall completion");
    assert.equal(completedAssignmentHistory.overallLeadStatus, "Completed");
    assert.ok(completed.completedAt);
    assert.equal(completed.assignments.at(-1).endedAt !== null, true);
    assert.equal(completed.customerName, unique, "customer fields remain unchanged");
    assert.equal(completed.channelPartner, "Local CP test");
    assert.equal(completed.suryamitra, "Local SM test");
    assert.equal(completed.assignments.length, 3);
    await expectStatus(managerApi(`/api/leads/${pending.id}/manager-remark`, { method: "POST", body: { remark: "Standalone remarks are removed." }, mutation: true }), 404);
    assert.equal(completed.activities.some((item) => item.type === "sales_on_hold"), false);
    assert.ok(completed.activities.some((item) => item.type === "manager_finalized"));
    await expectStatus(managerApi(`/api/leads/${pending.id}/business-details`, { method: "PATCH", body: { channelPartner: "Must remain read-only." }, mutation: true }), 409);
    await expectStatus(managerApi(`/api/leads/${pending.id}/status`, { method: "POST", body: { status: "Final", remark: "Must not reopen." }, mutation: true }), 409);
    await expectStatus(salesApi(`/api/leads/${pending.id}`, { method: "DELETE", mutation: true }), 403);
    assert.equal((await managerApi(`/api/leads/${pending.id}`)).status, "Completed", "rejected edits and employee deletion leave the completed lead intact");

    const counts = await managerApi(`/api/leads?view=Completed&search=${encodeURIComponent(unique)}&page=1&pageSize=10&sortBy=leadDate&sortDirection=desc`);
    assert.equal(counts.total, 1);
    assert.ok(counts.counts.Completed >= 1);

    const [notifications] = await connection.query(
      "SELECT user_id, type, link FROM notifications WHERE reference_id = ? AND type LIKE 'lead_%' ORDER BY id", [pending.id]
    );
    assert.ok(notifications.some((item) => Number(item.user_id) === Number(sales.id) && item.type === "lead_assigned" && item.link === `/employee-leads/${pending.id}?assignmentId=${salesAssignmentId}`));
    assert.ok(notifications.some((item) => Number(item.user_id) === Number(manager.id) && item.type === "lead_manager_review" && item.link === `/leads/${pending.id}?reviewAssignmentId=${salesAssignmentId}`));
    assert.ok(notifications.some((item) => Number(item.user_id) === Number(executionEmployees[0].id) && item.type === "lead_execution_assigned" && item.link === `/employee-leads/${pending.id}?assignmentId=${firstWork.id}`));
    assert.ok(notifications.some((item) => Number(item.user_id) === Number(executionEmployees[1].id) && item.type === "lead_execution_assigned"));
    assert.ok(notifications.some((item) => Number(item.user_id) === Number(executionEmployees[0].id) && item.type === "lead_work_returned"));
    for (const employee of executionEmployees.slice(0, 2)) {
      const [countRows] = await connection.query("SELECT COUNT(*) AS count FROM notifications WHERE reference_id=? AND user_id=? AND type='lead_execution_assigned'", [pending.id, employee.id]);
      assert.equal(Number(countRows[0].count), 1, "each sequential assignment has one employee notification");
    }
    const assignmentNotification = await nextExecutionApi("/api/notifications");
    assert.ok(assignmentNotification.notifications.some((item) => item.type === "lead_execution_assigned" && item.reference_id === Number(pending.id) && item.link === `/employee-leads/${pending.id}/history/${secondWork.id}`), "employee notification resolves to the approved assignment history");
    const creatorNotification = await managerApi("/api/notifications");
    assert.ok(creatorNotification.notifications.some((item) => item.type === "lead_manager_review" && item.reference_id === Number(pending.id)), "creator notification is available to the polling notification UI");

    customerNames.push(`${unique}-ASSIGNED`);
    const createdWithAssignee = await managerApi("/api/leads", { method: "POST", body: { ...createBody, customerName: `${unique}-ASSIGNED`, assignedToId: String(sales.id) }, mutation: true, expectedStatus: 201 });
    leadIds.push(createdWithAssignee.id);
    assert.equal(createdWithAssignee.status, "Follow-up", "creation with Sales assignee begins Follow-up, never Working");
    assert.equal(createdWithAssignee.assignments.length, 1);
    const cancelledFinal = await managerApi(`/api/leads/${createdWithAssignee.id}/status`, { method: "POST", body: { status: "Final", remark: "Final decision before cancellation." }, mutation: true });
    const cancelledFinalizedAt = cancelledFinal.finalizedAt;
    const cancelledLead = await managerApi(`/api/leads/${createdWithAssignee.id}/status`, { method: "POST", body: { status: "Cancelled", remark: "Customer cancelled the request." }, mutation: true });
    assert.equal(cancelledLead.status, "Cancelled");
    assert.equal(cancelledLead.finalizedAt, cancelledFinalizedAt);
    assert.equal(cancelledLead.assignments.at(-1).endedAt !== null, true);
    await expectStatus(salesApi(`/api/leads/${createdWithAssignee.id}/update-submission`, { method: "POST", body: { remark: "Former Sales assignee." }, assignmentId: createdWithAssignee.currentAssignmentId, mutation: true }), 409);

    customerNames.push(`${unique}-WORK-CANCELLED`);
    const workingCancelledLead = await managerApi("/api/leads", { method: "POST", body: { ...createBody, customerName: `${unique}-WORK-CANCELLED`, assignedToId: String(sales.id) }, mutation: true, expectedStatus: 201 });
    leadIds.push(workingCancelledLead.id);
    const workCancelledFinal = await managerApi(`/api/leads/${workingCancelledLead.id}/status`, { method: "POST", body: { status: "Final", remark: "Ready for execution." }, mutation: true });
    const zeroApprovalWork = await managerApi(`/api/leads/${workingCancelledLead.id}/execution`, { method: "POST", body: { employeeId: String(executionEmployees[0].id), instruction: "Begin installation." }, mutation: true });
    const blockedCompletion = await managerApi(`/api/leads/${workingCancelledLead.id}/complete`, { method: "POST", body: { completionRemark: "No work has been approved." }, mutation: true, expectedStatus: 409 });
    assert.equal(blockedCompletion.code, "NO_APPROVED_EXECUTION");
    const workCancelledResult = await managerApi(`/api/leads/${workingCancelledLead.id}/status`, { method: "POST", body: { status: "Cancelled", remark: "Customer cancelled during execution." }, mutation: true });
    assert.equal(workCancelledResult.status, "Cancelled");
    assert.equal(workCancelledResult.finalizedAt, workCancelledFinal.finalizedAt);
    assert.equal(workCancelledResult.assignments.at(-1).endedAt !== null, true);
    assert.equal(workCancelledResult.assignments.at(-1).workStatus, "ended");
    assert.equal(workCancelledResult.assignments.at(-1).endedReason, "Customer cancelled during execution.");
    await expectStatus(executionApi(`/api/leads/${workingCancelledLead.id}/update-submission`, { method: "POST", body: { remark: "Former execution assignee." }, assignmentId: zeroApprovalWork.currentAssignmentId, mutation: true }), 409);

    // A task notification may share the same numeric reference_id; deletion
    // must remove only the verified lead notification types.
    const [crossModuleNotice] = await connection.query(
      "INSERT INTO notifications (user_id, type, title, message, reference_id, link) VALUES (?, 'task_assigned', 'Test task notice', 'Must survive lead deletion.', ?, '/tasks')",
      [manager.id, pending.id]
    );
    crossModuleNotificationId = crossModuleNotice.insertId;
    await expectStatus(salesApi(`/api/leads/${pending.id}`, { method: "DELETE", mutation: true }), 403);
    assert.equal((await managerApi(`/api/leads/${pending.id}`)).id, pending.id, "unauthorized delete attempts leave the lead available");
    const [[protectedAccounts]] = await connection.query("SELECT (SELECT COUNT(*) FROM users WHERE id IN (?, ?)) AS users, (SELECT COUNT(*) FROM employees WHERE user_id = ?) AS employees, (SELECT COUNT(*) FROM departments WHERE id = ?) AS departments", [manager.id, sales.id, sales.id, sales.department_id]);
    assert.equal(Number(protectedAccounts.users), 2);
    assert.equal(Number(protectedAccounts.employees), 1);
    assert.equal(Number(protectedAccounts.departments), 1);
    const deleted = await managerApi(`/api/leads/${pending.id}`, { method: "DELETE", mutation: true });
    assert.equal(deleted.message, "Lead permanently deleted.");
    await expectStatus(managerApi(`/api/leads/${pending.id}`), 404);
    for (const table of ["lead_activities", "lead_assignment_events", "lead_assignments", "lead_sales_followups", "lead_sales_followup_events"]) {
      const [[remaining]] = await connection.query(`SELECT COUNT(*) AS count FROM ${table} WHERE lead_id = ?`, [pending.id]);
      assert.equal(Number(remaining.count), 0, `${table} rows are removed with their lead`);
    }
    const [[remainingLeadNotices]] = await connection.query("SELECT COUNT(*) AS count FROM notifications WHERE reference_id = ? AND type IN ('lead_assigned','lead_assignment_ended','lead_completed','lead_execution_assigned','lead_finalized','lead_manager_review','lead_schedule_cancelled','lead_schedule_changed','lead_schedule_review','lead_update_returned','lead_update_reviewed','lead_work_approved','lead_work_returned')", [pending.id]);
    assert.equal(Number(remainingLeadNotices.count), 0, "lead notifications and their read state are removed");
    const [[preservedTaskNotice]] = await connection.query("SELECT COUNT(*) AS count FROM notifications WHERE id = ? AND reference_id = ?", [crossModuleNotificationId, pending.id]);
    assert.equal(Number(preservedTaskNotice.count), 1, "a task notification with the same reference_id remains untouched");
    const [[unrelatedLead]] = await connection.query("SELECT COUNT(*) AS count FROM leads WHERE id = ?", [createdWithAssignee.id]);
    assert.equal(Number(unrelatedLead.count), 1, "an unrelated lead remains untouched");

    customerNames.push(`${unique}-DELETE-RACE`);
    const raceLead = await managerApi("/api/leads", { method: "POST", body: { ...createBody, customerName: `${unique}-DELETE-RACE`, assignedToId: String(sales.id) }, mutation: true, expectedStatus: 201 });
    leadIds.push(raceLead.id);
    const racingScheduleDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const [raceDelete, raceSchedule] = await Promise.allSettled([
      managerApi(`/api/leads/${raceLead.id}`, { method: "DELETE", mutation: true }),
      salesApi(`/api/leads/${raceLead.id}/schedules`, { method: "POST", body: { action: "call", date: racingScheduleDate, time: "10:30", note: "Concurrent deletion test." }, assignmentId: raceLead.currentAssignmentId, mutation: true }),
    ]);
    assert.equal(raceDelete.status, "fulfilled", "the manager deletion wins or waits for the serialized schedule transaction");
    if (raceSchedule.status === "rejected") assert.match(raceSchedule.reason.message, /returned 404/, "a schedule write that follows deletion is rejected as unavailable");
    const [[raceLeadRows]] = await connection.query("SELECT COUNT(*) AS count FROM leads WHERE id = ?", [raceLead.id]);
    const [[raceScheduleRows]] = await connection.query("SELECT COUNT(*) AS count FROM lead_sales_followups WHERE lead_id = ?", [raceLead.id]);
    assert.equal(Number(raceLeadRows.count) + Number(raceScheduleRows.count), 0, "a concurrent schedule cannot leave an orphan after deletion");
  } finally {
    if (managerUserId && managerOriginalAvatar !== undefined) await connection.query("UPDATE users SET avatar_preset_id = ? WHERE id = ?", [managerOriginalAvatar, managerUserId]);
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    if (customerNames.length) {
      const placeholders = customerNames.map(() => "?").join(",");
      const [rows] = await connection.query(
        `SELECT id FROM leads WHERE created_by_user_id = ? AND initial_remark = ? AND customer_name IN (${placeholders})`,
        [managerUserId, "Temporary local API integration test.", ...customerNames]
      );
      for (const row of rows) if (!leadIds.some((id) => Number(id) === Number(row.id))) leadIds.push(row.id);
    }
    if (crossModuleNotificationId) await connection.query("DELETE FROM notifications WHERE id = ?", [crossModuleNotificationId]);
    for (const leadId of leadIds) {
      await connection.query("DELETE FROM lead_sales_followup_events WHERE lead_id = ?", [leadId]);
      await connection.query("DELETE FROM lead_sales_followups WHERE lead_id = ?", [leadId]);
      await connection.query("DELETE FROM notifications WHERE reference_id = ? AND type LIKE 'lead_%'", [leadId]);
      await connection.query("DELETE FROM lead_assignment_events WHERE lead_id = ?", [leadId]);
      await connection.query("DELETE FROM lead_activities WHERE lead_id = ?", [leadId]);
      await connection.query("DELETE FROM lead_assignments WHERE lead_id = ?", [leadId]);
      await connection.query("DELETE FROM leads WHERE id = ?", [leadId]);
    }
    for (const hash of sessionHashes) await connection.query("DELETE FROM sessions WHERE session_token = ?", [hash]);
    if (sessionHashes.length) {
      const [remaining] = await connection.query(`SELECT COUNT(*) AS count FROM sessions WHERE session_token IN (${sessionHashes.map(() => "?").join(",")})`, sessionHashes);
      assert.equal(Number(remaining[0].count), 0, "temporary test sessions must be removed");
    }
    if (leadIds.length) {
      const placeholders = leadIds.map(() => "?").join(",");
      const [[remainingActivities]] = await connection.query(`SELECT COUNT(*) AS count FROM lead_activities WHERE lead_id IN (${placeholders})`, leadIds);
      const [[remainingAssignmentEvents]] = await connection.query(`SELECT COUNT(*) AS count FROM lead_assignment_events WHERE lead_id IN (${placeholders})`, leadIds);
      const [[remainingAssignments]] = await connection.query(`SELECT COUNT(*) AS count FROM lead_assignments WHERE lead_id IN (${placeholders})`, leadIds);
      const [[remainingNotifications]] = await connection.query(`SELECT COUNT(*) AS count FROM notifications WHERE reference_id IN (${placeholders}) AND type LIKE ?`, [...leadIds, "lead_%"]);
      const [[remainingSchedules]] = await connection.query(`SELECT COUNT(*) AS count FROM lead_sales_followups WHERE lead_id IN (${placeholders})`, leadIds);
      const [[remainingScheduleEvents]] = await connection.query(`SELECT COUNT(*) AS count FROM lead_sales_followup_events WHERE lead_id IN (${placeholders})`, leadIds);
      assert.equal(Number(remainingActivities.count) + Number(remainingAssignmentEvents.count) + Number(remainingAssignments.count) + Number(remainingNotifications.count) + Number(remainingSchedules.count) + Number(remainingScheduleEvents.count), 0, "temporary lead, assignment, schedule history, and notifications must be removed");
    }
    await connection.end();
    await db.promise().end();
  }
});

async function createSession(connection, userId, createdHashes) {
  const token = crypto.randomBytes(32).toString("hex");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  await connection.query("INSERT INTO sessions (user_id, session_token, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))", [userId, hash]);
  createdHashes.push(hash);
  return token;
}

async function apiRequest(origin, url, token, options = {}) {
  const headers = { Cookie: `session=${token}` };
  if (options.mutation) {
    headers.Origin = "http://localhost:5173";
    headers["Idempotency-Key"] = options.idempotencyKey || crypto.randomUUID();
  }
  if (options.assignmentId) headers["X-Lead-Assignment-Id"] = String(options.assignmentId);
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${origin}${url}`, { method: options.method || "GET", headers, body: options.body ? JSON.stringify(options.body) : undefined });
  const data = await response.json();
  assert.equal(response.status, options.expectedStatus || 200, `${options.method || "GET"} ${url} returned ${response.status}: ${data.message || ""}`);
  return data;
}

async function expectStatus(promise, expectedStatus) {
  await assert.rejects(promise, new RegExp(`returned ${expectedStatus}`));
}
