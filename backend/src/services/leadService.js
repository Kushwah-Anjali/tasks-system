const db = require("../config/db");
const policy = require("./leadPolicy");
// Lead DATETIME values are represented as Asia/Kolkata wall-clock time.
// UTC_TIMESTAMP plus a fixed offset avoids depending on the MySQL session timezone.
const KOLKATA_TIMESTAMP_SQL = "DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 330 MINUTE)";
const { leadStatusLabel, contactActionLabel } = require("./leadPresentation");
const { presentActivity } = require("./leadActivityPresentation");
const { assignmentRounds, calendarDays } = require("./assignmentTiming");

const SCHEDULE_REVIEW_EVENT_TYPES = "'created','changed','outcome'";
const scheduleReviewEventPredicate = (eventAlias, leadAlias) => `${eventAlias}.manager_acknowledged_at IS NULL AND ${eventAlias}.review_close_reason IS NULL AND ${eventAlias}.event_type IN (${SCHEDULE_REVIEW_EVENT_TYPES}) AND ${leadAlias}.status <> 'Completed'`;

const SORT_COLUMNS = {
  customerName: "l.customer_name",
  address: "l.address",
  leadType: "l.lead_type",
  createdBy: "creator.full_name",
  // Stable workflow order used by both the manager list and its export.
  status: "FIELD(l.status, 'Pending', 'Follow-up', 'On Hold', 'Final', 'Working', 'Completed', 'Cancelled')",
  leadDate: "l.lead_date",
  nextFollowUp: "(SELECT MIN(active_schedule.scheduled_date) FROM lead_sales_followups active_schedule WHERE active_schedule.lead_id = l.id AND active_schedule.status = 'pending' AND (active_schedule.assignment_id IS NULL OR EXISTS (SELECT 1 FROM lead_assignments schedule_assignment WHERE schedule_assignment.id = active_schedule.assignment_id AND schedule_assignment.assignment_type = 'sales' AND schedule_assignment.ended_at IS NULL)) AND l.status IN ('Pending','Follow-up'))",
  assignedToName: "(SELECT GROUP_CONCAT(assigned_user.full_name ORDER BY assigned_user.full_name SEPARATOR ', ') FROM lead_assignments assigned_work INNER JOIN users assigned_user ON assigned_user.id = assigned_work.user_id WHERE assigned_work.lead_id = l.id AND assigned_work.ended_at IS NULL)",
  latestRemark: "l.latest_remark",
  referral: "CONCAT_WS(' ', NULLIF(l.source, ''), NULLIF(l.source_detail, ''), NULLIF((SELECT source_member.full_name FROM users source_member WHERE source_member.id = l.source_team_member_user_id), ''), NULLIF(l.referred_by, ''), NULLIF(l.referrer_phone, ''), NULLIF(l.channel_partner, ''), NULLIF(l.suryamitra, ''))",
  ageDays: "GREATEST(0, DATEDIFF(CASE WHEN l.status = 'Completed' AND l.completed_at IS NOT NULL THEN DATE(l.completed_at) ELSE DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 330 MINUTE)) END, DATE(l.created_at)))",
};

// All cooperating lead transactions acquire this before lead/assignment locks.
// Legacy triggers use the same mutex; the application never writes their registry.
const lockCustomerMobileMutex = async (connection) => {
  try {
    const [engines] = await connection.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('leads','lead_mobile_mutex') AND ENGINE = 'InnoDB'");
    if (engines.length !== 2) throw new Error('Invalid guard engines');
    const [rows] = await connection.query("SELECT id FROM lead_mobile_mutex WHERE id = ? FOR UPDATE", [1]);
    if (rows.length !== 1) throw new Error('Missing mutex');
  } catch (error) {
    if (['ER_LOCK_WAIT_TIMEOUT', 'ER_LOCK_DEADLOCK'].includes(error.code)) throw error;
    throw new policy.LeadError("Customer mobile mutex is missing, inaccessible, or not InnoDB.", 503, "CUSTOMER_MOBILE_MUTEX_REQUIRED");
  }
};
const assertCustomerMobilesUnused = async (connection, phone, alternatePhone, role, excludeId = null) => {
  // FOR UPDATE is a current read, not an earlier repeatable-read snapshot.
  const [rows] = await connection.query("SELECT id, customer_name, status, customer_phone, customer_alternate_phone FROM leads WHERE (? IS NULL OR id <> ?) FOR UPDATE", [excludeId, excludeId]);
  const submitted = [{ field: "phone", value: phone }, { field: "alternatePhone", value: alternatePhone }].filter((item) => item.value);
  const matches = new Map();
  for (const item of submitted) for (const row of rows) {
    const found = [row.customer_phone, row.customer_alternate_phone].some((stored) => policy.normalizeCustomerPhone(stored || "") === item.value);
    if (!found) continue;
    const id = Number(row.id);
    const match = matches.get(id) || { leadId: id, leadReference: `L-${id}`, customerName: row.customer_name, status: row.status, matchedNumbers: [] };
    if (!match.matchedNumbers.includes(item.value)) match.matchedNumbers.push(item.value);
    matches.set(id, match);
  }
  if (matches.size) {
    const error = new policy.LeadError("A lead with this mobile number already exists.", 409, "CUSTOMER_MOBILE_DUPLICATE", submitted.find((item) => [...matches.values()].some((match) => match.matchedNumbers.includes(item.value)))?.field || "phone");
    error.matches = [...matches.values()].map((match) => ({ ...match, matchedNumbers: match.matchedNumbers.map((value) => ({ number: value, field: submitted.find((item) => item.value === value)?.field })) }));
    // Sales receives only a small summary and the number submitted in this request.
    if (role !== "manager") error.matches = error.matches.map(({ leadId, leadReference, customerName, status, matchedNumbers }) => ({ leadId, leadReference, customerName, status, matchedNumbers }));
    throw error;
  }
};

const withTransaction = async (work) => {
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    await lockCustomerMobileMutex(connection);
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch { /* Keep the original failure. */ }
    if (["ER_LOCK_WAIT_TIMEOUT", "ER_LOCK_DEADLOCK"].includes(error.code)) throw new policy.LeadError("The lead could not be saved because another database transaction is busy. Please try again.", 503, "LEAD_TRANSACTION_BUSY");
    throw error;
  } finally { connection.release(); }
};

const lockLead = async (connection, leadId) => {
  const [rows] = await connection.query(
    `SELECT l.*, initial_department.name AS initial_department_name,
            current_department.name AS current_department_name
     FROM leads l
     INNER JOIN departments initial_department ON initial_department.id = l.department_id
     LEFT JOIN departments current_department ON current_department.id = l.current_department_id
     WHERE l.id = ? LIMIT 1 FOR UPDATE`, [leadId]
  );
  if (!rows.length) throw new policy.LeadError("Lead not found.", 404, "NOT_FOUND");
  return rows[0];
};
const assertLeadMutable = (lead, { allowCancelled = false, allowCompleted = false } = {}) => {
  if (lead.status === "Completed" && !allowCompleted) throw new policy.LeadError("This lead is completed and can no longer be changed.", 409, "LEAD_COMPLETED");
  if (lead.status === "Cancelled" && !allowCancelled) throw new policy.LeadError("This lead is cancelled and can no longer be changed.", 409, "LEAD_CANCELLED");
};

const lockCurrentAssignment = async (connection, leadId) => {
  const [rows] = await connection.query(
    `SELECT a.*, d.name AS department_name
     FROM lead_assignments a
     INNER JOIN departments d ON d.id = a.department_id
     WHERE a.lead_id = ? AND a.ended_at IS NULL
     ORDER BY a.id DESC LIMIT 1 FOR UPDATE`, [leadId]
  );
  return rows[0] || null;
};

const lockActiveSalesAssignments = async (connection, leadId) => {
  const [rows] = await connection.query(
    `SELECT a.*, d.name AS department_name
     FROM lead_assignments a INNER JOIN departments d ON d.id = a.department_id
     WHERE a.lead_id = ? AND a.assignment_type = 'sales' AND a.ended_at IS NULL
     ORDER BY a.id ASC FOR UPDATE`, [leadId]
  );
  return rows;
};

const ensurePreviousSalesAssignmentApproved = async (connection, leadId) => {
  const [rows] = await connection.query(
    "SELECT id, work_status, ended_at FROM lead_assignments WHERE lead_id = ? AND assignment_type = 'sales' ORDER BY id DESC LIMIT 1 FOR UPDATE",
    [leadId]
  );
  const previous = rows[0];
  if (previous && (previous.work_status !== "approved" || !previous.ended_at)) {
    throw new policy.LeadError("The previous Sales assignment must be approved and closed before another employee can be assigned.", 409, "PREVIOUS_SALES_UNRESOLVED");
  }
};

const lockCurrentAssignments = async (connection, leadId) => {
  const [rows] = await connection.query(
    `SELECT a.*, d.name AS department_name
     FROM lead_assignments a INNER JOIN departments d ON d.id = a.department_id
     WHERE a.lead_id = ? AND a.ended_at IS NULL ORDER BY a.id ASC FOR UPDATE`, [leadId]
  );
  return rows;
};

const lockAssignment = async (connection, leadId, assignmentId) => {
  const [rows] = await connection.query(
    `SELECT a.*, d.name AS department_name FROM lead_assignments a
     INNER JOIN departments d ON d.id = a.department_id
     WHERE a.id = ? AND a.lead_id = ? LIMIT 1 FOR UPDATE`, [assignmentId, leadId]
  );
  if (!rows.length) throw new policy.LeadError("Assignment not found.", 404, "NOT_FOUND");
  return rows[0];
};

const lockActiveSalesAssignmentForUser = async (connection, leadId, userId) => {
  const [rows] = await connection.query(
    `SELECT a.*, d.name AS department_name FROM lead_assignments a
     INNER JOIN departments d ON d.id = a.department_id
     WHERE a.lead_id = ? AND a.user_id = ? AND a.assignment_type = 'sales' AND a.ended_at IS NULL
     ORDER BY a.id DESC LIMIT 1 FOR UPDATE`, [leadId, userId]
  );
  return rows[0] || null;
};

const ensureUnusedRequest = async (connection, requestKey) => {
  const [rows] = await connection.query("SELECT id FROM lead_activities WHERE request_key = ? LIMIT 1 FOR UPDATE", [requestKey]);
  if (rows.length) throw new policy.LeadError("This request was already processed. Refresh the lead.", 409, "DUPLICATE_REQUEST");
};
const ensureUnusedScheduleRequest = async (connection, requestKey) => {
  await ensureUnusedRequest(connection, requestKey);
  const [rows] = await connection.query("SELECT id FROM lead_sales_followup_events WHERE request_key = ? LIMIT 1 FOR UPDATE", [requestKey]);
  if (rows.length) throw new policy.LeadError("This schedule request was already processed. Refresh the lead.", 409, "DUPLICATE_REQUEST");
};

const addActivity = async (connection, { leadId, actorId, type, message, metadata = null, requestKey }) => {
  await connection.query(
    `INSERT INTO lead_activities (lead_id, actor_user_id, event_type, message, metadata, request_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ${KOLKATA_TIMESTAMP_SQL})`,
    [leadId, actorId, type, message, metadata === null ? null : JSON.stringify(metadata), requestKey]
  );
};

