-- Additive optional Lead Source details. Existing source/referral/CP/SM values are retained.
-- source_schema_version distinguishes leads created under the new source rules from
-- legacy records that retain the previous authorized CP/SM fill-blank behavior.
DELIMITER $$
DROP PROCEDURE IF EXISTS add_lead_source_details_if_needed$$
CREATE PROCEDURE add_lead_source_details_if_needed()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'source_detail'
  ) THEN
    ALTER TABLE `leads` ADD COLUMN `source_detail` VARCHAR(40) NULL AFTER `source`;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'source_team_member_user_id'
  ) THEN
    ALTER TABLE `leads` ADD COLUMN `source_team_member_user_id` INT NULL AFTER `source_detail`;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'source_schema_version'
  ) THEN
    ALTER TABLE `leads` ADD COLUMN `source_schema_version` TINYINT NULL AFTER `source_team_member_user_id`;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND INDEX_NAME = 'idx_leads_source_team_member'
  ) THEN
    ALTER TABLE `leads` ADD KEY `idx_leads_source_team_member` (`source_team_member_user_id`);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND CONSTRAINT_NAME = 'fk_leads_source_team_member'
  ) THEN
    ALTER TABLE `leads`
      ADD CONSTRAINT `fk_leads_source_team_member`
      FOREIGN KEY (`source_team_member_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT;
  END IF;

  -- Widen without rewriting existing values and make the optional NULL default explicit.
  ALTER TABLE `leads` MODIFY COLUMN `source` VARCHAR(40) NULL DEFAULT NULL;
END$$
DELIMITER ;

CALL add_lead_source_details_if_needed();
DROP PROCEDURE add_lead_source_details_if_needed;
