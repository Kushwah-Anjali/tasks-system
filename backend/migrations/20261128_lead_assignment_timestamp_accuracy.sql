-- Remove legacy fallback timestamps that were copied from leads.updated_at
-- without a recorded submission event or the original submission timestamp.
-- Assignment state, remarks, and all activity/event history remain unchanged.
UPDATE lead_assignments a
INNER JOIN leads l ON l.id = a.lead_id
   SET a.submitted_at = NULL
 WHERE a.work_status = 'submitted'
   AND a.submitted_at IS NOT NULL
   AND l.work_review_submitted_at IS NULL
   AND NOT EXISTS (
     SELECT 1
       FROM lead_assignment_events e
      WHERE e.assignment_id = a.id
        AND e.event_type IN ('submitted', 'employee_update_submitted', 'execution_submitted')
   )
   AND NOT EXISTS (
     SELECT 1
       FROM lead_activities h
      WHERE h.lead_id = a.lead_id
        AND h.event_type IN ('employee_update_submitted', 'execution_submitted')
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.assignmentId')) AS UNSIGNED) = a.id
   );
