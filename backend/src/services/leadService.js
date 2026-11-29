const db = require("../config/db");
const policy = require("./leadPolicy");
const { presentActivity } = require("./leadActivityPresentation");
const { assignmentRounds } = require("./assignmentTiming");

const SORT_COLUMNS = {
  customerName: "l.customer_name",
  leadType: "l.lead_type",
  // Stable workflow order used by both the manager list and its export.
  status: "FIELD(l.status, 'Pending', 'Follow-up', 'On Hold', 'Final', 'Working', 'Completed', 'Cancelled')",
  leadDate: "l.lead_date",
  nextFollowUp: "COALESCE((SELECT MIN(active_schedule.scheduled_date) FROM lead_sales_followups active_schedule WHERE active_schedule.lead_id = l.id AND active_schedule.status = 'pending'), CASE WHEN EXISTS (SELECT 1 FROM lead_sales_followups prior_schedule WHERE prior_schedule.lead_id = l.id) THEN NULL ELSE l.next_follow_up_date END)",
  assignedToName: "CASE WHEN l.needs_creator_review = 1 OR NOT EXISTS (SELECT 1 FROM lead_assignments current_assignment WHERE current_assignment.lead_id = l.id AND current_assignment.ended_at IS NULL) THEN creator.full_name ELSE COALESCE((SELECT GROUP_CONCAT(assigned_user.full_name ORDER BY assigned_user.full_name SEPARATOR ', ') FROM lead_assignments assigned_work INNER JOIN users assigned_user ON assigned_user.id = assigned_work.user_id WHERE assigned_work.lead_id = l.id AND assigned_work.ended_at IS NULL), creator.full_name) END",
  latestRemark: "l.latest_remark",
  ageDays: "GREATEST(0, DATEDIFF(CASE WHEN l.status = 'Completed' AND l.completed_at IS NOT NULL THEN DATE(DATE_ADD(l.completed_at, INTERVAL 330 MINUTE)) ELSE DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 330 MINUTE)) END, l.lead_date))",
};

const withTransaction = async (work) => {
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch { /* Keep the original failure. */ }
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
    `INSERT INTO lead_activities (lead_id, actor_user_id, event_type, message, metadata, request_key)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [leadId, actorId, type, message, metadata === null ? null : JSON.stringify(metadata), requestKey]
  );
};

const notify = async (connection, { recipientId, actorId, leadId, assignmentId = null, scheduleId = null, type, title, message }) => {
  if (!recipientId || Number(recipientId) === Number(actorId)) return;
  const [recipients] = await connection.query("SELECT role FROM users WHERE id = ? LIMIT 1", [recipientId]);
  if (!recipients.length) return;
  const link = recipients[0].role === "manager"
    ? `/leads/${leadId}${scheduleId ? `?reviewScheduleId=${scheduleId}` : assignmentId ? `?reviewAssignmentId=${assignmentId}` : ""}`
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
       (assignment_id, lead_id, actor_user_id, event_type, message, metadata, request_key)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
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
     WHERE u.id = ? AND u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
       AND LOWER(TRIM(d.name)) = 'sales'
     LIMIT 1${lock ? " FOR UPDATE" : ""}`, [userId]
  );
  if (!rows.length) throw new policy.LeadError("Choose an active employee in Sales.", 422, "INVALID_ASSIGNEE");
  return rows[0];
};

const getActiveEmployee = async (connection, userId, lock = false) => {
  const [rows] = await connection.query(
    `SELECT u.id, u.full_name, u.email, e.department_id, d.name AS department_name
     FROM users u INNER JOIN employees e ON e.user_id = u.id
     INNER JOIN departments d ON d.id = e.department_id
     WHERE u.id = ? AND u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
     LIMIT 1${lock ? " FOR UPDATE" : ""}`, [userId]
  );
  if (!rows.length) throw new policy.LeadError(`Employee account ${userId} is inactive or unavailable.`, 422, "INVALID_ASSIGNEE");
  return rows[0];
};

