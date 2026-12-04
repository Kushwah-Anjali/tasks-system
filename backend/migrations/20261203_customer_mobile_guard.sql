-- Prepared only. STOP application writes for the entire installation (DDL auto-commits).
-- Requires InnoDB and CREATE ROUTINE/TRIGGER privileges. Back up first; do not import a dump.
-- Existing duplicate leads are retained, represented by separate registry rows.
-- mysql2 may use a connection collation different from the database default.
-- Stored-function results and SQL literals must agree during registry backfill.
SET @mobile_guard_previous_collation = @@collation_connection;
SET collation_connection = @@collation_database;
CREATE TABLE lead_mobile_mutex (id TINYINT PRIMARY KEY, revision BIGINT NOT NULL DEFAULT 0) ENGINE=InnoDB;
INSERT INTO lead_mobile_mutex (id) VALUES (1);
CREATE TABLE lead_customer_mobiles (mobile VARCHAR(255) NOT NULL, lead_id BIGINT NOT NULL, PRIMARY KEY(mobile, lead_id), KEY(lead_id)) ENGINE=InnoDB;
DELIMITER $$
CREATE FUNCTION customer_mobile_key(value_text VARCHAR(255)) RETURNS VARCHAR(255)
DETERMINISTIC NO SQL
BEGIN
 DECLARE v VARCHAR(255);
 SET v = REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE(value_text,'')), ' ', ''), '-', ''), '(', ''), ')', '');
 IF v REGEXP '^([+]91|0091|91)[6-9][0-9]{9}$' THEN SET v = RIGHT(v,10); END IF;
 RETURN v;
END$$
DELIMITER ;
INSERT IGNORE INTO lead_customer_mobiles (mobile, lead_id)
 SELECT customer_mobile_key(customer_phone), id FROM leads WHERE customer_mobile_key(customer_phone) <> '';
INSERT IGNORE INTO lead_customer_mobiles (mobile, lead_id)
 SELECT customer_mobile_key(customer_alternate_phone), id FROM leads WHERE customer_mobile_key(customer_alternate_phone) <> '';
-- Report legacy conflicts without exposing customer numbers or lead IDs.
SELECT COUNT(*) AS duplicate_number_groups, COALESCE(MAX(lead_count), 0) AS largest_group_size
FROM (
 SELECT mobile, COUNT(*) AS lead_count
 FROM lead_customer_mobiles
 GROUP BY mobile
 HAVING COUNT(*) > 1
) AS duplicate_groups;
DELIMITER $$
CREATE TRIGGER leads_mobile_insert BEFORE INSERT ON leads FOR EACH ROW
BEGIN
 DECLARE match_id BIGINT DEFAULT NULL;
 DECLARE p VARCHAR(255); DECLARE a VARCHAR(255);
 DECLARE CONTINUE HANDLER FOR NOT FOUND SET match_id = NULL;
 SET p = customer_mobile_key(NEW.customer_phone); SET a = customer_mobile_key(NEW.customer_alternate_phone);
 IF TRUE THEN
 UPDATE lead_mobile_mutex SET revision = revision + 1 WHERE id = 1;
 IF p <> '' AND p = a THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:alternatePhone'; END IF;
 IF p <> '' THEN
 SET match_id = NULL;
 SELECT lead_id INTO match_id FROM lead_customer_mobiles WHERE mobile = p LIMIT 1 FOR UPDATE;
 IF match_id IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:phone'; END IF;
 END IF;
 IF a <> '' THEN
 SET match_id = NULL;
 SELECT lead_id INTO match_id FROM lead_customer_mobiles WHERE mobile = a LIMIT 1 FOR UPDATE;
 IF match_id IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:alternatePhone'; END IF;
 END IF;
 END IF;
END$$
CREATE TRIGGER leads_mobile_update BEFORE UPDATE ON leads FOR EACH ROW
BEGIN
 DECLARE match_id BIGINT DEFAULT NULL;
 DECLARE p VARCHAR(255); DECLARE a VARCHAR(255);
 DECLARE CONTINUE HANDLER FOR NOT FOUND SET match_id = NULL;
 SET p = customer_mobile_key(NEW.customer_phone); SET a = customer_mobile_key(NEW.customer_alternate_phone);
 IF NOT (p <=> customer_mobile_key(OLD.customer_phone)) OR NOT (a <=> customer_mobile_key(OLD.customer_alternate_phone)) THEN
 UPDATE lead_mobile_mutex SET revision = revision + 1 WHERE id = 1;
 IF p <> '' AND p = a THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:alternatePhone'; END IF;
 IF p <> '' AND NOT (p <=> customer_mobile_key(OLD.customer_phone)) THEN
 SET match_id = NULL;
 SELECT lead_id INTO match_id FROM lead_customer_mobiles WHERE mobile = p AND lead_id <> OLD.id LIMIT 1 FOR UPDATE;
 IF match_id IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:phone'; END IF;
 END IF;
 IF a <> '' AND NOT (a <=> customer_mobile_key(OLD.customer_alternate_phone)) THEN
 SET match_id = NULL;
 SELECT lead_id INTO match_id FROM lead_customer_mobiles WHERE mobile = a AND lead_id <> OLD.id LIMIT 1 FOR UPDATE;
 IF match_id IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CUSTOMER_MOBILE_DUPLICATE:alternatePhone'; END IF;
 END IF;
 DELETE FROM lead_customer_mobiles WHERE lead_id = OLD.id;
 INSERT IGNORE INTO lead_customer_mobiles(mobile, lead_id) SELECT p, NEW.id WHERE p <> '';
 INSERT IGNORE INTO lead_customer_mobiles(mobile, lead_id) SELECT a, NEW.id WHERE a <> '';
 END IF;
END$$
CREATE TRIGGER leads_mobile_register AFTER INSERT ON leads FOR EACH ROW
BEGIN
 INSERT IGNORE INTO lead_customer_mobiles(mobile, lead_id) SELECT customer_mobile_key(NEW.customer_phone), NEW.id WHERE customer_mobile_key(NEW.customer_phone) <> '';
 INSERT IGNORE INTO lead_customer_mobiles(mobile, lead_id) SELECT customer_mobile_key(NEW.customer_alternate_phone), NEW.id WHERE customer_mobile_key(NEW.customer_alternate_phone) <> '';
END$$
CREATE TRIGGER leads_mobile_delete AFTER DELETE ON leads FOR EACH ROW
BEGIN
 UPDATE lead_mobile_mutex SET revision = revision + 1 WHERE id = 1;
 DELETE FROM lead_customer_mobiles WHERE lead_id = OLD.id;
END$$
DELIMITER ;
-- Verify four triggers plus routine, registry parity, and concurrency in staging before reopening writes.
SET collation_connection = @mobile_guard_previous_collation;
