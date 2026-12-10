-- Department Manager role and one-level reporting relationships.
-- Apply manually after confirming target and backup; never run at app startup.
CREATE TABLE IF NOT EXISTS user_reporting_relationships (
  user_id INT NOT NULL,
  reports_to_user_id INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  KEY idx_reporting_parent (reports_to_user_id),
  CONSTRAINT fk_reporting_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reporting_parent FOREIGN KEY (reports_to_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_role_reporting_events (
  id BIGINT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  actor_user_id INT NOT NULL,
  event_type VARCHAR(24) NOT NULL,
  old_role VARCHAR(50) NULL,
  new_role VARCHAR(50) NULL,
  old_reports_to_user_id INT NULL,
  new_reports_to_user_id INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_role_reporting_events_user (user_id, created_at),
  CONSTRAINT fk_role_reporting_event_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_role_reporting_event_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_role_reporting_event_old_parent FOREIGN KEY (old_reports_to_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_role_reporting_event_new_parent FOREIGN KEY (new_reports_to_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