const insertAssignment = async (connection, { leadId, employee, departmentId, type, actorId, instruction }) => {
  const [result] = await connection.query(
    `INSERT INTO lead_assignments
       (lead_id, user_id, department_id, assignment_type, assigned_by_user_id, instruction)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [leadId, employee.id, departmentId, type, actorId, instruction || null]
  );
  return result.insertId;
};

const endAssignment = async (connection, assignment, reason) => {
  if (!assignment) return;
  await connection.query("UPDATE lead_assignments SET ended_at = NOW(), ended_reason = ? WHERE id = ? AND ended_at IS NULL", [reason || null, assignment.id]);
};
const resolvePendingSalesSchedules = async (connection, lead, actorId, reason, requestKey) => {
  const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' FOR UPDATE", [lead.id]);
  for (const schedule of rows) {
    await connection.query("UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = NOW(), updated_by_user_id = ?, version = version + 1 WHERE id = ?", [actorId, schedule.id]);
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

const scheduleEventLabel = (type) => ({ created: "Schedule created", changed: "Schedule changed", outcome: "Follow-up outcome", cancelled: "Schedule cancelled" })[type] || "Schedule update";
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
            a.user_id AS assigned_user_id, employee.full_name AS employee_name,
            (SELECT COUNT(*) FROM lead_sales_followup_events e
             WHERE e.schedule_id = s.id AND e.manager_acknowledged_at IS NULL AND e.review_close_reason IS NULL
               AND e.event_type IN ('created','changed','outcome')
               AND EXISTS (SELECT 1 FROM leads active_lead WHERE active_lead.id = e.lead_id AND active_lead.status <> 'Completed')) AS pending_review_count
     FROM lead_sales_followups s
     LEFT JOIN users creator ON creator.id = s.created_by_user_id
     LEFT JOIN users updater ON updater.id = s.updated_by_user_id
     LEFT JOIN lead_assignments a ON a.id = s.assignment_id
     LEFT JOIN users employee ON employee.id = a.user_id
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
    action: item.action, date: item.scheduled_date, time: item.scheduled_time ? String(item.scheduled_time).slice(0, 5) : null,
    note: item.note || "", status: item.status, version: Number(item.version), createdBy: item.created_by_name,
    updatedBy: item.updated_by_name, pendingReviewCount: Number(item.pending_review_count || 0),
    events: events.filter((event) => Number(event.schedule_id) === Number(item.id)).map((event) => ({
      id: Number(event.id), type: event.event_type, label: scheduleEventLabel(event.event_type), actorId: Number(event.actor_user_id), actorName: event.actor_name,
      previousDate: event.previous_date, previousTime: event.previous_time ? String(event.previous_time).slice(0, 5) : null,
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
  source: row.source, referredBy: row.referred_by || "", referrerPhone: row.referrer_phone || "",
  alternatePhone: row.customer_alternate_phone || "",
  channelPartner: row.channel_partner, suryamitra: row.suryamitra, leadType: row.lead_type || "Not specified", department: row.current_department_name || row.initial_department_name,
  initialDepartment: row.initial_department_name, leadDate: row.lead_date,
  status: row.status, initialRemark: row.initial_remark, latestRemark: row.latest_remark,
  nextFollowUp: Object.hasOwn(row, "effective_next_follow_up_date") ? row.effective_next_follow_up_date : row.next_follow_up_date, createdAt: row.created_at, createdBy: row.creator_name,
  creatorId: Number(row.created_by_user_id), assignedToId: row.status === "Working" ? null : (row.assigned_to_user_id === null ? null : String(row.assigned_to_user_id)),
  assignedToName: assignments.filter((item) => !item.ended_at).map((item) => item.employee_name).join(", ") || row.assignee_name || null,
  assignedDepartmentId: row.status === "Working" ? null : (row.assigned_department_id === null ? null : Number(row.assigned_department_id)),
  assignedDepartment: [...new Set(assignments.filter((item) => !item.ended_at).map((item) => item.department_name))].join(", ") || row.current_department_name || null,
  lastAssigneeName: row.last_assignee_name || null,
  nextActionOwnerId: row.needs_creator_review || !assignments.some((item) => !item.ended_at) ? Number(row.created_by_user_id) : null,
  nextActionOwnerName: row.needs_creator_review || !assignments.some((item) => !item.ended_at) ? row.creator_name : assignments.filter((item) => !item.ended_at).map((item) => item.employee_name).join(", "),
  needsCreatorReview: Boolean(Number(row.needs_creator_review)), reviewKind: row.review_kind, heldFromStatus: row.held_from_status || null,
  finalizedAt: row.finalized_at,
  workStartedAt: row.work_started_at, workReviewPending: assignments.some((item) => !item.ended_at && item.work_status === "submitted"),
  needsAssignmentReviewCount: assignments.filter((item) => item.work_status === "submitted").length + (Number(row.needs_creator_review) === 1 && row.review_kind === "manager_update" && !assignments.some((item) => item.assignment_type === "sales" && item.work_status === "submitted") && activities.some((activity) => activity.event_type === "employee_update_submitted" && assignments.some((item) => Number(item.id) === Number(activity.metadata?.assignmentId))) ? 1 : 0),
  scheduleReviewCount: Number(row.schedule_review_count || 0),
  needsReviewCount: assignments.filter((item) => item.work_status === "submitted").length + (Number(row.needs_creator_review) === 1 && row.review_kind === "manager_update" && !assignments.some((item) => item.assignment_type === "sales" && item.work_status === "submitted") && activities.some((activity) => activity.event_type === "employee_update_submitted" && assignments.some((item) => Number(item.id) === Number(activity.metadata?.assignmentId))) ? 1 : 0) + Number(row.schedule_review_count || 0),
  cancelledAt: row.cancelled_at, completedAt: row.completed_at, completedBy: row.completer_name || null,
  ageDays: Math.max(0, Math.floor((Date.parse(`${row.status === "Completed" && row.completed_at ? kolkataDate(row.completed_at) : policy.todayInKolkata()}T00:00:00Z`) - Date.parse(`${row.lead_date}T00:00:00Z`)) / 86400000)),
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

const kolkataDate = (value) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(`${String(value).replace(" ", "T")}Z`));

const leadDetailSql = `SELECT l.*, initial_department.name AS initial_department_name,
  current_department.name AS current_department_name, creator.full_name AS creator_name,
  assignee.full_name AS assignee_name, completer.full_name AS completer_name,
  (SELECT last_user.full_name FROM lead_assignments last_assignment
   INNER JOIN users last_user ON last_user.id = last_assignment.user_id
   WHERE last_assignment.lead_id = l.id ORDER BY last_assignment.id DESC LIMIT 1) AS last_assignee_name,
  (SELECT COUNT(*) FROM lead_sales_followup_events schedule_event WHERE schedule_event.lead_id = l.id AND schedule_event.manager_acknowledged_at IS NULL AND schedule_event.review_close_reason IS NULL AND l.status <> 'Completed' AND schedule_event.event_type IN ('created','changed','outcome')) AS schedule_review_count,
  ${SORT_COLUMNS.nextFollowUp} AS effective_next_follow_up_date
  FROM leads l
  INNER JOIN departments initial_department ON initial_department.id = l.department_id
  LEFT JOIN departments current_department ON current_department.id = l.current_department_id
  INNER JOIN users creator ON creator.id = l.created_by_user_id
  LEFT JOIN users assignee ON assignee.id = l.assigned_to_user_id
  LEFT JOIN users completer ON completer.id = l.completed_by_user_id`;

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
    channelPartner: lead.channelPartner, suryamitra: lead.suryamitra, leadType: lead.leadType, department: lead.department,
    leadDate: lead.leadDate, status: lead.status, initialRemark: lead.initialRemark, latestRemark: current.map((item) => item.latestUpdate).find(Boolean) || "",
    nextFollowUp: lead.nextFollowUp, assignedToName: current.map((item) => item.employeeName).join(", ") || null, assignedDepartment: [...new Set(current.map((item) => item.department))].join(", ") || null,
    needsCreatorReview: lead.needsCreatorReview && current.some((item) => item.type === "sales" && item.workStatus === "submitted"), reviewKind: lead.reviewKind, workReviewPending: current.some((item) => item.workStatus === "submitted"),
    needsAssignmentReviewCount: current.filter((item) => item.workStatus === "submitted").length,
    currentAssignmentId: current[0]?.id || null, assignments: current, activities: ownActivities,
    schedules: (lead.schedules || []).filter((item) => currentIds.has(item.assignmentId)),
    executionProgress: { total: ownExecution.length, approved: ownApproved, unresolved: ownExecution.length - ownApproved, label: `${ownApproved} of ${ownExecution.length} approved` },
  };
};

const loadEmployeeAssignmentHistory = async (connection, userId, assignmentId = null, leadId = null, limit = null) => {
  const filters = ["a.user_id = ?", "(a.ended_at IS NOT NULL OR (a.assignment_type = 'execution' AND a.work_status = 'approved'))"];
  const params = [userId];
  if (assignmentId !== null) { filters.push("a.id = ?"); params.push(assignmentId); }
  if (leadId !== null) { filters.push("a.lead_id = ?"); params.push(leadId); }
  if (limit !== null) params.push(limit);
  const [rows] = await connection.query(
    `SELECT a.*, l.customer_name, l.lead_type, l.lead_date, l.status AS lead_status, l.work_review_submitted_at,
             d.name AS department_name, u.full_name AS employee_name, assigner.full_name AS assigned_by_name
     FROM lead_assignments a
     INNER JOIN leads l ON l.id = a.lead_id
     INNER JOIN departments d ON d.id = a.department_id
     INNER JOIN users u ON u.id = a.user_id
      INNER JOIN users assigner ON assigner.id = a.assigned_by_user_id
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
      : row.work_status === "approved" ? "Approved"
        : leadEndDecision ? `Ended when lead moved to ${leadEndDecision.metadata.to}`
          : "Ended";
    const submittedEvent = [...allEvents].reverse().find((event) => ["submitted", "employee_update_submitted", "execution_submitted"].includes(event.type));
    const submittedAt = row.submitted_at && (submittedEvent || row.work_review_submitted_at) ? row.submitted_at : submittedEvent?.createdAt || row.work_review_submitted_at || null;
    const timing = assignmentRounds({ startedAt: row.started_at, submittedAt, latestUpdate: row.latest_update, workStatus: row.work_status, events: allEvents, now: new Date() });
    return {
      leadId: Number(row.lead_id),
      leadReference: `Lead #${row.lead_id}`,
      customerName: row.customer_name,
      leadType: row.lead_type || "Not specified",
      leadDate: row.lead_date,
      overallLeadStatus: row.lead_status,
      assignment: {
        id: Number(row.id), userId: Number(row.user_id), type: row.assignment_type,
        department: row.department_name, instruction: row.instruction, startedAt: row.started_at, assignedById: Number(row.assigned_by_user_id), assignedByName: row.assigned_by_name || null,
        endedAt: row.ended_at, endedReason: row.ended_reason, workStatus: row.work_status,
        outcome: assignmentOutcome, submittedAt, assignmentElapsedDays: timing.assignmentElapsedDays,
        reviewWaitingDays: timing.reviewWaitingDays, reviewOutcome: timing.reviewOutcome, rounds: timing.rounds,
        schedules: schedules.filter((item) => item.assignmentId === Number(row.id)),
      },
      submittedRemarks: uniqueRemarks,
      managerFeedback,
      events: allEvents,
    };
  });
};

const listMyAssignmentHistory = async (user, options = {}) => {
  policy.ensureEmployee(user);
  const leadType = options.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  return withTransaction(async (connection) => {
    const rows = await loadEmployeeAssignmentHistory(connection, user.id);
    return leadType === "all" ? rows : rows.filter((row) => row.leadType === leadType);
  });
};

