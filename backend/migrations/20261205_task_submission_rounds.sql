-- Preserve each task submission and its single review decision.
-- Apply only after the base tasks, users, and task_events tables exist.
-- This migration is additive and does not backfill guessed summaries,
-- authors, submission times, reviewers, or decisions.

CREATE TABLE IF NOT EXISTS task_submission_rounds (
    id INT NOT NULL AUTO_INCREMENT,
    task_id INT NOT NULL,
    round_number INT NOT NULL,
    summary TEXT NOT NULL,
    submitted_by INT NOT NULL,
    submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decision ENUM('approved', 'changes_required') NULL,
    reviewed_by INT NULL,
    reviewed_at DATETIME NULL,
    review_instructions TEXT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_task_submission_round (task_id, round_number),
    KEY idx_task_submission_latest (task_id, round_number, decision),
    CONSTRAINT fk_task_submission_round_task
        FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
