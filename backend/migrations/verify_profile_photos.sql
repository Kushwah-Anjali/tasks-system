-- Read-only production preflight for profile-photo schema.
-- Run this with the intended production schema selected. It performs SELECTs only.

SELECT DATABASE() AS active_schema, @@hostname AS mysql_host, @@read_only AS read_only;

SELECT
  expected.table_name,
  expected.column_name,
  CASE
    WHEN actual.COLUMN_NAME IS NULL THEN 'MISSING'
    WHEN LOWER(actual.COLUMN_TYPE) = LOWER(expected.expected_type)
      AND actual.IS_NULLABLE = expected.expected_nullable THEN 'PRESENT'
    ELSE 'MISMATCH'
  END AS status,
  expected.expected_type,
  expected.expected_nullable,
  actual.COLUMN_TYPE AS actual_type,
  actual.IS_NULLABLE AS actual_nullable
FROM (
  SELECT 'users' AS table_name, 'avatar_preset_id' AS column_name, 'varchar(32)' AS expected_type, 'YES' AS expected_nullable
  UNION ALL SELECT 'users', 'profile_photo_key', 'varchar(512)', 'YES'
  UNION ALL SELECT 'users', 'profile_photo_content_type', 'varchar(32)', 'YES'
  UNION ALL SELECT 'users', 'profile_photo_size', 'int unsigned', 'YES'
  UNION ALL SELECT 'users', 'profile_photo_updated_at', 'datetime(3)', 'YES'
  UNION ALL SELECT 'profile_photo_cleanup', 'id', 'bigint unsigned', 'NO'
  UNION ALL SELECT 'profile_photo_cleanup', 'object_key', 'varchar(512)', 'NO'
  UNION ALL SELECT 'profile_photo_cleanup', 'attempt_count', 'int unsigned', 'NO'
  UNION ALL SELECT 'profile_photo_cleanup', 'next_attempt_at', 'datetime(3)', 'NO'
  UNION ALL SELECT 'profile_photo_cleanup', 'last_error_code', 'varchar(64)', 'YES'
  UNION ALL SELECT 'profile_photo_cleanup', 'created_at', 'datetime(3)', 'NO'
) AS expected
LEFT JOIN information_schema.COLUMNS AS actual
  ON actual.TABLE_SCHEMA = DATABASE()
 AND actual.TABLE_NAME = expected.table_name
 AND actual.COLUMN_NAME = expected.column_name
ORDER BY expected.table_name, expected.column_name;

SELECT
  expected.table_name,
  CASE WHEN actual.TABLE_NAME IS NULL THEN 'MISSING' ELSE 'PRESENT' END AS status,
  actual.ENGINE AS engine,
  actual.TABLE_COLLATION AS table_collation
FROM (
  SELECT 'users' AS table_name
  UNION ALL SELECT 'profile_photo_cleanup'
) AS expected
LEFT JOIN information_schema.TABLES AS actual
  ON actual.TABLE_SCHEMA = DATABASE()
 AND actual.TABLE_NAME = expected.table_name
 AND actual.TABLE_TYPE = 'BASE TABLE'
ORDER BY expected.table_name;

SELECT
  expected.table_name,
  expected.index_name,
  expected.expected_columns,
  CASE
    WHEN actual.index_name IS NULL THEN 'MISSING'
    WHEN actual.actual_columns = expected.expected_columns
      AND actual.non_unique = expected.expected_non_unique THEN 'PRESENT'
    ELSE 'MISMATCH'
  END AS status,
  actual.actual_columns,
  actual.non_unique AS actual_non_unique
FROM (
  SELECT 'profile_photo_cleanup' AS table_name, 'PRIMARY' AS index_name, 'id' AS expected_columns, 0 AS expected_non_unique
  UNION ALL SELECT 'profile_photo_cleanup', 'uq_profile_photo_cleanup_object_key', 'object_key', 0
  UNION ALL SELECT 'profile_photo_cleanup', 'idx_profile_photo_cleanup_next_attempt', 'next_attempt_at,id', 1
) AS expected
LEFT JOIN (
  SELECT
    TABLE_NAME AS table_name,
    INDEX_NAME AS index_name,
    GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',') AS actual_columns,
    MIN(NON_UNIQUE) AS non_unique
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'profile_photo_cleanup'
  GROUP BY TABLE_NAME, INDEX_NAME
) AS actual
  ON actual.table_name = expected.table_name
 AND actual.index_name = expected.index_name
ORDER BY expected.index_name;