const listMyAssignmentHistoryForExport = async (user, { search = "", leadType = "all", limit = 20001 } = {}) => {
  policy.ensureEmployee(user);
  if (typeof search !== "string" || search.length > 255) throw new policy.LeadError("Search must be 255 characters or fewer.");
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  const escaped = search.trim().replace(/[!%_]/g, (character) => `!${character}`);
  const matchesAssignment = `(
    CAST(JSON_UNQUOTE(JSON_EXTRACT(activity.metadata, '$.assignmentId')) AS UNSIGNED) = a.id
    OR CAST(JSON_UNQUOTE(JSON_EXTRACT(activity.metadata, '$.endedAssignmentId')) AS UNSIGNED) = a.id
    OR JSON_CONTAINS(JSON_EXTRACT(activity.metadata, '$.endedAssignmentIds'), JSON_ARRAY(a.id))
  )`;
  const [rows] = await db.promise().query(
    `SELECT * FROM (
       SELECT a.id AS assignment_id, a.lead_id, l.customer_name, l.lead_type, l.status AS lead_status,
              d.name AS department_name, a.instruction, a.started_at, a.ended_at,
              CASE
                WHEN EXISTS (SELECT 1 FROM lead_assignment_events e WHERE e.assignment_id = a.id AND e.event_type IN ('reassigned', 'execution_reassigned'))
                  OR EXISTS (SELECT 1 FROM lead_activities activity WHERE activity.lead_id = a.lead_id AND ${matchesAssignment} AND activity.type IN ('reassigned', 'execution_reassigned'))
                  THEN 'Reassigned (not completed)'
                WHEN a.work_status = 'approved' THEN 'Approved'
                ELSE COALESCE((
                  SELECT CONCAT('Ended when lead moved to ', JSON_UNQUOTE(JSON_EXTRACT(activity.metadata, '$.to')))
                  FROM lead_activities activity WHERE activity.lead_id = a.lead_id AND ${matchesAssignment}
                    AND activity.type IN ('manager_status_changed', 'manager_finalized')
                    AND JSON_UNQUOTE(JSON_EXTRACT(activity.metadata, '$.to')) IN ('On Hold', 'Cancelled', 'Final')
                  ORDER BY activity.created_at ASC, activity.id ASC LIMIT 1
                ), 'Ended')
              END AS assignment_outcome
       FROM lead_assignments a
       INNER JOIN leads l ON l.id = a.lead_id
       INNER JOIN departments d ON d.id = a.department_id
        WHERE a.user_id = ? AND (? = 'all' OR l.lead_type = ?) AND (a.ended_at IS NOT NULL OR (a.assignment_type = 'execution' AND a.work_status = 'approved'))
     ) history_rows
     WHERE (? = '' OR LOWER(CONCAT_WS(' ', customer_name, CONCAT('Lead #', lead_id), COALESCE(instruction, ''), assignment_outcome)) LIKE LOWER(?) ESCAPE '!')
     ORDER BY ended_at DESC, assignment_id DESC LIMIT ?`,
    [user.id, leadType, leadType, escaped, `%${escaped}%`, limit]
  );
  return rows.map((row) => ({
    customerName: row.customer_name, leadType: row.lead_type || "Not specified", leadReference: `Lead #${row.lead_id}`, overallLeadStatus: row.lead_status,
    department: row.department_name, instruction: row.instruction, startedAt: row.started_at, endedAt: row.ended_at,
    outcome: row.assignment_outcome,
  }));
};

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
  requireManager(user);
  const data = policy.validateCreateLead(input);
  return withTransaction(async (connection) => {
    const [dupes] = await connection.query("SELECT id FROM leads WHERE created_by_user_id = ? AND create_request_key = ? LIMIT 1 FOR UPDATE", [user.id, requestKey]);
    if (dupes.length) throw new policy.LeadError("This create request was already processed.", 409, "DUPLICATE_REQUEST");
    const sales = await salesDepartment(connection, true);
    let employee = null;
    if (data.assignedToId !== null) employee = await getActiveSalesEmployee(connection, data.assignedToId, true);
    const status = employee ? "Follow-up" : "Pending";
    const [result] = await connection.query(
      `INSERT INTO leads
        (customer_name, customer_phone, customer_alternate_phone, address, source, referred_by, referrer_phone,
         channel_partner, suryamitra, lead_type, department_id, current_department_id, lead_date,
         initial_remark, latest_remark, next_follow_up_date, status, created_by_user_id,
         assigned_to_user_id, assigned_department_id, create_request_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.customerName, data.phone, data.alternatePhone || null, data.address, data.source, data.referredBy || null, data.referrerPhone || null,
        data.channelPartner || null, data.suryamitra || null, data.leadType, sales.id, employee ? sales.id : null, data.leadDate,
        data.initialRemark, data.initialRemark, data.nextFollowUp, status, user.id,
        employee?.id || null, employee ? sales.id : null, requestKey]
    );
    const leadId = result.insertId;
    const assignmentId = employee ? await insertAssignment(connection, { leadId, employee, departmentId: sales.id, type: "sales", actorId: user.id, instruction: "New Sales follow-up." }) : null;
    await connection.query(
      `INSERT INTO lead_activities (lead_id, actor_user_id, event_type, message, metadata, request_key)
       VALUES (?, ?, 'created', ?, ?, ?)`,
      [leadId, user.id, "Lead created in Sales.", JSON.stringify({ initialRemark: data.initialRemark, status, channelPartner: data.channelPartner || null, suryamitra: data.suryamitra || null }), requestKey]
    );
    if (employee) await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId, type: "lead_assigned", title: "Lead assigned", message: "A Sales lead is ready for follow-up." });
    return loadLeadDetail(connection, leadId);
  });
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

const getLeadAssigneeName = async (userId) => {
  const id = policy.validateId(userId, "Assignee id");
  const [rows] = await db.promise().query("SELECT full_name FROM users WHERE id = ? AND role = 'employee' LIMIT 1", [id]);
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
  if (view !== "All") { conditions.push("l.status = ?"); params.push(view); }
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
  const reviewCondition = `(EXISTS (SELECT 1 FROM lead_assignments pending_assignment WHERE pending_assignment.lead_id = l.id AND pending_assignment.work_status = 'submitted') OR (l.needs_creator_review = 1 AND l.review_kind = 'manager_update' AND EXISTS (SELECT 1 FROM lead_activities pending_update WHERE pending_update.lead_id = l.id AND pending_update.event_type = 'employee_update_submitted' AND EXISTS (SELECT 1 FROM lead_assignments sales_assignment WHERE sales_assignment.lead_id = l.id AND sales_assignment.assignment_type = 'sales' AND sales_assignment.ended_at IS NULL AND CAST(JSON_UNQUOTE(JSON_EXTRACT(pending_update.metadata, '$.assignmentId')) AS UNSIGNED) = sales_assignment.id))) OR EXISTS (SELECT 1 FROM lead_sales_followup_events pending_schedule WHERE pending_schedule.lead_id = l.id AND l.status <> 'Completed' AND pending_schedule.manager_acknowledged_at IS NULL AND pending_schedule.review_close_reason IS NULL AND pending_schedule.event_type IN ('created','changed','outcome')))`;
  if (needsReviewOnly) conditions.push(reviewCondition);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const reviewWhere = conditions.filter((condition) => condition !== reviewCondition);
  const exportOnly = options.exportOnly === true;
  const exportSelect = `SELECT l.customer_name, l.customer_phone, l.customer_alternate_phone, l.lead_type, l.status, l.latest_remark, l.lead_date,
      ${SORT_COLUMNS.nextFollowUp} AS next_follow_up_date, l.completed_at, l.needs_creator_review, creator.full_name AS creator_name,
      CASE WHEN l.needs_creator_review = 1 OR NOT EXISTS (
        SELECT 1 FROM lead_assignments current_assignment WHERE current_assignment.lead_id = l.id AND current_assignment.ended_at IS NULL
      ) THEN creator.full_name ELSE COALESCE((
        SELECT GROUP_CONCAT(active_user.full_name ORDER BY active_user.full_name SEPARATOR ', ')
        FROM lead_assignments active_assignment INNER JOIN users active_user ON active_user.id = active_assignment.user_id
        WHERE active_assignment.lead_id = l.id AND active_assignment.ended_at IS NULL
      ), creator.full_name) END AS next_action_owner_name
      FROM leads l INNER JOIN users creator ON creator.id = l.created_by_user_id`;
  const statusConditions = conditions.filter((condition) => condition !== "l.status = ?");
  const statusParams = params.slice(view === "All" ? 0 : 1);
  const [[countRows], [statusRows], [reviewCountRows], [leadRows]] = await Promise.all([
    db.promise().query(`SELECT COUNT(*) AS total FROM leads l ${where}`, params),
    db.promise().query(`SELECT l.status, COUNT(*) AS total FROM leads l ${statusConditions.length ? `WHERE ${statusConditions.join(" AND ")}` : ""} GROUP BY l.status`, statusParams),
    db.promise().query(`SELECT COALESCE(SUM(
       (SELECT COUNT(*) FROM lead_assignments pending_assignment WHERE pending_assignment.lead_id = l.id AND pending_assignment.work_status = 'submitted') +
       (SELECT COUNT(*) FROM lead_sales_followup_events pending_schedule WHERE pending_schedule.lead_id = l.id AND l.status <> 'Completed' AND pending_schedule.manager_acknowledged_at IS NULL AND pending_schedule.review_close_reason IS NULL AND pending_schedule.event_type IN ('created','changed','outcome'))
     ), 0) AS total FROM leads l ${reviewWhere.length ? `WHERE ${reviewWhere.join(" AND ")}` : ""}`, params),
    db.promise().query(
      `${exportOnly ? exportSelect : leadDetailSql} ${where}
       ORDER BY (${SORT_COLUMNS[sortBy]} IS NULL) ASC, ${SORT_COLUMNS[sortBy]} ${sortDirection.toUpperCase()}, l.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    ),
  ]);
  const counts = Object.fromEntries(["All", ...policy.LEAD_STATUSES].map((status) => [status, status === "All" ? statusRows.reduce((sum, item) => sum + Number(item.total), 0) : Number(statusRows.find((item) => item.status === status)?.total || 0)]));
  const leads = exportOnly ? leadRows.map((row) => ({
    customerName: row.customer_name, phone: row.customer_phone, alternatePhone: row.customer_alternate_phone || "", leadType: row.lead_type || "Not specified", status: row.status,
    latestRemark: row.latest_remark, leadDate: row.lead_date, nextFollowUp: row.next_follow_up_date,
    nextActionOwnerName: row.next_action_owner_name,
    ageDays: Math.max(0, Math.floor((Date.parse(`${row.status === "Completed" && row.completed_at ? kolkataDate(row.completed_at) : policy.todayInKolkata()}T00:00:00Z`) - Date.parse(`${row.lead_date}T00:00:00Z`)) / 86400000)),
  })) : await loadLeadDetails(db.promise(), leadRows);
  return { leads, total: Number(countRows[0]?.total || 0), page, pageSize, counts, reviewCount: Number(reviewCountRows[0]?.total || 0) };
};