const notify = async (connection, { recipientId, actorId, leadId, assignmentId = null, scheduleId = null, scheduleEventId = null, type, title, message }) => {
  if (!recipientId || Number(recipientId) === Number(actorId)) return;
  const [recipients] = await connection.query("SELECT role FROM users WHERE id = ? LIMIT 1", [recipientId]);
  if (!recipients.length) return;
  const reviewQuery = scheduleEventId ? `?reviewScheduleId=${scheduleEventId}${scheduleId ? `&scheduleId=${scheduleId}` : ""}` : scheduleId ? `?reviewScheduleId=${scheduleId}` : assignmentId ? `?reviewAssignmentId=${assignmentId}` : "";
  const link = recipients[0].role === "manager"
    ? `/leads/${leadId}${reviewQuery}`
    : assignmentId && ["lead_work_approved", "lead_assignment_ended", "lead_completed"].includes(type)
      ? `/employee-leads/${leadId}/history/${assignmentId}`
      : `/employee-leads/${leadId}${assignmentId ? `?assignmentId=${assignmentId}${scheduleId ? `&scheduleId=${scheduleId}` : ""}` : ""}`;
  await connection.query(
    `INSERT INTO notifications (user_id, type, title, message, reference_id, link)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [recipientId, type, title, String(message || "").slice(0, 255), leadId, link]
  );
};

const addAssignmentEvent = async (connection, { assignmentId, leadId, actorId, type, message, metadata = null, requestKey }) => {
  await connection.query(
    `INSERT INTO lead_assignment_events
       (assignment_id, lead_id, actor_user_id, event_type, message, metadata, request_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ${KOLKATA_TIMESTAMP_SQL})`,
    [assignmentId, leadId, actorId, type, message, metadata === null ? null : JSON.stringify(metadata), requestKey]
  );
};

const salesDepartment = async (connection, lock = false) => {
  const [rows] = await connection.query(`SELECT id, name FROM departments WHERE LOWER(TRIM(name)) = 'sales' LIMIT 1${lock ? " FOR UPDATE" : ""}`);
  if (!rows.length) throw new policy.LeadError("Sales department is not configured.", 409, "SALES_DEPARTMENT_MISSING");
  return rows[0];
};

const getActiveSalesEmployee = async (connection, userId, lock = false) => {
  const [rows] = await connection.query(
    `SELECT u.id, u.full_name, e.department_id, d.name AS department_name
     FROM users u
     INNER JOIN employees e ON e.user_id = u.id
     INNER JOIN departments d ON d.id = e.department_id
     WHERE u.id = ? AND u.role IN ('employee', 'department_manager') AND u.status = 'approved' AND u.is_active = 1
       AND LOWER(TRIM(d.name)) = 'sales'
     LIMIT 1${lock ? " FOR UPDATE" : ""}`, [userId]
  );
  if (!rows.length) throw new policy.LeadError("Choose an active employee in Sales.", 422, "INVALID_ASSIGNEE");
  return rows[0];
};

const insertAssignment = async (connection, { leadId, employee, departmentId, type, actorId, instruction }) => {
  const [result] = await connection.query(
    `INSERT INTO lead_assignments
       (lead_id, user_id, department_id, assignment_type, assigned_by_user_id, instruction, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ${KOLKATA_TIMESTAMP_SQL})`,
    [leadId, employee.id, departmentId, type, actorId, instruction || null]
  );
  return result.insertId;
};

const endAssignment = async (connection, assignment, reason) => {
  if (!assignment) return;
  await connection.query(`UPDATE lead_assignments SET ended_at = ${KOLKATA_TIMESTAMP_SQL}, ended_reason = ? WHERE id = ? AND ended_at IS NULL`, [reason || null, assignment.id]);
};
const resolvePendingSalesSchedules = async (connection, lead, actorId, reason, requestKey) => {
  const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' FOR UPDATE", [lead.id]);
  for (const schedule of rows) {
    await connection.query(`UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = ${KOLKATA_TIMESTAMP_SQL}, updated_by_user_id = ?, version = version + 1 WHERE id = ?`, [actorId, schedule.id]);
    await insertScheduleEvent(connection, { scheduleId: schedule.id, leadId: lead.id, assignmentId: schedule.assignment_id, actorId, type: "cancelled", previousDate: schedule.scheduled_date, previousTime: schedule.scheduled_time, date: schedule.scheduled_date, time: schedule.scheduled_time, action: schedule.action, note: schedule.note, reason, manager: true, requestKey: `${requestKey}_schedule_${schedule.id}` });
    if (schedule.assignment_id) {
      const [owners] = await connection.query("SELECT user_id FROM lead_assignments WHERE id = ?", [schedule.assignment_id]);
      if (owners.length) await notify(connection, { recipientId: owners[0].user_id, actorId, leadId: lead.id, assignmentId: schedule.assignment_id, scheduleId: schedule.id, type: "lead_schedule_cancelled", title: "Appointment cancelled", message: `The Sales appointment for ${lead.customer_name} was cancelled because the lead left Sales follow-up. ${reason}` });
    }
  }
};

const parseMetadata = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return null; }
};

const scheduleEventLabel = (type) => ({ created: "Schedule created", changed: "Schedule changed", outcome: "Contact outcome", cancelled: "Schedule cancelled" })[type] || "Schedule update";
const loadLeadSchedules = async (connection, leadId, assignmentIds = null) => {
  const leadIds = Array.isArray(leadId) ? leadId : [leadId];
  if (!leadIds.length) return [];
  const params = [...leadIds];
  let assignmentFilter = "";
  if (assignmentIds) {
    if (!assignmentIds.length) return [];
    assignmentFilter = ` AND s.assignment_id IN (${assignmentIds.map(() => "?").join(",")})`;
    params.push(...assignmentIds);
  }
  const [schedules] = await connection.query(
    `SELECT s.*, creator.full_name AS created_by_name, updater.full_name AS updated_by_name,
            a.user_id AS assigned_user_id, COALESCE(employee.full_name, responsible.full_name) AS employee_name,
            (SELECT COUNT(*) FROM lead_sales_followup_events e
             WHERE e.schedule_id = s.id AND ${scheduleReviewEventPredicate("e", "schedule_lead")}) AS pending_review_count
     FROM lead_sales_followups s
     LEFT JOIN users creator ON creator.id = s.created_by_user_id
     LEFT JOIN users updater ON updater.id = s.updated_by_user_id
     LEFT JOIN lead_assignments a ON a.id = s.assignment_id
     LEFT JOIN users employee ON employee.id = a.user_id
     LEFT JOIN leads schedule_lead ON schedule_lead.id = s.lead_id
     LEFT JOIN users responsible ON responsible.id = schedule_lead.created_by_user_id
     WHERE s.lead_id IN (${leadIds.map(() => "?").join(",")})${assignmentFilter} ORDER BY s.id DESC`, params
  );
  if (!schedules.length) return [];
  const ids = schedules.map((item) => Number(item.id));
  const [events] = await connection.query(
    `SELECT e.*, actor.full_name AS actor_name, acknowledger.full_name AS manager_acknowledged_by
     FROM lead_sales_followup_events e LEFT JOIN users actor ON actor.id = e.actor_user_id
     LEFT JOIN users acknowledger ON acknowledger.id = e.manager_acknowledged_by_user_id
     WHERE e.schedule_id IN (${ids.map(() => "?").join(",")}) ORDER BY e.id ASC`, ids
  );
  return schedules.map((item) => ({
    id: Number(item.id), leadId: Number(item.lead_id), assignmentId: item.assignment_id == null ? null : Number(item.assignment_id),
    employeeId: item.assigned_user_id == null ? null : Number(item.assigned_user_id), employeeName: item.employee_name || null,
    action: item.action || null, date: String(item.scheduled_date).slice(0, 10), time: item.scheduled_time ? String(item.scheduled_time).slice(0, 5) : null,
    note: item.note || "", status: item.status, version: Number(item.version), createdBy: item.created_by_name,
    updatedBy: item.updated_by_name, pendingReviewCount: Number(item.pending_review_count || 0),
    events: events.filter((event) => Number(event.schedule_id) === Number(item.id)).map((event) => ({
      id: Number(event.id), type: event.event_type, label: scheduleEventLabel(event.event_type), actorId: Number(event.actor_user_id), actorName: event.actor_name,
      previousDate: event.previous_date, previousTime: event.previous_time ? String(event.previous_time).slice(0, 5) : null, previousAction: event.previous_action || null,
      date: event.new_date, time: event.new_time ? String(event.new_time).slice(0, 5) : null,
      action: event.action, note: event.note || "", reason: event.reason || "", outcome: event.outcome || "",
      createdAt: event.created_at, acknowledged: Boolean(event.manager_acknowledged_at), acknowledgedAt: event.manager_acknowledged_at,
      acknowledgedBy: event.manager_acknowledged_by || null, reviewClosedAt: event.review_closed_at || null,
      reviewCloseReason: event.review_close_reason || null,
    })),
  }));
};

const mapLead = (row, assignments, activities, assignmentEvents = []) => ({
  id: String(row.id), customerName: row.customer_name, phone: row.customer_phone, address: row.address,
  source: row.source || null, sourceDetail: row.source_detail || null,
  sourceTeamMemberId: row.source_team_member_user_id == null ? null : Number(row.source_team_member_user_id),
  sourceTeamMemberName: row.source_team_member_name || null,
  sourceSchemaVersion: row.source_schema_version == null ? null : Number(row.source_schema_version),
  referredBy: row.referred_by || null, referrerPhone: row.referrer_phone || null,
  alternatePhone: row.customer_alternate_phone || "",
  channelPartner: row.channel_partner || null, suryamitra: row.suryamitra || null, leadType: row.lead_type || "Not specified", department: row.current_department_name || row.initial_department_name || null,
  initialDepartment: row.initial_department_name || null, leadDate: row.lead_date || null,
  status: row.status, initialRemark: row.initial_remark, latestRemark: row.latest_remark,
  nextFollowUp: row.effective_next_follow_up_date ?? null, createdAt: row.created_at || null, createdBy: row.creator_name || null,
  creatorId: Number(row.created_by_user_id), assignedToId: row.status === "Working" ? null : (row.assigned_to_user_id === null ? null : String(row.assigned_to_user_id)),
  assignedToName: assignments.filter((item) => !item.ended_at).map((item) => item.employee_name).join(", ") || null,
  assignedDepartmentId: row.status === "Working" ? null : (row.assigned_department_id === null ? null : Number(row.assigned_department_id)),
  assignedDepartment: [...new Set(assignments.filter((item) => !item.ended_at).map((item) => item.department_name))].join(", ") || row.current_department_name || null,
  lastAssigneeName: row.last_assignee_name || null,
  nextActionOwnerId: row.needs_creator_review || !assignments.some((item) => !item.ended_at) ? Number(row.created_by_user_id) : null,
  nextActionOwnerName: row.needs_creator_review || !assignments.some((item) => !item.ended_at) ? row.creator_name : assignments.filter((item) => !item.ended_at).map((item) => item.employee_name).join(", "),
  needsCreatorReview: Boolean(Number(row.needs_creator_review)), reviewKind: row.review_kind, heldFromStatus: row.held_from_status || null,
  intakeReviewStatus: row.intake_review_status || "not_required", intakeReviewedAt: row.intake_reviewed_at || null, intakeReviewedBy: row.intake_reviewer_name || null,
  finalizedAt: row.finalized_at,
  workStartedAt: row.work_started_at, workReviewPending: assignments.some((item) => !item.ended_at && item.work_status === "submitted"),
  needsAssignmentReviewCount: assignments.filter((item) => !item.ended_at && item.work_status === "submitted").length + (Number(row.needs_creator_review) === 1 && row.review_kind === "manager_update" && !assignments.some((item) => item.assignment_type === "sales" && !item.ended_at && item.work_status === "submitted") && activities.some((activity) => activity.event_type === "employee_update_submitted" && assignments.some((item) => item.assignment_type === "sales" && !item.ended_at && Number(item.id) === Number(activity.metadata?.assignmentId))) ? 1 : 0),
  scheduleReviewCount: Number(row.schedule_review_count || 0),
  needsReviewCount: assignments.filter((item) => !item.ended_at && item.work_status === "submitted").length + (Number(row.needs_creator_review) === 1 && row.review_kind === "manager_update" && !assignments.some((item) => item.assignment_type === "sales" && !item.ended_at && item.work_status === "submitted") && activities.some((activity) => activity.event_type === "employee_update_submitted" && assignments.some((item) => item.assignment_type === "sales" && !item.ended_at && Number(item.id) === Number(activity.metadata?.assignmentId))) ? 1 : 0) + Number(row.schedule_review_count || 0),
  cancelledAt: row.cancelled_at, completedAt: row.completed_at, completedBy: row.completer_name || null,
  ageDays: leadAgeDays(row),
  executionProgress: (() => {
    const active = assignments.filter((item) => item.assignment_type === "execution" && item.work_status !== "ended");
    const approved = active.filter((item) => item.work_status === "approved").length;
    return { total: active.length, approved, unresolved: active.length - approved, label: `${approved} of ${active.length} approved` };
  })(),
  version: Number(row.version), currentAssignmentId: assignments.find((item) => !item.ended_at)?.id ? Number(assignments.find((item) => !item.ended_at).id) : null,
  assignments: assignments.map((item) => {
    const ownEvents = assignmentEvents.filter((event) => Number(event.assignment_id) === Number(item.id)).map((event) => presentActivity(event, `assignment-${item.id}-`));
    const assignmentActivities = activities.filter((event) => Number(event.metadata?.assignmentId) === Number(item.id) && ["employee_update_submitted", "execution_submitted", "manager_update_acknowledged", "manager_update_returned"].includes(event.event_type)).map((event) => presentActivity(event, "lead-"));
    const hasLegacySubmission = Number(row.needs_creator_review) === 1 && row.review_kind === "manager_update" && assignmentActivities.some((event) => event.type === "employee_update_submitted") && !ownEvents.some((event) => event.type === "submitted");
    const events = [...ownEvents];
    for (const activity of assignmentActivities) {
      const represented = events.some((event) => event.createdAt === activity.createdAt && event.text === activity.text && ((event.type === "submitted" && activity.type === "employee_update_submitted") || (event.type === "approved" && activity.type === "manager_update_acknowledged") || (event.type === "rework_requested" && activity.type === "manager_update_returned")));
      if (!represented) events.push(activity);
    }
    events.sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)) || String(left.id).localeCompare(String(right.id)));
    const legacySubmission = hasLegacySubmission ? assignmentActivities.filter((event) => event.type === "employee_update_submitted").sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0] : null;
    const workStatus = legacySubmission ? "submitted" : item.work_status;
    const latestUpdate = item.latest_update || legacySubmission?.text || null;
    const submittedEvent = [...events].reverse().find((event) => ["submitted", "employee_update_submitted", "execution_submitted"].includes(event.type));
    const submittedAt = item.submitted_at && (submittedEvent || row.work_review_submitted_at)
      ? item.submitted_at
      : submittedEvent?.createdAt || row.work_review_submitted_at || legacySubmission?.createdAt || null;
    const timing = assignmentRounds({ startedAt: item.started_at, submittedAt, latestUpdate, workStatus, events });
    return {
      id: Number(item.id), userId: Number(item.user_id), employeeName: item.employee_name, employeeEmail: item.employee_email,
      employeeAvatarPresetId: item.employee_avatar_preset_id || null,
      assignedById: Number(item.assigned_by_user_id), assignedByName: item.assigned_by_name,
      departmentId: Number(item.department_id), department: item.department_name, type: item.assignment_type,
      instruction: item.instruction, startedAt: item.started_at, endedAt: item.ended_at, endedReason: item.ended_reason,
      workStatus, latestUpdate, submittedAt,
      reviewedAt: item.reviewed_at, reviewedBy: item.reviewed_by_name || null, reviewInstruction: item.review_instruction,
      ...timing, events,
    };
  }),
  activities: activities.map((item) => presentActivity(item, "lead-")),
});

const dateOrdinal = (value) => {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return Math.floor(date.getTime() / 86400000);
};

const kolkataDate = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/.test(value)) {
    const date = value.slice(0, 10);
    return dateOrdinal(date) === null ? null : date;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(parsed);
};

const leadAgeDays = (row, now = new Date()) => {
  const start = dateOrdinal(kolkataDate(row.created_at));
  const endDate = row.status === "Completed" && row.completed_at ? kolkataDate(row.completed_at) : policy.todayInKolkata(now);
  const end = dateOrdinal(endDate);
  return start === null || end === null ? null : Math.max(0, end - start);
};

const leadDetailSql = `SELECT l.*, initial_department.name AS initial_department_name,
  current_department.name AS current_department_name, creator.full_name AS creator_name,
  assignee.full_name AS assignee_name, completer.full_name AS completer_name,
  source_member.full_name AS source_team_member_name,
  (SELECT last_user.full_name FROM lead_assignments last_assignment
   INNER JOIN users last_user ON last_user.id = last_assignment.user_id
   WHERE last_assignment.lead_id = l.id ORDER BY last_assignment.id DESC LIMIT 1) AS last_assignee_name,
  (SELECT COUNT(*) FROM lead_sales_followup_events schedule_event WHERE schedule_event.lead_id = l.id AND ${scheduleReviewEventPredicate("schedule_event", "l")}) AS schedule_review_count,
  intake_reviewer.full_name AS intake_reviewer_name,
  ${SORT_COLUMNS.nextFollowUp} AS effective_next_follow_up_date
  FROM leads l
  LEFT JOIN departments initial_department ON initial_department.id = l.department_id
  LEFT JOIN departments current_department ON current_department.id = l.current_department_id
  LEFT JOIN users creator ON creator.id = l.created_by_user_id
  LEFT JOIN users assignee ON assignee.id = l.assigned_to_user_id
  LEFT JOIN users completer ON completer.id = l.completed_by_user_id
  LEFT JOIN users intake_reviewer ON intake_reviewer.id = l.intake_reviewed_by_user_id
  LEFT JOIN users source_member ON source_member.id = l.source_team_member_user_id`;

const loadLeadDetail = async (connection, leadId) => {
  const [rows] = await connection.query(`${leadDetailSql} WHERE l.id = ? LIMIT 1`, [leadId]);
  if (!rows.length) throw new policy.LeadError("Lead not found.", 404, "NOT_FOUND");
  const [assignments] = await connection.query(
    `SELECT a.*, u.full_name AS employee_name, u.email AS employee_email, u.avatar_preset_id AS employee_avatar_preset_id,
            d.name AS department_name, assigner.full_name AS assigned_by_name,
            reviewer.full_name AS reviewed_by_name
     FROM lead_assignments a INNER JOIN users u ON u.id = a.user_id
     INNER JOIN departments d ON d.id = a.department_id
     INNER JOIN users assigner ON assigner.id = a.assigned_by_user_id
     LEFT JOIN users reviewer ON reviewer.id = a.reviewed_by_user_id
     WHERE a.lead_id = ? ORDER BY a.id ASC`, [leadId]
  );
  const [assignmentEvents] = await connection.query(
    `SELECT e.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id FROM lead_assignment_events e
     LEFT JOIN users actor ON actor.id = e.actor_user_id
     WHERE e.lead_id = ? ORDER BY e.created_at ASC, e.id ASC`, [leadId]
  );
  const [activities] = await connection.query(
    `SELECT a.*, u.full_name AS actor_name, u.avatar_preset_id AS actor_avatar_preset_id FROM lead_activities a
     LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE a.lead_id = ? ORDER BY a.created_at ASC, a.id ASC`, [leadId]
  );
  const lead = mapLead(rows[0], assignments, activities, assignmentEvents);
  lead.schedules = await loadLeadSchedules(connection, leadId);
  return lead;
};

const loadLeadDetails = async (connection, leadRows) => {
  if (!leadRows.length) return [];
  const ids = leadRows.map((row) => Number(row.id));
  const placeholders = ids.map(() => "?").join(",");
  const [assignments] = await connection.query(
    `SELECT a.*, u.full_name AS employee_name, u.email AS employee_email, u.avatar_preset_id AS employee_avatar_preset_id,
            d.name AS department_name, assigner.full_name AS assigned_by_name,
            reviewer.full_name AS reviewed_by_name
     FROM lead_assignments a INNER JOIN users u ON u.id = a.user_id
     INNER JOIN departments d ON d.id = a.department_id
     INNER JOIN users assigner ON assigner.id = a.assigned_by_user_id
     LEFT JOIN users reviewer ON reviewer.id = a.reviewed_by_user_id
     WHERE a.lead_id IN (${placeholders}) ORDER BY a.lead_id ASC, a.id ASC`, ids
  );
  const [events] = await connection.query(
    `SELECT e.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id
     FROM lead_assignment_events e LEFT JOIN users actor ON actor.id = e.actor_user_id
     WHERE e.lead_id IN (${placeholders}) ORDER BY e.lead_id ASC, e.created_at ASC, e.id ASC`, ids
  );
  const [activities] = await connection.query(
    `SELECT a.*, u.full_name AS actor_name, u.avatar_preset_id AS actor_avatar_preset_id
     FROM lead_activities a LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE a.lead_id IN (${placeholders}) ORDER BY a.lead_id ASC, a.created_at ASC, a.id ASC`, ids
  );
  const schedules = await loadLeadSchedules(connection, ids);
  const byLead = (rows) => {
    const grouped = new Map();
    for (const row of rows) {
      const id = Number(row.lead_id);
      if (!grouped.has(id)) grouped.set(id, []);
      grouped.get(id).push(row);
    }
    return grouped;
  };
  const assignmentsByLead = byLead(assignments);
  const eventsByLead = byLead(events);
  const activitiesByLead = byLead(activities);
  return leadRows.map((row) => {
    const leadAssignments = assignmentsByLead.get(Number(row.id)) || [];
    const lead = mapLead(row, leadAssignments, activitiesByLead.get(Number(row.id)) || [], eventsByLead.get(Number(row.id)) || []);
    lead.schedules = schedules.filter((item) => Number(item.leadId) === Number(row.id));
    return lead;
  });
};

const employeeLeadView = (lead, userId, { excludeApprovedExecution = false } = {}) => {
  const current = lead.assignments.filter((item) => !item.endedAt && Number(item.userId) === Number(userId) && !(excludeApprovedExecution && item.type === "execution" && item.workStatus === "approved"));
  const currentIds = new Set(current.map((item) => item.id));
  const ownActivities = lead.activities.filter((item) => {
    const assignmentId = Number(item.metadata?.assignmentId);
    return Boolean(assignmentId) && currentIds.has(assignmentId);
  });
  const ownExecution = current.filter((item) => item.type === "execution");
  const ownApproved = ownExecution.filter((item) => item.workStatus === "approved").length;
  return {
    id: lead.id, customerName: lead.customerName, phone: lead.phone, alternatePhone: lead.alternatePhone, address: lead.address, source: lead.source,
    sourceDetail: lead.sourceDetail, sourceTeamMemberId: lead.sourceTeamMemberId, sourceTeamMemberName: lead.sourceTeamMemberName,
    referredBy: lead.referredBy, referrerPhone: lead.referrerPhone, createdBy: lead.createdBy, initialDepartment: lead.initialDepartment,
    channelPartner: lead.channelPartner, suryamitra: lead.suryamitra, leadType: lead.leadType, department: lead.department,
    leadDate: lead.leadDate, createdAt: lead.createdAt, ageDays: lead.ageDays, status: lead.status, initialRemark: lead.initialRemark,
    latestRemark: current.map((item) => latestAssignmentRemark(item, ownActivities)).find(Boolean) || "",
    nextFollowUp: lead.nextFollowUp, assignedToName: current.map((item) => item.employeeName).join(", ") || null, assignedDepartment: [...new Set(current.map((item) => item.department))].join(", ") || null,
    needsCreatorReview: lead.needsCreatorReview && current.some((item) => item.type === "sales" && item.workStatus === "submitted"), reviewKind: lead.reviewKind, workReviewPending: current.some((item) => item.workStatus === "submitted"),
    needsAssignmentReviewCount: current.filter((item) => item.workStatus === "submitted").length,
    currentAssignmentId: current[0]?.id || null, assignments: current, activities: ownActivities,
    schedules: (lead.schedules || []).filter((item) => currentIds.has(item.assignmentId)),
    executionProgress: { total: ownExecution.length, approved: ownApproved, unresolved: ownExecution.length - ownApproved, label: `${ownApproved} of ${ownExecution.length} approved` },
  };
};

const EMPLOYEE_REMARK_EVENT_TYPES = new Set([
  "submitted", "employee_update_submitted", "execution_submitted", "rework_requested",
  "manager_update_returned", "execution_assignment_rework_requested", "execution_review_returned",
  "approved", "manager_update_acknowledged", "execution_assignment_approved", "execution_review_acknowledged",
  "ended", "execution_assignment_ended",
]);
const EMPLOYEE_SORT_FIELDS = new Set([
  "customerName", "address", "leadType", "createdBy", "assignedTo", "myAssignment",
  "latestRemark", "referral", "dueDate", "ageDays", "scheduledDate",
]);
const EMPLOYEE_WORK_LABELS = {
  assigned: "In progress",
  submitted: "Awaiting review",
  rework_requested: "Reassignment instructions",
  approved: "Acknowledged",
  ended: "Ended",
};

const latestAssignmentRemark = (assignment, activities = []) => {
  const toTimestamp = (value) => {
    if (!value) return 0;
    const date = value instanceof Date ? value : new Date(String(value).replace(" ", "T"));
    return Number.isFinite(date.getTime()) ? date.getTime() : 0;
  };
  const candidates = [
    { text: assignment.instruction, at: assignment.startedAt },
    { text: assignment.latestUpdate, at: assignment.submittedAt },
    { text: assignment.reviewInstruction, at: assignment.reviewedAt },
    { text: assignment.endedReason, at: assignment.endedAt },
    ...(assignment.events || []).filter((event) => EMPLOYEE_REMARK_EVENT_TYPES.has(event.type)).map((event) => ({ text: event.text, at: event.createdAt })),
    ...activities.filter((event) =>
      Number(event.metadata?.assignmentId) === Number(assignment.id) &&
      EMPLOYEE_REMARK_EVENT_TYPES.has(event.type)
    ).map((event) => ({ text: event.text, at: event.createdAt })),
  ];
  return candidates
    .filter((item) => typeof item.text === "string" && item.text.trim())
    .sort((left, right) => toTimestamp(left.at) - toTimestamp(right.at))
    .at(-1)?.text || "";
};

const employeeAssignmentDurationDays = (startedAt, endedAt) => calendarDays(startedAt, endedAt || new Date());

const employeeLeadListRow = (lead, assignment, historical = false) => ({
  leadId: Number(lead.id),
  assignmentId: Number(assignment.id),
  historical,
  status: lead.status,
  leadReference: `Lead #${lead.id}`,
  customerName: lead.customerName,
  phone: lead.phone || "",
  alternatePhone: lead.alternatePhone || "",
  address: lead.address || "",
  source: lead.source || null,
  sourceDetail: lead.sourceDetail || "",
  sourceTeamMemberId: lead.sourceTeamMemberId || null,
  sourceTeamMemberName: lead.sourceTeamMemberName || "",
  leadType: lead.leadType || "Not specified",
  createdBy: lead.createdBy || "",
  assignedTo: assignment.employeeName || "",
  assignmentDate: assignment.startedAt || null,
  pendingSchedules: historical || !["Pending", "Follow-up"].includes(lead.status) ? [] : (lead.schedules || []).filter((item) => item.status === "pending" && Number(item.assignmentId) === Number(assignment.id)).map((item) => ({ id: item.id, date: String(item.date).slice(0, 10), employeeName: assignment.employeeName || "" })),
  myAssignment: historical
    ? assignment.outcome || EMPLOYEE_WORK_LABELS[assignment.workStatus] || assignment.workStatus
    : EMPLOYEE_WORK_LABELS[assignment.workStatus] || assignment.workStatus,
  workStatus: assignment.workStatus,
  latestRemark: historical ? lead.latestRemark || "" : latestAssignmentRemark(assignment, lead.activities),
  referredBy: lead.referredBy || "",
  referrerPhone: lead.referrerPhone || "",
  channelPartner: lead.channelPartner || "",
  suryamitra: lead.suryamitra || "",
  referral: [lead.referredBy, lead.referrerPhone, lead.channelPartner, lead.suryamitra].filter(Boolean).join(" "),
  dueDate: null,
  ageDays: lead.ageDays ?? null,
  leadDate: lead.leadDate || null,
  createdAt: lead.createdAt || null,
  completedAt: lead.completedAt || null,
  completed: lead.status === "Completed",
  assignmentDurationDays: employeeAssignmentDurationDays(assignment.startedAt, assignment.endedAt),
  assignmentType: assignment.type,
  startedAt: assignment.startedAt || null,
  endedAt: assignment.endedAt || null,
  instruction: assignment.instruction || "",
});

