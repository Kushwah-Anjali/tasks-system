# Task schema migration

## GoDaddy release schema preflight (read-only)

`backend/src/config/dbDiagnostics.js` now checks required migration objects by querying `information_schema` only. It reports table, column, index, and foreign-key names with present/missing status; it does not return business records. The same opt-in diagnostic checks the connected schema identity and the configured Department Manager role type. There is no public diagnostic route.

If the hosting panel can set environment variables and show process logs but has no terminal, upload only these diagnostic dependencies to a temporary backend app root: `src/server.js`, `src/config/db.js`, `src/config/dbDiagnostics.js`, `package.json`, and `package-lock.json`. Set `DB_DIAGNOSTICS=true` and `DB_DIAGNOSTICS_ONLY=true` in the hosting panel, restart once, then inspect startup logs. This mode does not import the API routes, bind a port, or write database data. Confirm `Connected target` names the intended production schema/host before using the report. Then remove both variables and restart the normal app. Do not enable this in a publicly reachable diagnostic endpoint; no such endpoint exists.

The preflight covers task submission history and UTC companions; Department Manager reporting and team permission columns; Leads, assignment rounds, follow-up and customer-mobile guard schema; and daily expense history, uniqueness, review, and soft-delete objects. It is a schema inventory, not a migration-history ledger: data-reconciliation migrations without unique schema markers must be checked against deployment records, and a missing/partial object must be reviewed before any migration is run.