const getLead = async (id, user, assignmentIdValue = null) => {
  const leadId = policy.validateId(id);
  if (!["manager", "employee"].includes(user?.role)) throw new policy.LeadError("You do not have permission to access Leads.", 403, "FORBIDDEN");
  if (user.role === "employee") {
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
  const search = typeof options.search === "string" ? options.search.trim() : "";
  if (search.length > 255) throw new policy.LeadError("Search must be 255 characters or fewer.");
  const leadType = options.leadType || "all";
  if (!["all", ...policy.LEAD_TYPES].includes(leadType)) throw new policy.LeadError("Lead type filter is invalid.");
  return withTransaction(async (connection) => {
    const conditions = [`EXISTS (
         SELECT 1 FROM lead_assignments current_assignment
           WHERE current_assignment.lead_id = l.id AND current_assignment.user_id = ? AND current_assignment.ended_at IS NULL
             AND NOT (current_assignment.assignment_type = 'execution' AND current_assignment.work_status = 'approved')
       )`];
    const params = [user.id];
    if (leadType !== "all") { conditions.push("l.lead_type = ?"); params.push(leadType); }
    if (search) {
      const escaped = search.replace(/[!%_]/g, (character) => `!${character}`);
      conditions.push(`(LOWER(l.customer_name) LIKE LOWER(?) ESCAPE '!' OR CAST(l.id AS CHAR) LIKE ? ESCAPE '!' OR LOWER(l.status) LIKE LOWER(?) ESCAPE '!' OR EXISTS (
         SELECT 1 FROM lead_assignments matching_assignment WHERE matching_assignment.lead_id = l.id AND matching_assignment.user_id = ? AND matching_assignment.ended_at IS NULL AND NOT (matching_assignment.assignment_type = 'execution' AND matching_assignment.work_status = 'approved') AND LOWER(COALESCE(matching_assignment.instruction, '')) LIKE LOWER(?) ESCAPE '!'
      ))`);
      params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, user.id, `%${escaped}%`);
    }
    const limitClause = options.limit === undefined ? "" : " LIMIT ?";
    if (options.limit !== undefined) params.push(options.limit);
    const exportOnly = options.exportOnly === true;
    const exportSelect = `SELECT l.id, l.customer_name, l.lead_type, l.status, l.lead_date, l.needs_creator_review, l.review_kind,
      COALESCE(assignment_department.name, current_department.name, initial_department.name) AS department,
      current_assignment.assignment_type, current_assignment.work_status, current_assignment.instruction,
      assignment_department.name AS assignment_department
      FROM leads l
      INNER JOIN departments initial_department ON initial_department.id = l.department_id
      LEFT JOIN departments current_department ON current_department.id = l.current_department_id
      LEFT JOIN lead_assignments current_assignment ON current_assignment.id = (
        SELECT own_assignment.id FROM lead_assignments own_assignment
         WHERE own_assignment.lead_id = l.id AND own_assignment.user_id = ? AND own_assignment.ended_at IS NULL
           AND NOT (own_assignment.assignment_type = 'execution' AND own_assignment.work_status = 'approved')
        ORDER BY own_assignment.id ASC LIMIT 1
      )
      LEFT JOIN departments assignment_department ON assignment_department.id = current_assignment.department_id`;
    const [rows] = await connection.query(
      `${exportOnly ? exportSelect : "SELECT l.id FROM leads l"} WHERE ${conditions.join(" AND ")}
       ORDER BY l.updated_at DESC, l.id DESC${limitClause}`, exportOnly ? [user.id, ...params] : params
    );
    if (exportOnly) return rows.map((row) => ({ id: String(row.id), customerName: row.customer_name, leadType: row.lead_type || "Not specified", department: row.department,
      leadDate: row.lead_date, status: row.status, needsCreatorReview: Boolean(Number(row.needs_creator_review)), reviewKind: row.review_kind,
      assignments: [{ type: row.assignment_type, workStatus: row.work_status, instruction: row.instruction, department: row.assignment_department }] }));
    const leadRows = await loadLeadDetails(connection, rows.length ? await connection.query(`${leadDetailSql} WHERE l.id IN (${rows.map(() => "?").join(",")})`, rows.map((row) => row.id)).then(([result]) => result) : []);
    const byId = new Map(leadRows.map((lead) => [Number(lead.id), lead]));
    return rows.map((row) => employeeLeadView(byId.get(Number(row.id)), user.id, { excludeApprovedExecution: true }));
  });
};

const updateBusinessDetails = async (id, body, user, requestKey) => {
  requireManager(user);
  const leadId = policy.validateId(id); const { channelPartner, suryamitra } = policy.validateTermsBody(body);
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const assignment = await lockCurrentAssignment(connection, leadId);
    policy.ensureTermsAccess(lead, assignment, user);
    if (lead.status === "Completed") throw new policy.LeadError("Completed leads are read-only.", 409, "INVALID_TRANSITION");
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
    const nextCp = changes.channelPartner ? changes.channelPartner.newValue : lead.channel_partner;
    const nextSm = changes.suryamitra ? changes.suryamitra.newValue : lead.suryamitra;
    await connection.query("UPDATE leads SET channel_partner = ?, suryamitra = ?, version = version + 1 WHERE id = ?", [nextCp, nextSm, leadId]);
    await addActivity(connection, { leadId, actorId: user.id, type: "business_details_updated", message: "Channel Partner or Suryamitra details updated.", metadata: changes, requestKey });
    return loadLeadDetail(connection, leadId);
  });
};

const submitEmployeeUpdate = async (id, body, user, assignmentId, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["remark"]);
  const leadId = policy.validateId(id); const expectedId = policy.validateAssignmentId(assignmentId);
  const remark = requiredRemark(body.remark, "Update");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const current = await lockAssignment(connection, leadId, expectedId);
    policy.ensureActiveAssignment(lead, current, user.id, expectedId, current.assignment_type);
    if (lead.status === "Completed") throw new policy.LeadError("Completed leads are read-only.", 409, "INVALID_TRANSITION");
    if (current.assignment_type === "execution") {
      policy.ensureExecutionAssignment(lead, current, user.id, expectedId);
      if (! ["assigned", "rework_requested"].includes(current.work_status)) throw new policy.LeadError("This assignment is not ready for another submission.", 409, "INVALID_TRANSITION");
      await ensureUnusedRequest(connection, requestKey);
      await connection.query("UPDATE lead_assignments SET work_status = 'submitted', latest_update = ?, submitted_at = NOW(), review_instruction = NULL WHERE id = ?", [remark, current.id]);
      await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "submitted", message: remark, requestKey });
      await addActivity(connection, { leadId, actorId: user.id, type: "execution_submitted", message: "Execution work submitted for manager review.", metadata: { assignmentId: current.id }, requestKey });
      await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_manager_review", title: "Execution work needs review", message: "An assigned employee submitted execution work for review." });
      return employeeLeadView(await loadLeadDetail(connection, leadId), user.id);
    }
    if (Number(lead.needs_creator_review) && lead.review_kind === "manager_update") throw new policy.LeadError("This update is already awaiting manager review.", 409, "DUPLICATE_SUBMISSION");
    if (!current || current.assignment_type !== "sales" || !["assigned", "approved", "rework_requested"].includes(current.work_status)) throw new policy.LeadError("This assignment is not ready for another update.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    await connection.query("UPDATE lead_assignments SET work_status = 'submitted', latest_update = ?, submitted_at = NOW(), reviewed_at = NULL, reviewed_by_user_id = NULL, review_instruction = NULL WHERE id = ?", [remark, current.id]);
    await connection.query("UPDATE leads SET latest_remark = ?, needs_creator_review = 1, review_kind = 'manager_update', version = version + 1 WHERE id = ?", [remark, leadId]);
    await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "submitted", message: remark, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: "employee_update_submitted", message: remark, metadata: { assignmentId: current.id }, requestKey });
    await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_manager_review", title: "Lead update needs review", message: "An assigned employee submitted a lead update." });
    const updated = await loadLeadDetail(connection, leadId);
    return employeeLeadView(updated, user.id);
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
    const lead = await lockLead(connection, leadId); const assignment = await lockAssignment(connection, leadId, assignmentId);
    if (Number(lead.version) !== body.expectedVersion) throw new policy.LeadError("This lead changed while you were reviewing it. Refresh and review the current update.", 409, "STALE_REVIEW");
    const [updates] = await connection.query("SELECT id FROM lead_activities WHERE lead_id = ? AND event_type = 'employee_update_submitted' AND CAST(JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.assignmentId')) AS UNSIGNED) = ? ORDER BY id DESC LIMIT 1 FOR UPDATE", [leadId, assignmentId]);
    const isLegacyPending = assignment.assignment_type === "sales" && !assignment.ended_at && Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update" && updates.length > 0;
    if (assignment.assignment_type !== "sales" || assignment.ended_at || (assignment.work_status !== "submitted" && !isLegacyPending) || !Number(lead.needs_creator_review) || lead.review_kind !== "manager_update") throw new policy.LeadError("This assignment has no employee update awaiting review.", 409, "INVALID_TRANSITION");
    if (!updates.length || Number(updates[0].id) !== updateActivityId) throw new policy.LeadError("This employee update is no longer the pending submission. Refresh and review the current update.", 409, "STALE_REVIEW");
    await ensureUnusedRequest(connection, requestKey);
    const message = remark || "Employee update reviewed by manager.";
    const workStatus = decision === "return" ? "rework_requested" : "assigned";
    await connection.query("UPDATE lead_assignments SET work_status = ?, reviewed_at = NOW(), reviewed_by_user_id = ?, review_instruction = ? WHERE id = ?", [workStatus, user.id, decision === "return" ? remark : null, assignmentId]);
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: decision === "return" ? "rework_requested" : "approved", message, requestKey });
    await connection.query("UPDATE leads SET needs_creator_review = 0, review_kind = NULL, version = version + 1 WHERE id = ?", [leadId]);
    await addActivity(connection, { leadId, actorId: user.id, type: decision === "return" ? "manager_update_returned" : "manager_update_acknowledged", message, metadata: { decision, assignmentId, updateActivityId }, requestKey });
    await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId, type: decision === "return" ? "lead_update_returned" : "lead_update_reviewed", title: decision === "return" ? "Manager instructions" : "Update reviewed", message });
    return loadLeadDetail(connection, leadId);
  });
};

