-- Add an optional text field for the customer's alternate Indian mobile number.
-- Existing leads remain unchanged and return an empty value through the API.
DELIMITER $$
DROP PROCEDURE IF EXISTS add_lead_alternate_mobile_if_needed$$
CREATE PROCEDURE add_lead_alternate_mobile_if_needed()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'leads'
       AND COLUMN_NAME = 'customer_alternate_phone'
  ) THEN
    ALTER TABLE `leads` ADD COLUMN `customer_alternate_phone` VARCHAR(10) NULL AFTER `customer_phone`;
  END IF;
END$$
DELIMITER ;

CALL add_lead_alternate_mobile_if_needed();
DROP PROCEDURE add_lead_alternate_mobile_if_needed;
