-- Manager schedules may have no communication method until the assigned
-- Sales employee chooses Call or Visit. Existing action values are preserved.
DELIMITER $$
DROP PROCEDURE IF EXISTS add_lead_schedule_method_selection$$
CREATE PROCEDURE add_lead_schedule_method_selection()
BEGIN
  IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='lead_sales_followups' AND COLUMN_NAME='action' AND IS_NULLABLE='NO') THEN
    ALTER TABLE lead_sales_followups MODIFY COLUMN action VARCHAR(16) NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='lead_sales_followup_events' AND COLUMN_NAME='previous_action') THEN
    ALTER TABLE lead_sales_followup_events ADD COLUMN previous_action VARCHAR(16) NULL AFTER previous_time;
  END IF;
END$$
DELIMITER ;

CALL add_lead_schedule_method_selection();
DROP PROCEDURE add_lead_schedule_method_selection;