const setManagerLeadStatus = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["status", "remark"]);
  const leadId = policy.validateId(id); const status = body.status;
  if (!["On Hold", "Cancelled", "Final"].includes(status)) throw new policy.LeadError("Choose On Hold, Cancelled, or Final.");
  const remark = requiredRemark(body.remark, "Manager decision remark");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const currentAssignments = await lockCurrentAssignments(connection, leadId);
    if (lead.status === "Completed") throw new policy.LeadError("Completed leads can only receive manager remarks.", 409, "INVALID_TRANSITION");
    if (lead.status === status) throw new policy.LeadError("The lead already has this status.", 409, "NO_CHANGE");
    if (currentAssignments.some((assignment) => assignment.work_status === "submitted") || (Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update")) throw new policy.LeadError("Review each pending employee submission before changing the lead status.", 409, "REVIEW_PENDING");
    if (status === "Final" && (lead.status === "Working" || lead.held_from_status === "Working")) throw new policy.LeadError("An execution lead cannot be finalized again.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    await resolvePendingSalesSchedules(connection, lead, user.id, `Lead moved to ${status}: ${remark}`, requestKey);
    for (const current of currentAssignments) {
      if (current.assignment_type === "execution") {
        await connection.query("UPDATE lead_assignments SET work_status = 'ended' WHERE id = ?", [current.id]);
        await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "ended", message: remark, metadata: { status }, requestKey });
      }
      await endAssignment(connection, current, remark);
    }
    const final = status === "Final";
    const heldFromStatus = status === "On Hold" ? (lead.status === "On Hold" ? lead.held_from_status : lead.status) : null;
    await connection.query(
      `UPDATE leads SET status = ?, assigned_to_user_id = NULL, assigned_department_id = NULL,
       latest_remark = ?, needs_creator_review = 0, review_kind = NULL, held_from_status = ?,
       finalized_at = CASE WHEN ? = 'Final' THEN NOW() ELSE finalized_at END,
       cancelled_at = CASE WHEN ? = 'Cancelled' THEN NOW() ELSE cancelled_at END,
       version = version + 1 WHERE id = ?`,
      [status, remark, heldFromStatus, status, status, leadId]
    );
    await addActivity(connection, { leadId, actorId: user.id, type: final ? "manager_finalized" : "manager_status_changed", message: remark, metadata: { from: lead.status, to: status, heldFromStatus, endedAssignmentIds: currentAssignments.map((assignment) => assignment.id) }, requestKey });
    for (const current of currentAssignments) await notify(connection, { recipientId: current.user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_assignment_ended", title: "Lead assignment ended", message: `The manager changed this lead to ${status}.` });
    if (final) await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, type: "lead_finalized", title: "Lead finalized", message: "A manager marked this lead Final." });
    return loadLeadDetail(connection, leadId);
  });
};

const createSalesAssignment = async (connection, lead, employee, userId, instruction, requestKey) => {
  const sales = await salesDepartment(connection, true);
  const assignmentId = await insertAssignment(connection, { leadId: lead.id, employee, departmentId: sales.id, type: "sales", actorId: userId, instruction });
  await connection.query(
    `UPDATE leads SET status = 'Follow-up', assigned_to_user_id = ?, assigned_department_id = ?, current_department_id = ?,
       needs_creator_review = 0, review_kind = NULL, held_from_status = NULL, version = version + 1 WHERE id = ?`,
    [employee.id, sales.id, sales.id, lead.id]
  );
  await addActivity(connection, { leadId: lead.id, actorId: userId, type: "sales_assigned", message: `Sales follow-up assigned to ${employee.full_name}. ${instruction || ""}`.trim(), metadata: { userId: employee.id, assigneeName: employee.full_name, departmentId: sales.id, instruction: instruction || null }, requestKey });
  await notify(connection, { recipientId: employee.id, actorId: userId, leadId: lead.id, assignmentId, type: "lead_assigned", title: "Lead assigned", message: "A Sales lead is ready for follow-up." });
  return assignmentId;
};

const assignSalesLead = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["assigneeId", "instruction", "reason", "scheduleDisposition", "scheduleReason"]); const leadId = policy.validateId(id); const assigneeId = policy.validateId(body.assigneeId, "Assignee id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const current = await lockCurrentAssignment(connection, leadId);
    await ensureUnusedRequest(connection, requestKey);
    const reassigning = lead.status === "Follow-up" && current?.assignment_type === "sales" && !current.ended_at;
    if (reassigning) {
      if (current.work_status === "submitted" || (Number(lead.needs_creator_review) === 1 && lead.review_kind === "manager_update")) throw new policy.LeadError("Review the employee update before reassigning this Sales lead.", 409, "REVIEW_PENDING");
    } else policy.ensureCanAssignSales(lead, current);
    const reason = reassigning ? policy.cleanText(body.reason ?? body.instruction, "Reassignment reason", { required: true, max: 1000 }) : "";
    const [pendingSchedules] = await connection.query("SELECT * FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' FOR UPDATE", [leadId]);
    if (pendingSchedules.length && !["transfer", "cancel"].includes(body.scheduleDisposition)) throw new policy.LeadError("Choose whether to transfer or cancel the pending appointment with this Sales assignment.", 400, "SCHEDULE_DISPOSITION_REQUIRED", "scheduleDisposition");
    if (body.scheduleDisposition && !["transfer", "cancel"].includes(body.scheduleDisposition)) throw new policy.LeadError("Choose transfer or cancel for the pending appointment.", 400, "LEAD_INVALID", "scheduleDisposition");
    const scheduleReason = policy.cleanText(body.scheduleReason, "Schedule disposition reason", { max: 500 });
    if (pendingSchedules.length && body.scheduleDisposition === "cancel" && !scheduleReason) throw new policy.LeadError("Add a reason to cancel the pending appointment.", 400, "LEAD_INVALID", "scheduleReason");
    const employee = await getActiveSalesEmployee(connection, assigneeId, true);
    if (reassigning && Number(current.user_id) === Number(employee.id)) throw new policy.LeadError("Choose a different Sales employee.", 409, "NO_CHANGE");
    if (reassigning) {
      await endAssignment(connection, current, reason);
      await addActivity(connection, { leadId, actorId: user.id, type: "sales_reassigned", message: reason, metadata: { endedAssignmentId: Number(current.id), oldAssigneeId: Number(current.user_id), newAssigneeId: Number(employee.id), scheduleDisposition: body.scheduleDisposition || null }, requestKey });
      await addAssignmentEvent(connection, { assignmentId: current.id, leadId, actorId: user.id, type: "reassigned", message: reason, metadata: { newAssigneeId: Number(employee.id) }, requestKey });
      await notify(connection, { recipientId: current.user_id, actorId: user.id, leadId, assignmentId: current.id, type: "lead_assignment_ended", title: "Sales assignment reassigned", message: `Your Sales follow-up assignment for ${lead.customer_name} was reassigned.` });
    }
    const assignmentId = await createSalesAssignment(connection, lead, employee, user.id, body.instruction ? policy.cleanText(body.instruction, "Instruction", { max: 1000 }) : "Sales follow-up", reassigning ? `${requestKey}_new` : requestKey);
    for (const schedule of pendingSchedules) {
      if (body.scheduleDisposition === "transfer") {
        await connection.query("UPDATE lead_sales_followups SET assignment_id = ?, updated_by_user_id = ?, version = version + 1 WHERE id = ?", [assignmentId, user.id, schedule.id]);
        await insertScheduleEvent(connection, { scheduleId: schedule.id, leadId, assignmentId: schedule.assignment_id, actorId: user.id, type: "changed", previousDate: schedule.scheduled_date, previousTime: schedule.scheduled_time, date: schedule.scheduled_date, time: schedule.scheduled_time, action: schedule.action, note: schedule.note, reason: "Transferred to the newly assigned Sales employee.", manager: true, requestKey: `${requestKey}_schedule_transfer_${schedule.id}` });
        await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId, scheduleId: schedule.id, type: "lead_schedule_changed", title: "Appointment assigned to you", message: `A pending ${schedule.action} for ${lead.customer_name} on ${schedule.scheduled_date}${schedule.scheduled_time ? ` at ${String(schedule.scheduled_time).slice(0, 5)}` : ""} was transferred to your assignment.` });
      } else {
        await connection.query("UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = NOW(), updated_by_user_id = ?, version = version + 1 WHERE id = ?", [user.id, schedule.id]);
        await insertScheduleEvent(connection, { scheduleId: schedule.id, leadId, assignmentId: schedule.assignment_id, actorId: user.id, type: "cancelled", previousDate: schedule.scheduled_date, previousTime: schedule.scheduled_time, date: schedule.scheduled_date, time: schedule.scheduled_time, action: schedule.action, note: schedule.note, reason: scheduleReason, manager: true, requestKey: `${requestKey}_schedule_cancel_${schedule.id}` });
        if (schedule.assignment_id) {
          const [previousOwner] = await connection.query("SELECT user_id FROM lead_assignments WHERE id = ?", [schedule.assignment_id]);
          if (previousOwner.length) await notify(connection, { recipientId: previousOwner[0].user_id, actorId: user.id, leadId, assignmentId: schedule.assignment_id, scheduleId: schedule.id, type: "lead_schedule_cancelled", title: "Appointment cancelled", message: `The appointment for ${lead.customer_name} was cancelled during Sales reassignment. Reason: ${scheduleReason}` });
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
    const lead = await lockLead(connection, leadId); const current = await lockCurrentAssignment(connection, leadId);
    if (current || !(lead.status === "Final" || (lead.status === "On Hold" && lead.held_from_status === "Final"))) {
      throw new policy.LeadError("Only a Final lead without an active assignment can be returned to Sales.", 409, "INVALID_TRANSITION");
    }
    await ensureUnusedRequest(connection, requestKey);
    const employee = await getActiveSalesEmployee(connection, assigneeId, true);
    await createSalesAssignment(connection, lead, employee, user.id, instruction, requestKey);
    await addActivity(connection, { leadId, actorId: user.id, type: "final_returned_to_sales", message: instruction, metadata: { assigneeId: employee.id, assigneeName: employee.full_name }, requestKey: `${requestKey}_sales` });
    return loadLeadDetail(connection, leadId);
  });
};