const employeeListOptions = (options = {}) => {
  const page = Number(options.page ?? 1);
  const pageSize = Number(options.pageSize ?? 10);
  const sortBy = options.sortBy || "customerName";
  const sortDirection = options.sortDirection || "asc";
  const search = typeof options.search === "string" ? options.search.trim() : "";
  if (!Number.isSafeInteger(page) || page < 1 || ![10, 25, 50].includes(pageSize)) {
    throw new policy.LeadError("Invalid pagination values.");
  }
  if (!EMPLOYEE_SORT_FIELDS.has(sortBy) || !["asc", "desc"].includes(sortDirection)) {
    throw new policy.LeadError("Sort options are invalid.");
  }
  if (search.length > 255) throw new policy.LeadError("Search must be 255 characters or fewer.");
  const limit = options.limit === undefined ? null : Number(options.limit);
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) throw new policy.LeadError("Export limit is invalid.");
  return { page, pageSize, sortBy, sortDirection, search: search.toLocaleLowerCase(), exportOnly: options.exportOnly === true, limit };
};

const pageEmployeeRows = (rows, options) => {
  const matching = options.search
    ? rows.filter((row) => [
      row.customerName, row.phone, row.alternatePhone, row.leadReference, row.address, row.leadType,
      row.createdBy, row.assignedTo, row.myAssignment, row.latestRemark, row.referredBy,
      row.referrerPhone, row.channelPartner, row.suryamitra, row.instruction,
    ].some((value) => String(value || "").toLocaleLowerCase().includes(options.search)))
    : rows;
  const factor = options.sortDirection === "asc" ? 1 : -1;
  const sorted = matching.sort((left, right) => {
    const scheduleDate = row => row.pendingSchedules.map(item => item.date).sort()[0] || null;
    const leftValue = options.sortBy === "scheduledDate" ? scheduleDate(left) : left[options.sortBy];
    const rightValue = options.sortBy === "scheduledDate" ? scheduleDate(right) : right[options.sortBy];
    if (options.sortBy === "scheduledDate" && (leftValue == null || rightValue == null)) return (leftValue == null ? 1 : 0) - (rightValue == null ? 1 : 0) || left.assignmentId - right.assignmentId;
    let order = 0;
    if (leftValue == null && rightValue != null) order = 1;
    else if (leftValue != null && rightValue == null) order = -1;
    else if (typeof leftValue === "number" && typeof rightValue === "number") order = leftValue - rightValue;
    else order = String(leftValue ?? "").localeCompare(String(rightValue ?? ""), undefined, { numeric: true, sensitivity: "base" });
    return (order * factor) || (left.leadId - right.leadId) || (left.assignmentId - right.assignmentId);
  });
  if (options.exportOnly) return options.limit === null ? sorted : sorted.slice(0, options.limit);
  const offset = (options.page - 1) * options.pageSize;
  return {
    rows: sorted.slice(offset, offset + options.pageSize),
    total: sorted.length,
    count: rows.length,
    page: options.page,
    pageSize: options.pageSize,
  };
};

const loadEmployeeAssignmentHistory = async (connection, userId, assignmentId = null, leadId = null, limit = null) => {
  const filters = ["a.user_id = ?", "(a.ended_at IS NOT NULL OR (a.assignment_type = 'execution' AND a.work_status = 'approved'))"];
  const params = [userId];
  if (assignmentId !== null) { filters.push("a.id = ?"); params.push(assignmentId); }
  if (leadId !== null) { filters.push("a.lead_id = ?"); params.push(leadId); }
  if (limit !== null) params.push(limit);
  const [rows] = await connection.query(
    `SELECT a.*, l.customer_name, l.customer_phone, l.customer_alternate_phone, l.address, l.source, l.source_detail,
             l.source_team_member_user_id, source_member.full_name AS source_team_member_name,
             l.referred_by, l.referrer_phone, l.channel_partner, l.suryamitra, l.lead_type, l.lead_date,
             l.status AS lead_status, l.created_at AS lead_created_at, l.completed_at AS lead_completed_at,
             l.created_by_user_id, l.work_review_submitted_at, creator.full_name AS creator_name,
             d.name AS department_name, u.full_name AS employee_name, assigner.full_name AS assigned_by_name
     FROM lead_assignments a
     INNER JOIN leads l ON l.id = a.lead_id
     INNER JOIN departments d ON d.id = a.department_id
     INNER JOIN users u ON u.id = a.user_id
     INNER JOIN users assigner ON assigner.id = a.assigned_by_user_id
     LEFT JOIN users creator ON creator.id = l.created_by_user_id
     LEFT JOIN users source_member ON source_member.id = l.source_team_member_user_id
     WHERE ${filters.join(" AND ")} ORDER BY a.ended_at DESC, a.id DESC${limit === null ? "" : " LIMIT ?"}`, params
  );
  if (!rows.length) return [];
  const ids = rows.map((row) => Number(row.id));
  const placeholders = ids.map(() => "?").join(",");
  const [events] = await connection.query(
    `SELECT e.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id
     FROM lead_assignment_events e LEFT JOIN users actor ON actor.id = e.actor_user_id
     WHERE e.assignment_id IN (${placeholders}) ORDER BY e.created_at ASC, e.id ASC`, ids
  );
  const [activities] = await connection.query(
    `SELECT h.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id,
            a.id AS matched_assignment_id
     FROM lead_activities h
     INNER JOIN lead_assignments a ON a.lead_id = h.lead_id AND a.user_id = ? AND (a.ended_at IS NOT NULL OR (a.assignment_type = 'execution' AND a.work_status = 'approved'))
     LEFT JOIN users actor ON actor.id = h.actor_user_id
     WHERE a.id IN (${placeholders}) AND (
       CAST(JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.assignmentId')) AS UNSIGNED) = a.id
       OR CAST(JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.endedAssignmentId')) AS UNSIGNED) = a.id
       OR JSON_CONTAINS(JSON_EXTRACT(h.metadata, '$.endedAssignmentIds'), JSON_ARRAY(a.id))
     ) ORDER BY h.created_at ASC, h.id ASC`, [userId, ...ids]
  );
  const schedules = await loadLeadSchedules(connection, [...new Set(rows.map((row) => Number(row.lead_id)))], ids);
  return rows.map((row) => {
    const assignmentEvents = events.filter((event) => Number(event.assignment_id) === Number(row.id)).map((event) => presentActivity(event, `assignment-${row.id}-`));
    const linkedActivities = activities.filter((activity) => Number(activity.matched_assignment_id) === Number(row.id)).map((activity) => presentActivity(activity, "lead-"));
    const eventKind = (type) => ({ employee_update_submitted: "submitted", execution_submitted: "submitted", submitted: "submitted", manager_update_acknowledged: "approved", execution_assignment_approved: "approved", approved: "approved", manager_update_returned: "rework_requested", execution_assignment_rework_requested: "rework_requested", rework_requested: "rework_requested", execution_assignment_ended: "ended", ended: "ended" })[type] || type;
    const allEvents = [...assignmentEvents, ...linkedActivities].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)).filter((event, index, list) => !list.slice(0, index).some((prior) => prior.createdAt === event.createdAt && prior.text === event.text && eventKind(prior.type) === eventKind(event.type)));
    const submittedRemarks = allEvents.filter((event) => event.type === "submitted" || event.type === "employee_update_submitted");
    const uniqueRemarks = submittedRemarks.filter((event, index, list) => !list.slice(0, index).some((prior) => prior.text === event.text && prior.createdAt === event.createdAt));
    const managerFeedback = allEvents.filter((event) => ["rework_requested", "approved", "ended", "reassigned", "lead_completed", "manager_update_returned", "manager_update_acknowledged", "manager_status_changed", "manager_finalized", "execution_assignment_approved", "execution_assignment_rework_requested", "execution_assignment_ended", "execution_review_returned", "execution_review_acknowledged", "execution_reassigned"].includes(event.type));
    const reassigned = allEvents.some((event) => event.type === "reassigned" || event.type === "execution_reassigned");
    const leadEndDecision = linkedActivities.find((event) => ["manager_status_changed", "manager_finalized"].includes(event.type) && ["On Hold", "Cancelled", "Final"].includes(String(event.metadata?.to || "")));
    const assignmentOutcome = reassigned
      ? "Reassigned (not completed)"
      : row.work_status === "approved" ? "Acknowledged"
        : leadEndDecision ? `Ended when lead moved to ${leadEndDecision.metadata.to}`
          : "Ended";
    const submittedEvent = [...allEvents].reverse().find((event) => ["submitted", "employee_update_submitted", "execution_submitted"].includes(event.type));
    const submittedAt = row.submitted_at && (submittedEvent || row.work_review_submitted_at) ? row.submitted_at : submittedEvent?.createdAt || row.work_review_submitted_at || null;
    const timing = assignmentRounds({ startedAt: row.started_at, submittedAt, latestUpdate: row.latest_update, workStatus: row.work_status, events: allEvents, now: new Date() });
    const assignment = {
      id: Number(row.id), userId: Number(row.user_id), employeeName: row.employee_name, type: row.assignment_type,
      department: row.department_name, instruction: row.instruction, startedAt: row.started_at,
      assignedById: Number(row.assigned_by_user_id), assignedByName: row.assigned_by_name || null,
      endedAt: row.ended_at, endedReason: row.ended_reason, workStatus: row.work_status,
      latestUpdate: row.latest_update, submittedAt, reviewedAt: row.reviewed_at,
      reviewInstruction: row.review_instruction, outcome: assignmentOutcome,
      assignmentElapsedDays: timing.assignmentElapsedDays, reviewWaitingDays: timing.reviewWaitingDays,
      reviewOutcome: timing.reviewOutcome, rounds: timing.rounds,
      schedules: schedules.filter((item) => item.assignmentId === Number(row.id)),
    };
    const latestRemark = latestAssignmentRemark(assignment, allEvents);
    return {
      leadId: Number(row.lead_id),
      leadReference: `Lead #${row.lead_id}`,
      customerName: row.customer_name,
      phone: row.customer_phone || "",
      alternatePhone: row.customer_alternate_phone || "",
      address: row.address || "",
      source: row.source || null,
      sourceDetail: row.source_detail || null,
      sourceTeamMemberId: row.source_team_member_user_id == null ? null : Number(row.source_team_member_user_id),
      sourceTeamMemberName: row.source_team_member_name || null,
      referredBy: row.referred_by || "",
      referrerPhone: row.referrer_phone || "",
      channelPartner: row.channel_partner || "",
      suryamitra: row.suryamitra || "",
      createdBy: row.creator_name || "",
      createdAt: row.lead_created_at || null,
      completedAt: row.lead_completed_at || null,
      ageDays: leadAgeDays({ created_at: row.lead_created_at, lead_date: row.lead_date, completed_at: row.lead_completed_at, status: row.lead_status }),
      latestRemark,
      leadType: row.lead_type || "Not specified",
      leadDate: row.lead_date,
      overallLeadStatus: row.lead_status,
      assignment,
      submittedRemarks: uniqueRemarks,
      managerFeedback,
      events: allEvents,
    };
  });
};

const listMyAssignmentHistory = async (user, options = {}) => {
  policy.ensureEmployee(user);
  const listOptions = employeeListOptions(options);
  const leadType = options.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  return withTransaction(async (connection) => {
    const rows = await loadEmployeeAssignmentHistory(connection, user.id);
    const typedRows = leadType === "all" ? rows : rows.filter((row) => row.leadType === leadType);
    const listRows = typedRows.map((item) => employeeLeadListRow({
      id: item.leadId,
      customerName: item.customerName,
      phone: item.phone,
      alternatePhone: item.alternatePhone,
      address: item.address,
      leadType: item.leadType,
      createdBy: item.createdBy,
      referredBy: item.referredBy,
      referrerPhone: item.referrerPhone,
      channelPartner: item.channelPartner,
      suryamitra: item.suryamitra,
      ageDays: item.ageDays,
      leadDate: item.leadDate,
      createdAt: item.createdAt,
      completedAt: item.completedAt,
      status: item.overallLeadStatus,
      latestRemark: item.latestRemark,
    }, item.assignment, true));
    return pageEmployeeRows(listRows, listOptions);
  });
};

const listMyAssignmentHistoryForExport = async (user, options = {}) =>
  listMyAssignmentHistory(user, { ...options, exportOnly: true });

const getMyAssignmentHistory = async (leadIdValue, assignmentIdValue, user) => {
  policy.ensureEmployee(user);
  const leadId = policy.validateId(leadIdValue);
  const assignmentId = policy.validateAssignmentId(assignmentIdValue);
  const result = await withTransaction((connection) => loadEmployeeAssignmentHistory(connection, user.id, assignmentId, leadId));
  if (!result.length) throw new policy.LeadError("Assignment history not found.", 404, "NOT_FOUND");
  return result[0];
};

const requireManager = (user) => policy.ensureManager(user);
const requiredRemark = (value, label = "Remark") => policy.cleanText(value, label, { required: true, max: 1000 });
const allowBodyFields = (body, fields) => {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !fields.includes(key))) {
    throw new policy.LeadError("Request contains unsupported fields.");
  }
  return body;
};