For the application code in this worktree, the schema migration chain (after the site's original base schema) is: `20261117_task_priority_optional_due_date.sql`; `20261118_task_timeline.sql`; `20261121_admin_role.sql` only if `users.role` is an ENUM missing `admin`; `20261123_manager_leads.sql`; the 2026-11-24 Lead migrations (`20261124_leads_suryamitra.sql`, `20261124_lead_type_final_decisions.sql`, `20261124_multi_execution_assignments.sql`, and `20261124_profile_avatars.sql`); `20261128_lead_alternate_mobile.sql` and `20261128_lead_assignment_timestamp_accuracy.sql`; `20261129_lead_sales_followups.sql` then `20261129_close_completed_schedule_reviews.sql`; `20261130_lead_source_details.sql`; `20261202_lead_schedule_method_selection.sql` and `20261202_single_active_sales_assignment.sql`; `20261203_customer_mobile_guard.sql`; `20261205_task_submission_rounds.sql`; `20261207_task_timestamp_utc_companions.sql`; `20261208_department_reporting.sql`; `20261209_team_attendance_expenses.sql`; finally `20261209_expense_soft_delete.sql`. Dependencies are explicit in each file and below; do not apply this list wholesale. Inspect each target, record which exact migrations are already present, back up first, and apply only missing migrations in dependency order. `20261203_customer_mobile_guard_preflight.sql` is a read-only preflight, not a migration.

The task chain is `20261117` → `20261118` → `20261205` → `20261207`. The Department Manager and team-expense chain is `20261208` → `20261209_team_attendance_expenses` → `20261209_expense_soft_delete`. The Lead chain starts with `20261123_manager_leads`; apply its intervening additive Lead migrations in the ordered list above, respecting each file's stated prerequisite. In particular, check duplicate active Sales assignments before `20261202_single_active_sales_assignment.sql`; confirm the `20261203_customer_mobile_guard.sql` routine/trigger privileges and importer support; and do not rerun data-reconciliation scripts merely because there is no schema marker.

GoDaddy documents SQL file import through phpMyAdmin for cPanel hosting. Use that only for an individual reviewed migration after target identity, backup/restore validation, read-only preflight, and a write pause; never import a full database dump over the live schema. The release cannot proceed until the actual GoDaddy plan provides a supported way to run each missing SQL file, including the routine/trigger migration if required, and a verified production schema report. If phpMyAdmin is unavailable or rejects required SQL syntax/privileges, stop and obtain a supported database execution path from GoDaddy; do not hand-edit the migration or use startup automation.

## Department Manager reporting hierarchy (applied locally on 2026-12-08)

`20261208_department_reporting.sql` adds a nullable one-parent relationship and append-only role/reporting change events. The `users.role` column is already `VARCHAR(50)` in the inspected local development schema, so no enum alteration is needed. Existing accounts receive no guessed reporting assignments. Account identity and attendance permission values are not updated by this migration.

Initial hierarchy rules: Employees may report to a Department Manager; Department Managers may report to an existing main manager (`manager`); employees may remain unassigned; Department Managers cannot report to another Department Manager. Main managers control role and parent changes. Reports must be reassigned before demoting or deactivating a Department Manager with direct reports. Department membership remains on `employees.department_id` and is independent of reporting.

Apply only after verifying and backing up the intended local development database, before deploying code that queries the new tables. The app never applies this migration automatically. From the repository root:

```powershell
Get-Content backend/migrations/20261208_department_reporting.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

Verify both `user_reporting_relationships` and `user_role_reporting_events` exist, have the expected foreign keys, and the application can query them. Recovery: if deployment has not started, drop only these two newly created tables in reverse dependency order after confirming they contain no needed events/relationships; after application writes begin, do not drop or restore over them. Roll forward with a corrective migration and restore from the pre-migration backup only under the database recovery procedure. This migration was applied on 2026-12-08 only to the verified local `localhost:3306/employee_management` database (`@@hostname = DESKTOP-RG6D58M`, `@@read_only = 0`) after creating a verified SQL backup. Both InnoDB tables and all six foreign keys were confirmed. No reporting assignments were created; existing employees remain unassigned. Production was not accessed. For another environment, follow the verification, backup, application, and recovery steps above.

## Step 2 team permissions and daily expenses (applied locally on 2026-12-08)

`20261209_team_attendance_expenses.sql` adds three separate `users` permission flags, all defaulting to 0, and creates daily expense, submitted-version, review-event, and private receipt tables. It does not alter existing `can_manage_attendance`, reporting links, employee records, or historical work. Kilometres are stored for information and never enter the money total. Receipt image bytes are kept in the database and served only through the authenticated expense API. New receipt uploads are currently disabled in the backend and frontend; existing receipt rows and private read access remain intact.

Prerequisite: `20261208_department_reporting.sql` must already be applied. Before applying this migration, verify the target identity and backup the database, then preflight that all three permission columns and all four `daily_expense_*` tables are absent. This migration contains a non-repeatable `ALTER TABLE` and implicit-commit DDL. Do not rerun it after partial application. Apply only the exact file after backup, then verify all three `users` columns, four tables, indexes, and foreign keys before deploying the updated backend and frontend. If only part of the DDL succeeds, stop; record the completed objects and prepare a reviewed forward repair. Do not drop populated tables, reset data, or restore over the working database.

The Step 2 migration was first tested against an isolated local database with synthetic users. On 2026-12-08, it was applied only to the verified local `localhost:3306/employee_management` database (`@@hostname = DESKTOP-RG6D58M`, `@@read_only = 0`) after confirming the Step 1 reporting migration was present and all Step 2 objects were absent. A SQL backup was created and its SHA-256 verified before DDL: `C:\Users\WIN11~1\AppData\Local\Temp\employee_management_before_20261209_team_attendance_expenses.sql` (60,298 bytes; SHA-256 `f1032f931118a7de72763053b1a74a0b484d5f7a267f663f10e94f51ffc6683b`). Postflight confirmed the three permission columns default to 0, all four new tables are InnoDB with the expected columns, and the existing employee count remained 7. No expense rows were created and no reporting assignments were written by this migration. A read-only hierarchy integrity check found one existing direct report link from a manager to a Department Manager. Production was not accessed.

For another environment, apply `20261208_department_reporting.sql` first, then verify identity, prerequisites, backup, and absence of all Step 2 objects before applying this exact file; deploy the compatible backend and frontend after both migrations. The application does not run migrations automatically. If any Step 2 DDL partially applies, stop, inventory completed objects read-only, and use a reviewed forward repair. Do not rerun the file, drop populated tables, reset data, or restore over the working database. Keep the backup for the approved recovery process.

`20261209_expense_soft_delete.sql` adds nullable `deleted_by_user_id` and `deleted_at` columns plus their audit index and user foreign key to `daily_expenses`. Existing entries remain unchanged. Soft-deleted rows stay in `daily_expenses`, so the existing unique `(submitted_by_user_id, expense_date)` key continues reserving the owner's date. The existing `daily_expense_events` table records the `deleted` audit action without changing approval status or versions.

Prerequisite: `20261209_team_attendance_expenses.sql` must already be applied. Before applying in any environment, verify the target and backup, and confirm the two columns, index, and foreign key are absent. Apply this exact file once before deploying code that uses deletion, then verify all four objects. Its `ALTER TABLE` is not repeatable; if it partially applies, stop and prepare a reviewed forward repair. Do not rerun it, drop tables, or alter existing expense records.

On 2026-12-09 this migration was applied once to the verified local `employee_management` database (`@@hostname = DESKTOP-RG6D58M`, `@@read_only = 0`) after a fresh backup and isolated restore validation. Backup: `backups/employee_management_before_expense_soft_delete_20261209T043503Z.sql` (71,178 bytes; SHA-256 `18f757b838347d4874addc59ec56d3788f620b49b588008993bf791a1af7804f`). Restore verification matched all 26 base-table row counts, including all 7 expense rows. Postflight confirmed both columns, the index, and the foreign key; all 7 expenses retained NULL deletion fields. The already-applied team expense migration was not rerun on the working database. Production was not accessed. Do not rerun the soft-delete migration on this local database.

For another environment, apply only after verifying that its prerequisite team expense migration is already present and following the target verification and backup steps above. The application does not run migrations automatically.

```powershell
Get-Content backend/migrations/20261209_expense_soft_delete.sql | mysql --host=$env:DB_HOST --user=$env:DB_USER --password $env:DB_NAME
```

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

`20261207_task_timestamp_utc_companions.sql` adds nullable UTC companion columns for task lifecycle timestamps, timeline events, handoffs, and submission/review rounds. It leaves all existing timestamps unchanged; NULL companions mean the original timestamp's timezone is unknown. Apply only after the task timeline and submission-round tables exist, and before deploying the task backend that writes/reads these companions. Deploy the backend after the migration. This migration is prepared but has not been run; verify the target schema and take the approved backup before application.

`20261123_manager_leads.sql` additively creates the Leads, assignment-history, and activity tables, referencing the existing `users` and `departments` records. It does not alter tasks, attendance, users, employees, or department records. It was applied to the configured local development database after verifying the connection was `localhost:3306/employee_management` on the local workstation and checking that none of the Leads tables existed. No migration is applied automatically by the app.

`20261211_sales_lead_intake_review.sql` adds separate intake-review status, reviewer, review timestamp, and an index for the main-manager review queue. Existing rows receive `not_required`, so historical Leads stay outside the new queue. Apply only after the existing Lead migrations are present, after target verification and backup, and before deploying backend code that reads or writes these columns. This is an additive, one-time `ALTER TABLE`; do not run it on the working or production database as part of development verification. Verify the three columns, index, and reviewer foreign key before deploying compatible backend and frontend versions.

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


## Private profile photos

`20261215_profile_photos.sql` additively adds nullable `users.profile_photo_*` metadata and the `profile_photo_cleanup` retry queue. It does not change existing avatar presets or user rows. From `backend`, run `node scripts/applyLocalProfilePhotoMigration.js`. The script first verifies that `DB_HOST` is loopback, the MySQL server hostname matches this machine, the active schema matches `DB_NAME`, and MySQL is writable; it refuses to run otherwise. It verifies the added columns and queue table after applying the migration. The migration is idempotent and is never applied during application startup.

Replaced and removed object keys are queued in the same database transaction as the user photo reference change. Cleanup runs opportunistically after a photo mutation. To process retries without a permanent worker, inspect the configured database target with `node scripts/processProfilePhotoCleanup.js --check`, then run `node scripts/processProfilePhotoCleanup.js --run --expected-host <verified-server-host> --expected-schema <verified-schema>` from `backend`. The script prints aggregate counts only and stores only safe failure categories.