const startOrReassignExecution = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["employeeIds", "instruction", "instructionOverrides"]);
  const leadId = policy.validateId(id);
  if (!Array.isArray(body.employeeIds) || body.employeeIds.length < 1 || body.employeeIds.length > 50) throw new policy.LeadError("Select between one and 50 employees.", 422, "INVALID_ASSIGNEES");
  const employeeIds = body.employeeIds.map((value) => policy.validateId(value, "Employee id"));
  if (new Set(employeeIds).size !== employeeIds.length) throw new policy.LeadError("An employee can only be selected once.", 422, "DUPLICATE_ASSIGNEE");
  const instruction = requiredRemark(body.instruction, "Work instructions");
  const overrides = body.instructionOverrides ?? {};
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides) || Object.keys(overrides).some((key) => !employeeIds.includes(Number(key)))) throw new policy.LeadError("Instruction overrides must belong to selected employees.", 422, "INVALID_INSTRUCTION_OVERRIDE");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId);
    const current = await lockCurrentAssignments(connection, leadId);
    const canStart = lead.status === "Final" || (lead.status === "On Hold" && ["Final", "Working"].includes(lead.held_from_status));
    if (lead.status !== "Working" && !canStart) throw new policy.LeadError("Execution can only be assigned to a Final, Working, or held execution lead.", 409, "INVALID_TRANSITION");
    if (canStart && current.length) throw new policy.LeadError("Held or Final leads cannot have active work assignments.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    const [employees] = await connection.query(
      `SELECT u.id,u.full_name,u.email,e.department_id,d.name AS department_name
       FROM users u INNER JOIN employees e ON e.user_id=u.id
       INNER JOIN departments d ON d.id=e.department_id
       WHERE u.id IN (?) AND u.role='employee' AND u.status='approved' AND u.is_active=1
       ORDER BY u.id FOR UPDATE`, [employeeIds]
    );
    const found = new Set(employees.map((employee) => Number(employee.id)));
    const invalid = employeeIds.filter((employeeId) => !found.has(employeeId));
    if (invalid.length) throw new policy.LeadError(`These employee accounts are inactive or unavailable: ${invalid.join(", ")}. No work was assigned.`, 422, "INVALID_ASSIGNEES");
    const [duplicates] = await connection.query(
      `SELECT user_id FROM lead_assignments WHERE lead_id=? AND assignment_type='execution' AND ended_at IS NULL AND user_id IN (?)`, [leadId, employeeIds]
    );
    if (duplicates.length) throw new policy.LeadError(`Already assigned: ${duplicates.map((item) => item.user_id).join(", ")}. No work was assigned.`, 409, "DUPLICATE_ACTIVE_ASSIGNMENT");
    const created = [];
    for (const employee of employees) {
      const override = Object.hasOwn(overrides, String(employee.id)) ? policy.cleanText(overrides[String(employee.id)], "Instruction override", { max: 1000 }) : "";
      const employeeInstruction = override || instruction;
      const assignmentId = await insertAssignment(connection, { leadId, employee, departmentId: employee.department_id, type: "execution", actorId: user.id, instruction: employeeInstruction });
      await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: "assigned", message: employeeInstruction, metadata: { employeeName: employee.full_name }, requestKey });
      created.push({ ...employee, assignmentId, instruction: employeeInstruction });
    }
    if (canStart) {
      await connection.query(
        `UPDATE leads SET status='Working', current_department_id=?, assigned_to_user_id=NULL,
         assigned_department_id=NULL, work_started_at=COALESCE(work_started_at,NOW()),
         work_review_pending=0, work_review_submitted_at=NULL, needs_creator_review=0,
         held_from_status=NULL, review_kind=NULL, version=version+1 WHERE id=?`, [employees[0].department_id, leadId]
      );
    } else {
      await connection.query("UPDATE leads SET version=version+1 WHERE id=?", [leadId]);
    }
    const eventType = canStart ? "execution_started" : "execution_assignments_added";
    const eventMessage = canStart ? `Execution started with ${created.length} employee assignment${created.length === 1 ? "" : "s"}.` : `Added ${created.length} execution assignment${created.length === 1 ? "" : "s"}.`;
    await addActivity(connection, { leadId, actorId: user.id, type: eventType, message: eventMessage, metadata: { assignmentCount: created.length, assignees: created.map((employee) => ({ userId: employee.id, fullName: employee.full_name })) }, requestKey });
    for (const employee of created) await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId: created.find((item) => Number(item.id) === Number(employee.id))?.assignmentId, type: "lead_execution_assigned", title: "Execution work assigned", message: "Execution work is assigned to you." });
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
    const lead = await lockLead(connection, leadId); const assignment = await lockAssignment(connection, leadId, assignmentId);
    if (Number(lead.version) !== body.expectedVersion) throw new policy.LeadError("This lead changed while you were reviewing the assignment. Refresh and review the current submission.", 409, "STALE_REVIEW");
    if (lead.status !== "Working" || assignment.assignment_type !== "execution" || assignment.ended_at || assignment.work_status !== "submitted") throw new policy.LeadError("This assignment has no submission awaiting review.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    const status = decision === "approve" ? "approved" : "rework_requested";
    const message = remark || "Execution work approved by manager.";
    await connection.query("UPDATE lead_assignments SET work_status=?, reviewed_at=NOW(), reviewed_by_user_id=?, review_instruction=? WHERE id=?", [status, user.id, decision === "rework" ? remark : null, assignmentId]);
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: status, message, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: decision === "approve" ? "execution_assignment_approved" : "execution_assignment_rework_requested", message, metadata: { assignmentId }, requestKey });
    await connection.query("UPDATE leads SET version=version+1 WHERE id=?", [leadId]);
    await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId, type: decision === "rework" ? "lead_work_returned" : "lead_work_approved", title: decision === "rework" ? "Work needs another update" : "Work approved", message });
    return loadLeadDetail(connection, leadId);
  });
};

const reassignExecutionAssignment = async (id, assignmentIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["employeeId", "instruction", "reason"]);
  const leadId = policy.validateId(id); const assignmentId = policy.validateAssignmentId(assignmentIdValue);
  const employeeId = policy.validateId(body.employeeId, "Employee id");
  const instruction = requiredRemark(body.instruction, "Work instructions");
  const reason = requiredRemark(body.reason, "Reassignment reason");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const old = await lockAssignment(connection, leadId, assignmentId);
    if (lead.status !== "Working" || old.assignment_type !== "execution" || old.ended_at) throw new policy.LeadError("Only an active Working assignment can be reassigned.", 409, "INVALID_TRANSITION");
    if (Number(old.user_id) === employeeId) throw new policy.LeadError("Choose a different employee for reassignment.", 409, "DUPLICATE_ACTIVE_ASSIGNMENT");
    await ensureUnusedRequest(connection, requestKey);
    const employee = await getActiveEmployee(connection, employeeId, true);
    const [duplicate] = await connection.query("SELECT id FROM lead_assignments WHERE lead_id=? AND assignment_type='execution' AND user_id=? AND ended_at IS NULL LIMIT 1", [leadId, employeeId]);
    if (duplicate.length) throw new policy.LeadError("This employee already has active work on the lead.", 409, "DUPLICATE_ACTIVE_ASSIGNMENT");
    await connection.query("UPDATE lead_assignments SET ended_at=NOW(),ended_reason=?,work_status='ended' WHERE id=?", [reason, assignmentId]);
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: "reassigned", message: reason, requestKey });
    const newAssignmentId = await insertAssignment(connection, { leadId, employee, departmentId: employee.department_id, type: "execution", actorId: user.id, instruction });
    await addAssignmentEvent(connection, { assignmentId: newAssignmentId, leadId, actorId: user.id, type: "assigned", message: instruction, metadata: { replacedAssignmentId: assignmentId }, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: "execution_reassigned", message: reason, metadata: { endedAssignmentId: assignmentId, newAssignmentId, assigneeName: employee.full_name }, requestKey });
    await connection.query("UPDATE leads SET version=version+1 WHERE id=?", [leadId]);
    await notify(connection, { recipientId: old.user_id, actorId: user.id, leadId, assignmentId, type: "lead_assignment_ended", title: "Work reassigned", message: "Your execution assignment has ended." });
    await notify(connection, { recipientId: employee.id, actorId: user.id, leadId, assignmentId: newAssignmentId, type: "lead_execution_assigned", title: "Execution work assigned", message: "Execution work is assigned to you." });
    return loadLeadDetail(connection, leadId);
  });
};

const endExecutionAssignment = async (id, assignmentIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["reason"]);
  const leadId = policy.validateId(id); const assignmentId = policy.validateAssignmentId(assignmentIdValue);
  const reason = requiredRemark(body.reason, "Reason");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const assignment = await lockAssignment(connection, leadId, assignmentId);
    if (lead.status !== "Working" || assignment.assignment_type !== "execution" || assignment.ended_at) throw new policy.LeadError("Only an active Working assignment can be ended.", 409, "INVALID_TRANSITION");
    await ensureUnusedRequest(connection, requestKey);
    await connection.query("UPDATE lead_assignments SET ended_at=NOW(),ended_reason=?,work_status='ended' WHERE id=?", [reason, assignmentId]);
    await addAssignmentEvent(connection, { assignmentId, leadId, actorId: user.id, type: "ended", message: reason, requestKey });
    await addActivity(connection, { leadId, actorId: user.id, type: "execution_assignment_ended", message: reason, metadata: { assignmentId }, requestKey });
    await connection.query("UPDATE leads SET version=version+1 WHERE id=?", [leadId]);
    await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId, type: "lead_assignment_ended", title: "Work assignment ended", message: reason });
    return loadLeadDetail(connection, leadId);
  });
};

