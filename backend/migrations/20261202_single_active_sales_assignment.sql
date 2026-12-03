-- Enforce at most one active Sales assignment per lead.
-- Existing assignment records and history are retained.
DELIMITER $$
DROP PROCEDURE IF EXISTS add_single_active_sales_assignment_schema_if_needed$$
CREATE PROCEDURE add_single_active_sales_assignment_schema_if_needed()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'lead_assignments'
      AND COLUMN_NAME = 'active_sales_lead_id'
  ) THEN
    ALTER TABLE lead_assignments
      ADD COLUMN active_sales_lead_id INT
        GENERATED ALWAYS AS (
          CASE WHEN assignment_type = 'sales' AND ended_at IS NULL THEN lead_id ELSE NULL END
        ) STORED;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'lead_assignments'
      AND INDEX_NAME = 'uq_lead_active_sales_assignment'
  ) THEN
    ALTER TABLE lead_assignments
      ADD UNIQUE KEY uq_lead_active_sales_assignment (active_sales_lead_id);
  END IF;
END$$
DELIMITER ;

CALL add_single_active_sales_assignment_schema_if_needed();
DROP PROCEDURE add_single_active_sales_assignment_schema_if_needed;
