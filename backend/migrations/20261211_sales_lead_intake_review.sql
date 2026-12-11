-- Separate main-management intake review from lead lifecycle and work review.
-- Existing leads default to not_required and remain outside the new queue.
ALTER TABLE leads
  ADD COLUMN intake_review_status VARCHAR(16) NOT NULL DEFAULT 'not_required' AFTER created_at,
  ADD COLUMN intake_reviewed_by_user_id INT NULL AFTER intake_review_status,
  ADD COLUMN intake_reviewed_at DATETIME NULL AFTER intake_reviewed_by_user_id,
  ADD KEY idx_leads_intake_review (intake_review_status, created_at, id),
  ADD CONSTRAINT fk_leads_intake_reviewer FOREIGN KEY (intake_reviewed_by_user_id) REFERENCES users (id) ON DELETE RESTRICT;