const createLead = async (input, user, requestKey) => {
  const data = policy.validateCreateLead(input);
  const isManager = user?.role === "manager";
  if (!isManager && !["employee", "department_manager"].includes(user?.role)) throw new policy.LeadError("Lead creation is available to main managers, Sales employees, and Sales Department Managers.", 403, "FORBIDDEN");
  if (!isManager && data.firstContact) throw new policy.LeadError("An unassigned intake lead cannot have a scheduled contact.", 400, "LEAD_INVALID", "firstContact");
  const firstContact = isManager && data.firstContact ? validateNewContact(data.firstContact) : null;
  const outcome = await withTransaction(async (connection) => {
    if (!isManager) {
      try {
        await getActiveSalesEmployee(connection, user.id, true);
      } catch (error) {
        if (error?.code === "INVALID_ASSIGNEE") throw new policy.LeadError("Active, approved Sales employee access is required.", 403, "FORBIDDEN");
        throw error;
      }
    }
    const [dupes] = await connection.query("SELECT id FROM leads WHERE created_by_user_id = ? AND create_request_key = ? LIMIT 1 FOR UPDATE", [user.id, requestKey]);
    if (dupes.length) return { lead: await loadLeadDetail(connection, Number(dupes[0].id)), created: false, managers: [] };
    await assertCustomerMobilesUnused(connection, data.phone, data.alternatePhone, user.role);
    const sales = await salesDepartment(connection, true);
    if (data.sourceTeamMemberId !== null) {
      const [sourceMembers] = await connection.query(
        "SELECT u.id FROM users u WHERE u.id = ? AND u.role IN ('employee', 'manager') AND u.status = 'approved' AND u.is_active = 1 AND (u.role = 'manager' OR EXISTS (SELECT 1 FROM employees e WHERE e.user_id = u.id)) LIMIT 1 FOR UPDATE",
        [data.sourceTeamMemberId]
      );
      if (!sourceMembers.length) throw new policy.LeadError("Choose an active employee or manager as the team-member source.", 422, "INVALID_SOURCE_MEMBER", "sourceTeamMemberId");
    }
    const employee = null;
    const status = "Pending";
    const createdAt = new Date();
    // leads.created_at is a timezone-naive DATETIME and Lead age/display
    // interpret its calendar fields as Asia/Kolkata wall time.
    const createdAtKolkata = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).format(createdAt).replace("T", " ");
    const leadDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(createdAt);
    const [result] = await connection.query(
      `INSERT INTO leads
        (customer_name, customer_phone, customer_alternate_phone, address, source, source_detail, source_team_member_user_id, source_schema_version, referred_by, referrer_phone,
         channel_partner, suryamitra, lead_type, department_id, current_department_id, lead_date,
         initial_remark, latest_remark, next_follow_up_date, status, created_by_user_id,
         assigned_to_user_id, assigned_department_id, create_request_key, created_at, updated_at, intake_review_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.customerName, data.phone, data.alternatePhone || null, data.address, data.source, data.sourceDetail, data.sourceTeamMemberId, 2, data.referredBy || null, data.referrerPhone || null,
        data.channelPartner || null, data.suryamitra || null, data.leadType, sales.id, employee ? sales.id : null, leadDate,
        data.initialRemark, data.initialRemark, null, status, user.id,
        null, null, requestKey, createdAtKolkata, createdAtKolkata, isManager ? "not_required" : "pending"]
    );
    const leadId = result.insertId;
    await connection.query(
      `INSERT INTO lead_activities (lead_id, actor_user_id, event_type, message, metadata, request_key, created_at)
       VALUES (?, ?, 'created', ?, ?, ?, ${KOLKATA_TIMESTAMP_SQL})`,
      [leadId, user.id, "Lead created in Sales.", JSON.stringify({ initialRemark: data.initialRemark, status, channelPartner: data.channelPartner || null, suryamitra: data.suryamitra || null }), requestKey]
    );
    if (firstContact) {
      const lead = { id: leadId, customer_name: data.customerName, created_by_user_id: user.id };
      await createContact(connection, { lead, assignment: null, contact: firstContact, user, requestKey: requestKey + "_first_contact" });
    }
    const [managers] = isManager ? [[]] : await connection.query("SELECT id FROM users WHERE role = 'manager' AND status = 'approved' AND is_active = 1 ORDER BY id");
    return { lead: await loadLeadDetail(connection, leadId), created: true, managers: managers.map((item) => Number(item.id)) };
  });
  if (outcome.created && !isManager) for (const recipientId of outcome.managers) {
    try {
      const [existing] = await db.promise().query("SELECT id FROM notifications WHERE user_id = ? AND type = 'lead_intake_review' AND reference_id = ? LIMIT 1", [recipientId, outcome.lead.id]);
      if (!existing.length) await db.promise().query(
        "INSERT INTO notifications (user_id, type, title, message, reference_id, link) VALUES (?, 'lead_intake_review', 'New lead to review', ?, ?, ?)",
        [recipientId, `Sales submitted ${outcome.lead.customerName} for intake review.`, outcome.lead.id, `/leads/${outcome.lead.id}`]
      );
    } catch (error) { console.error("Lead intake notification failed:", error?.code || "unknown_error"); }
  }
  return outcome.lead;
};

const getSalesAssignees = async () => {
  const [rows] = await db.promise().query(
    `SELECT u.id, u.full_name AS fullName, d.id AS departmentId, d.name AS department
     FROM users u INNER JOIN employees e ON e.user_id = u.id
     INNER JOIN departments d ON d.id = e.department_id
     WHERE u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
       AND LOWER(TRIM(d.name)) = 'sales' ORDER BY u.full_name ASC`
  );
  return rows;
};

const getLeadAssignees = async () => {
  const [rows] = await db.promise().query(
    `SELECT u.id, u.full_name AS fullName, d.id AS departmentId, d.name AS department
     FROM users u INNER JOIN employees e ON e.user_id = u.id
     INNER JOIN departments d ON d.id = e.department_id
     WHERE u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
     ORDER BY u.full_name ASC`
  );
  return rows;
};

const getLeadSourceMembers = async () => {
  const [rows] = await db.promise().query(
    `SELECT u.id, u.full_name AS fullName, u.email, u.role,
            COALESCE(d.name, '') AS department
     FROM users u
     LEFT JOIN employees e ON e.user_id = u.id
     LEFT JOIN departments d ON d.id = e.department_id
     WHERE u.role IN ('employee', 'manager') AND u.status = 'approved' AND u.is_active = 1
       AND (u.role = 'manager' OR e.user_id IS NOT NULL)
     ORDER BY u.full_name ASC, u.role ASC, d.name ASC, u.email ASC, u.id ASC`
  );
  return rows.map((row) => ({ id: Number(row.id), fullName: row.fullName, email: row.email || '', role: row.role, department: row.department || '' }));
};

const getLeadAssigneeName = async (userId) => {
  const id = policy.validateId(userId, "Assignee id");
  const [rows] = await db.promise().query("SELECT full_name FROM users WHERE id = ? AND role IN ('employee', 'department_manager') LIMIT 1", [id]);
  return rows[0]?.full_name || null;
};

const getExecutionAssignees = async () => {
  const [rows] = await db.promise().query(
    `SELECT u.id, u.full_name AS fullName, u.email AS email, d.id AS departmentId, d.name AS department
     FROM users u INNER JOIN employees e ON e.user_id = u.id
     INNER JOIN departments d ON d.id = e.department_id
     WHERE u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
     ORDER BY u.full_name ASC, u.email ASC, u.id ASC`
  );
  return rows;
};

const listLeads = async (query, userId, options = {}) => {
  const page = Number(query.page ?? 1); const pageSize = Number(query.pageSize ?? 10);
  if (!Number.isSafeInteger(page) || page < 1 || ![10, 25, 50].includes(pageSize)) throw new policy.LeadError("Invalid pagination values.");
  const view = query.view || "All";
  if (!policy.LEAD_VIEWS.includes(view)) throw new policy.LeadError("Lead view is invalid.");
  const sortBy = query.sortBy || "leadDate"; const sortDirection = query.sortDirection || "desc";
  if (!Object.hasOwn(SORT_COLUMNS, sortBy) || !["asc", "desc"].includes(sortDirection)) throw new policy.LeadError("Sort options are invalid.");
  if (query.search !== undefined && (typeof query.search !== "string" || query.search.length > 100)) throw new policy.LeadError("Search must be 100 characters or fewer.");
  const search = (query.search || "").trim();
  const conditions = []; const params = [];
  if (view === "New Leads to Review") conditions.push("l.intake_review_status = 'pending'");
  else if (view !== "All") { conditions.push("l.status = ?"); params.push(view); }
  if (search) { conditions.push("(l.customer_name LIKE ? OR l.customer_phone LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (query.assignedTo && query.assignedTo !== "all") {
    if (query.assignedTo === "unassigned") conditions.push("NOT EXISTS (SELECT 1 FROM lead_assignments active_assignment WHERE active_assignment.lead_id = l.id AND active_assignment.ended_at IS NULL)");
    else { const assignedTo = policy.validateId(query.assignedTo, "Assignee id"); conditions.push("EXISTS (SELECT 1 FROM lead_assignments active_assignment WHERE active_assignment.lead_id = l.id AND active_assignment.user_id = ? AND active_assignment.ended_at IS NULL)"); params.push(assignedTo); }
  }
  if (query.leadType !== undefined && !["all", ...policy.LEAD_TYPES].includes(query.leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  if (query.leadType && query.leadType !== "all") { conditions.push("l.lead_type = ?"); params.push(query.leadType); }
  if (query.needsMyReview !== undefined && !["true", "false", true, false].includes(query.needsMyReview)) throw new policy.LeadError("Needs my review must be true or false.");
  const needsMyReview = query.needsMyReview === "true" || query.needsMyReview === true;
  if (needsMyReview) { conditions.push("l.created_by_user_id = ? AND l.needs_creator_review = 1"); params.push(userId); }
  if (query.needsReviewOnly !== undefined && !["true", "false", true, false].includes(query.needsReviewOnly)) throw new policy.LeadError("Needs review must be true or false.");
  const needsReviewOnly = query.needsReviewOnly === "true" || query.needsReviewOnly === true;
  const reviewCondition = `(EXISTS (SELECT 1 FROM lead_assignments pending_assignment WHERE pending_assignment.lead_id = l.id AND pending_assignment.ended_at IS NULL AND pending_assignment.work_status = 'submitted') OR (l.needs_creator_review = 1 AND l.review_kind = 'manager_update' AND EXISTS (SELECT 1 FROM lead_activities pending_update WHERE pending_update.lead_id = l.id AND pending_update.event_type = 'employee_update_submitted' AND EXISTS (SELECT 1 FROM lead_assignments sales_assignment WHERE sales_assignment.lead_id = l.id AND sales_assignment.assignment_type = 'sales' AND sales_assignment.ended_at IS NULL AND CAST(JSON_UNQUOTE(JSON_EXTRACT(pending_update.metadata, '$.assignmentId')) AS UNSIGNED) = sales_assignment.id))) OR EXISTS (SELECT 1 FROM lead_sales_followup_events pending_schedule WHERE pending_schedule.lead_id = l.id AND ${scheduleReviewEventPredicate("pending_schedule", "l")}))`;
  if (needsReviewOnly) conditions.push(reviewCondition);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const reviewWhere = conditions.filter((condition) => condition !== reviewCondition);
  const exportOnly = options.exportOnly === true;
  const exportSelect = `SELECT l.customer_name, l.customer_phone, l.customer_alternate_phone, l.address, l.source, l.source_detail,
      l.source_team_member_user_id, (SELECT source_member.full_name FROM users source_member WHERE source_member.id = l.source_team_member_user_id) AS source_team_member_name,
      l.referred_by, l.referrer_phone, l.channel_partner, l.suryamitra, l.lead_type, l.status, l.latest_remark, l.lead_date, l.created_at,
      ${SORT_COLUMNS.nextFollowUp} AS effective_next_follow_up_date, l.completed_at, l.needs_creator_review, creator.full_name AS creator_name,
      (SELECT GROUP_CONCAT(active_user.full_name ORDER BY active_user.full_name SEPARATOR ', ')
       FROM lead_assignments active_assignment INNER JOIN users active_user ON active_user.id = active_assignment.user_id
       WHERE active_assignment.lead_id = l.id AND active_assignment.ended_at IS NULL) AS assigned_to_name
      FROM leads l INNER JOIN users creator ON creator.id = l.created_by_user_id`;
  const statusConditions = conditions.filter((condition) => condition !== "l.status = ?" && condition !== "l.intake_review_status = 'pending'");
  const statusParams = params.slice(view === "All" || view === "New Leads to Review" ? 0 : 1);
  const [[countRows], [statusRows], [reviewCountRows], [leadRows]] = await Promise.all([
    db.promise().query(`SELECT COUNT(*) AS total FROM leads l ${where}`, params),
    db.promise().query(`SELECT l.status, COUNT(*) AS total FROM leads l ${statusConditions.length ? `WHERE ${statusConditions.join(" AND ")}` : ""} GROUP BY l.status`, statusParams),
    db.promise().query(`SELECT COALESCE(SUM(
       (SELECT COUNT(*) FROM lead_assignments pending_assignment WHERE pending_assignment.lead_id = l.id AND pending_assignment.ended_at IS NULL AND pending_assignment.work_status = 'submitted') +
       (SELECT COUNT(*) FROM lead_sales_followup_events pending_schedule WHERE pending_schedule.lead_id = l.id AND ${scheduleReviewEventPredicate("pending_schedule", "l")})
     ), 0) AS total FROM leads l ${reviewWhere.length ? `WHERE ${reviewWhere.join(" AND ")}` : ""}`, params),
    db.promise().query(
      `${exportOnly ? exportSelect : leadDetailSql} ${where}
       ORDER BY (${SORT_COLUMNS[sortBy]} IS NULL) ASC, ${SORT_COLUMNS[sortBy]} ${sortDirection.toUpperCase()}, l.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    ),
  ]);
  const counts = Object.fromEntries(["All", "New Leads to Review", ...policy.LEAD_STATUSES].map((status) => [status, status === "All" ? statusRows.reduce((sum, item) => sum + Number(item.total), 0) : status === "New Leads to Review" ? 0 : Number(statusRows.find((item) => item.status === status)?.total || 0)]));
  const intakeConditions = conditions.filter((condition) => condition !== "l.intake_review_status = 'pending'" && condition !== "l.status = ?");
  const intakeParams = params.slice((view !== "All" && view !== "New Leads to Review") ? 1 : 0);
  const [intakeRows] = await db.promise().query(`SELECT COUNT(*) AS total FROM leads l ${intakeConditions.length ? `WHERE ${intakeConditions.join(" AND ")}` : ""}${intakeConditions.length ? " AND" : " WHERE"} l.intake_review_status = 'pending'`, intakeParams);
  counts["New Leads to Review"] = Number(intakeRows[0]?.total || 0);
  const leads = exportOnly ? leadRows.map((row) => ({
    customerName: row.customer_name, phone: row.customer_phone, alternatePhone: row.customer_alternate_phone || "", address: row.address || "", source: row.source || null, sourceDetail: row.source_detail || null, sourceTeamMemberId: row.source_team_member_user_id == null ? null : Number(row.source_team_member_user_id), sourceTeamMemberName: row.source_team_member_name || null, referredBy: row.referred_by || "", referrerPhone: row.referrer_phone || "", channelPartner: row.channel_partner || "", suryamitra: row.suryamitra || "", createdBy: row.creator_name || "", assignedToName: row.assigned_to_name || "", leadType: row.lead_type || "Not specified", status: row.status,
    latestRemark: row.latest_remark, leadDate: row.lead_date, nextFollowUp: row.effective_next_follow_up_date,
    ageDays: leadAgeDays(row),
  })) : await loadLeadDetails(db.promise(), leadRows);
  return { leads, total: Number(countRows[0]?.total || 0), page, pageSize, counts, reviewCount: Number(reviewCountRows[0]?.total || 0), intakeReviewCount: Number(intakeRows[0]?.total || 0) };
};

const getLead = async (id, user, assignmentIdValue = null) => {
  const leadId = policy.validateId(id);
  if (!["manager", "employee", "department_manager"].includes(user?.role)) throw new policy.LeadError("You do not have permission to access Leads.", 403, "FORBIDDEN");
  if (user.role !== "manager") {
    return withTransaction(async (connection) => {
      if (assignmentIdValue !== null) {
        const assignmentId = policy.validateAssignmentId(assignmentIdValue);
      const [owned] = await connection.query("SELECT id, ended_at, assignment_type, work_status FROM lead_assignments WHERE id = ? AND lead_id = ? AND user_id = ? LIMIT 1", [assignmentId, leadId, user.id]);
        if (!owned.length) throw new policy.LeadError("This assignment is unavailable.", 404, "NOT_FOUND");
      if (owned[0].ended_at || (owned[0].assignment_type === "execution" && owned[0].work_status === "approved")) {
          const history = await loadEmployeeAssignmentHistory(connection, user.id, assignmentId, leadId);
          if (!history.length) throw new policy.LeadError("Assignment history not found.", 404, "NOT_FOUND");
          return { isHistoricalAssignment: true, ...history[0] };
        }
        const detail = employeeLeadView(await loadLeadDetail(connection, leadId), user.id);
        return { ...detail, assignments: detail.assignments.filter((assignment) => assignment.id === assignmentId), currentAssignmentId: assignmentId };
      }
      const [current] = await connection.query("SELECT a.id FROM lead_assignments a WHERE a.lead_id = ? AND a.user_id = ? AND a.ended_at IS NULL ORDER BY a.id DESC LIMIT 1", [leadId, user.id]);
      if (current.length) return employeeLeadView(await loadLeadDetail(connection, leadId), user.id);
      const [ended] = await connection.query("SELECT a.id FROM lead_assignments a WHERE a.lead_id = ? AND a.user_id = ? AND a.ended_at IS NOT NULL ORDER BY a.ended_at DESC, a.id DESC LIMIT 1", [leadId, user.id]);
      if (!ended.length) throw new policy.LeadError("This lead is not assigned to you.", 403, "FORBIDDEN");
      const history = await loadEmployeeAssignmentHistory(connection, user.id, ended[0].id, leadId);
      return { isHistoricalAssignment: true, ...history[0] };
    });
  }
  return loadLeadDetail(db.promise(), leadId);
};

const listLeadExecutionAssignments = async (leadIdValue, user, limit = 20001) => {
  policy.ensureManager(user);
  const leadId = policy.validateId(leadIdValue);
  const [leadRows] = await db.promise().query("SELECT customer_name FROM leads WHERE id = ? LIMIT 1", [leadId]);
  if (!leadRows.length) throw new policy.LeadError("Lead not found.", 404, "NOT_FOUND");
  const [rows] = await db.promise().query(
    `SELECT u.full_name AS employee_name, u.email AS employee_email, d.name AS department_name,
            a.instruction, a.work_status, a.latest_update, a.review_instruction
     FROM lead_assignments a
     INNER JOIN users u ON u.id = a.user_id
     INNER JOIN departments d ON d.id = a.department_id
     WHERE a.lead_id = ? AND a.assignment_type = 'execution'
     ORDER BY a.id ASC LIMIT ?`, [leadId, limit]
  );
  return { leadName: leadRows[0].customer_name, assignments: rows.map((row) => ({ employeeName: row.employee_name, employeeEmail: row.employee_email, department: row.department_name,
    instruction: row.instruction, workStatus: row.work_status, latestUpdate: row.latest_update, reviewInstruction: row.review_instruction })) };
};

