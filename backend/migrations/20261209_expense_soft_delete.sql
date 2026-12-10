-- Additive soft deletion for daily expenses. Apply only after
-- 20261209_team_attendance_expenses.sql and before deploying the matching API.
ALTER TABLE daily_expenses
  ADD COLUMN deleted_by_user_id INT NULL AFTER routing_reason,
  ADD COLUMN deleted_at TIMESTAMP NULL DEFAULT NULL AFTER deleted_by_user_id,
  ADD KEY idx_daily_expenses_deleted_at (deleted_at),
  ADD CONSTRAINT fk_daily_expenses_deleted_by FOREIGN KEY (deleted_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
