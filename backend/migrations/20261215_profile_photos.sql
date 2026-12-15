-- Add private R2 profile photo references and durable cleanup retries.
-- This migration only adds nullable metadata and a cleanup queue; existing avatar presets and user data remain unchanged.
DELIMITER $$
DROP PROCEDURE IF EXISTS add_profile_photo_storage_if_needed$$
CREATE PROCEDURE add_profile_photo_storage_if_needed()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_photo_key'
  ) THEN
    ALTER TABLE users ADD COLUMN profile_photo_key VARCHAR(512) NULL AFTER avatar_preset_id;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_photo_content_type'
  ) THEN
    ALTER TABLE users ADD COLUMN profile_photo_content_type VARCHAR(32) NULL AFTER profile_photo_key;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_photo_size'
  ) THEN
    ALTER TABLE users ADD COLUMN profile_photo_size INT UNSIGNED NULL AFTER profile_photo_content_type;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profile_photo_updated_at'
  ) THEN
    ALTER TABLE users ADD COLUMN profile_photo_updated_at DATETIME(3) NULL AFTER profile_photo_size;
  END IF;
END$$
DELIMITER ;

CALL add_profile_photo_storage_if_needed();
DROP PROCEDURE add_profile_photo_storage_if_needed;

CREATE TABLE IF NOT EXISTS profile_photo_cleanup (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  object_key VARCHAR(512) NOT NULL,
  attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_error_code VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_profile_photo_cleanup_object_key (object_key),
  KEY idx_profile_photo_cleanup_next_attempt (next_attempt_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
