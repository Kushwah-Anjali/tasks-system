-- Read-only preflight for the customer-mobile guard.
-- Run using the running application's database account after verifying this is
-- the intended GoDaddy database. Results contain no customer numbers or lead IDs.

SELECT
  DATABASE() AS schema_name,
  @@hostname AS server_host,
  @@port AS server_port,
  CURRENT_USER() AS application_account,
  VERSION() AS mysql_version,
  @@read_only AS read_only,
  @@collation_database AS database_collation,
  @@collation_connection AS connection_collation;

SELECT DISTINCT privilege_type, is_grantable
FROM (
  SELECT grantee, privilege_type, is_grantable
  FROM information_schema.USER_PRIVILEGES
  UNION ALL
  SELECT grantee, privilege_type, is_grantable
  FROM information_schema.SCHEMA_PRIVILEGES
  WHERE TABLE_SCHEMA = DATABASE()
  UNION ALL
  SELECT grantee, privilege_type, is_grantable
  FROM information_schema.ROUTINE_PRIVILEGES
  WHERE ROUTINE_SCHEMA = DATABASE()
) account_privileges
WHERE grantee = CONCAT(
  QUOTE(SUBSTRING_INDEX(CURRENT_USER(), '@', 1)),
  '@',
  QUOTE(SUBSTRING_INDEX(CURRENT_USER(), '@', -1))
)
ORDER BY privilege_type;

SELECT TABLE_NAME, ENGINE
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('leads', 'lead_mobile_mutex', 'lead_customer_mobiles')
ORDER BY TABLE_NAME;

SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
    (TABLE_NAME = 'leads' AND COLUMN_NAME IN ('id', 'customer_phone', 'customer_alternate_phone'))
    OR (TABLE_NAME = 'lead_mobile_mutex' AND COLUMN_NAME IN ('id', 'revision'))
    OR (TABLE_NAME = 'lead_customer_mobiles' AND COLUMN_NAME IN ('mobile', 'lead_id'))
  )
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT ROUTINE_NAME, ROUTINE_TYPE, DEFINER, SECURITY_TYPE, SQL_DATA_ACCESS, ROUTINE_DEFINITION
FROM information_schema.ROUTINES
WHERE ROUTINE_SCHEMA = DATABASE()
  AND ROUTINE_NAME = 'customer_mobile_key';

SELECT TRIGGER_NAME, EVENT_MANIPULATION, ACTION_TIMING, DEFINER, ACTION_STATEMENT
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE()
  AND EVENT_OBJECT_TABLE = 'leads'
  AND TRIGGER_NAME IN (
    'leads_mobile_insert',
    'leads_mobile_update',
    'leads_mobile_register',
    'leads_mobile_delete'
  )
ORDER BY TRIGGER_NAME;

-- Mutex, normalizer, duplicate, and registry-coverage checks are conditional
-- and are reported by customerMobileGuardMaintenance.js. This SQL file stays
-- runnable when any guard table or routine is absent.
