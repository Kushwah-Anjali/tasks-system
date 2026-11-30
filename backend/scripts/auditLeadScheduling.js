// Read-only, loopback-only inventory. Never infers an action or writes appointments.
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });
const mysql = require("mysql2/promise");

const ids = (value) => String(value || "").split(",").filter(Boolean);
const classifyLegacyRecord = (row) => {
  if (["Completed", "Cancelled"].includes(row.status)) return "closed_lead_do_not_recreate";
  const applicablePendingIds = new Set(ids(row.applicablePendingScheduleIds));
  if (ids(row.pendingEquivalentDateScheduleIds).some((id) => applicablePendingIds.has(id))) return "keep_current_schedule";
  if (applicablePendingIds.size) return "current_schedule_exists_legacy_date_differs_review";
  if (row.scheduleHistory) return "history_exists_review_do_not_recreate";
  return "review_action_and_ownership_unknown";
};

async function audit() {
  if (!["localhost", "127.0.0.1", "::1"].includes(String(process.env.DB_HOST).toLowerCase())) throw new Error("Audit requires an explicitly configured loopback database.");
  const connection = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, dateStrings: true, connectTimeout: 5000 });
  try {
    await connection.query("SET TRANSACTION READ ONLY");
    await connection.beginTransaction();
    const [[identity]] = await connection.query("SELECT DATABASE() AS databaseName, @@hostname AS hostname");
    const [schema] = await connection.query("SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('leads','lead_sales_followups','lead_sales_followup_events') AND (TABLE_NAME <> 'leads' OR COLUMN_NAME IN ('id','status','next_follow_up_date','created_by_user_id','create_request_key')) ORDER BY TABLE_NAME, ORDINAL_POSITION");
    const [records] = await connection.query(`SELECT l.id AS leadId, l.status, l.next_follow_up_date AS legacyDate, l.created_by_user_id AS creatorId,
      u.role AS creatorRole, u.is_active AS creatorActive,
      (SELECT GROUP_CONCAT(a.id ORDER BY a.id) FROM lead_assignments a WHERE a.lead_id = l.id AND a.assignment_type = 'sales' AND a.ended_at IS NULL) AS activeSalesAssignmentIds,
      (SELECT GROUP_CONCAT(s.id ORDER BY s.id) FROM lead_sales_followups s WHERE s.lead_id = l.id AND s.status = 'pending') AS pendingScheduleIds,
      (SELECT GROUP_CONCAT(s.id ORDER BY s.id) FROM lead_sales_followups s WHERE s.lead_id = l.id AND s.status = 'pending'
        AND l.status IN ('Pending','Follow-up')
        AND (s.assignment_id IS NULL OR EXISTS (SELECT 1 FROM lead_assignments a WHERE a.id = s.assignment_id AND a.assignment_type = 'sales' AND a.ended_at IS NULL))) AS applicablePendingScheduleIds,
      (SELECT GROUP_CONCAT(s.id ORDER BY s.id) FROM lead_sales_followups s WHERE s.lead_id = l.id AND s.status = 'pending'
        AND s.scheduled_date = l.next_follow_up_date AND l.status IN ('Pending','Follow-up')
        AND (s.assignment_id IS NULL OR EXISTS (SELECT 1 FROM lead_assignments a WHERE a.id = s.assignment_id AND a.assignment_type = 'sales' AND a.ended_at IS NULL))) AS pendingEquivalentDateScheduleIds,
      (SELECT GROUP_CONCAT(s.id ORDER BY s.id) FROM lead_sales_followups s WHERE s.lead_id = l.id AND s.scheduled_date = l.next_follow_up_date) AS equivalentDateScheduleIds,
      (SELECT GROUP_CONCAT(CONCAT(s.id, ':', s.status, ':', s.action, ':', s.scheduled_date) ORDER BY s.id) FROM lead_sales_followups s WHERE s.lead_id = l.id) AS scheduleHistory,
      (SELECT COUNT(*) FROM lead_activities a WHERE a.lead_id = l.id AND a.event_type = 'manager_remark' AND JSON_EXTRACT(a.metadata, '$.nextFollowUp') IS NOT NULL) AS legacyRemarkEventCount
      FROM leads l LEFT JOIN users u ON u.id = l.created_by_user_id WHERE l.next_follow_up_date IS NOT NULL ORDER BY l.id`);
    const [executionAssignmentReview] = await connection.query(`SELECT l.id AS leadId, l.status,
      COUNT(CASE WHEN a.ended_at IS NULL THEN 1 END) AS activeAssignmentCount,
      SUM(CASE WHEN a.ended_at IS NULL AND a.work_status = 'approved' THEN 1 ELSE 0 END) AS activeApprovedCount,
      SUM(CASE WHEN a.ended_at IS NOT NULL AND a.work_status IN ('assigned','submitted','rework_requested') THEN 1 ELSE 0 END) AS endedUnresolvedCount,
      GROUP_CONCAT(CONCAT(a.id, ':', a.user_id, ':', a.work_status, ':', IF(a.ended_at IS NULL, 'active', 'ended')) ORDER BY a.id SEPARATOR ',') AS assignmentHistory
      FROM leads l LEFT JOIN lead_assignments a ON a.lead_id = l.id AND a.assignment_type = 'execution'
      GROUP BY l.id, l.status
      HAVING activeAssignmentCount > 1 OR activeApprovedCount > 0 OR endedUnresolvedCount > 0
        OR (l.status IN ('Completed','Cancelled','On Hold') AND activeAssignmentCount > 0)
      ORDER BY l.id`);
    const [counts] = await connection.query("SELECT status, action, COUNT(*) AS count FROM lead_sales_followups GROUP BY status, action ORDER BY status, action");
    const classified = records.map((row) => ({ ...row, disposition: classifyLegacyRecord(row) }));
    await connection.rollback();
    return { auditedAt: new Date().toISOString(), identity, schema, appointmentCounts: counts, legacyRecords: classified, executionAssignmentReview, writes: 0 };
  } finally { await connection.end(); }
}
if (require.main === module) audit().then((report) => console.log(JSON.stringify(report, null, 2))).catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { audit, classifyLegacyRecord };