const listMyLeads = async (user, options = {}) => {
  policy.ensureEmployee(user);
  const listOptions = employeeListOptions(options);
  const leadType = options.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  return withTransaction(async (connection) => {
    const conditions = [
      "a.user_id = ?",
      "a.ended_at IS NULL",
      "NOT (a.assignment_type = 'execution' AND a.work_status = 'approved')",
    ];
    const params = [user.id];
    if (leadType !== "all") { conditions.push("l.lead_type = ?"); params.push(leadType); }
    const [assignments] = await connection.query(
      `SELECT a.id AS assignment_id, a.lead_id, a.user_id, a.assignment_type, a.work_status,
              a.instruction, a.latest_update, a.submitted_at, a.reviewed_at, a.review_instruction,
              a.started_at, a.ended_at, a.ended_reason, l.customer_name, l.customer_phone,
              l.customer_alternate_phone, l.address, l.source, l.source_detail, l.source_team_member_user_id,
              source_member.full_name AS source_team_member_name, l.referred_by, l.referrer_phone, l.channel_partner, l.suryamitra,
              l.lead_type, l.lead_date, l.created_at,
              l.completed_at, l.status, creator.full_name AS creator_name, owner.full_name AS employee_name
       FROM lead_assignments a
       INNER JOIN leads l ON l.id = a.lead_id
       INNER JOIN users owner ON owner.id = a.user_id
       LEFT JOIN users creator ON creator.id = l.created_by_user_id
       LEFT JOIN users source_member ON source_member.id = l.source_team_member_user_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY l.updated_at DESC, l.id DESC, a.id ASC`, params
    );
    if (!assignments.length) return pageEmployeeRows([], listOptions);

    const assignmentIds = assignments.map((row) => Number(row.assignment_id));
    const placeholders = assignmentIds.map(() => "?").join(",");
    const [events] = await connection.query(
      `SELECT e.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id
       FROM lead_assignment_events e LEFT JOIN users actor ON actor.id = e.actor_user_id
       WHERE e.assignment_id IN (${placeholders}) ORDER BY e.created_at ASC, e.id ASC`, assignmentIds
    );
    const leadIds = [...new Set(assignments.map((row) => Number(row.lead_id)))];
    const leadPlaceholders = leadIds.map(() => "?").join(",");
    const [activities] = await connection.query(
      `SELECT h.*, actor.full_name AS actor_name, actor.avatar_preset_id AS actor_avatar_preset_id,
              a.id AS matched_assignment_id
       FROM lead_activities h
       INNER JOIN lead_assignments a ON a.lead_id = h.lead_id AND a.user_id = ? AND a.id IN (${placeholders})
       LEFT JOIN users actor ON actor.id = h.actor_user_id
       WHERE h.lead_id IN (${leadPlaceholders}) AND (
         CAST(JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.assignmentId')) AS UNSIGNED) = a.id
         OR CAST(JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.endedAssignmentId')) AS UNSIGNED) = a.id
         OR JSON_CONTAINS(JSON_EXTRACT(h.metadata, '$.endedAssignmentIds'), JSON_ARRAY(a.id))
       )
       ORDER BY h.created_at ASC, h.id ASC`, [user.id, ...assignmentIds, ...leadIds]
    );
    const assignmentEvents = new Map();
    for (const event of events) {
      const id = Number(event.assignment_id);
      if (!assignmentEvents.has(id)) assignmentEvents.set(id, []);
      assignmentEvents.get(id).push(presentActivity(event, `assignment-${id}-`));
    }
    const assignmentActivities = new Map();
    for (const activity of activities) {
      const id = Number(activity.matched_assignment_id);
      if (!assignmentActivities.has(id)) assignmentActivities.set(id, []);
      assignmentActivities.get(id).push(presentActivity(activity, "lead-"));
    }
    const rows = assignments.map((row) => {
      const id = Number(row.assignment_id);
      const ownEvents = [...(assignmentEvents.get(id) || []), ...(assignmentActivities.get(id) || [])]
        .sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)) || String(left.id).localeCompare(String(right.id)));
      const assignment = {
        id,
        employeeName: row.employee_name,
        type: row.assignment_type,
        workStatus: row.work_status,
        instruction: row.instruction,
        latestUpdate: row.latest_update,
        submittedAt: row.submitted_at,
        reviewedAt: row.reviewed_at,
        reviewInstruction: row.review_instruction,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        endedReason: row.ended_reason,
        events: ownEvents,
      };
      return employeeLeadListRow({
        id: row.lead_id,
        customerName: row.customer_name,
        phone: row.customer_phone,
        alternatePhone: row.customer_alternate_phone,
        address: row.address,
        source: row.source,
        sourceDetail: row.source_detail,
        sourceTeamMemberId: row.source_team_member_user_id,
        sourceTeamMemberName: row.source_team_member_name,
        leadType: row.lead_type,
        createdBy: row.creator_name,
        referredBy: row.referred_by,
        referrerPhone: row.referrer_phone,
        channelPartner: row.channel_partner,
        suryamitra: row.suryamitra,
        ageDays: leadAgeDays({ created_at: row.created_at, lead_date: row.lead_date, completed_at: row.completed_at, status: row.status }),
        leadDate: row.lead_date,
        createdAt: row.created_at,
        completedAt: row.completed_at,
        status: row.status,
        latestRemark: latestAssignmentRemark(assignment, ownEvents),
      }, assignment);
    });
    return pageEmployeeRows(rows, listOptions);
  });
};

