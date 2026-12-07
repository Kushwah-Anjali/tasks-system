# Task schema migration

## Initial IT admin setup

Copy `backend/.env.example` to `backend/.env`, then fill in the local database connection and `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. The example file contains placeholders only. The bootstrap script resolves `backend/.env` relative to its own location, hashes the password with the app's bcrypt settings, and is safe to rerun: an existing admin is left unchanged, while an email owned by another role stops with an error.

If `users.role` is an `ENUM` that does not already include `admin`, apply the additive role migration first. If it is a `VARCHAR`, no role migration is needed. The app already uses `users.is_active`; no activation-field migration is needed.

From the repository root, run the migration and then the admin bootstrap:

```sh
mysql --host="$DB_HOST" --user="$DB_USER" --password "$DB_NAME" < backend/migrations/20261121_admin_role.sql
node backend/scripts/createAdmin.js
```

The SQL client prompts for the database password. Do not put real credentials in source control. The bootstrap is a local setup step and is not run by the app or its deployment process.

`20261117_task_priority_optional_due_date.sql` adds the High/Medium/Low priority field and makes the existing task due date optional. Existing rows receive `medium` from the new column default; existing due dates are preserved. The migration checks the schema and is safe to rerun.

Apply it to the same database configured for the backend, after taking a database backup:

```sh
mysql --host="$DB_HOST" --user="$DB_USER" --password "$DB_NAME" < backend/migrations/20261117_task_priority_optional_due_date.sql
```

The SQL client prompts for the password. Verify the migration with `SHOW COLUMNS FROM tasks LIKE 'priority';` and `SHOW COLUMNS FROM tasks LIKE 'due_date';`. The migration is not run automatically by the application.

`20261118_task_timeline.sql` adds `task_events` for assignment, response, reassignment, progress, submission, review, and completion events. It does not backfill guessed history or change existing `task_handoffs`; forwarding replies and outcomes continue to use those existing records. Apply it to the backend's configured database:

```sh
mysql --host="$DB_HOST" --user="$DB_USER" --password "$DB_NAME" < backend/migrations/20261118_task_timeline.sql
```

This migration creates an empty table and is safe to rerun.

`20261205_task_submission_rounds.sql` additively creates `task_submission_rounds` for written work summaries and their one-time review decisions. Apply only after the application's base `tasks`, `users`, and `task_events` tables and `20261118_task_timeline.sql` are present, and before deploying backend/frontend code that reads or writes submission rounds. It does not backfill old summaries or inferred actor/timestamp data. Existing submitted tasks without a round remain reviewable and are presented as having no recorded summary. Do not run this migration from application startup; verify the target database, backup/restore path, and schema prerequisites before applying it. On 2026-12-05, it was applied to the verified local `employee_management` database on `DESKTOP-RG6D58M:3306`; the new InnoDB table and task foreign key were verified, and the table contained zero rows immediately after creation. No production database was accessed.

`20261123_manager_leads.sql` additively creates the Leads, assignment-history, and activity tables, referencing the existing `users` and `departments` records. It does not alter tasks, attendance, users, employees, or department records. It was applied to the configured local development database after verifying the connection was `localhost:3306/employee_management` on the local workstation and checking that none of the Leads tables existed. No migration is applied automatically by the app.

`20261124_leads_suryamitra.sql` adds the nullable `leads.suryamitra` text field for the SM (Suryamitra) name. The initial Leads migration had already been applied locally and created a legacy `commission` field. This migration preserves that field and all its values, does not copy them into Suryamitra, and is safe to rerun. The configured local database was inspected on 2026-11-24: `commission` existed and `suryamitra` did not. The additive migration was then applied to that verified local database; both columns now exist. No hosted database was accessed or changed.

For another local or hosted database with the initial Leads migration applied, apply this migration after verifying the database identity and following the appropriate backup procedure:

```powershell
Get-Content backend/migrations/20261124_leads_suryamitra.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

The SQL client prompts for the password. The application does not run migrations automatically. The same additive migration is required for a hosted database that has the initial Leads migration; do not import a dump or drop the legacy column.

For a local database that has not yet received it, after verifying the configured host/database and backing up local data, apply only this migration:

```powershell
Get-Content backend/migrations/20261123_manager_leads.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

For a future hosted release, verify and back up the hosted database, then apply this one SQL migration through the approved hosting connection before deploying the backend and frontend. Do not replace a hosted database with a full dump.

`20261124_lead_type_final_decisions.sql` adds nullable `leads.lead_type` and `leads.held_from_status`. Existing rows remain unclassified (`NULL`, displayed as “Not specified”). Its guarded reconciliation clears the obsolete confirmation flags only for Final records with a manager-authored `manager_status_changed` history event whose recorded destination is Final. It leaves original actors, event timestamps, `finalized_at`, and all historical confirmation events intact. Ambiguous or employee-proposed Final records are not changed. Verify the database identity before applying; this change was applied only to the verified local development database. It has not been applied to hosted data.

`20261124_multi_execution_assignments.sql` additively extends `lead_assignments` with per-assignment execution progress and review fields, an active execution employee generated key with a unique `(lead_id, employee)` constraint, and the append-only `lead_assignment_events` history table. Existing assignment rows remain in place. Legacy pending execution reviews and assignment-linked activities are copied into the new per-assignment history. It was applied to the verified local MySQL `localhost:3306/employee_management` database after confirming no duplicate active execution assignments; three preexisting assignment rows remained. No hosted database was accessed or changed. Apply this migration only after verifying the target database and resolving any duplicate active execution assignment rows; the application does not run migrations automatically.

`20261124_profile_avatars.sql` adds nullable `users.avatar_preset_id`. Existing accounts remain `NULL` and receive a deterministic preset in the UI; no appearance is inferred from account names. It is additive and safe to rerun. The profile API requires this column. It was applied to the verified local MySQL `localhost:3306/employee_management` database on `DESKTOP-RG6D58M` after confirming `@@read_only = 0`; no hosted database was accessed or changed. No photo key or local upload directory is added: uploads stay disabled until durable object storage and its backend delivery/configuration are selected.

`20261128_lead_assignment_timestamp_accuracy.sql` clears a pending assignment's `submitted_at` only when the prior multi-assignment migration supplied a fallback date, and there is no assignment-linked submission event or original lead review timestamp to support it. It preserves assignment status, remarks, and history. For a new deployment, apply it after `20261124_multi_execution_assignments.sql` and before deploying the updated backend and frontend. Verify the target is the intended local development database first; it has not been run here or against hosted data.

`20261129_lead_sales_followups.sql` additively creates independent Sales appointment and event-history tables. Existing leads and `next_follow_up_date` values remain unchanged; the app does not infer appointment ownership, action, time, or actor from legacy dates. The legacy date is no longer used as a display fallback or scheduling source: “Next scheduled contact” is derived only from an applicable pending appointment. Older create requests that send a non-empty `nextFollowUp` receive `LEGACY_SCHEDULING_DISABLED`. The standalone manager-remark endpoint has been removed; old clients receive 404 and cannot update or clear a date through a remark request. Before considering a backfill, run the read-only, loopback-only `backend/scripts/auditLeadScheduling.js` and review ambiguous records; it reports both legacy schedule dates and execution-assignment anomalies without writing data. Do not infer an action or owner, recreate completed/cancelled history, or make completed/cancelled leads actionable. No backfill migration is included. Apply the schedule-table migration after `20261123_manager_leads.sql` and `20261124_multi_execution_assignments.sql` (and their dependent Leads schema migrations), then deploy the backend and frontend. On 2026-11-29, this migration and `20261128_lead_alternate_mobile.sql` were applied to the verified local `localhost:3306/employee_management` database (`@@hostname = DESKTOP-RG6D58M`, `@@read_only = 0`). The Leads, assignment, activity, and assignment-event row counts were identical before and after. No hosted database was accessed or changed.

Sequential execution assignment is enforced by locking the lead row in the existing mutation transaction. One active execution assignment per lead is a backend invariant; approval closes the assignment in that same transaction. The existing generated key remains per employee, so no additional schema migration is required. The opt-in `backend/scripts/auditLeadScheduling.js` reports legacy multiple-active, active-approved, closed-lead-active, and ended-unresolved assignment records for manual review. The audit is read-only; do not automatically close, delete, or transfer those records.

`20261129_close_completed_schedule_reviews.sql` adds nullable schedule-review closure timestamp/reason fields and idempotently resolves outstanding schedule review events and schedule alert notifications attached to already-completed leads. It does not populate manager acknowledgement fields or remove history. For new deployments, apply after `20261129_lead_sales_followups.sql` and before deploying the updated backend. On 2026-11-29 it was applied only to the verified local `localhost/employee_management` database on `DESKTOP-RG6D58M` (`@@read_only = 0`): both closure columns were present, the two stale completed-lead review events and two unread schedule alerts were repaired, and zero matching stale records remained. No production database was accessed.

From the repository root, after verifying the intended development database:

```powershell
Get-Content backend/migrations/20261129_lead_sales_followups.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

The SQL client prompts for the database password. Verify both `lead_sales_followups` and `lead_sales_followup_events` exist before deploying the updated application. The migration is additive and is not run automatically.

After `20261129_lead_sales_followups.sql`, apply the completed schedule-review repair to the intended database:

```powershell
Get-Content backend/migrations/20261129_close_completed_schedule_reviews.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

The repair is repeatable and only updates unresolved schedule events plus unread schedule notification types for leads whose status is `Completed`.

## Optional Lead Source details

`20261130_lead_source_details.sql` is required before using the optional Lead Source feature. Read-only inspection of the configured local development database on 2026-11-30 found `leads.source` as nullable `VARCHAR(20)` with a `NULL` default; `referred_by` (`VARCHAR(100)`), `referrer_phone` (`VARCHAR(20)`), `channel_partner` and `suryamitra` (`VARCHAR(160)`) are nullable. The `users.id` column is `INT`. The migration widens `source` to nullable `VARCHAR(40)` without changing old values and additively adds `source_detail`, `source_team_member_user_id`, and `source_schema_version`. The team-member foreign key uses `ON DELETE RESTRICT`, matching the existing lead attribution rules, so a historical source account cannot be hard-deleted while referenced. It does not mark or rewrite any existing lead; new leads receive source schema version 2.

The migration has **not** been applied. Verify and back up the intended target, then apply this migration before deploying the backend. Deployment order is: approved migration, compatible backend, frontend. The backend accepts the old frontend's legacy source values (`Phone`, `WhatsApp`, `Website`, and `Walk-in`) unchanged. Old clients that submit an incomplete new `Referral`, `Other`, or `Team Member` category receive a validation error and create no lead; operators should finish the frontend rollout before using those categories. Conflicting source-specific values are rejected with an actionable error and are never silently discarded or mapped to a guessed category. New frontend requests send only the active category's fields.

Until the migration is applied, the updated backend is not ready for database-backed lead creation or detail reads because it references the additive columns. The application does not apply migrations automatically. Example after verifying the target database and backup:

```powershell
Get-Content backend/migrations/20261130_lead_source_details.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

## Single active Sales assignment

`20261202_single_active_sales_assignment.sql` adds a generated key and unique index that permit at most one active (`ended_at IS NULL`) Sales assignment per lead. It does not update, delete, or backfill assignment history. The backend also serializes assignment attempts by locking the lead row and validates the previous Sales assignment's approval and closure.

Before applying the migration, inspect for existing duplicate active Sales assignments:

```sql
SELECT lead_id, COUNT(*) AS active_sales_assignments
FROM lead_assignments
WHERE assignment_type = 'sales' AND ended_at IS NULL
GROUP BY lead_id
HAVING COUNT(*) > 1;
```

The migration will fail if such duplicates exist. Review and reconcile any results through the appropriate business process before applying it; do not delete or rewrite assignment history to make the index succeed. After verifying and backing up the intended database, apply the migration before deploying the updated backend. The application does not run it automatically.

`20261202_lead_schedule_method_selection.sql` allows a pending schedule to have no communication method and adds `previous_action` to schedule events. Existing Call/Visit values and event history are preserved. Apply it after `20261129_lead_sales_followups.sql` and before deploying this lead workflow. The backend and frontend require the nullable schedule action and event history column; this migration is additive and is never run automatically. Do not run it until the target database is explicitly approved.

## Customer mobile guard

`20261203_customer_mobile_guard.sql` creates the mutex, normalized mobile registry, normalization function, and four lead triggers. It backfills both primary and alternate mobile fields across all lead statuses without changing leads. It reports only aggregate duplicate-group counts. The script is **not idempotent**: MySQL DDL implicitly commits, and a partial install must not be repaired by blindly rerunning it.

For a hosted database, first verify the live target and run `20261203_customer_mobile_guard_preflight.sql` read-only under the application's database account. If any guard object already exists, stop and have the database operator prepare a repair for the observed state. If none exist, create a GoDaddy export that includes schema and data plus routines and triggers, inspect the dump for those object definitions and data statements, and test restoration to an isolated database where available. Do not assume the Export SQL option includes routines or triggers, and never import a backup over the live database. Verify the migration's required privileges and InnoDB/collation compatibility; then stop all lead writes from both preview and published environments for the full migration/backfill interval. Use a GoDaddy-provided MySQL interface that supports the migration's `DELIMITER` directives. Re-run the preflight under the application account after installation. Do not create test leads in production.

If execution stops after any DDL, keep lead writes stopped. Do not assume rollback restored the prior state, rerun the migration, drop objects, or import a full database dump. Record the last completed statement, inspect the partial state with the preflight, and proceed only with a reviewed forward-only repair that preserves existing data.

`backend/scripts/customerMobileGuardMaintenance.js` uses the application's existing MySQL pool and is read-only by default. From `backend`, run `node scripts/customerMobileGuardMaintenance.js` for identity, object-definition, grant, duplicate-count, and (when possible) registry coverage inspection. It never prints phone numbers, lead IDs, grants text, or credentials. Repair is a distinct `--repair` mode requiring the verified GoDaddy host/schema/account plus explicit `--target-verified-in-godaddy`, `--backup-verified`, `--lead-writes-stopped`, and `--compatibility-verified` confirmations. The script does not create or verify a backup; that must be completed separately first. It installs the migration only when no guard objects exist, can restore a missing mutex row or registry coverage when all existing definitions match the expected guard, and stops without changes on other partial/incompatible states. A failed DDL sequence may partially apply; keep lead writes stopped and inspect before any further action. The script is never run by application startup and is not a public endpoint.

The GoDaddy database page options listed so far do not establish that it can execute a Node.js script. Do not upload this script via “Import SQL”. Confirm a supported backend-runtime command/shell with GoDaddy before using repair mode; the database SQL importer is not equivalent to running with the application's database account.
