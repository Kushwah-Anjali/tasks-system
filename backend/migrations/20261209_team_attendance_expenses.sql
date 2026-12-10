-- Step 2: direct-report team capabilities and private daily expense workflow.
ALTER TABLE users
  ADD COLUMN can_manage_team_attendance TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN can_review_team_expenses TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN can_add_team_employees TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE daily_expenses (
  id BIGINT NOT NULL AUTO_INCREMENT,
  submitted_by_user_id INT NOT NULL,
  current_version INT NOT NULL DEFAULT 1,
  expense_date DATE NOT NULL,
  work_description VARCHAR(500) NOT NULL,
  kilometres DECIMAL(9,2) NOT NULL DEFAULT 0,
  fuel_amount DECIMAL(11,2) NOT NULL DEFAULT 0,
  other_amount DECIMAL(11,2) NOT NULL DEFAULT 0,
  other_explanation VARCHAR(500) NULL,
  status VARCHAR(32) NOT NULL,
  review_stage VARCHAR(16) NOT NULL,
  team_reviewer_user_id INT NULL,
  routing_reason VARCHAR(240) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_daily_expenses_owner_date (submitted_by_user_id, expense_date, id),
  UNIQUE KEY uq_daily_expenses_owner_date (submitted_by_user_id, expense_date),
  KEY idx_daily_expenses_review_queue (status, team_reviewer_user_id, created_at),
  CONSTRAINT fk_daily_expenses_submitter FOREIGN KEY (submitted_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_daily_expenses_team_reviewer FOREIGN KEY (team_reviewer_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE daily_expense_versions (
  id BIGINT NOT NULL AUTO_INCREMENT,
  expense_id BIGINT NOT NULL,
  version_number INT NOT NULL,
  actor_user_id INT NOT NULL,
  expense_date DATE NOT NULL,
  work_description VARCHAR(500) NOT NULL,
  kilometres DECIMAL(9,2) NOT NULL,
  fuel_amount DECIMAL(11,2) NOT NULL,
  other_amount DECIMAL(11,2) NOT NULL,
  other_explanation VARCHAR(500) NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_daily_expense_version (expense_id, version_number),
  CONSTRAINT fk_daily_expense_versions_expense FOREIGN KEY (expense_id) REFERENCES daily_expenses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_daily_expense_versions_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE daily_expense_events (
  id BIGINT NOT NULL AUTO_INCREMENT,
  expense_id BIGINT NOT NULL,
  actor_user_id INT NOT NULL,
  action VARCHAR(24) NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  version_number INT NOT NULL,
  reason VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_daily_expense_events_history (expense_id, created_at, id),
  CONSTRAINT fk_daily_expense_events_expense FOREIGN KEY (expense_id) REFERENCES daily_expenses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_daily_expense_events_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE daily_expense_receipts (
  id BIGINT NOT NULL AUTO_INCREMENT,
  expense_id BIGINT NULL,
  version_number INT NULL,
  upload_token_hash CHAR(64) NULL,
  uploaded_by_user_id INT NOT NULL,
  original_name VARCHAR(160) NOT NULL,
  mime_type VARCHAR(24) NOT NULL,
  byte_length INT NOT NULL,
  contents MEDIUMBLOB NOT NULL,
  expires_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_expense_receipt_upload_token (upload_token_hash),
  UNIQUE KEY uq_expense_receipt_version (expense_id, version_number),
  KEY idx_expense_receipt_uploaded_by (uploaded_by_user_id, expires_at),
  CONSTRAINT fk_expense_receipt_expense FOREIGN KEY (expense_id) REFERENCES daily_expenses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_expense_receipt_uploader FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