const listMyCreatedLeads = async (user, query = {}, { exportOnly = false } = {}) => {
  if (!["employee", "department_manager"].includes(user?.role)) throw new policy.LeadError("Sales employee access is required.", 403, "FORBIDDEN");
  try {
    await getActiveSalesEmployee(db.promise(), user.id);
  } catch (error) {
    if (error?.code === "INVALID_ASSIGNEE") throw new policy.LeadError("Active, approved Sales employee access is required.", 403, "FORBIDDEN");
    throw error;
  }
  const page = Number(query.page ?? 1); const pageSize = Number(query.pageSize ?? 10);
  if (!exportOnly && (!Number.isSafeInteger(page) || page < 1 || ![10, 25, 50].includes(pageSize))) throw new policy.LeadError("Invalid pagination values.");
  if (query.search !== undefined && (typeof query.search !== "string" || query.search.length > 100)) throw new policy.LeadError("Search must be 100 characters or fewer.");
  const search = (query.search || "").trim();
  const leadType = query.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  const sortBy = query.sortBy || "createdAt"; const sortDirection = query.sortDirection || "desc";
  if (!["customerName", "createdBy", "createdAt"].includes(sortBy) || !["asc", "desc"].includes(sortDirection)) throw new policy.LeadError("Sort options are invalid.");
  const conditions = ["l.created_by_user_id = ?"]; const params = [user.id];
  if (leadType !== "all") { conditions.push("l.lead_type = ?"); params.push(leadType); }
  if (search) { conditions.push("(l.customer_name LIKE ? OR l.customer_phone LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const direction = sortDirection === "asc" ? "ASC" : "DESC";
  const sort = { customerName: "l.customer_name", createdAt: "l.created_at", status: "l.status" }[sortBy] || "l.created_at";
  const limit = exportOnly ? 20001 : pageSize; const offset = exportOnly ? 0 : (page - 1) * pageSize;
  const [[countRows], [rows]] = await Promise.all([
    db.promise().query(`SELECT COUNT(*) AS total FROM leads l ${where}`, params),
    db.promise().query(`SELECT l.id, l.customer_name, l.customer_phone, l.customer_alternate_phone, l.address, l.source, l.source_detail, l.referred_by, l.referrer_phone, l.channel_partner, l.suryamitra, l.lead_type, l.status, l.intake_review_status, l.created_at,
       CASE WHEN EXISTS (SELECT 1 FROM lead_assignments a WHERE a.lead_id = l.id AND a.ended_at IS NULL) THEN (SELECT u.full_name FROM lead_assignments a JOIN users u ON u.id=a.user_id WHERE a.lead_id=l.id AND a.ended_at IS NULL ORDER BY a.id DESC LIMIT 1) ELSE NULL END AS assigned_to
       FROM leads l ${where} ORDER BY ${sort} ${direction}, l.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset])
  ]);
  const resultRows = rows.map((row) => ({ leadId: Number(row.id), leadReference: `L-${row.id}`, customerName: row.customer_name, phone: row.customer_phone, alternatePhone: row.customer_alternate_phone || "", address: row.address || "", source: row.source || "", sourceDetail: row.source_detail || "", referredBy: row.referred_by || "", referrerPhone: row.referrer_phone || "", channelPartner: row.channel_partner || "", suryamitra: row.suryamitra || "", leadType: row.lead_type || "Not specified", status: row.status, intakeReviewStatus: row.intake_review_status || "not_required", assignmentStatus: row.assigned_to || "Unassigned", createdAt: row.created_at }));
  return exportOnly ? resultRows : { rows: resultRows, total: Number(countRows[0]?.total || 0), page, pageSize, count: Number(countRows[0]?.total || 0) };
};

const updateBusinessDetails = async (id, body, user, requestKey) => {
  requireManager(user);
  const leadId = policy.validateId(id); const { channelPartner, suryamitra } = policy.validateTermsBody(body);
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const assignment = user.role !== "manager" ? await lockActiveSalesAssignmentForUser(connection, leadId, user.id) : null;
    policy.ensureTermsAccess(lead, assignment, user);
    await ensureUnusedRequest(connection, requestKey);
    const changes = {};
    const lockedValue = (current, incoming, label) => {
      if (String(current || "").trim() && incoming !== undefined && incoming !== current && incoming !== String(current).trim()) throw new policy.LeadError(`${label} has already been saved and cannot be changed.`, 409, "FIELD_LOCKED", label === "Channel Partner" ? "channelPartner" : "suryamitra");
    };
    lockedValue(lead.channel_partner, channelPartner, "Channel Partner");
    lockedValue(lead.suryamitra, suryamitra, "Suryamitra");
    if (channelPartner !== undefined && !String(lead.channel_partner || "").trim() && channelPartner.trim()) changes.channelPartner = { oldValue: lead.channel_partner, newValue: channelPartner };
    if (suryamitra !== undefined && !String(lead.suryamitra || "").trim() && suryamitra.trim()) changes.suryamitra = { oldValue: lead.suryamitra, newValue: suryamitra };
    if (!Object.keys(changes).length) return loadLeadDetail(connection, leadId);
    if (Number(lead.source_schema_version) === 2 && lead.source !== "Channel Sales") {
      throw new policy.LeadError("CP and SM can only be filled after creation for Channel Sales leads.", 409, "SOURCE_FIELD_NOT_ALLOWED");
    }
    const updates = [];
    const values = [];
    if (changes.channelPartner) { updates.push("channel_partner = ?"); values.push(changes.channelPartner.newValue); }
    if (changes.suryamitra) { updates.push("suryamitra = ?"); values.push(changes.suryamitra.newValue); }
    await connection.query(`UPDATE leads SET ${updates.join(", ")}, updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [...values, leadId]);
    await addActivity(connection, { leadId, actorId: user.id, type: "business_details_updated", message: "Channel Partner or Suryamitra details updated.", metadata: changes, requestKey });
    return loadLeadDetail(connection, leadId);
  });
};

const submitEmployeeUpdate = async (id, body, user, assignmentId, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["remark"]);
  const leadId = policy.validateId(id); const expectedId = policy.validateAssignmentId(assignmentId);
  const remark = requiredRemark(body.remark, "Update");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const current = await lockAssignment(connection, leadId, expectedId);
    policy.ensureActiveAssignment(lead, current, user.id, expectedId, current.assignment_type);
    if (current.assignment_type === "execution") {
      policy.ensureExecutionAssignment(lead, current, user.id, expectedId);
      if (! ["assigned", "rework_requested"].includes(current.work_status)) throw new policy.LeadError("This assignment is not ready for another submission.", 409, "INVALID_TRANSITION");
      await ensureUnusedRequest(connection, requestKey);
      await connection.query(`UPDATE lead_assignments SET work_status = 'submitted', latest_update = ?, submitted_at = ${KOLKATA_TIMESTAMP_SQL}, review_instruction = NULL WHERE id = ?`, [remark, current.id]);
      await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "submitted", message: remark, requestKey });
      await connection.query(`UPDATE leads SET version=version+1, updated_at = ${KOLKATA_TIMESTAMP_SQL} WHERE id=?`, [leadId]);
      await addActivity(connection, { leadId, actorId: user.id, type: "execution_submitted", message: "Execution work submitted for manager review.", metadata: { assignmentId: current.id }, requestKey });
      await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_manager_review", title: "Execution work needs review", message: "An assigned employee submitted execution work for review." });
      return employeeLeadView(await loadLeadDetail(connection, leadId), user.id);
    }
    if (current?.assignment_type === "sales") policy.ensureCurrentSalesAssignment(lead, current, user.id, expectedId);
    if (!current || current.assignment_type !== "sales" || current.work_status === "submitted") throw new policy.LeadError("This assignment already has an update awaiting manager review.", 409, current?.work_status === "submitted" ? "DUPLICATE_SUBMISSION" : "INVALID_TRANSITION");
    if (!["assigned", "approved", "rework_requested"].includes(current.work_status)) throw new policy.LeadError("This assignment is not ready for another update.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    await connection.query(`UPDATE lead_assignments SET work_status = 'submitted', latest_update = ?, submitted_at = ${KOLKATA_TIMESTAMP_SQL}, reviewed_at = NULL, reviewed_by_user_id = NULL, review_instruction = NULL WHERE id = ?`, [remark, current.id]);
    await connection.query(`UPDATE leads SET latest_remark = ?, needs_creator_review = 1, review_kind = 'manager_update', updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [remark, leadId]);
    await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "submitted", message: remark, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: "employee_update_submitted", message: remark, metadata: { assignmentId: current.id }, requestKey });
    await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_manager_review", title: "Lead update needs review", message: "An assigned employee submitted a lead update." });
    const updated = await loadLeadDetail(connection, leadId);
    return employeeLeadView(updated, user.id);
  });
};

const saveEmployeeProgressRemark = async (id, body, user, assignmentIdValue, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["remark"]);
  const leadId = policy.validateId(id); const remark = requiredRemark(body.remark, "Progress remark");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const expectedId = policy.validateAssignmentId(assignmentIdValue);
    const current = await lockAssignment(connection, leadId, expectedId);
    if (!current || Number(current.user_id) !== Number(user.id) || current.ended_at || !["assigned", "rework_requested"].includes(current.work_status)) throw new policy.LeadError("This assignment is not open for work.", 409, "INVALID_TRANSITION");
    if (current.assignment_type === "sales") policy.ensureCurrentSalesAssignment(lead, current, user.id, expectedId);
    else if (current.assignment_type === "execution") policy.ensureExecutionAssignment(lead, current, user.id, expectedId);
    else throw new policy.LeadError("This assignment is not open for work.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    await addActivity(connection, { leadId, actorId: user.id, type: "employee_progress_remark", message: remark, metadata: { assignmentId: Number(current.id) }, requestKey });
    return employeeLeadView(await loadLeadDetail(connection, leadId), user.id);
  });
};

const reviewEmployeeUpdate = async (id, assignmentIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["decision", "remark", "expectedVersion", "updateActivityId"]);
  const leadId = policy.validateId(id); const assignmentId = policy.validateAssignmentId(assignmentIdValue); const decision = body.decision;
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1) throw new policy.LeadError("Refresh the lead before reviewing this update.", 409, "STALE_REVIEW");
  const updateActivityId = policy.validateId(body.updateActivityId, "Update id");
  if (!["acknowledge", "return"].includes(decision)) throw new policy.LeadError("Choose acknowledge or return.");
  const remark = decision === "return" ? requiredRemark(body.remark, "Return instruction") : policy.cleanText(body.remark, "Review remark", { max: 1000 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const assignment = await lockAssignment(connection, leadId, assignmentId);
    if (Number(lead.version) !== body.expectedVersion) throw new policy.LeadError("This lead changed while you were reviewing it. Refresh and review the current update.", 409, "STALE_REVIEW");
    const [updates] = await connection.query("SELECT id FROM lead_activities WHERE lead_id = ? AND event_type = 'employee_update_submitted' AND CAST(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.assignmentId')) AS UNSIGNED) = ? ORDER BY id DESC LIMIT 1 FOR UPDATE", [leadId, assignmentId]);
    const isLegacyPending = assignment.assignment_type === "sales" && !assignment.ended_at && assignment.work_status !== "submitted" && Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update" && updates.length > 0;
    if (assignment.assignment_type !== "sales" || assignment.ended_at || (assignment.work_status !== "submitted" && !isLegacyPending)) throw new policy.LeadError("This assignment has no employee update awaiting review.", 409, "INVALID_TRANSITION");
    if (!updates.length || Number(updates[0].id) !== updateActivityId) throw new policy.LeadError("This employee update is no longer the pending submission. Refresh and review the current update.", 409, "STALE_REVIEW");
    await ensureUnusedRequest(connection, requestKey);
    const message = remark || (decision === "return" ? "Instructions for reassignment." : "Submission acknowledged by manager.");
    const workStatus = decision === "return" ? "rework_requested" : "approved";
    await connection.query(`UPDATE lead_assignments SET work_status = ?, reviewed_at = ${KOLKATA_TIMESTAMP_SQL}, reviewed_by_user_id = ?, review_instruction = ? WHERE id = ?`, [workStatus, user.id, decision === "return" ? remark : null, assignmentId]);
    if (decision === "acknowledge") {
      await connection.query(
        `UPDATE lead_assignments SET ended_at = ${KOLKATA_TIMESTAMP_SQL}, ended_reason = ? WHERE id = ? AND ended_at IS NULL`,
        ["Acknowledged by manager.", assignmentId]
      );
    }
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: decision === "return" ? "rework_requested" : "approved", message, requestKey });
    const [pendingSalesReviews] = await connection.query(
      "SELECT COUNT(*) AS pending_count FROM lead_assignments WHERE lead_id = ? AND assignment_type = 'sales' AND ended_at IS NULL AND work_status = 'submitted'",
      [leadId]
    );
    const hasPendingSalesReview = Number(pendingSalesReviews[0]?.pending_count || 0) > 0;
    await connection.query(
      `UPDATE leads SET needs_creator_review = ?, review_kind = ?, updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`,
      [hasPendingSalesReview ? 1 : 0, hasPendingSalesReview ? "manager_update" : null, leadId]
    );
    if (decision === "acknowledge") {
      await connection.query(
        `UPDATE leads SET assigned_to_user_id = NULL, assigned_department_id = NULL, updated_at = ${KOLKATA_TIMESTAMP_SQL} WHERE id = ? AND NOT EXISTS (SELECT 1 FROM lead_assignments WHERE lead_id = ? AND assignment_type = 'sales' AND ended_at IS NULL)`,
        [leadId, leadId]
      );
    }
    await addActivity(connection, { leadId, actorId: user.id, type: decision === "return" ? "manager_update_returned" : "manager_update_acknowledged", message, metadata: { decision, assignmentId, updateActivityId }, requestKey });
    await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId, type: decision === "return" ? "lead_update_returned" : "lead_update_reviewed", title: decision === "return" ? "Manager instructions" : "Update reviewed", message });
    return loadLeadDetail(connection, leadId);
  });
};

const setManagerLeadStatus = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["status", "remark"]);
  const leadId = policy.validateId(id); const status = body.status;
  if (!["On Hold", "Cancelled", "Final", "Follow-up"].includes(status)) throw new policy.LeadError("Choose On Hold, Cancelled, Final, or resume Sales follow-up.");
  const remark = requiredRemark(body.remark, "Manager decision remark");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const currentAssignments = await lockCurrentAssignments(connection, leadId);
    if (lead.status === "Completed") throw new policy.LeadError("Completed leads are read-only.", 409, "INVALID_TRANSITION");
    if (lead.status === status) throw new policy.LeadError("The lead already has this status.", 409, "NO_CHANGE");
    const activeSales = currentAssignments.filter((assignment) => assignment.assignment_type === "sales");
    const resumingSales = status === "Follow-up";
    if (resumingSales && (lead.status !== "On Hold" || lead.held_from_status !== "Follow-up" || activeSales.length !== 1 || currentAssignments.some((assignment) => assignment.assignment_type === "execution"))) {
      throw new policy.LeadError("Only a held Sales assignment can be resumed.", 409, "INVALID_TRANSITION");
    }
    if (currentAssignments.some((assignment) => assignment.work_status === "submitted") || (Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update")) throw new policy.LeadError("Review each pending employee submission before changing the lead status.", 409, "REVIEW_PENDING");
    if (status === "Final" && activeSales.some((assignment) => assignment.work_status !== "approved")) {
      throw new policy.LeadError("Acknowledge and close the active Sales assignment before changing the lead status.", 409, "ACTIVE_SALES_ASSIGNMENT");
    }
    if (status !== "Final" && currentAssignments.some((assignment) => assignment.assignment_type === "execution" && assignment.work_status === "approved")) {
      throw new policy.LeadError("An older approved assignment is still marked active. Review its history before changing this lead.", 409, "LEGACY_ACTIVE_APPROVED_ASSIGNMENT");
    }
    if (status === "Final" && (lead.status === "Working" || lead.held_from_status === "Working")) throw new policy.LeadError("An execution lead cannot be finalized again.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    const preservedSales = status === "On Hold" ? activeSales[0] : resumingSales ? activeSales[0] : null;
    if (!preservedSales) await resolvePendingSalesSchedules(connection, lead, user.id, `Lead moved to ${status}: ${remark}`, requestKey);
    const endedAssignmentIds = [];
    for (const current of currentAssignments) {
      if (preservedSales && Number(current.id) === Number(preservedSales.id)) continue;
      if (current.assignment_type === "execution") {
        await connection.query("UPDATE lead_assignments SET work_status = 'ended' WHERE id = ?", [current.id]);
        await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "ended", message: remark, metadata: { status }, requestKey });
      } else if (status === "Cancelled" && current.assignment_type === "sales") {
        await connection.query("UPDATE lead_assignments SET work_status = 'ended' WHERE id = ?", [current.id]);
        await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "ended", message: remark, metadata: { status }, requestKey });
      }
      await endAssignment(connection, current, remark);
      endedAssignmentIds.push(Number(current.id));
    }
    const final = status === "Final";
    const heldFromStatus = status === "On Hold" ? (lead.status === "On Hold" ? lead.held_from_status : lead.status) : null;
    await connection.query(
      `UPDATE leads SET status = ?, assigned_to_user_id = ?, assigned_department_id = ?,
       current_department_id = COALESCE(?, current_department_id), latest_remark = ?, needs_creator_review = 0,
       review_kind = NULL, held_from_status = ?,
       finalized_at = CASE WHEN ? = 'Final' THEN ${KOLKATA_TIMESTAMP_SQL} ELSE finalized_at END,
       cancelled_at = CASE WHEN ? = 'Cancelled' THEN ${KOLKATA_TIMESTAMP_SQL} ELSE cancelled_at END,
       updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`,
      [status, preservedSales?.user_id ?? null, preservedSales?.department_id ?? null, resumingSales ? preservedSales.department_id : null, remark, heldFromStatus, status, status, leadId]
    );
    await addActivity(connection, { leadId, actorId: user.id, type: final ? "manager_finalized" : "manager_status_changed", message: remark, metadata: { from: lead.status, to: status, heldFromStatus, ...(preservedSales ? { assignmentId: preservedSales.id } : {}), endedAssignmentIds }, requestKey });
    if (preservedSales) {
      const onHold = status === "On Hold";
      await notify(connection, { recipientId: preservedSales.user_id, actorId: user.id, leadId, assignmentId: preservedSales.id, type: "lead_status_changed", title: onHold ? "Lead on hold" : "Sales follow-up resumed", message: onHold ? "The manager paused this lead. Your assignment remains active and can continue when the lead is resumed." : "The manager resumed this lead. You can continue your Sales follow-up." });
    } else {
      for (const current of currentAssignments) await notify(connection, { recipientId: current.user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_assignment_ended", title: "Lead assignment ended", message: `The manager changed this lead to ${leadStatusLabel(status)}.` });
    }
    if (final) await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, type: "lead_finalized", title: "Lead finalized", message: "A manager marked this lead Final." });
    return loadLeadDetail(connection, leadId);
  });
};

const createSalesAssignment = async (connection, lead, employee, userId, instruction, requestKey) => {
  const sales = await salesDepartment(connection, true);
  const assignmentId = await insertAssignment(connection, { leadId: lead.id, employee, departmentId: sales.id, type: "sales", actorId: userId, instruction });
  await connection.query(
    `UPDATE leads SET status = 'Follow-up', assigned_to_user_id = ?, assigned_department_id = ?, current_department_id = ?,
       intake_reviewed_by_user_id = IF(intake_review_status = 'pending', ?, intake_reviewed_by_user_id),
       intake_reviewed_at = IF(intake_review_status = 'pending', ${KOLKATA_TIMESTAMP_SQL}, intake_reviewed_at),
       intake_review_status = IF(intake_review_status = 'pending', 'reviewed', intake_review_status),
       needs_creator_review = 0, review_kind = NULL, held_from_status = NULL, updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`,
    [employee.id, sales.id, sales.id, userId, lead.id]
  );
  if (lead.intake_review_status === "pending") await addActivity(connection, { leadId: lead.id, actorId: userId, type: "intake_reviewed", message: "Sales intake reviewed when assigning the lead.", metadata: { action: "assigned" }, requestKey: `${requestKey.slice(0, 48)}_intake_review` });
  await addActivity(connection, { leadId: lead.id, actorId: userId, type: "sales_assigned", message: `Sales follow-up assigned to ${employee.full_name}. ${instruction || ""}`.trim(), metadata: { userId: employee.id, assigneeName: employee.full_name, departmentId: sales.id, instruction: instruction || null }, requestKey });
  await notify(connection, { recipientId: employee.id, actorId: userId, leadId: lead.id, assignmentId, type: "lead_assigned", title: "Lead assigned", message: "A Sales lead is ready for follow-up." });
  return assignmentId;
};

const markIntakeReviewed = async (id, user, requestKey) => {
  requireManager(user);
  const leadId = policy.validateId(id);
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId);
    if (lead.intake_review_status === "pending") {
      await connection.query(`UPDATE leads SET intake_review_status = 'reviewed', intake_reviewed_by_user_id = ?, intake_reviewed_at = ${KOLKATA_TIMESTAMP_SQL}, updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ? AND intake_review_status = 'pending'`, [user.id, leadId]);
      await addActivity(connection, { leadId, actorId: user.id, type: "intake_reviewed", message: "Sales intake marked reviewed.", metadata: { action: "marked_reviewed" }, requestKey: `${requestKey.slice(0, 48)}_intake_review` });
    }
    return loadLeadDetail(connection, leadId);
  });
};

const assignSalesLead = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["assigneeId", "instruction", "scheduleDisposition", "scheduleReason"]); const leadId = policy.validateId(id); const assigneeId = policy.validateId(body.assigneeId, "Assignee id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const currentAssignments = await lockCurrentAssignments(connection, leadId);
    const activeSales = currentAssignments.filter((assignment) => assignment.assignment_type === "sales");
    if (activeSales.length) {
      throw new policy.LeadError("Acknowledge and close the current Sales assignment before assigning another employee.", 409, "ACTIVE_SALES_ASSIGNMENT");
    }
    if (currentAssignments.some((assignment) => assignment.assignment_type === "execution")) {
      throw new policy.LeadError("Execution work must be resolved through manager review before assigning Sales employees.", 409, "ACTIVE_EXECUTION_ASSIGNMENT");
    }
    policy.ensureCanAssignSales(lead);
    await ensureUnusedRequest(connection, requestKey);
    await ensurePreviousSalesAssignmentApproved(connection, leadId);
    const [pendingSchedules] = await connection.query("SELECT * FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' FOR UPDATE", [leadId]);
    let schedulesToResolve = [];
    if (!activeSales.length && pendingSchedules.length) {
      const assignedScheduleIds = [...new Set(pendingSchedules.map((schedule) => Number(schedule.assignment_id)).filter(Boolean))];
      const [scheduleOwners] = assignedScheduleIds.length
        ? await connection.query(`SELECT id, assignment_type, ended_at FROM lead_assignments WHERE id IN (${assignedScheduleIds.map(() => "?").join(",")}) FOR UPDATE`, assignedScheduleIds)
        : [[]];
      const scheduleOwnersById = new Map(scheduleOwners.map((assignment) => [Number(assignment.id), assignment]));
      schedulesToResolve = pendingSchedules.filter((schedule) => {
        if (!schedule.assignment_id) return true;
        const owner = scheduleOwnersById.get(Number(schedule.assignment_id));
        return owner?.assignment_type === "sales" && Boolean(owner.ended_at);
      });
    }
    if (schedulesToResolve.length && !["transfer", "cancel"].includes(body.scheduleDisposition)) throw new policy.LeadError("Choose whether to transfer or cancel the unassigned pending appointment.", 400, "SCHEDULE_DISPOSITION_REQUIRED", "scheduleDisposition");
    if (body.scheduleDisposition && !["transfer", "cancel"].includes(body.scheduleDisposition)) throw new policy.LeadError("Choose transfer or cancel for the pending appointment.", 400, "LEAD_INVALID", "scheduleDisposition");
    const scheduleReason = policy.cleanText(body.scheduleReason, "Schedule disposition reason", { max: 500 });
    if (schedulesToResolve.length && body.scheduleDisposition === "cancel" && !scheduleReason) throw new policy.LeadError("Add a reason to cancel the pending appointment.", 400, "LEAD_INVALID", "scheduleReason");
    const employee = await getActiveSalesEmployee(connection, assigneeId, true);
    const assignmentId = await createSalesAssignment(connection, lead, employee, user.id, body.instruction ? policy.cleanText(body.instruction, "Instruction", { max: 1000 }) : "Sales follow-up", requestKey);
    for (const schedule of schedulesToResolve) {
      if (body.scheduleDisposition === "transfer") {
        await connection.query("UPDATE lead_sales_followups SET assignment_id = ?, updated_by_user_id = ?, version = version + 1 WHERE id = ?", [assignmentId, user.id, schedule.id]);
        await insertScheduleEvent(connection, { scheduleId: schedule.id, leadId, assignmentId: schedule.assignment_id, actorId: user.id, type: "changed", previousDate: schedule.scheduled_date, previousTime: schedule.scheduled_time, date: schedule.scheduled_date, time: schedule.scheduled_time, action: schedule.action, note: schedule.note, reason: "Transferred to the newly assigned Sales employee.", manager: true, requestKey: `${requestKey}_schedule_transfer_${schedule.id}` });
        await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId, scheduleId: schedule.id, type: "lead_schedule_changed", title: "Appointment assigned to you", message: `A pending ${schedule.action ? contactActionLabel(schedule.action) : "scheduled contact"} for ${lead.customer_name} on ${schedule.scheduled_date}${schedule.scheduled_time ? ` at ${String(schedule.scheduled_time).slice(0, 5)}` : ""} was transferred to your assignment.` });
      } else {
        await connection.query(`UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = ${KOLKATA_TIMESTAMP_SQL}, updated_by_user_id = ?, version = version + 1 WHERE id = ?`, [user.id, schedule.id]);
        await insertScheduleEvent(connection, { scheduleId: schedule.id, leadId, assignmentId: schedule.assignment_id, actorId: user.id, type: "cancelled", previousDate: schedule.scheduled_date, previousTime: schedule.scheduled_time, date: schedule.scheduled_date, time: schedule.scheduled_time, action: schedule.action, note: schedule.note, reason: scheduleReason, manager: true, requestKey: `${requestKey}_schedule_cancel_${schedule.id}` });
        if (schedule.assignment_id) {
          const [previousOwner] = await connection.query("SELECT user_id FROM lead_assignments WHERE id = ?", [schedule.assignment_id]);
          if (previousOwner.length) await notify(connection, { recipientId: previousOwner[0].user_id, actorId: user.id, leadId, assignmentId: schedule.assignment_id, scheduleId: schedule.id, type: "lead_schedule_cancelled", title: "Appointment cancelled", message: `The appointment for ${lead.customer_name} was cancelled while assigning Sales. Reason: ${scheduleReason}` });
        }
      }
    }
    return loadLeadDetail(connection, leadId);
  });
};

const returnFinalToSales = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["assigneeId", "instruction"]);
  const leadId = policy.validateId(id); const assigneeId = policy.validateId(body.assigneeId, "Sales assignee id");
  const instruction = requiredRemark(body.instruction, "Sales instruction");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const current = await lockCurrentAssignment(connection, leadId);
    if (current || !(lead.status === "Final" || (lead.status === "On Hold" && lead.held_from_status === "Final"))) {
      throw new policy.LeadError("Only a Final lead without an active assignment can be returned to Sales.", 409, "INVALID_TRANSITION");
    }
    await ensureUnusedRequest(connection, requestKey);
    await ensurePreviousSalesAssignmentApproved(connection, leadId);
    const employee = await getActiveSalesEmployee(connection, assigneeId, true);
    await createSalesAssignment(connection, lead, employee, user.id, instruction, requestKey);
    await addActivity(connection, { leadId, actorId: user.id, type: "final_returned_to_sales", message: instruction, metadata: { assigneeId: employee.id, assigneeName: employee.full_name }, requestKey: `${requestKey}_sales` });
    return loadLeadDetail(connection, leadId);
  });
};

const assignExecution = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["employeeId", "instruction"]);
  const leadId = policy.validateId(id);
  const employeeId = policy.validateId(body.employeeId, "Employee id");
  const instruction = policy.cleanText(body.instruction, "Instructions for employee", { max: 1000 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const current = await lockCurrentAssignments(connection, leadId);
    const canStart = lead.status === "Final" || (lead.status === "On Hold" && ["Final", "Working"].includes(lead.held_from_status));
    if (lead.status !== "Working" && !canStart) throw new policy.LeadError("Execution can only be assigned to a Final, Working, or held execution lead.", 409, "INVALID_TRANSITION");
    if (canStart && current.length) throw new policy.LeadError("Held or Final leads cannot have active work assignments.", 409, "INVALID_TRANSITION");
    const activeExecution = current.filter((assignment) => assignment.assignment_type === "execution");
    if (lead.status === "Working" && activeExecution.length) throw new policy.LeadError("The current execution assignment must be approved or resolved before another employee can be assigned.", 409, "ACTIVE_EXECUTION_ASSIGNMENT");
    if (lead.status === "Working") {
      const [previousExecution] = await connection.query(
        "SELECT id, work_status FROM lead_assignments WHERE lead_id = ? AND assignment_type = 'execution' ORDER BY id DESC LIMIT 1 FOR UPDATE",
        [leadId]
      );
      if (previousExecution.length && previousExecution[0].work_status !== "approved") throw new policy.LeadError("The previous execution assignment was not approved. Review its history before assigning another employee.", 409, "PREVIOUS_EXECUTION_UNRESOLVED");
    }
    await ensureUnusedRequest(connection, requestKey);
    const [employees] = await connection.query(
      `SELECT u.id,u.full_name,u.email,e.department_id,d.name AS department_name
       FROM users u INNER JOIN employees e ON e.user_id=u.id
       INNER JOIN departments d ON d.id=e.department_id
       WHERE u.id = ? AND u.role='employee' AND u.status='approved' AND u.is_active=1
       LIMIT 1 FOR UPDATE`, [employeeId]
    );
    if (!employees.length) throw new policy.LeadError(`Employee account ${employeeId} is inactive or unavailable. No work was assigned.`, 422, "INVALID_ASSIGNEES");
    const employee = employees[0];
    const assignmentId = await insertAssignment(connection, { leadId, employee, departmentId: employee.department_id, type: "execution", actorId: user.id, instruction });
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: "assigned", message: instruction || "Execution assigned.", metadata: { employeeName: employee.full_name }, requestKey });
    if (canStart) {
      await connection.query(
        `UPDATE leads SET status='Working', current_department_id=?, assigned_to_user_id=NULL,
         assigned_department_id=NULL, work_started_at=COALESCE(work_started_at,${KOLKATA_TIMESTAMP_SQL}),
         work_review_pending=0, work_review_submitted_at=NULL, needs_creator_review=0,
         held_from_status=NULL, review_kind=NULL, updated_at=${KOLKATA_TIMESTAMP_SQL}, version=version+1 WHERE id=?`, [employee.department_id, leadId]
      );
    } else {
      await connection.query(`UPDATE leads SET current_department_id=?, updated_at=${KOLKATA_TIMESTAMP_SQL}, version=version+1 WHERE id=?`, [employee.department_id, leadId]);
    }
    await addActivity(connection, { leadId, actorId: user.id, type: canStart ? "execution_started" : "execution_assignments_added", message: `${canStart ? "Execution started" : "Execution assigned"} to ${employee.full_name}.`, metadata: { assignmentId, assigneeId: employee.id, assigneeName: employee.full_name }, requestKey });
    await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId, type: "lead_execution_assigned", title: "Execution work assigned", message: "Execution work is assigned to you." });
    return loadLeadDetail(connection, leadId);
  });
};

const reviewExecutionAssignment = async (id, assignmentIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["decision", "remark", "expectedVersion"]);
  const leadId = policy.validateId(id); const assignmentId = policy.validateAssignmentId(assignmentIdValue);
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1) throw new policy.LeadError("Refresh the lead before reviewing this assignment.", 409, "STALE_REVIEW");
  const decision = body.decision;
  if (!["approve", "rework"].includes(decision)) throw new policy.LeadError("Choose approve or request rework.");
  const remark = decision === "rework" ? requiredRemark(body.remark, "Rework instructions") : policy.cleanText(body.remark, "Review remark", { max: 1000 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const assignment = await lockAssignment(connection, leadId, assignmentId);
    if (Number(lead.version) !== body.expectedVersion) throw new policy.LeadError("This lead changed while you were reviewing the assignment. Refresh and review the current submission.", 409, "STALE_REVIEW");
    if (lead.status !== "Working" || assignment.assignment_type !== "execution" || assignment.ended_at || assignment.work_status !== "submitted") throw new policy.LeadError("This assignment has no submission awaiting review.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    const status = decision === "approve" ? "approved" : "rework_requested";
    const message = remark || (decision === "rework" ? "Instructions for reassignment." : "Submission acknowledged by manager.");
    await connection.query(
      `UPDATE lead_assignments SET work_status=?, reviewed_at=${KOLKATA_TIMESTAMP_SQL}, reviewed_by_user_id=?, review_instruction=?,
       ended_at=CASE WHEN ? = 'approved' THEN ${KOLKATA_TIMESTAMP_SQL} ELSE ended_at END,
       ended_reason=CASE WHEN ? = 'approved' THEN ? ELSE ended_reason END
       WHERE id=?`,
      [status, user.id, decision === "rework" ? remark : null, status, status, decision === "approve" ? "Acknowledged by manager." : null, assignmentId]
    );
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: status, message, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: decision === "approve" ? "execution_assignment_approved" : "execution_assignment_rework_requested", message, metadata: { assignmentId }, requestKey });
    await connection.query(`UPDATE leads SET updated_at=${KOLKATA_TIMESTAMP_SQL}, version=version+1 WHERE id=?`, [leadId]);
    await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId, type: decision === "rework" ? "lead_work_returned" : "lead_work_approved", title: decision === "rework" ? "Work needs another update" : "Work approved", message });
    return loadLeadDetail(connection, leadId);
  });
};

const completeLead = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["completionRemark"]); const leadId = policy.validateId(id); const remark = requiredRemark(body.completionRemark, "Completion remark");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const currentAssignments = await lockCurrentAssignments(connection, leadId);
    await ensureUnusedRequest(connection, requestKey);
    policy.ensureCanComplete(lead);
    if (currentAssignments.some((assignment) => assignment.work_status === "submitted") || (Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update")) {
      throw new policy.LeadError("Review all pending employee submissions before completing this lead.", 409, "REVIEW_PENDING");
    }
    const [executionAssignments] = await connection.query(
      "SELECT id, work_status, ended_at FROM lead_assignments WHERE lead_id = ? AND assignment_type = 'execution' ORDER BY id FOR UPDATE",
      [leadId]
    );
    const approvedCount = executionAssignments.filter((assignment) => assignment.work_status === "approved").length;
    if (!approvedCount) throw new policy.LeadError("Approve at least one execution assignment before completing this lead.", 409, "NO_APPROVED_EXECUTION");
    const activeExecution = executionAssignments.filter((assignment) => !assignment.ended_at);
    const unresolved = executionAssignments.filter((assignment) => ["assigned", "submitted", "rework_requested"].includes(assignment.work_status));
    if (activeExecution.length || unresolved.length) throw new policy.LeadError("Resolve all active execution assignments and pending reviews before completing this lead.", 409, "ASSIGNMENTS_UNRESOLVED");
    await resolvePendingSalesSchedules(connection, lead, user.id, `Lead completed: ${remark}`, requestKey);
    for (const assignment of currentAssignments) {
      await endAssignment(connection, assignment, "Lead completed.");
      await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId: assignment.id, type: "lead_completed", title: "Lead completed", message: "The manager completed this lead." });
    }
    await connection.query(
      `UPDATE leads SET status = 'Completed', completed_at = ${KOLKATA_TIMESTAMP_SQL}, completed_by_user_id = ?,
       assigned_to_user_id = NULL, assigned_department_id = NULL, work_review_pending = 0,
       needs_creator_review = 0, review_kind = NULL,
       latest_remark = ?, updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [user.id, remark, leadId]
    );
    // This is a system resolution, not an individual manager acknowledgement.
    await connection.query(
      `UPDATE lead_sales_followup_events
       SET review_closed_at = ${KOLKATA_TIMESTAMP_SQL}, review_close_reason = 'lead_completed'
       WHERE lead_id = ? AND manager_acknowledged_at IS NULL AND review_close_reason IS NULL
         AND event_type IN ('created','changed','outcome')`, [leadId]
    );
    // Keep notification history while resolving only actionable Sales schedule alerts.
    await connection.query(
      `UPDATE notifications SET is_read = 1, read_at = NOW()
       WHERE reference_id = ? AND is_read = 0
         AND type IN ('lead_schedule_changed','lead_schedule_cancelled','lead_schedule_review')`, [leadId]
    );
    await addActivity(connection, { leadId, actorId: user.id, type: "completed", message: remark, metadata: { completedBy: user.id }, requestKey });
    return loadLeadDetail(connection, leadId);
  });
};

