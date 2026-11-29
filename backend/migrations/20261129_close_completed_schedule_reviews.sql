-- Additive schedule-review resolution metadata plus an idempotent repair for
-- completed leads. A system closure is distinct from manager acknowledgement.
-- Apply after 20261129_lead_sales_followups.sql.

SET @migration_schema = DATABASE();

SET @ddl = IF(
  NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = @migration_schema
      AND table_name = 'lead_sales_followup_events'
      AND column_name = 'review_closed_at'
  ),
  'ALTER TABLE lead_sales_followup_events ADD COLUMN review_closed_at DATETIME NULL AFTER manager_acknowledged_at',
  'SELECT 1'
);
PREPARE close_review_column_stmt FROM @ddl;
EXECUTE close_review_column_stmt;
DEALLOCATE PREPARE close_review_column_stmt;

SET @ddl = IF(
  NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = @migration_schema
      AND table_name = 'lead_sales_followup_events'
      AND column_name = 'review_close_reason'
  ),
  'ALTER TABLE lead_sales_followup_events ADD COLUMN review_close_reason VARCHAR(40) NULL AFTER review_closed_at',
  'SELECT 1'
);
PREPARE close_reason_column_stmt FROM @ddl;
EXECUTE close_reason_column_stmt;
DEALLOCATE PREPARE close_reason_column_stmt;

START TRANSACTION;

-- Preserve historical events and manager acknowledgement fields. If a legacy
-- completed lead has no completion timestamp, keep the resolution timestamp
-- unknown instead of inventing one; the reason still closes the review item.
UPDATE lead_sales_followup_events e
INNER JOIN leads l ON l.id = e.lead_id
SET e.review_closed_at = l.completed_at,
    e.review_close_reason = 'lead_completed'
WHERE l.status = 'Completed'
  AND e.event_type IN ('created', 'changed', 'outcome')
  AND e.manager_acknowledged_at IS NULL
  AND e.review_close_reason IS NULL;

-- These are the leadService-owned schedule alert types. Do not touch other
-- modules even when they share the same numeric reference_id.
UPDATE notifications n
INNER JOIN leads l ON l.id = n.reference_id AND l.status = 'Completed'
SET n.is_read = 1,
    n.read_at = l.completed_at
WHERE n.is_read = 0
  AND n.type IN ('lead_schedule_changed', 'lead_schedule_cancelled', 'lead_schedule_review');

COMMIT;
