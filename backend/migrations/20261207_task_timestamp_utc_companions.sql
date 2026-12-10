-- Add explicit UTC companions for task timestamps written after deployment.
-- Existing values remain untouched and the new nullable fields remain NULL
-- until a corresponding new action writes them with UTC_TIMESTAMP(3).

ALTER TABLE tasks
    ADD COLUMN created_at_utc DATETIME(3) NULL,
    ADD COLUMN updated_at_utc DATETIME(3) NULL,
    ADD COLUMN responded_at_utc DATETIME(3) NULL,
    ADD COLUMN completed_at_utc DATETIME(3) NULL;

ALTER TABLE task_events
    ADD COLUMN created_at_utc DATETIME(3) NULL;

ALTER TABLE task_handoffs
    ADD COLUMN created_at_utc DATETIME(3) NULL,
    ADD COLUMN responded_at_utc DATETIME(3) NULL;

ALTER TABLE task_submission_rounds
    ADD COLUMN submitted_at_utc DATETIME(3) NULL,
    ADD COLUMN reviewed_at_utc DATETIME(3) NULL;