const deleteLead = async (idValue, user) => {
  requireManager(user);
  const leadId = policy.validateId(idValue);
  return withTransaction(async (connection) => {
    // Every lead mutation locks this row first. This serializes deletion against
    // assignment, submission, review, and schedule writes for the same lead.
    const lead = await lockLead(connection, leadId);
    // Permanent deletion is the sole mutation permitted for completed leads.
    assertLeadMutable(lead, { allowCancelled: true, allowCompleted: true });
    const [assignmentRows] = await connection.query("SELECT id FROM lead_assignments WHERE lead_id = ? FOR UPDATE", [leadId]);
    const assignmentIds = assignmentRows.map((row) => Number(row.id));
    const [scheduleRows] = await connection.query("SELECT id FROM lead_sales_followups WHERE lead_id = ? FOR UPDATE", [leadId]);
    const scheduleIds = scheduleRows.map((row) => Number(row.id));

    // `reference_id` is shared by modules. Only the explicitly enumerated
    // notification types created by leadService use it as a lead ID.
    await connection.query(
      `DELETE FROM notifications WHERE reference_id = ? AND type IN (
        'lead_assigned','lead_assignment_ended','lead_completed','lead_execution_assigned',
        'lead_finalized','lead_manager_review','lead_schedule_cancelled','lead_schedule_changed',
        'lead_schedule_review','lead_update_returned','lead_update_reviewed','lead_work_approved','lead_work_returned'
      )`, [leadId]
    );
    if (scheduleIds.length) {
      await connection.query(`DELETE FROM lead_sales_followup_events WHERE schedule_id IN (${scheduleIds.map(() => "?").join(",")})`, scheduleIds);
    }
    await connection.query("DELETE FROM lead_sales_followup_events WHERE lead_id = ?", [leadId]);
    await connection.query("DELETE FROM lead_sales_followups WHERE lead_id = ?", [leadId]);
    await connection.query("DELETE FROM lead_assignment_events WHERE lead_id = ?", [leadId]);
    await connection.query("DELETE FROM lead_activities WHERE lead_id = ?", [leadId]);
    await connection.query("DELETE FROM lead_assignments WHERE lead_id = ?", [leadId]);
    const [result] = await connection.query("DELETE FROM leads WHERE id = ?", [leadId]);
    if (result.affectedRows !== 1) throw new policy.LeadError("Lead not found.", 404, "NOT_FOUND");
    return { id: leadId };
  });
};