const completeLead = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["completionRemark"]); const leadId = policy.validateId(id); const remark = requiredRemark(body.completionRemark, "Completion remark");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const currentAssignments = await lockCurrentAssignments(connection, leadId);
    await ensureUnusedRequest(connection, requestKey);
    policy.ensureCanComplete(lead);
    const unresolved = currentAssignments.filter((assignment) => assignment.assignment_type === "execution" && assignment.work_status !== "approved");
    if (unresolved.length) throw new policy.LeadError(`Approve or explicitly end all active assignments before completing this lead (${unresolved.length} unresolved).`, 409, "ASSIGNMENTS_UNRESOLVED");
    await resolvePendingSalesSchedules(connection, lead, user.id, `Lead completed: ${remark}`, requestKey);
    for (const assignment of currentAssignments) {
      await endAssignment(connection, assignment, "Lead completed.");
      if (assignment.assignment_type === "execution") await addAssignmentEvent(connection, { assignmentId: assignment.id, leadId, actorId: user.id, type: "lead_completed", message: "Lead completed.", requestKey });
      await notify(connection, { recipientId: assignment.user_id, actorId: user.id, leadId, assignmentId: assignment.id, type: "lead_completed", title: "Lead completed", message: "The manager completed this lead." });
    }
    await connection.query(
      `UPDATE leads SET status = 'Completed', completed_at = NOW(), completed_by_user_id = ?,
       assigned_to_user_id = NULL, assigned_department_id = NULL, work_review_pending = 0,
       needs_creator_review = 0, review_kind = NULL,
       latest_remark = ?, version = version + 1 WHERE id = ?`, [user.id, remark, leadId]
    );
    // This is a system resolution, not an individual manager acknowledgement.
    await connection.query(
      `UPDATE lead_sales_followup_events
       SET review_closed_at = NOW(), review_close_reason = 'lead_completed'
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

const addManagerRemark = async (id, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["remark", "nextFollowUp"]); const leadId = policy.validateId(id); const remark = requiredRemark(body.remark);
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); await ensureUnusedRequest(connection, requestKey);
    if (lead.status === "Completed" && body.nextFollowUp !== undefined) throw new policy.LeadError("Completed leads can only receive remarks.", 409, "INVALID_TRANSITION");
    const nextFollowUp = body.nextFollowUp === undefined ? lead.next_follow_up_date : policy.validateFollowUp(body.nextFollowUp, lead.lead_date);
    await connection.query("UPDATE leads SET latest_remark = ?, next_follow_up_date = ?, version = version + 1 WHERE id = ?", [remark, nextFollowUp, leadId]);
    await addActivity(connection, { leadId, actorId: user.id, type: "manager_remark", message: remark, metadata: { nextFollowUp }, requestKey });
    return loadLeadDetail(connection, leadId);
  });
};

const deleteLead = async (idValue, user) => {
  requireManager(user);
  const leadId = policy.validateId(idValue);
  return withTransaction(async (connection) => {
    // Every lead mutation locks this row first. This serializes deletion against
    // assignment, submission, review, and schedule writes for the same lead.
    await lockLead(connection, leadId);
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
  await connection.query(
    `INSERT INTO lead_sales_followup_events
      (schedule_id, lead_id, assignment_id, actor_user_id, event_type, previous_date, previous_time,
       new_date, new_time, action, note, reason, outcome, manager_acknowledged_by_user_id, manager_acknowledged_at, request_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [values.scheduleId, values.leadId, values.assignmentId, values.actorId, values.type, values.previousDate || null, values.previousTime || null,
      values.date || null, values.time || null, values.action || null, values.note || null, values.reason || null, values.outcome || null,
      values.manager ? values.actorId : null, values.manager ? new Date() : null, values.requestKey]
  );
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
  return assignment;
};
const insertScheduleNotice = async (connection, { lead, assignment, actorId, actorRole, scheduleId, type, message }) => {
  if (!assignment) return;
  const recipientId = actorRole === "employee" ? lead.created_by_user_id : assignment.user_id;
  await notify(connection, { recipientId, actorId, leadId: lead.id, assignmentId: assignment.id, scheduleId, type, title: type === "lead_schedule_review" ? "Sales follow-up needs acknowledgement" : "Sales follow-up updated", message });
};
const scheduleLeadFollowup = async (leadIdValue, body, user, assignmentIdValue, requestKey, scheduleIdValue = null) => {
  allowBodyFields(body, ["assignmentId", "action", "date", "time", "note", "reason", "expectedVersion"]);
  const leadId = policy.validateId(leadIdValue);
  const dateTime = validateScheduleDateTime(body.date, body.time);
  const action = body.action;
  if (!["call", "visit", "follow-up"].includes(action)) throw new policy.LeadError("Choose Call, Visit, or Follow-up.", 400, "LEAD_INVALID", "action");
  const note = policy.cleanText(body.note, "Note", { max: 500 });
  const reason = policy.cleanText(body.reason, "Reason", { max: 500 });
  const scheduleId = scheduleIdValue === null ? null : policy.validateId(scheduleIdValue, "Schedule id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId);
    if (!["Pending", "Follow-up"].includes(lead.status)) throw new policy.LeadError("Sales follow-ups are available only while the lead is in Sales follow-up.", 409, "INVALID_TRANSITION");
    const assignment = await ensureScheduleActor(connection, lead, user, user.role === "employee" ? assignmentIdValue : (body.assignmentId ?? assignmentIdValue));
    await ensureUnusedScheduleRequest(connection, requestKey);
    if (scheduleId === null) {
      const [existing] = await connection.query("SELECT id FROM lead_sales_followups WHERE lead_id = ? AND status = 'pending' AND (assignment_id <=> ?) LIMIT 1 FOR UPDATE", [leadId, assignment?.id || null]);
      if (existing.length) throw new policy.LeadError("A pending appointment already exists. Edit it or complete it first.", 409, "PENDING_SCHEDULE_EXISTS");
      const [created] = await connection.query(
        `INSERT INTO lead_sales_followups (lead_id, assignment_id, action, scheduled_date, scheduled_time, note, created_by_user_id, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [leadId, assignment?.id || null, action, dateTime.date, dateTime.time, note || null, user.id, user.id]
      );
      const id = Number(created.insertId);
      await insertScheduleEvent(connection, { scheduleId: id, leadId, assignmentId: assignment?.id || null, actorId: user.id, type: "created", date: dateTime.date, time: dateTime.time, action, note, manager: user.role === "manager", requestKey });
      await insertScheduleNotice(connection, { lead, assignment, actorId: Number(user.id), actorRole: user.role, scheduleId: id, type: user.role === "manager" ? "lead_schedule_changed" : "lead_schedule_review", message: `${user.full_name || "A user"} scheduled a ${action} for ${lead.customer_name} on ${dateTime.date}${dateTime.time ? ` at ${dateTime.time}` : ""}.` });
    } else {
      const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
      if (!rows.length || rows[0].status !== "pending") throw new policy.LeadError("This appointment is no longer pending.", 409, "STALE_SCHEDULE");
      const current = rows[0];
      if (Number(body.expectedVersion) !== Number(current.version)) throw new policy.LeadError("This appointment changed. Refresh the schedule before saving.", 409, "STALE_SCHEDULE");
      if (Number(current.assignment_id) !== Number(assignment?.id || 0)) throw new policy.LeadError("This appointment belongs to another assignment.", 403, "FORBIDDEN");
      const dateChanged = String(current.scheduled_date).slice(0, 10) !== dateTime.date || (current.scheduled_time ? String(current.scheduled_time).slice(0, 5) : null) !== dateTime.time;
      if (dateChanged && !reason) throw new policy.LeadError("Add a short reason for changing the appointment date or time.", 400, "LEAD_INVALID", "reason");
      if (!dateChanged && action === current.action && note === (current.note || "")) throw new policy.LeadError("No appointment changes were made.", 409, "NO_CHANGE");
      await connection.query("UPDATE lead_sales_followups SET action = ?, scheduled_date = ?, scheduled_time = ?, note = ?, updated_by_user_id = ?, version = version + 1 WHERE id = ?", [action, dateTime.date, dateTime.time, note || null, user.id, scheduleId]);
      await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: assignment?.id || null, actorId: user.id, type: dateChanged ? "changed" : "changed", previousDate: String(current.scheduled_date).slice(0, 10), previousTime: current.scheduled_time, date: dateTime.date, time: dateTime.time, action, note, reason: reason || null, manager: user.role === "manager", requestKey });
      await insertScheduleNotice(connection, { lead, assignment, actorId: Number(user.id), actorRole: user.role, scheduleId, type: user.role === "manager" ? "lead_schedule_changed" : "lead_schedule_review", message: `${user.full_name || "A user"} changed the ${action} for ${lead.customer_name} to ${dateTime.date}${dateTime.time ? ` at ${dateTime.time}` : ""}${reason ? `. Reason: ${reason}` : ""}.` });
    }
    await connection.query("UPDATE leads SET version = version + 1 WHERE id = ?", [leadId]);
    return { lead: await loadLeadDetail(connection, leadId), schedules: await loadLeadSchedules(connection, leadId) };
  });
};
const completeSalesFollowup = async (leadIdValue, scheduleIdValue, body, user, assignmentIdValue, requestKey) => {
  policy.ensureEmployee(user); allowBodyFields(body, ["outcome"]);
  const leadId = policy.validateId(leadIdValue); const scheduleId = policy.validateId(scheduleIdValue, "Schedule id");
  const outcome = policy.cleanText(body.outcome, "Outcome", { required: true, max: 1000 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const assignment = await ensureScheduleActor(connection, lead, user, assignmentIdValue);
    await ensureUnusedScheduleRequest(connection, requestKey);
    const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
    const current = rows[0];
    if (!current || current.status !== "pending" || Number(current.assignment_id) !== Number(assignment.id)) throw new policy.LeadError("This appointment is no longer pending on your active assignment.", 409, "STALE_SCHEDULE");
    await connection.query("UPDATE lead_sales_followups SET status = 'completed', completed_at = NOW(), updated_by_user_id = ?, version = version + 1 WHERE id = ?", [user.id, scheduleId]);
    await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: assignment.id, actorId: user.id, type: "outcome", previousDate: current.scheduled_date, previousTime: current.scheduled_time, date: current.scheduled_date, time: current.scheduled_time, action: current.action, note: current.note, outcome, requestKey });
    await connection.query("UPDATE leads SET version = version + 1 WHERE id = ?", [leadId]);
    await notify(connection, { recipientId: lead.created_by_user_id, actorId: user.id, leadId, assignmentId: assignment.id, scheduleId, type: "lead_schedule_review", title: "Follow-up outcome needs acknowledgement", message: `${user.full_name || "An employee"} recorded a follow-up outcome for ${lead.customer_name}: ${outcome}` });
    return { lead: await loadLeadDetail(connection, leadId), schedules: await loadLeadSchedules(connection, leadId) };
  });
};
const cancelSalesFollowup = async (leadIdValue, scheduleIdValue, body, user, requestKey) => {
  requireManager(user); allowBodyFields(body, ["reason", "expectedVersion"]);
  const leadId = policy.validateId(leadIdValue); const scheduleId = policy.validateId(scheduleIdValue, "Schedule id");
  const reason = policy.cleanText(body.reason, "Reason", { required: true, max: 500 });
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); await ensureUnusedScheduleRequest(connection, requestKey);
    const [rows] = await connection.query("SELECT * FROM lead_sales_followups WHERE id = ? AND lead_id = ? LIMIT 1 FOR UPDATE", [scheduleId, leadId]);
    const current = rows[0];
    if (!current || current.status !== "pending") throw new policy.LeadError("This appointment is no longer pending.", 409, "STALE_SCHEDULE");
    if (Number(body.expectedVersion) !== Number(current.version)) throw new policy.LeadError("This appointment changed. Refresh before cancelling.", 409, "STALE_SCHEDULE");
    await connection.query("UPDATE lead_sales_followups SET status = 'cancelled', cancelled_at = NOW(), updated_by_user_id = ?, version = version + 1 WHERE id = ?", [user.id, scheduleId]);
    await insertScheduleEvent(connection, { scheduleId, leadId, assignmentId: current.assignment_id, actorId: user.id, type: "cancelled", previousDate: current.scheduled_date, previousTime: current.scheduled_time, date: current.scheduled_date, time: current.scheduled_time, action: current.action, note: current.note, reason, manager: true, requestKey });
    await connection.query("UPDATE leads SET version = version + 1 WHERE id = ?", [leadId]);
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
    const lead = await lockLead(connection, leadId); await ensureUnusedScheduleRequest(connection, requestKey);
    if (lead.status === "Completed") throw new policy.LeadError("Completed leads do not have actionable schedule reviews.", 409, "STALE_SCHEDULE_REVIEW");
    const [rows] = await connection.query("SELECT id, manager_acknowledged_at, review_close_reason FROM lead_sales_followup_events WHERE id = ? AND lead_id = ? AND event_type IN ('created','changed','outcome') LIMIT 1 FOR UPDATE", [eventId, leadId]);
    if (!rows.length) throw new policy.LeadError("This schedule update is unavailable.", 404, "NOT_FOUND");
    if (rows[0].manager_acknowledged_at) throw new policy.LeadError("This schedule update was already acknowledged.", 409, "ALREADY_ACKNOWLEDGED");
    if (rows[0].review_close_reason) throw new policy.LeadError("This schedule update is no longer awaiting review.", 409, "STALE_SCHEDULE_REVIEW");
    await connection.query("UPDATE lead_sales_followup_events SET manager_acknowledged_by_user_id = ?, manager_acknowledged_at = NOW() WHERE id = ? AND manager_acknowledged_at IS NULL", [user.id, eventId]);
    await connection.query("UPDATE leads SET version = version + 1 WHERE id = ?", [leadId]);
    return loadLeadDetail(connection, leadId);
  });
};
const listSalesSchedules = async (query, user) => {
  if (!["manager", "employee"].includes(user?.role)) throw new policy.LeadError("You do not have permission to access Sales schedules.", 403, "FORBIDDEN");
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
  const filters = ["s.status = 'pending'", "l.status IN ('Pending','Follow-up')"]; const params = [];
  if (user.role === "employee") { filters.push("s.assignment_id IN (SELECT a.id FROM lead_assignments a WHERE a.user_id = ? AND a.assignment_type = 'sales' AND a.ended_at IS NULL)"); params.push(user.id); }
  if (user.role === "manager" && query.employeeId && query.employeeId !== "all") { filters.push("a.user_id = ?"); params.push(policy.validateId(query.employeeId, "Employee id")); }
  if (leadType !== "all") { filters.push("l.lead_type = ?"); params.push(leadType); }
  if (search) { filters.push("(l.customer_name LIKE ? OR l.customer_phone LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (bucket === "today") { filters.push("s.scheduled_date = ?"); params.push(now.date); }
  if (bucket === "tomorrow") { filters.push("s.scheduled_date = ?"); params.push(tomorrowDate); }
  if (bucket === "overdue") { filters.push("(s.scheduled_date < ? OR (s.scheduled_date = ? AND s.scheduled_time IS NOT NULL AND s.scheduled_time < ?))"); params.push(now.date, now.date, `${now.time}:00`); }
  if (bucket === "upcoming") { filters.push("s.scheduled_date > ?"); params.push(tomorrowDate); }
  const where = `WHERE ${filters.join(" AND ")}`;
  const [countRows] = await db.promise().query(`SELECT COUNT(*) AS total FROM lead_sales_followups s INNER JOIN leads l ON l.id = s.lead_id LEFT JOIN lead_assignments a ON a.id = s.assignment_id LEFT JOIN users employee ON employee.id = a.user_id ${where}`, params);
  const [rows] = await db.promise().query(
    `SELECT s.id, s.lead_id, s.assignment_id, s.action, s.scheduled_date, s.scheduled_time, s.note, s.version,
       l.customer_name, l.customer_phone, l.customer_alternate_phone, l.lead_type, employee.full_name AS employee_name,
       (SELECT COUNT(*) FROM lead_sales_followup_events e WHERE e.schedule_id = s.id AND e.manager_acknowledged_at IS NULL AND e.review_close_reason IS NULL AND l.status <> 'Completed' AND e.event_type IN ('created','changed','outcome')) AS pending_review_count,
       (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.reference_id = l.id AND n.is_read = 0 AND n.type IN ('lead_schedule_changed','lead_schedule_cancelled') AND n.link LIKE CONCAT('%scheduleId=', s.id, '%')) AS unread_change_count
     FROM lead_sales_followups s INNER JOIN leads l ON l.id = s.lead_id LEFT JOIN lead_assignments a ON a.id = s.assignment_id LEFT JOIN users employee ON employee.id = a.user_id
     ${where} ORDER BY ${sortColumns[sortBy]} IS NULL ASC, ${sortColumns[sortBy]} ${direction.toUpperCase()}, s.scheduled_time ${direction.toUpperCase()}, s.id DESC LIMIT ? OFFSET ?`, [user.id, ...params, pageSize, (page - 1) * pageSize]
  );
  const allForPage = rows.length ? await loadLeadSchedules(db.promise(), [...new Set(rows.map((row) => Number(row.lead_id)))]) : [];
  const scheduleMap = new Map(allForPage.map((item) => [item.id, item]));
  return { schedules: rows.map((row) => ({ ...scheduleMap.get(Number(row.id)), id: Number(row.id), leadId: Number(row.lead_id), assignmentId: Number(row.assignment_id), action: row.action, date: String(row.scheduled_date).slice(0, 10), time: row.scheduled_time ? String(row.scheduled_time).slice(0, 5) : null, note: row.note || "", version: Number(row.version), customerName: row.customer_name, phone: row.customer_phone, leadType: row.lead_type || "Not specified", employeeName: row.employee_name || "Unassigned", pendingReviewCount: Number(row.pending_review_count), unreadChangeCount: Number(row.unread_change_count) })), total: Number(countRows[0]?.total || 0), page, pageSize };
};
const getLeadSchedules = async (leadIdValue, user, assignmentIdValue = null) => {
  const leadId = policy.validateId(leadIdValue);
  if (user?.role === "manager") { requireManager(user); return withTransaction((connection) => loadLeadSchedules(connection, leadId)); }
  policy.ensureEmployee(user);
  const assignmentId = policy.validateAssignmentId(assignmentIdValue, "Sales assignment id");
  return withTransaction(async (connection) => {
    const lead = await lockLead(connection, leadId); const assignment = await lockAssignment(connection, leadId, assignmentId);
    policy.ensureCurrentSalesAssignment(lead, assignment, user.id, assignmentId);
    return loadLeadSchedules(connection, leadId, [assignmentId]);
  });
};

module.exports = {
  createLead, listLeads, getLead, listLeadExecutionAssignments, listMyLeads, listMyAssignmentHistory, listMyAssignmentHistoryForExport, getMyAssignmentHistory, submitEmployeeUpdate, reviewEmployeeUpdate, setManagerLeadStatus, getSalesAssignees, getLeadAssignees,
  getExecutionAssignees, getLeadAssigneeName, updateBusinessDetails, assignSalesLead, returnFinalToSales,
  startOrReassignExecution,
  reviewExecutionAssignment, reassignExecutionAssignment, endExecutionAssignment,
  completeLead, addManagerRemark, deleteLead,
  listSalesSchedules, getLeadSchedules, scheduleLeadFollowup, completeSalesFollowup, cancelSalesFollowup, acknowledgeSalesFollowupEvent,
};