const getKolkataClock = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
};
const validateScheduleDateTime = (date, time) => {
  if (!policy.isCalendarDate(date)) throw new policy.LeadError("Choose a valid appointment date.", 400, "LEAD_INVALID", "date");
  if (time !== null && time !== undefined && time !== "" && (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new policy.LeadError("Choose a valid appointment time.", 400, "LEAD_INVALID", "time");
  const cleanTime = time || null;
  const now = getKolkataClock();
  if (date < now.date || (date === now.date && cleanTime && cleanTime < now.time)) throw new policy.LeadError("Appointment must be in the future in Asia/Kolkata time.", 400, "LEAD_INVALID", cleanTime ? "time" : "date");
  return { date, time: cleanTime };
};
const insertScheduleEvent = async (connection, values) => {
  const [result] = await connection.query(
    `INSERT INTO lead_sales_followup_events
       (schedule_id, lead_id, assignment_id, actor_user_id, event_type, previous_date, previous_time, previous_action,
       new_date, new_time, action, note, reason, outcome, manager_acknowledged_by_user_id, manager_acknowledged_at, request_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${values.manager ? KOLKATA_TIMESTAMP_SQL : "NULL"}, ?, ${KOLKATA_TIMESTAMP_SQL})`,
    [values.scheduleId, values.leadId, values.assignmentId, values.actorId, values.type, values.previousDate || null, values.previousTime || null,
      values.previousAction ?? null, values.date || null, values.time || null, values.action || null, values.note || null, values.reason || null, values.outcome || null,
      values.manager ? values.actorId : null, values.requestKey]
  );
  return Number(result.insertId);
};
const ensureScheduleActor = async (connection, lead, user, requestedAssignmentId = null) => {
  if (user.role === "manager") {
    requireManager(user);
    const active = (await lockCurrentAssignments(connection, lead.id)).filter((assignment) => assignment.assignment_type === "sales");
    const selected = requestedAssignmentId ? active.find((item) => Number(item.id) === Number(policy.validateAssignmentId(requestedAssignmentId))) : active[0];
    if (requestedAssignmentId && !selected) throw new policy.LeadError("Selected Sales assignment is no longer active.", 409, "STALE_ASSIGNMENT");
    return selected || null;
  }
  policy.ensureEmployee(user);
  const assignmentId = policy.validateAssignmentId(requestedAssignmentId, "Sales assignment id");
  const assignment = await lockAssignment(connection, lead.id, assignmentId);
  policy.ensureCurrentSalesAssignment(lead, assignment, user.id, assignmentId);
  if (!["assigned", "rework_requested"].includes(assignment.work_status)) throw new policy.LeadError("This assignment is not open for scheduling.", 409, "INVALID_TRANSITION");
  const employee = await getActiveSalesEmployee(connection, user.id, true);
  if (Number(assignment.department_id) !== Number(employee.department_id)) throw new policy.LeadError("This Sales assignment is no longer authorized.", 403, "FORBIDDEN");
  return assignment;
};
const insertScheduleNotice = async (connection, { lead, assignment, actorId, actorRole, scheduleId, scheduleEventId, type, message }) => {
  if (!assignment) return;
  const recipientId = actorRole !== "manager" ? lead.created_by_user_id : assignment.user_id;
  await notify(connection, { recipientId, actorId, leadId: lead.id, assignmentId: assignment.id, scheduleId, scheduleEventId, type, title: type === "lead_schedule_review" ? "Scheduled contact needs acknowledgement" : "Scheduled contact updated", message });
};
const validateNewContact = (body) => {
  if (body.action !== undefined && body.action !== null) throw new policy.LeadError("Communication method is selected by the assigned Sales employee.", 400, "LEAD_INVALID", "action");
  return { action: null, ...validateScheduleDateTime(body.date, body.time), note: policy.cleanText(body.note, "Note", { max: 500 }) };
};
// Shared by lead creation and the existing endpoint, using the caller's transaction.
const createContact = async (connection, { lead, assignment, contact, user, requestKey }) => {
  const [created] = await connection.query(
    "INSERT INTO lead_sales_followups (lead_id, assignment_id, action, scheduled_date, scheduled_time, note, created_by_user_id, updated_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [lead.id, assignment?.id || null, contact.action, contact.date, contact.time, contact.note || null, user.id, user.id]
  );
  const scheduleId = Number(created.insertId);
  if (contact.action) await addActivity(connection, { leadId: lead.id, actorId: user.id, type: "schedule_method_changed", message: `Communication method selected: ${contactActionLabel(contact.action)}.`, metadata: { assignmentId: assignment?.id || null, scheduleId, oldValue: null, newValue: contact.action }, requestKey: `${requestKey}_method` });
  const eventId = await insertScheduleEvent(connection, { scheduleId, leadId: lead.id, assignmentId: assignment?.id || null, actorId: user.id, type: "created", ...contact, manager: user.role === "manager", requestKey });
  await insertScheduleNotice(connection, { lead, assignment, actorId: Number(user.id), actorRole: user.role, scheduleId, scheduleEventId: eventId, type: user.role === "employee" ? "lead_schedule_review" : "lead_schedule_changed", message: `${user.full_name || "A user"} scheduled a contact for ${lead.customer_name} on ${contact.date}${contact.time ? ` at ${contact.time}` : ""}.` });
};
const selectScheduleMethod = async (leadIdValue, scheduleIdValue, body, user, assignmentIdValue, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["action", "expectedVersion"]);
  const action = body.action;
  if (!["call", "visit"].includes(action)) throw new policy.LeadError("Choose Call or Visit.", 400, "LEAD_INVALID", "action");
  const leadId = policy.validateId(leadIdValue); const scheduleId = policy.validateId(scheduleIdValue, "Schedule id");
  const assignmentId = policy.validateAssignmentId(assignmentIdValue, "Sales assignment id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const employee = await getActiveSalesEmployee(connection, user.id, true);
    const assignment = await lockAssignment(connection, leadId, assignmentId);
    policy.ensureCurrentSalesAssignment(lead, assignment, user.id, assignmentId);
    if (!["assigned", "rework_requested"].includes(assignment.work_status)) throw new policy.LeadError("This assignment is not open for scheduling.", 409, "INVALID_TRANSITION");
    if (Number(assignment.department_id) !== Number(employee.department_id)) throw new policy.LeadError("This Sales assignment is no longer authorized.", 403, "FORBIDDEN");
    if (!["Pending", "Follow-up"].includes(lead.status)) throw new policy.LeadError("This schedule is not open for Sales updates.", 409, "INVALID_TRANSITION");
    await ensureUnusedScheduleRequest(connection, requestKey);
    const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
    const current = rows[0];
    if (!current || current.status !== "pending" || Number(current.assignment_id) !== assignmentId) throw new policy.LeadError("This schedule is no longer pending on your active assignment.", 409, "STALE_SCHEDULE");
    if (Number(body.expectedVersion) !== Number(current.version)) throw new policy.LeadError("This schedule changed. Refresh before selecting the method.", 409, "STALE_SCHEDULE");
    if (current.action === action) throw new policy.LeadError("This method is already selected.", 409, "NO_CHANGE");
    await connection.query("UPDATE lead_sales_followups SET action = ?, updated_by_user_id = ?, version = version + 1 WHERE id = ? AND version = ?", [action, user.id, scheduleId, current.version]);
    const eventId = await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId, actorId: user.id, type: "changed", previousDate: String(current.scheduled_date).slice(0, 10), previousTime: current.scheduled_time, date: String(current.scheduled_date).slice(0, 10), time: current.scheduled_time, action, previousAction: current.action || "undecided", note: current.note, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: "schedule_method_changed", message: `Communication method changed from ${current.action === "call" ? "Call" : current.action === "visit" ? "Visit" : "Not selected"} to ${contactActionLabel(action)}.`, metadata: { assignmentId, scheduleId, oldValue: current.action || null, newValue: action }, requestKey: `${requestKey}_activity` });
    await insertScheduleNotice(connection, { lead, assignment, actorId: Number(user.id), actorRole: user.role, scheduleId, scheduleEventId: eventId, type: "lead_schedule_review", message: `${user.full_name || "A Sales employee"} selected ${contactActionLabel(action)} for the scheduled contact on ${String(current.scheduled_date).slice(0, 10)}.` });
    await connection.query(`UPDATE leads SET updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [leadId]);
    return { lead: employeeLeadView(await loadLeadDetail(connection, leadId), user.id), schedules: await loadLeadSchedules(connection, leadId, [assignmentId]) };
  });
};
const scheduleLeadFollowup = async (leadIdValue, body, user, assignmentIdValue, requestKey, scheduleIdValue = null) => {
  allowBodyFields(body, ["assignmentId", "action", "date", "time", "note", "reason", "expectedVersion"]);
  const leadId = policy.validateId(leadIdValue);
  const dateTime = validateScheduleDateTime(body.date, body.time);
  const note = policy.cleanText(body.note, "Note", { max: 500 });
  const reason = policy.cleanText(body.reason, "Reason", { max: 500 });
  const scheduleId = scheduleIdValue === null ? null : policy.validateId(scheduleIdValue, "Schedule id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead);
    const employeeActor = user.role === "employee" || user.role === "department_manager";
    if (!employeeActor && Object.hasOwn(body, "action")) throw new policy.LeadError("Managers schedule a date; only the assigned Sales employee selects Call or Visit.", 403, "FORBIDDEN", "action");
    if (employeeActor && !["call", "visit"].includes(body.action)) throw new policy.LeadError("Choose Call or Visit.", 400, "LEAD_INVALID", "action");
    if (!["Pending", "Follow-up"].includes(lead.status)) throw new policy.LeadError(`Scheduled contacts are available only while the lead is Pending or ${leadStatusLabel("Follow-up")}.`, 409, "INVALID_TRANSITION");
    if (user.role !== "manager" && !employeeActor) throw new policy.LeadError("Sales scheduling access is required.", 403, "FORBIDDEN");
    const assignment = await ensureScheduleActor(connection, lead, user, employeeActor ? assignmentIdValue : body.assignmentId ?? assignmentIdValue);
    if (employeeActor && !["assigned", "rework_requested"].includes(assignment.work_status)) throw new policy.LeadError("This assignment is not open for scheduling.", 409, "INVALID_TRANSITION");
    await ensureUnusedScheduleRequest(connection, requestKey);
    if (scheduleId === null) {
      const [existing] = await connection.query("SELECT id FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' AND (assignment_id <=> ?) LIMIT 1 FOR UPDATE", [leadId, assignment?.id || null]);
      if (existing.length) throw new policy.LeadError("A pending appointment already exists. Edit it or complete it first.", 409, "PENDING_SCHEDULE_EXISTS");
      await createContact(connection, { lead, assignment, contact: { action: employeeActor ? body.action : null, ...dateTime, note }, user, requestKey });
    } else {
      const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
      if (!rows.length || rows[0].status !== "pending") throw new policy.LeadError("This appointment is no longer pending.", 409, "STALE_SCHEDULE");
      const current = rows[0];
      if (Number(body.expectedVersion) !== Number(current.version)) throw new policy.LeadError("This appointment changed. Refresh the schedule before saving.", 409, "STALE_SCHEDULE");
      if ((current.assignment_id == null) !== (assignment == null) || (current.assignment_id != null && Number(current.assignment_id) !== Number(assignment?.id))) throw new policy.LeadError("This appointment belongs to another assignment.", 403, "FORBIDDEN");
      const dateChanged = String(current.scheduled_date).slice(0, 10) !== dateTime.date || (current.scheduled_time ? String(current.scheduled_time).slice(0, 5) : null) !== dateTime.time;
      if (dateChanged && !reason) throw new policy.LeadError("Add a short reason for changing the appointment date or time.", 400, "LEAD_INVALID", "reason");
      const action = employeeActor ? body.action : current.action;
      const methodChanged = action !== current.action;
      if (!dateChanged && !methodChanged && note === (current.note || "")) throw new policy.LeadError("No appointment changes were made.", 409, "NO_CHANGE");
      await connection.query("UPDATE lead_sales_followups SET scheduled_date = ?, scheduled_time = ?, note = ?, action = ?, updated_by_user_id = ?, version = version + 1 WHERE id = ?", [dateTime.date, dateTime.time, note || null, action, user.id, scheduleId]);
      const eventId = await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: assignment?.id || null, actorId: user.id, type: "changed", previousDate: String(current.scheduled_date).slice(0, 10), previousTime: current.scheduled_time, date: dateTime.date, time: dateTime.time, action, previousAction: current.action || "undecided", note, reason: reason || null, manager: !employeeActor, requestKey });
      if (methodChanged) await addActivity(connection, { leadId, actorId: user.id, type: "schedule_method_changed", message: `Communication method changed to ${contactActionLabel(action)}.`, metadata: { assignmentId: assignment?.id || null, scheduleId, oldValue: current.action || null, newValue: action }, requestKey: `${requestKey}_method` });
      await insertScheduleNotice(connection, { lead, assignment, actorId: Number(user.id), actorRole: user.role, scheduleId, scheduleEventId: eventId, type: employeeActor ? "lead_schedule_review" : "lead_schedule_changed", message: `${user.full_name || "A user"} changed the scheduled date for ${lead.customer_name} to ${dateTime.date}${dateTime.time ? ` at ${dateTime.time}` : ""}${reason ? `. Reason: ${reason}` : ""}.` });
    }
    await connection.query(`UPDATE leads SET updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [leadId]);
    const updated = await loadLeadDetail(connection, leadId);
    return { lead: employeeActor ? employeeLeadView(updated, user.id) : updated, schedules: await loadLeadSchedules(connection, leadId, employeeActor ? [assignment.id] : undefined) };
  });
};
const completeSalesFollowup = async (leadIdValue, scheduleIdValue, body, user, assignmentIdValue, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["outcome", "expectedVersion"]);
  const leadId = policy.validateId(leadIdValue); const scheduleId = policy.validateId(scheduleIdValue, "Schedule id");
  const outcome = policy.cleanText(body.outcome, "Outcome", { required: true, max: 1000 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); const assignment = await ensureScheduleActor(connection, lead, user, assignmentIdValue);
    await ensureUnusedScheduleRequest(connection, requestKey);
    const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
    const current = rows[0];
    if (!current || current.status !== "pending" || Number(current.assignment_id) !== Number(assignment.id)) throw new policy.LeadError("This appointment is no longer pending on your active assignment.", 409, "STALE_SCHEDULE");
    const expectedVersion = Number(body.expectedVersion);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new policy.LeadError("This appointment changed. Refresh before recording the outcome.", 409, "STALE_SCHEDULE");
    if (Number(expectedVersion) !== Number(current.version)) throw new policy.LeadError("This appointment changed. Refresh before recording the outcome.", 409, "STALE_SCHEDULE");
    await connection.query(`UPDATE lead_sales_followups SET status = 'completed', completed_at = ${KOLKATA_TIMESTAMP_SQL}, updated_by_user_id = ?, version = version + 1 WHERE id = ?`, [user.id, scheduleId]);
    const eventId = await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: assignment.id, actorId: user.id, type: "outcome", previousDate: current.scheduled_date, previousTime: current.scheduled_time, date: current.scheduled_date, time: current.scheduled_time, action: current.action, note: current.note, outcome, requestKey });
    await connection.query(`UPDATE leads SET updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [leadId]);
    await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: assignment.id, scheduleId, scheduleEventId: eventId, type: "lead_schedule_review", title: "Contact outcome needs acknowledgement", message: `${user.full_name || "An employee"} recorded a follow-up outcome for ${lead.customer_name}: ${outcome}` });
    return { lead: employeeLeadView(await loadLeadDetail(connection, leadId), user.id), schedules: await loadLeadSchedules(connection, leadId, [assignment.id]) };
  });
};
const cancelSalesFollowup = async (leadIdValue, scheduleIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["reason", "expectedVersion"]);
  const leadId = policy.validateId(leadIdValue); const scheduleId = policy.validateId(scheduleIdValue, "Schedule id");
  const reason = policy.cleanText(body.reason, "Reason", { required: true, max: 500 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); assertLeadMutable(lead); await ensureUnusedScheduleRequest(connection, requestKey);
    const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
    const current = rows[0];
    if (!current || current.status !== "pending") throw new policy.LeadError("This appointment is no longer pending.", 409, "STALE_SCHEDULE");
    if (Number(body.expectedVersion) !== Number(current.version)) throw new policy.LeadError("This appointment changed. Refresh before cancelling.", 409, "STALE_SCHEDULE");
    await connection.query(`UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = ${KOLKATA_TIMESTAMP_SQL}, updated_by_user_id = ?, version = version + 1 WHERE id = ?`, [user.id, scheduleId]);
    await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: current.assignment_id, actorId: user.id, type: "cancelled", previousDate: current.scheduled_date, previousTime: current.scheduled_time, date: current.scheduled_date, time: current.scheduled_time, action: current.action, note: current.note, reason, manager: true, requestKey });
    await connection.query(`UPDATE leads SET updated_at = ${KOLKATA_TIMESTAMP_SQL}, version = version + 1 WHERE id = ?`, [leadId]);
    if (current.assignment_id) {
      const [owner] = await connection.query("SELECT user_id FROM lead_assignments WHERE id = ?", [current.assignment_id]);
      if (owner.length) await notify(connection, { recipientId: owner[0].user_id, actorId: user.id, leadId, assignmentId: current.assignment_id, scheduleId, type: "lead_schedule_cancelled", title: "Appointment cancelled", message: `The manager cancelled the appointment for ${lead.customer_name}. Reason: ${reason}` });
    }
    return { lead: await loadLeadDetail(connection, leadId), schedules: await loadLeadSchedules(connection, leadId) };
  });
};
const acknowledgeSalesFollowupEvent = async (leadIdValue, eventIdValue, user, requestKey) => {
  requireManager(user); const leadId = policy.validateId(leadIdValue); const eventId = policy.validateId(eventIdValue, "Schedule event id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId);
    const [rows] = await connection.query("SELECT id, schedule_id, manager_acknowledged_at, review_close_reason FROM lead_sales_followup_events WHERE id = ? AND lead_id = ? AND event_type IN ('created','changed','outcome') LIMIT 1 FOR UPDATE", [eventId, leadId]);
    if (!rows.length) throw new policy.LeadError("This schedule update is unavailable.", 404, "NOT_FOUND");
    // A completion close is a system resolution, not a manager review. Stale
    // requests refetch that state without changing its reason or actor.
    if (lead.status === "Completed" || rows[0].manager_acknowledged_at || rows[0].review_close_reason) return loadLeadDetail(connection, leadId);
    await ensureUnusedScheduleRequest(connection, requestKey);
    await connection.query(`UPDATE lead_sales_followup_events SET manager_acknowledged_by_user_id = ?, manager_acknowledged_at = ${KOLKATA_TIMESTAMP_SQL} WHERE id = ? AND manager_acknowledged_at IS NULL`, [user.id, eventId]);
    // Only resolve the manager notification carrying this event and schedule
    // pair. Reading another notification or reviewing a sibling event cannot
    // clear it.
    await connection.query(
      `UPDATE notifications SET is_read = 1, read_at = NOW()
       WHERE reference_id = ? AND type = 'lead_schedule_review' AND is_read = 0 AND link LIKE ?`,
      [leadId, `%reviewScheduleId=${eventId}&scheduleId=${rows[0].schedule_id}%`]
    );
    return loadLeadDetail(connection, leadId);
  });
};
const listSalesSchedules = async (query, user) => {
  if (!["manager", "employee", "department_manager"].includes(user?.role)) throw new policy.LeadError("You do not have permission to access Sales schedules.", 403, "FORBIDDEN");
  if (user.role !== "manager") {
    try { await getActiveSalesEmployee(db.promise(), user.id); }
    catch { throw new policy.LeadError("Sales employee access is required.", 403, "FORBIDDEN"); }
  }
  const page = Number(query.page ?? 1); const pageSize = Number(query.pageSize ?? 10);
  if (!Number.isSafeInteger(page) || page < 1 || ![10, 25, 50].includes(pageSize)) throw new policy.LeadError("Invalid pagination values.");
  const bucket = query.bucket || "all";
  if (!["today", "tomorrow", "overdue", "upcoming", "all"].includes(bucket)) throw new policy.LeadError("Schedule period is invalid.");
  const leadType = query.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  const search = typeof query.search === "string" ? query.search.trim() : "";
  if (search.length > 100) throw new policy.LeadError("Search must be 100 characters or fewer.");
  const sortColumns = { date: "s.scheduled_date", customer: "l.customer_name", leadType: "l.lead_type", employee: "employee.full_name", action: "s.action" };
  const sortBy = query.sortBy || "date"; const direction = query.sortDirection || "asc";
  if (!Object.hasOwn(sortColumns, sortBy) || !["asc", "desc"].includes(direction)) throw new policy.LeadError("Schedule sorting is invalid.");
  const now = getKolkataClock(); const tomorrow = new Date(`${now.date}T00:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1); const tomorrowDate = tomorrow.toISOString().slice(0, 10);
  const filters = ["s.status = 'pending'", "l.status IN ('Pending','Follow-up')", "(s.assignment_id IS NULL OR (a.ended_at IS NULL AND a.assignment_type = 'sales'))"]; const params = [];
  if (user.role !== "manager") { filters.push("s.assignment_id IN (SELECT a.id FROM lead_assignments a WHERE a.user_id = ? AND a.assignment_type = 'sales' AND a.ended_at IS NULL)"); params.push(user.id); }
  if (user.role === "manager" && query.employeeId && query.employeeId !== "all") { filters.push("a.user_id = ?"); params.push(policy.validateId(query.employeeId, "Employee id")); }
  if (leadType !== "all") { filters.push("l.lead_type = ?"); params.push(leadType); }
  if (search) { filters.push("(l.customer_name LIKE ? OR l.customer_phone LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (bucket === "today") { filters.push("s.scheduled_date = ?"); params.push(now.date); }
  if (bucket === "tomorrow") { filters.push("s.scheduled_date = ?"); params.push(tomorrowDate); }
  if (bucket === "overdue") { filters.push("(s.scheduled_date < ? OR (s.scheduled_date = ? AND s.scheduled_time IS NOT NULL AND s.scheduled_time < ?))"); params.push(now.date, now.date, `${now.time}:00`); }
  if (bucket === "upcoming") { filters.push("s.scheduled_date >= ?"); params.push(tomorrowDate); }
  const where = `WHERE ${filters.join(" AND ")}`;
  const [countRows] = await db.promise().query(`SELECT COUNT(*) AS total FROM lead_sales_followups s INNER JOIN leads l ON l.id = s.lead_id LEFT JOIN lead_assignments a ON a.id = s.assignment_id LEFT JOIN users employee ON employee.id = a.user_id ${where}`, params);
  const [rows] = await db.promise().query(
    `SELECT s.id, s.lead_id, s.assignment_id, s.action, s.scheduled_date, s.scheduled_time, s.note, s.version,
       l.customer_name, l.customer_phone, l.customer_alternate_phone, l.lead_type, COALESCE(employee.full_name, (SELECT owner.full_name FROM users owner WHERE owner.id = l.created_by_user_id)) AS employee_name,
       (SELECT COUNT(*) FROM lead_sales_followup_events e WHERE e.schedule_id = s.id AND ${scheduleReviewEventPredicate("e", "l")}) AS pending_review_count,
       (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.reference_id = l.id AND n.is_read = 0 AND n.type IN ('lead_schedule_changed','lead_schedule_cancelled') AND n.link LIKE CONCAT('%scheduleId=', s.id, '%')) AS unread_change_count
     FROM lead_sales_followups s INNER JOIN leads l ON l.id = s.lead_id LEFT JOIN lead_assignments a ON a.id = s.assignment_id LEFT JOIN users employee ON employee.id = a.user_id
     ${where} ORDER BY ${sortColumns[sortBy]} IS NULL ASC, ${sortColumns[sortBy]} ${direction.toUpperCase()}, s.scheduled_time ${direction.toUpperCase()}, s.id DESC LIMIT ? OFFSET ?`, [user.id, ...params, pageSize, (page - 1) * pageSize]
  );
  const allForPage = rows.length ? await loadLeadSchedules(db.promise(), [...new Set(rows.map((row) => Number(row.lead_id)))]) : [];
  const scheduleMap = new Map(allForPage.map((item) => [item.id, item]));
  return { schedules: rows.map((row) => ({ ...scheduleMap.get(Number(row.id)), id: Number(row.id), leadId: Number(row.lead_id), assignmentId: row.assignment_id == null ? null : Number(row.assignment_id), action: row.action, date: String(row.scheduled_date).slice(0, 10), time: row.scheduled_time ? String(row.scheduled_time).slice(0, 5) : null, note: row.note || "", version: Number(row.version), customerName: row.customer_name, phone: row.customer_phone, leadType: row.lead_type || "Not specified", employeeName: row.employee_name || "Unassigned", pendingReviewCount: Number(row.pending_review_count), unreadChangeCount: Number(row.unread_change_count) })), total: Number(countRows[0]?.total || 0), page, pageSize };
};
const getLeadSchedules = async (leadIdValue, user, assignmentIdValue = null) => {
  const leadId = policy.validateId(leadIdValue);
  if (user?.role === "manager") { requireManager(user); return withTransaction((connection) => loadLeadSchedules(connection, leadId)); }
  policy.ensureEmployee(user);
  let employee;
  try { employee = await getActiveSalesEmployee(db.promise(), user.id); }
  catch { throw new policy.LeadError("Sales employee access is required.", 403, "FORBIDDEN"); }
  const assignmentId = policy.validateAssignmentId(assignmentIdValue, "Sales assignment id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const assignment = await lockAssignment(connection, leadId, assignmentId);
    policy.ensureCurrentSalesAssignment(lead, assignment, user.id, assignmentId);
    if (Number(assignment.department_id) !== Number(employee.department_id)) throw new policy.LeadError("This Sales assignment is no longer authorized.", 403, "FORBIDDEN");
    return loadLeadSchedules(connection, leadId, [assignmentId]);
  });
};

module.exports = {
  createLead, listLeads, getLead, leadAgeDays, listLeadExecutionAssignments, listMyLeads, listMyCreatedLeads, listMyAssignmentHistory, listMyAssignmentHistoryForExport, getMyAssignmentHistory, submitEmployeeUpdate, saveEmployeeProgressRemark, reviewEmployeeUpdate, setManagerLeadStatus, markIntakeReviewed, getSalesAssignees, getLeadAssignees, getLeadSourceMembers,
  getExecutionAssignees, getLeadAssigneeName, updateBusinessDetails, assignSalesLead, returnFinalToSales,
  assignExecution,
  reviewExecutionAssignment,
  completeLead, deleteLead,
  listSalesSchedules, getLeadSchedules, scheduleLeadFollowup, selectScheduleMethod, completeSalesFollowup, cancelSalesFollowup, acknowledgeSalesFollowupEvent,
  KOLKATA_TIMESTAMP_SQL,
};
