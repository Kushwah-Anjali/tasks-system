# Release readiness audit (2026-12-10)

**Verdict: not ready for production.** The three backend failures are resolved and the full default suite is green. Production schema/configuration, SQL execution access, the Sales-assignment integrity index, and hosted acceptance remain unverified. No production connection, migration, push, or deployment occurred.

## Current schema prerequisites and classifications

- **Required by current runtime — customer-mobile create/update path:** `leads` must be InnoDB and expose `id`, `customer_phone`, and `customer_alternate_phone`; `lead_mobile_mutex` must be InnoDB, expose `id`, and contain row `id = 1`. `leadService` starts a transaction, verifies both engines, locks that mutex row with `FOR UPDATE`, and scans/locks lead rows for duplicate primary or alternate numbers before writes. A missing/unusable mutex or row is a genuine runtime failure and still appears as a readiness failure. The runtime does not read `lead_mobile_mutex.revision`.
- **Required integrity protection:** `lead_assignments.active_sales_lead_id` and unique index `uq_lead_active_sales_assignment` enforce at most one active Sales assignment per lead at the database layer. This is separate from whether application code can execute an assignment (see the index review below). Other unique keys and foreign keys in the schema inventory are reported as integrity protection.
- **Optional diagnostic:** non-unique indexes (performance support) and visibility of legacy routines/triggers. The old registry aggregate is classified as superseded legacy. These checks are informational; failures must not change runtime readiness. The previous `ER_CANT_AGGREGATE_2COLLATIONS` came from that registry probe, not from the current mutex path. The guard report now exposes `runtimeReadiness` separately, so missing/inaccessible mutex prerequisites remain `blocked` or `unknown`.
- **Superseded legacy object:** `customer_mobile_key`, `leads_mobile_insert`, `leads_mobile_update`, `leads_mobile_register`, `leads_mobile_delete`, and `lead_customer_mobiles` belong to the old trigger/registry mechanism. Current code does not call or write these objects. Previously confirmed runtime evidence said `protectionMode=backend_transaction_mutex` and `legacyObjectsRequired:false`; the old function/trigger migration is not a prerequisite unless new runtime evidence contradicts this.
- The opt-in release preflight now tags each inventory entry with one of these four classifications. It inspects metadata only. Do not treat every historical migration in `backend/migrations` as a prerequisite; verify objects used by the currently deployed feature set.

### Single-active-Sales index review

The generated column is the lead ID for active (`assignment_type='sales' AND ended_at IS NULL`) assignments and NULL for all other rows. Its unique index prevents two active Sales assignments from being stored for one lead. Application code independently serializes assignment attempts by locking the lead row and checks that prior work is resolved; it does not query the generated column or index. The index therefore is not a direct runtime dependency, but remains an important database integrity safeguard against bypass paths and concurrent/manual writes. Keep it as a release prerequisite pending target evidence; do not install it in this audit or drop the requirement based only on application locking.

Safe read-only duplicate preflight, to run only through a confirmed SQL path against the intended database:

```sql
SELECT lead_id, COUNT(*) AS active_sales_assignments
FROM lead_assignments
WHERE assignment_type = 'sales' AND ended_at IS NULL
GROUP BY lead_id
HAVING COUNT(*) > 1;
```

Any rows need business review and reconciliation before applying the migration; do not delete or rewrite assignment history to make the index succeed. The last local inspection recorded the generated column/index as missing. Production status remains unknown.

## Test results and fixes

The prior three failures were reproduced and resolved without weakening assertions:

| Exact test | Expected | Actual before fix | Cause and resolution |
|---|---|---|---|
| `assignmentTiming.test.js` — “rework starts a new round without changing the submitted round timestamps” | `reviewOutcome: "Rework requested"` | `"Reassigned with instructions"` | The event is `rework_requested`; the presentation text was stale. Updated the service label to match the workflow/API state. |
| `leadExecutionWorkflow.test.js` — “lead detail preserves referral and ownership fields and calculates age from creation date” | age `0` for a lead created today, even with `lead_date: 2020-01-01` | `2534` | Production bug: detail age used `lead_date`; list sort used the same wrong source. Creation stores `created_at` as a timezone-naive Asia/Kolkata wall clock and `lead_date` is separate business data. Age now starts from `created_at` and ends on today's Kolkata date (or `completed_at` for completed leads); SQL sorting uses the same start date. Added a fixed-clock same-day assertion. |
| `leadScheduling.test.js` — “status and legacy action labels change presentation without changing contracts or arbitrary text” | old assertion expected `Pending` as the status-view label | `Unassigned` | The agreed current UI mapping is in `backend/src/data/leadPresentation.json`: stored/API `Pending` presents as `Unassigned`. Updated the obsolete presentation assertion; the stored status and API contract remain `Pending`. |

- Full backend `npm.cmd test`: **146 tests, 140 passed, 0 failed, 6 skipped**. The skips are opt-in database integration tests: `customerMobileGuard.integration.test.js`, `departmentReporting.integration.test.js`, `leadScheduling.integration.test.js`, `leadsDatabase.integration.test.js`, `localSalesApplication.integration.test.js`, and `teamExpenses.integration.test.js`. They require explicit local integration database flags and were not run against production.
- Client `npm.cmd test`: **14 passed, 0 failed**. `npx.cmd tsc -b`: passed. Backend `npm.cmd run check:deployment` and `npm.cmd run build`: passed.
- Frontend production build with `VITE_API_BASE_URL` unset: passed; generated bundle retains `baseURL:"/api"`. Vite reports the existing large-chunk warning (about 1.26 MB minified). No frontend API-origin override is needed for the existing Vercel rewrite.

## Existing hosting paths

- **Frontend:** repository config is `client/vercel.json`. It rewrites `/api/:path*` to `https://api.solezz.in/api/:path*` and sends other routes to `index.html`. `client/src/services/api.ts` defaults to `/api`; `VITE_API_BASE_URL` is an optional override for a genuinely different hosting/proxy arrangement, not a required release setting. Keep the established Vercel frontend path; no move to GoDaddy is proposed.
- **Backend:** `backend/package.json` starts `node src/server.js`; the Node app is hosted through GoDaddy. Its `start`/`build` scripts and deployment import check were verified locally. No hosting configuration or production environment variable was changed.
- cPanel/phpMyAdmin availability does not establish access to the GoDaddy Node app's configured database. The production SQL execution route and whether it targets the same DB remain unconfirmed. Do not infer it from the hosting panel.

## Minimal read-only diagnostic package

The new standalone entry point is `backend/scripts/runDbDiagnostics.js`. Upload only these backend files into an isolated diagnostics directory/process using the same deployed Node runtime:

- `scripts/runDbDiagnostics.js`
- `src/config/db.js`
- `src/config/dbDiagnostics.js`
- `package.json` and `package-lock.json` (existing dependencies; the diagnostic code uses `dotenv` and `mysql2`)

Install dependencies using the confirmed Node hosting workflow, then invoke `DB_DIAGNOSTICS=true node scripts/runDbDiagnostics.js` with the existing backend database environment values. This entry point performs SELECTs and information-schema reads, never imports `app.js`, route/service code, or new schema-dependent application modules, does not alter authentication or database connection configuration, and closes only its own diagnostic pool on exit. It does not require uploading the new `src/` tree or `.env`.

For diagnostics inside the normal live backend process, set `DB_DIAGNOSTICS=true` and leave `DB_DIAGNOSTICS_ONLY` unset/false. In `server.js`, the API app and HTTP listener still start while diagnostics run. `DB_DIAGNOSTICS_ONLY=true` is a separate maintenance mode that intentionally exits without an HTTP listener; do not use that flag for the live service. The standalone one-shot package above does not require `DB_DIAGNOSTICS_ONLY` and cannot stop the separate deployed listener.

## Evidence still required before release

- Obtain a sanitized production schema inventory from the confirmed database host: runtime tables/columns/indexes/FKs, Lead/mutex engines and mutex row `id=1`, role definition, task/expense/Lead feature objects, and the two Sales-index objects. Preserve genuine missing runtime objects as blockers.
- Establish the actual production SQL execution method and prove it targets the GoDaddy Node application's configured database. Confirm whether routine/trigger metadata is visible, while treating those legacy objects as non-blocking under the confirmed mutex runtime mode.
- Run the duplicate-active-Sales query above and review any results before any proposed index migration. No migration was run here.
- Confirm a restorable backup and exact deployed code/runtime identity, then obtain signed-in acceptance on the existing Vercel + GoDaddy topology after a separately authorized release. No production connection, write, migration, push, or deploy occurred in this audit.

### Files changed for this audit correction

- `backend/src/services/assignmentTiming.js`, `backend/src/services/leadService.js`: corrected rework wording and Lead age source/sort.
- `backend/src/config/dbDiagnostics.js`, `backend/scripts/runDbDiagnostics.js`: schema classifications, legacy-object handling, and read-only standalone diagnostics.
- `backend/test/assignmentTiming.test.js`, `backend/test/leadExecutionWorkflow.test.js`, `backend/test/leadScheduling.test.js`, `backend/test/dbDiagnostics.test.js`: preserve business assertions and cover corrected contracts.
- `docs/reporting-hierarchy-progress.md`: current audit results and production evidence list.

## Grouped expense history implementation (2026-12-10)

- Main Manager Expense Management and Department Manager My Team history now show one row per employee ID with the latest matching expense's date, description, amounts, kilometres, and status. Entries are grouped across the complete authorized monthly response before table pagination. Latest ordering uses `expense_date DESC, id DESC` as the deterministic tie-break.
- Selecting a person opens their full month history inside the same expense area. The URL retains the person ID and selected month; the overview's search, status, person filter, month, sort, page size, and page are snapshotted in the URL and its mounted table state remains intact for Back.
- The person view reuses the existing monthly summary, status/search/sort/pagination table, export action, and simplified expense details dialog. A collapsed compact calendar uses literal expense DATE values, highlights recorded dates, filters the table by the chosen date, and offers Show Full Month. The monthly summary remains month-wide and follows search/status filters while excluding the selected calendar day. Kilometres remain informational.
- The monthly history endpoint now returns calendar dates under the same server-side person/scope authorization and validates selected dates against the selected month. Person detail, calendar data, and exports use existing authorized scope filtering. Overview export remains all matching underlying entries; person export includes visible filters and a selected calendar date. Existing current-version joins, soft-delete exclusion, numeric Excel values, formula-injection protection, and manager-only audited deletion remain in effect. No migration or schema change was needed. Pending Review and personal My Expenses were left on their existing views.
- Verification: backend `npm.cmd test` **140 passed, 0 failed, 6 skipped**; the skips are opt-in local integration suites. The focused `RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js` passed **1/1** on a disposable local schema that was removed afterward. It verifies Main Manager and Department Manager scoped history, distinct authorization, backdated ₹900/₹64 entries (latest ₹64, month total ₹964), date-filtered history and export, and unauthorized cross-team details/exports.
- Client `npm.cmd test`: **17 passed**. TypeScript/production build passed. Targeted ESLint reported **0 errors and 1 React Compiler warning** at the existing TanStack `useReactTable()` integration. The production bundle was built with `VITE_API_BASE_URL` unset and retained `/api`; Vite emitted the existing large-chunk advisory (~1.27 MB minified).
- A browser automation tool was unavailable in this session, so visual/browser navigation checks were not performed. No production database, data, migration, or deployment was touched.

## Frontend table scrolling consistency (2026-12-10)

- Promoted the Leads table's bounded, two-axis native scroll pattern into the shared `TableScroll` wrapper. Every wrapped table now gets a width-constrained `min-width: 0` container, a responsive maximum height of `min(60dvh, 640px)`, native horizontal/vertical scrolling, touch momentum, keyboard focus, and sticky headers. The maximum height leaves short tables content-sized; pagination remains outside existing wrappers.
- Kept Leads-specific cell/row styling on `LeadTableScroll`. Employees, manager/team task and attendance tables, grouped/person/personal expense history, scheduled Leads, and account management inherit the shared behavior. Added the shared wrapper to the Active Managers table and expense event-history table, which previously only had horizontal overflow or none.
- Added a readable minimum width to the account table at tablet widths. Existing mobile card layouts remain in place for account management, scheduled Leads, attendance management, and attendance history. Existing sticky action/history cells, row navigation, filters, sorting, pagination, and action handlers remain attached to their existing tables.
- Drag follow-up: the shared wrapper retained the Leads pointer-pan code, but its interactive-target selector also matched focusable `<tr>` elements, preventing drag on employee and grouped-expense rows. The shared handler now treats the row itself as a drag surface, excludes nested controls, starts only when horizontal overflow exists, applies grab/grabbing cursors, and suppresses the release click with a bounded timeout. A 7px movement threshold separates a click from a drag; Shift-drag remains the text-selection path. Pointer capture plus pointer-up/cancel, lost capture, and window-blur cleanup preserve release behavior.
- Drag follow-up verification: TypeScript **passed**; targeted ESLint **0 errors, 1 existing React Compiler warning**; production build **passed** with the existing large-chunk advisory (~1.28 MB minified). No browser automation was available, so actual dragging, click suppression, controls, sticky positioning, and responsive-width behavior remain manually unverified.
- Verification: frontend TypeScript (`npx.cmd tsc -b --pretty false`) **passed**; targeted ESLint on the shared wrapper, Leads wrapper, expense details/history, manager directory, and account table **0 errors, 1 existing TanStack `useReactTable()` React Compiler warning**; frontend production build (`npm.cmd run build`) **passed** with the existing large JavaScript chunk advisory (~1.27 MB minified). Interactive browser tooling was unavailable, so desktop, narrow-laptop, mobile, scrolling, and row-click behavior were not manually exercised at these widths. No backend, API, permission, dependency, schema, migration, or deployment changes were made.

## Historical feature checkpoints

The remaining sections are chronological implementation notes from earlier checkpoints. Their test counts, prerequisites, and deployment descriptions are historical snapshots; use the release audit at the top of this document for current readiness.

# Department Manager roles and reporting (Feature 1)


## Expense deletion and daily-entry locks (2026-12-09)

Implementation checkpoint before the later migration authorization: expense rules were implemented without applying a migration or modifying existing expense records. The subsequent local migration and verification are recorded at the end of this document.

- Only the exact `manager` role can see and invoke Delete from company expense history and pending review. The route role guard and a transaction-locked database role check both enforce this; the request body cannot grant the role. Delete uses the existing SweetAlert confirmation pattern, identifies the submitter/date/description, and the existing success/error result dialog. Table actions stop propagation.
- Deletion is soft: the new additive migration adds nullable `deleted_by_user_id` and `deleted_at` audit fields. The transaction appends a `deleted` event with unchanged status/version, leaving review and submission history intact. Personal/company/team lists, queues, details, receipt access, counts, and Excel export omit deleted rows. Review and returned-entry resubmission reject deleted rows. Existing pending-review safeguard queries also ignore deleted claims.
- The already-existing unique `(submitted_by_user_id, expense_date)` database key enforces simultaneous create uniqueness and remains occupied by soft-deleted rows. A returned correction must keep the saved date; backend updates do not accept an owner field. Ordinary saved entries, including manager Recorded expenses, have no edit path. The clear duplicate response remains in place. The server's today/future check and the client default use Asia/Kolkata; the existing policy allowing past dates is unchanged.
- Main manager Recorded routing, Department Manager direct-to-main routing, Employee review routing, informational kilometres, and disabled new uploads remain unchanged.

### Changed files in this update

- `backend/migrations/20261209_expense_soft_delete.sql`, `backend/migrations/README.md`: prepared the new additive soft-delete schema and documented one-time application prerequisites. It was pending at this checkpoint; see the later application record below.
- `backend/src/services/expenseService.js`, `backend/src/controllers/expenseController.js`, `backend/src/routes/expenseRoutes.js`: database-enforced main-manager deletion, audit event, date lock, deleted-row filtering, and action guards.
- `backend/src/services/employeeService.js`: exclude deleted claims from reviewer/reporting reassignment safeguards.
- `backend/test/teamExpenses.integration.test.js`: add role/forgery restrictions, simultaneous duplicate create, locked pending/Recorded entries, immutable returned dates and owner, deletion during review, audit/version/status preservation, deleted action denial, queue/list/export filtering, and recreate-after-delete coverage on a disposable schema.
- `client/src/pages/MyExpenses.tsx`, `client/src/components/expenses/ExpenseTable.tsx`, `client/src/services/expenseService.ts`: main-manager-only Delete actions and confirmation/result dialogs; keep returned correction dates locked.

### Verification and prerequisites

- Isolated MySQL expense/team integration (`RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`): **1 passed**. This test created and removed a disposable local schema; it did not apply migrations to the configured working database.
- Full backend suite (`npm.cmd test`): **136 passed, 3 failed, 6 skipped**. Remaining failures are existing unrelated Task/Lead expectations: task rework label (â€œRework requestedâ€ vs â€œReassigned with instructionsâ€), Lead fixture age (2534 vs 0 on this date), and Lead label (â€œPendingâ€ vs â€œUnassignedâ€).
- Frontend TypeScript (`npx.cmd tsc -b`): **passed**. Targeted ESLint: **0 errors**, with one existing React Compiler warning at the TanStack `useReactTable()` integration.
- Production build: **passed** after running outside the restricted sandbox. Vite reported the existing large-chunk advisory (1.25 MB minified main bundle).
- JavaScript syntax checks and `git diff --check`: **passed**.
- Migration prerequisite at this checkpoint: `20261209_team_attendance_expenses.sql` was already installed and must not be rerun. The soft-delete migration was then pending; its later application, backup, and verification are recorded below. The existing owner/date unique key required no additional migration.
- Build and API integration are verified; signed-in browser acceptance remains unavailable in this session. No push or deployment was performed.
**Status:** Step 1 and Step 2 remain implemented. The expense delete/date-lock rules are now implemented; the soft-delete migration is prepared but not applied. Expense integration, frontend TypeScript, targeted lint, and production build pass. The full backend suite has three unrelated Task/Lead failures; signed-in browser acceptance remains manual. Do not deploy.


## Step 2 scope and workflow (authorized 2026-12-08)

**Scope:** Add a direct-report-only My Team view; separate manager-controlled permissions for team attendance, team expense review, and own-team employee creation; restrict team attendance reads, writes, summaries, history, and exports to direct reports; and add private daily expense submission with two-stage review, correction/resubmission, and append-only event/version history. Keep employee and Department Manager personal tasks and Leads unchanged. Kilometres are informational only; expense totals sum only manually entered rupee values. No payment or payroll handling.

**Workflow:** Main managers grant the three capabilities independently. Department Managers can see direct reports solely through reporting links. Employees may create Employees only when granted that permission, with backend checks requiring a Department Manager in their team and preventing elevated roles. Team attendance capability is separate from existing `can_manage_attendance`; it grants only direct-report scope. An employee claim routes to its active, approved reporting Department Manager only when that account has explicit expense-review permission; otherwise it routes directly to main management with a visible explanation. A Department Manager's own claim also goes directly to main management. A reviewer can approve or return with a required reason; returned claims can be corrected and resubmitted as a new version. No actor may approve their own claim; pending submissions are immutable; writes/reviews use transactions and locks. New expense attachments are paused; existing receipt reads remain private and authorized per claim.

**Implementation checkpoint (2026-12-08):** Backend team/expense routes and services, a mobile-friendly entry/review page, My Team/My Attendance pages, manager permission controls, and an additive migration are implemented. The migration is applied to the verified local development database only. See test results and remaining acceptance steps below; do not deploy while the documented regression failures and manual checks remain.

### Step 2 implementation checkpoint (2026-12-08)

- Added `backend/migrations/20261209_team_attendance_expenses.sql` and documented its prerequisites, DDL behavior, verification, and partial-application recovery in `backend/migrations/README.md`. Three independent team capabilities default to false; expense submissions, versions, events, and receipts use new tables only. Applied on 2026-12-08 to verified local `employee_management` only after backup; details are recorded below.
- Added `backend/src/services/teamService.js`, `backend/src/controllers/teamController.js`, `backend/src/route

s/teamRoutes.js`, and mounted `/api/team`. Team membership uses direct reporting links.
- Added `backend/src/services/expenseService.js`, `backend/src/controllers/expenseController.js`, and `backend/src/routes/expenseRoutes.js`. This includes daily validation and duplicate-date protection; two-stage/direct-to-main routing; required return reasons; transaction locks; immutable pending claims; resubmission versions and event history; authorized reads of existing private receipts. New file uploa
ds are disabled at the endpoint and forged attachment tokens are rejected before claim writes.
- Updated auth loading for the three new permission flags. Added main-manager-only permission updates for Department Managers. Permitted Department Managers can create Employee accounts only, with `reports_to_user_id` forced to their own user ID.
- Attendance viewer/marker middleware and every employee history/summary/export route now distinguish old global `can_manage_attendance` from the new direct-report team capability. Personal attendance history has a self route/page. Main-manager and employee-level legacy permission paths remain separate.
- Added client pages/services for My Team, My Attendance, and My Expenses. New expenses show totals from fuel plus other amounts only. Department Managers see permission-gated team actions; main managers control permission flags in the existing employee detail modal.
- `backend/test/teamExpenses.integration.test.js` runs against a disposable loopback test schema only. Latest isolated integration run: **1 passed**, covering role permission separation, own-team creation, direct-report attendance scope, personal history, expense routing/reviews/resubmission, duplicate prevention, totals excluding kilometres, cross-user denial, and private receipt access. No production data was accessed.
- Frontend TypeScript (`npx.cmd tsc -b`) and targeted ESLint on Step 2 UI/services passed after the latest changes with zero lint warnings/errors. Full backend suite: **136 passed, 3 failed, 6 skipped**. The three remaining failures are the same task rework label, Lead fixture age, and Lead status label failures documented in the earlier Step 1 run; the one new outdated employee-creation mock failure was updated to accept and assert the parent relationship, and its test now passes. Production build and browser acceptance remain as described below.

## Decisions and rules

- Stored role is `department_manager`, distinct from the existing company-wide `manager` role. Existing manager and admin behavior remains on its existing exact-role paths.
- Initial hierarchy is one direct parent: Employee â†’ Department Manager; Department Manager â†’ existing main manager. Parent is optional until explicitly assigned. Department Managers cannot report to Department Managers. Department membership remains an independent employee field; no geography fields or guessed assignments were added.
- Main managers control creation, role conversion, reporting assignment/reassignment, attendance permission assignment, and employee deactivation. Department Managers retain employee-level personal capabilities only; they cannot use manager-wide dashboards, employee administration, task-wide visibility, task review authority, or admin account management.
- Existing `can_manage_attendance` values are not changed by conversion. The role itself grants no attendance access; existing explicit permission continues to work.
- Any account with direct reports must have them reassigned before demotion (Department Manager â†’ Employee) or deactivation. A transaction-wide user-row lock serializes hierarchy assignment/deactivation operations.
- Role and reporting changes are appended to `user_role_reporting_events` with actor, database timestamp, and old/new role and parent values.

## Implementation

The existing Add Employee form accepts Employee and Department Manager, and the edit modal can promote/demote/reassign in place. The employee list displays Role and Reports to. Creation/edit remains backed by existing employee rows and the same user ID; no credentials, registration number, task, Lead, attendance, session, or history records are recreated. Reporting choices are active and approved main managers for Department Managers, and active and approved Department Managers for Employees.

Department Managers route to the employee workspace. Exact role checks preserve manager-only endpoints. Personal task routes/queries and assigned task participation accept Department Managers under existing ownership rules. Personal Lead actions accept them through the existing assignment and Sales-department checks; no broad Sales permission or manager review access is added. Profile and attendance access continue through personal/explicit permission rules.

## Changed files

- `backend/migrations/20261208_department_reporting.sql`, `backend/migrations/README.md`: additive hierarchy and audit tables plus manual application/recovery guidance.
- `backend/src/controllers/employeeController.js`, `backend/src/routes/employeeRoutes.js`, `backend/src/services/employeeService.js`: role/reporting validation, controlled create/edit/deactivation, parent options, audit, and locking.
- `backend/src/controllers/adminController.js`, `backend/src/services/adminService.js`: preserve admin account management while preventing deactivation of a main manager who still has reports; pass the authenticated actor for employee creation auditing.
- `backend/src/middleware/taskUserMiddleware.js`, `backend/src/middleware/salesScheduleAccessMiddleware.js`, `backend/src/routes/attendanceRoutes.js`, `backend/src/routes/leadRoutes.js`, `backend/src/routes/profileRoutes.js`, `backend/src/routes/taskRoutes.js`, `backend/src/services/leadPolicy.js`, `backend/src/services/leadService.js`, `backend/src/services/taskService.js`, `backend/src/controllers/exportController.js`: narrowly enable Department Manager personal task/Lead/profile/attendance compatibility while preserving manager-only data and operations.
- `client/src/components/auth/ProtectedRoute.tsx`, `client/src/components/auth/RegisterForm.tsx`, `client/src/components/employees/EmployeeTable.tsx`, `client/src/components/layout/EmployeeSidebar.tsx`, `client/src/components/tasks/CreateTaskModal.tsx`, `client/src/components/tasks/TaskFilters.tsx`, `client/src/components/tasks/TaskWorkspaceModal.tsx`, `client/src/pages/AddEmployee.tsx`, `client/src/pages/Employees.tsx`, `client/src/pages/Settings.tsx`, `client/src/services/employeeService.ts`, `client/src/types/auth.ts`, `client/src/types/employee.ts`, `client/src/types/task.ts`: existing form/list display, employee-workspace route compatibility, and role typing/labels.
- `backend/test/departmentManagerAccess.test.js`, `backend/test/departmentReporting.integration.test.js`, and focused employee, Lead, task tests: personal-access, integrity, and preservation coverage. Existing tests/mocks were extended to reflect valid role eligibility; assertions were retained.
- `backend/migrations/20261209_team_attendance_expenses.sql`, `backend/src/services/teamService.js`, `backend/src/controllers/teamController.js`, `backend/src/routes/teamRoutes.js`, `backend/src/services/expenseService.js`, `backend/src/controllers/expenseController.js`, `backend/src/routes/expenseRoutes.js`, `backend/src/middleware/attendanceRecordAccessMiddleware.js`, and `backend/src/app.js`: direct-report team APIs, team-scoped attendance authorization, transactional expense flow, and route registration.
- Step 2 also updates `backend/src/middleware/authMiddleware.js`, `backend/src/services/authService.js`, employee and attendance controllers/routes/services, `backend/src/controllers/exportController.js`, `backend/test/employeeCreation.test.js`, and `backend/test/teamExpenses.integration.test.js`: independently load/grant team permissions, preserve scoped personal and attendance access, and verify the new paths on an isolated schema. The employee creation mock now recognizes and asserts the direct parent lookup.
- Step 2 client additions/changes: `client/src/pages/MyTeam.tsx`, `MyAttendance.tsx`, `MyExpenses.tsx`, `client/src/services/teamService.ts`, `expenseService.ts`, attendance/employee services and auth/employee types, `client/src/App.tsx`, `client/src/components/auth/ProtectedRoute.tsx`, `client/src/components/layout/EmployeeSidebar.tsx`, `Sidebar.tsx`, `client/src/pages/Employees.tsx`, and `AttendanceManagement.tsx`: scoped team/attendance/expense views and separate manager-controlled permission flags.
- Pre-existing worktree changes in diagnostics, timestamp serialization, task workflow, and their tests were preserved.

## Database preparation and migration

The configured backend target and database identity were verified as loopback `localhost:3306/employee_management`, MySQL host `DESKTOP-RG6D58M`, `@@read_only = 0`. `users.role` is `VARCHAR(50) NOT NULL`; user and employee IDs are INT; `employees.user_id` references `users.id`; email and registration number are unique; and the reporting tables were absent before migration. The running API was reachable on local port 5000. Process command-line/environment inspection was denied by sandbox policy; the running process itself could not be independently inspected for environment overrides. Credentials and employee data were not printed.

`20261208_department_reporting.sql` was tested against a disposable isolated local schema earlier, then applied on 2026-12-08 to the verified local `employee_management` schema after a SQL backup. Both InnoDB tables, all expected columns/indexes, and six foreign keys exist. The existing `users.role` schema already supports `department_manager` (`VARCHAR(50)`), so no role alteration was needed. Production was not accessed.

Before applying, an SQL backup was created at `C:\Users\WIN11~1\AppData\Local\Temp\employee_management_before_20261208_department_reporting.sql` (56,741 bytes; SHA-256 `938b6d85360839d91adce09cf6162d73cd39bafaa3ac71d3df23f946d64e9a32`). The dump contains 20 table definitions plus existing triggers/routine definitions. The migration was applied manually; it inserted no reporting assignments and changed no employee records. The app never applies this migration automatically. For another environment, verify and back up the target before manual application; recovery details are in the migration README.

Step 2 database preflight reconfirmed the configured target as `employee_management` on local MySQL host `DESKTOP-RG6D58M:3306`, `@@read_only = 0`; Step 1 reporting tables existed and all Step 2 objects were absent before application. A verified pre-migration SQL backup is at `C:\Users\WIN11~1\AppData\Local\Temp\employee_management_before_20261209_team_attendance_expenses.sql` (60,298 bytes; SHA-256 `f1032f931118a7de72763053b1a74a0b484d5f7a267f663f10e94f51ffc6683b`). The exact migration `20261209_team_attendance_expenses.sql` was then applied to this local database only. Read-only postflight confirmed all three new `users` permission columns with default `0`, the four expected InnoDB expense tables and their columns, seven employee rows, and zero expense rows. The migration did not modify `can_manage_attendance` or reporting relationships; the read-only hierarchy check found one existing manager â†’ Department Manager link. No assignments or expense data were invented. Production was not accessed. Apply order for another environment: Step 1 reporting migration, then this Step 2 migration, then compatible backend/frontend deployment. The app does not migrate automatically; partial DDL recovery guidance is in `backend/migrations/README.md`.

## Checks run

- Isolated DB integration before local rollout: **1 passed** (`RUN_REPORTING_INTEGRATION=1 node --test test/departmentReporting.integration.test.js`). Covers synthetic login/session, creation/promotion/reassignment persistence, IDs/credentials/registration and task/Lead/attendance record preservation, attendance flag, authorization, invalid/inactive/unapproved parents, self/role checks, reassignment safeguards, manager/admin deactivation, and concurrent operations. Temporary test DB cleanup completed.
- Focused access/employee/Lead/task run: **69 passed, 1 failed**. Failure is the existing `leadScheduling.test.js` assertion expecting label `Pending` while current policy returns `Unassigned`; the failure is on a presentation contract outside the Department Manager role branches and reproduced in the full suite. The two other role-related Lead test groups passed.
- Latest full backend suite: **136 passed, 3 failed, 6 skipped**. Failures: `assignmentTiming.test.js` expected `Rework requested` but got `Reassigned with instructions`; `leadExecutionWorkflow.test.js` expected age 0 but got 2533 in its fixed fixture; `leadScheduling.test.js` expects `Pending` but gets `Unassigned`. The first exercises pre-existing task workflow changes (`taskService.js` and `taskWorkflow.test.js` were already modified before this continuation); the other two execute non-role Lead presentation/date paths, while this feature's Lead changes only alter Department Manager role eligibility/ownership. All three also failed in the earlier full-suite run before Step 2. The Step 2 mock mismatch seen in an initial full-suite run was fixed; targeted employee creation tests then passed 2/2, with the parent relationship assertion retained. No assertions were removed or weakened.
- Frontend TypeScript: **passed** (`npx.cmd tsc -b`) after the latest My Expenses UI change.
- Targeted frontend ESLint across Step 2 pages/services/types: **passed**, zero warnings and errors.
- `git diff --check`: **passed**.
- Production build: **not verified**. `npm.cmd run build` passed its TypeScript phase, then Vite was blocked by sandbox access (`Cannot read directory "../../..": Access is denied`; could not resolve `client/vite.config.ts`). In a normal VS Code terminal, run from `C:\Users\Win 11\Desktop\tasks-system\client`:

  ```powershell
  npm run build
  ```

- The current read-only database counts are **7 employees, 1 existing direct reporting link, and 0 expenses**. Names, IDs, and employee values were not printed. An unauthenticated HTTP `GET http://127.0.0.1:5000/api/employees` returned **401**, as expected. An authenticated GET through the running API remains unverified because no manager session cookie was available; process inspection was sandbox-denied. Browser acceptance remains manual.

## Manual acceptance checklist

1. Confirm the migration-created tables are present in local development, then use the normal local backend/frontend. The working database migration has already been applied.
2. As a main manager, create an Employee and Department Manager with valid parents; reload the list and verify Role and Reports to.
3. Promote a synthetic existing employee, verify the same account/employee IDs, credentials, registration number, tasks, Leads, attendance, and history, then sign in as that user and use the personal dashboard/profile/tasks/assigned Lead actions.
4. Reassign reports; verify persistence after reload. Confirm invalid parent, self/cycle, inactive/unapproved parent, and wrong parent role requests are rejected.
5. Confirm a Department Manager cannot access company dashboards, employee management, task-wide views/review, admin accounts, or Sales scheduling unless their own department and assignment meet existing Sales rules.
6. Confirm explicit attendance permission still works for a Department Manager and a conversion leaves its stored value unchanged.
7. Confirm a reporting manager with direct reports cannot be demoted or deactivated until all reports are reassigned; verify main manager and admin account behavior.
8. As a Department Manager with each permission enabled separately, verify My Team lists only direct reports, team attendance reads/writes/history/exports stay within that team, and employee creation (when granted) creates Employees reporting to that manager only. Verify no company-wide views, expense review, or team attendance appear when the corresponding flag is disabled.
9. Submit one expense per user/date; test employee â†’ Department Manager â†’ main manager, no-Department-Manager direct routing, required return reason, new-version resubmission, own-claim denial, concurrent review denial, private receipt authorization, duplicate-date rejection, and totals that exclude kilometres. Verify each personal task/Lead workflow and explicit attendance permission still works.

## Remaining failures and exact next step

The Step 2 migration and isolated backend coverage are complete, but full backend regression is not green because of the three evidenced failures above. The production bundle is sandbox-blocked, and signed-in browser/API acceptance remains manual. Exact next step: from a normal VS Code terminal, run `npm run build` in `C:\Users\Win 11\Desktop\tasks-system\client`; then sign in locally as a main manager and complete the team/expense acceptance checklist above, including authenticated `GET /api/employees`. Keep the three regression failures visible for triage; do not change assertions merely to get a pass. Do not push or deploy.

## Expenses correction checkpoint (2026-12-08)

### Root cause and affected local submissions

A read-only trace against loopback `employee_management` showed **two** claims in `awaiting_team_review`. Both saved a Department Manager reviewer matching the submitter's direct reporting relationship. That reviewer account is active and approved, but `can_review_team_expenses = 0`. The Step 2 migration intentionally defaults that flag to 0. `routeForSubmitter` previously selected an active/approved Department Manager without checking this flag, while both `reviewQueue` and the Expenses UI correctly required the flag. The result was a saved assignment to a reviewer who could not load the queue or see review actions. The UI also read its permission from login-time local storage and did not refresh it after management changed permissions.

No working-database permission, claim, reviewer, receipt, or status was changed during this work. Both affected claims remain exactly as read. The main manager can explicitly grant access at **Employees â†’ select the assigned Department Manager â†’ Team permissions â†’ Review team expenses**. The new Management Expenses warning links to Employees and identifies which reviewer is missing permission. The Department Manager's My Team â†’ Expense Review tab explains the same grant path. After the manager saves, `/api/auth/me` refreshes the user's saved permission on page load, focus, or visibility return; backend authorization also reads the current database permission on every request. The existing claims then appear without modifying their saved status or reviewer. Granting the flag remains a main-management decision; the app did not enable it.

### Implemented corrections

- New Employee submissions route to a direct Department Manager only when the reporting relationship exists and that manager is active, approved, and has `can_review_team_expenses = 1`. Otherwise the claim is sent to main management with a stored and visible routing reason. Department Manager own claims retain direct-to-main routing. A Department Manager approval changes status only to `awaiting_final_approval`; only a main manager can finally approve.
- Review actions lock and re-read the reviewer's current role, active/approved state, and permission. Main management cannot revoke team-review permission while assigned team-review claims are pending. An employee's reporting parent cannot be reassigned while that employee has a pending claim routed to the current parent. These checks avoid new inaccessible queues.
- Added authenticated `GET /api/auth/me` and client session refresh on expense/team page load, refocus/visibility, and every 30 seconds while these views remain open. Disabled flags remain off unless main management saves them.
- Replaced expense cards with responsive, searchable/sortable/paginated tables for personal history, Department Manager Pending Review and History in My Team, and main-manager Pending Review and company History in Expenses. Added date/status filters and `/api/expenses/export` using the existing Excel architecture. Exports load all matching authorized rows (not the current page), keep amounts/km numeric, format dates and timestamps in IST, protect user-entered formula text, and exclude receipt metadata and paths.
- Reworked Expenses into a compact two-column Add Expense form and selected-content tabs. Draft state survives tab changes. Submission/resubmission/approval/return show the centered result dialog after the server response; OK refreshes tables/counts, and successful submission switches to My History. Errors preserve entered data and duplicate submissions are disabled while saving.
- Removed Hindi and transliterated Hindi from Expenses and My Team review copy. Removed all frontend upload controls and requests. The upload endpoint now returns 410 before reading or persisting the request body; submit/resubmit reject forged receipt tokens before writes. Existing receipt rows, tables, and authorized private download access are preserved.
- No schema prerequisite or migration change is needed. The already-applied `20261209_team_attendance_expenses.sql` remains the only Step 2 schema migration; do not rerun it.

### Changed files for this correction

- Backend routing, permission safety, session refresh, and export: `backend/src/services/expenseService.js`, `backend/src/services/employeeService.js`, `backend/src/controllers/employeeController.js`, `backend/src/controllers/authController.js`, `backend/src/services/authService.js`, `backend/src/routes/authRoutes.js`, `backend/src/controllers/expenseController.js`, `backend/src/controllers/exportController.js`, and `backend/src/routes/expenseRoutes.js`.
- Client Expenses and team review: `client/src/pages/MyExpenses.tsx`, `client/src/pages/MyTeam.tsx`, `client/src/components/expenses/ExpenseTable.tsx`, `client/src/components/expenses/DepartmentExpenseReview.tsx`, `client/src/hooks/useFreshAuthUser.ts`, `client/src/services/expenseService.ts`, `client/src/services/authService.ts`, `client/src/utils/expenseStatus.ts`, and `client/src/pages/Employees.tsx`.
- Tests and migration guidance: `backend/test/teamExpenses.integration.test.js`, `backend/migrations/README.md`, and this progress document. Other pre-existing Tasks, Leads, attendance, and role changes remain in the worktree and were preserved.

### Checks actually run

- Read-only local claim/reviewer trace: **2 awaiting-team claims**, valid direct relationship to an **active, approved Department Manager**, whose explicit expense-review permission is **off**. No personal data was printed. Working records were not changed.
- Isolated MySQL HTTP integration (`RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`): **1 passed**. Covers ineligible reviewer fallback, manager-granted permission and `/auth/me` refresh, team queue visibility, department review then main-manager final approval, return/resubmit/history, self/cross-team/stale/concurrent denial, permission-revoke safeguard, filter/search/export beyond 10 rows, formula-safe spreadsheet text, numeric exports, rejected uploads with no receipt write, and protected reads of an existing receipt.
- Focused employee creation/deactivation regressions: **12 passed**. Full backend suite: **136 passed, 3 failed, 6 skipped**. The same pre-existing failures remain: `assignmentTiming.test.js` expects â€œRework requestedâ€ but gets â€œReassigned with instructionsâ€; `leadExecutionWorkflow.test.js` expects age 0 but gets 2533; `leadScheduling.test.js` expects â€œPendingâ€ but gets â€œUnassignedâ€. The feature-specific employee mock now passes; no assertions were removed or weakened.
- Frontend TypeScript (`npx.cmd tsc -b`): **passed**. Targeted ESLint: **0 errors**, with one React Compiler compatibility warning for the existing TanStack `useReactTable` integration pattern.
- Backend `node --check` on modified JS: **passed**. `git diff --check`: **passed** earlier; rerun once final edits are complete.
- `npm.cmd run build`: TypeScript phase passed, Vite blocked by sandbox access to `../../..` and `client/vite.config.ts`. Build remains unverified. In a normal VS Code terminal run `npm run build` from `C:\Users\Win 11\Desktop\tasks-system\client`.
- Signed-in browser checks were not available in this session; no browser automation tool is configured.

### Remaining manual steps and next action

1. Run the production build in a normal VS Code terminal using the command above.
2. As a main manager, open **Employees â†’ assigned Department Manager â†’ Team permissions** and explicitly enable **Review team expenses** if the two existing claims should continue through that Department Manager. The setting remains off until management saves it. No submission repair is needed when the existing reviewer remains assigned and is explicitly granted access.
3. Sign in as that Department Manager, open **My Team â†’ Expense Review â†’ Pending Review**, view details, and approve or return each existing claim with a reason. After team approval, sign in as a main manager and complete final approval in **Expenses â†’ Pending Review**.
4. Verify employee submission/dialog/history, permission refresh, filters and Excel exports, correction/resubmission, attachment rejection and existing-receipt reads, then rerun the backend suite and record any remaining baseline failures.

The existing claims are pending, not repaired or rewritten. If management does not grant review permission to their saved Department Manager, stop before trying to reroute those submissions; any status/reviewer repair would require a separately approved, targeted audited action. Do not deploy until manual acceptance and the sandbox-blocked production build are completed. No files were deployed and no migration was rerun.

## Main-manager personal expense workflow (2026-12-08)

### Revised business rule

Only the existing exact `manager` role is exempt from approval for the account's own expense submission. The backend locks and reads the authenticated user's role from `users` and uses that database value for routing; request-body role, status, reviewer, or approval flags cannot grant the exemption. Main managers can still review other users' `awaiting_final_approval` claims. Department Managers' own submissions continue to main management, and Employee submissions continue through the existing eligible Department Manager then main-manager path.

Main-manager personal submissions persist with status `recorded`, `review_stage='none'`, and no reviewer. A single `recorded` history event stores the saving actor and database timestamp; no approval event, reviewer, approval timestamp, notification, or review-queue row is created. Details show â€œApproval not required for main manager expenses.â€ The record is neither a draft nor a payment/reimbursement. Existing amount/date validation, duplicate protection, and informational-only kilometres remain unchanged. Recorded rows appear in personal history, authorized company history, filters, counts, details, and exports; pending approval counts/queues exclude them. Review endpoints reject approve/return on Recorded rows.

The existing `daily_expenses.status` column is `VARCHAR(32)`, so `recorded` fits the applied schema. **No migration is required.** Existing permission/schema prerequisites and migration order remain as documented in the Step 2 section; do not rerun migrations.

### Existing pending submissions, read-only audit

The target was verified as loopback `employee_management` on `DESKTOP-RG6D58M`, writable local mode. A read-only query grouped pending claims by the latest `user_role_reporting_events` role at their first `submitted` event. It found:

- **0 confirmed** pending claims submitted while the submitter had the `manager` role.
- **1 Employee** submission and **1 Department Manager** submission, both still on their existing approval chain.
- **1 unclassified** pending submission with no role-audit event at submission time. Current role alone is insufficient evidence, so it was not classified as a manager expense.

No working-database expense, role, reviewer, status, or event was changed. No transition SQL was run. If independent records establish that the unclassified claim was submitted by a main manager, obtain explicit authorization for a targeted transaction that locks the claim, verifies its unchanged pending state, clears any reviewer, sets `recorded`/`none`, and appends an actor-attributed `legacy_recorded` event with before/after status and explanation. Until authorized and verified, it remains pending and is not presented as Recorded.

### Changed files

- `backend/src/services/expenseService.js`: database-authenticated role routing; immediate Recorded persistence/event for main-manager own expenses; Recorded export filter support.
- `backend/src/controllers/exportController.js`: Recorded export label.
- `client/src/pages/MyExpenses.tsx`: main-manager Save Expense button, server-confirmed save dialog, and personal Recorded explanation in details.
- `client/src/utils/expenseStatus.ts` and `client/src/components/expenses/ExpenseTable.tsx`: Recorded labels and filter option.
- `backend/test/teamExpenses.integration.test.js`: isolated role-bypass, Recorded event/actor/status, non-approval, queue, and export coverage while retaining Employee and Department Manager review assertions.
- This progress document records the revised rule, schema finding, existing-record audit, test results, and remaining steps.

### Verification and remaining blockers

- Read-only status-schema and local target inspection: **passed**; no schema migration needed.
- Read-only role-at-submission audit: **0 confirmed manager-pending, 2 correctly classified non-manager pending, 1 unclassified**; no records changed.
- Isolated local MySQL integration (`RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`): **1 passed**. Verifies authenticated main-manager own save despite forged body role/status/approval fields, Recorded actor/event and status, exclusion from queues, rejection of approve/return, Recorded export, and unchanged Employee/Department Manager approval flows.
- Full backend suite (`npm.cmd test`): **135 passed, 4 failed, 6 skipped**. Failures: `assignmentTiming.test.js` label expectation (â€œRework requestedâ€ vs â€œReassigned with instructionsâ€); `leadExecutionWorkflow.test.js` age fixture (2533 vs 0); `leadScheduling.test.js` backend-date expectation (2026-12-08 vs 2026-12-09); `leadScheduling.test.js` Lead filter label expectation (â€œPendingâ€ vs â€œUnassignedâ€). These concern existing task/Lead behavior, not expense code paths.
- Frontend TypeScript (`npx.cmd tsc -b`): **passed**. Targeted ESLint: **0 errors, 1 existing React Compiler warning** for the TanStack `useReactTable()` integration.
- `npm.cmd run build`: TypeScript phase passed; Vite failed because the sandbox denied access to `../../..` and could not resolve `client/vite.config.ts`. Build remains unverified. Run `npm run build` from a normal VS Code terminal in `C:\Users\Win 11\Desktop\tasks-system\client`.
- Signed-in browser acceptance is unavailable in this session; no browser automation tool is configured.

### Next steps

1. Run the production build in a normal VS Code terminal using the command above.
2. Do not convert the one unclassified existing pending claim without verifying its role at submission from reliable historical records and obtaining explicit approval for the audited transition.
3. Manually verify main-manager Save Expense â†’ My History â†’ Recorded details/export, and confirm Employee and Department Manager approvals remain unchanged.
4. Do not push or deploy.



## Local expense soft-delete migration and regression follow-up (2026-12-09)

The history regression was caused by list/export SQL filtering on `daily_expenses.deleted_at` before that column existed. Before migration, MySQL returned `ER_BAD_FIELD_ERROR` 1054 / SQLSTATE `42S22`, `Unknown column 'e.deleted_at' in 'where clause'`; authenticated history handlers returned HTTP 500 with their generic error JSON. This was not an empty-history result.

Applied only `backend/migrations/20261209_expense_soft_delete.sql` to the verified local `employee_management` schema on `DESKTOP-RG6D58M`. The already-applied `20261209_team_attendance_expenses.sql` was not rerun on the working database. No production connection was used.

### Backup and restore check

- Fresh schema-and-data backup: `backups/employee_management_before_expense_soft_delete_20261209T043503Z.sql` (71,178 bytes), SHA-256 `18f757b838347d4874addc59ec56d3788f620b49b588008993bf791a1af7804f`.
- Restored the backup into isolated local schema `expense_backup_verify_14248_1796790903790`. All 26 base-table row counts matched, including all 7 expense rows. The isolated restore schema was dropped after verification; a read-only check found no leftover `expense_backup_verify_*` or `step2_it_*` schemas.
- Preflight found both deletion columns, the deletion index, and the deletion foreign key absent. The migration ran once after backup restore verification. Postflight confirmed both columns, the index, and the foreign key.

### Data and route verification

- The working `daily_expenses` count remains **7**; all **7** rows have `deleted_at IS NULL` and `deleted_by_user_id IS NULL`. There are **0** `deleted` audit events. No existing expense was used for deletion testing.
- Local history handlers returned HTTP **200** after the migration: employee personal history (2 rows), main-manager personal history (4), and manager team history (7). Employee and manager expense exports returned HTTP **200** with XLSX content type. Only aggregate row counts and response metadata were recorded.
- The isolated expense integration test passed **1/1**, including manager-only delete authorization, rejection for Employee and Department Manager roles despite forged body role, and soft deletion of a synthetic pending expense while preserving status/version history. This test used a fresh disposable schema and synthetic data; its setup applied migrations only to that new schema, and cleanup dropped it.
- Frontend source wiring check confirmed the exact `manager` role is required for the history tableâ€™s Delete prop, the button invokes through an explicit click handler, and the request follows the confirmationâ€™s `isConfirmed` check. No effect, row click, render, tab, or filter path invokes delete.

No existing expense was deleted, rewritten, or migrated beyond adding the nullable deletion metadata fields. No push or deployment was performed.

## Expense input validation and history scope correction (2026-12-09)

### Corrections

- The form previously initialized kilometres and both amount inputs to numeric zero and converted each keystroke with `Number(value)`. Blank inputs could therefore be submitted as explicit zero. The form now starts those fields blank, retains text until validation, requires an explicit nonnegative finite value (including zero), and displays field-level required errors and â€œEnter 0 if none.â€ Help. The date and work description are required; a positive other-expense amount also requires an explanation. Failed requests keep the entered values. The server applies the same checks on both submission and returned-claim resubmission; existing IST date rules, daily uniqueness, locked dates, routing, and version behavior remain in place.
- Expenses now has Add Expense, My History, Pending Review (main managers and Department Managers with the existing review permission), and Team History (the same authorized viewers). My History uses the signed-in owner's backend query. Team History and its exports exclude the signed-in owner in SQL; main managers retain company-wide visibility of other users' claims, while Department Managers remain limited to their direct authorized team. Employees remain denied team endpoints and exports.
- Pending and Team History table state remains mounted while changing tabs, so personal and team search/date/status/sort/page state stay independent. Tab badges count records in their tab's status scope before user filters; the table footer and export reflect the currently selected search/date/status filters. The previous History badge counted final-approval pending rows that the History table intentionally hid; the badge now uses the same status scope as the table. A short explanation is shown above the tabs.
- Main managers can delete from both My History and Team History through the existing confirmation and soft-delete endpoint. The backend still requires an active approved main-manager account. Employee and Department Manager tables do not receive the action. Delete refreshes personal/team lists and counts. The Actions column is sticky at the right edge of the existing horizontally scrollable table.

### Data and migration

- No schema change or migration is required. No working records were deleted, rewritten, or migrated during this correction. Existing `20261209_team_attendance_expenses.sql` and `20261209_expense_soft_delete.sql` were not rerun against the working database. The integration test creates its own disposable schema, applies its test schema setup there, and drops it during cleanup.

### Changed files

- `backend/src/services/expenseService.js`: explicit required numeric validation, decimal precision tolerance, team-history owner exclusion, and company-scope export owner exclusion.
- `backend/src/controllers/exportController.js`: identify company-wide-authority exports as other users' Team expenses.
- `backend/test/teamExpenses.integration.test.js`: blank/missing/whitespace/nonnumeric/negative input rejection, explicit-zero save, returned-entry validation, Employee and unauthorized Department Manager team denial, owner-scoped personal/team history, owner-excluded company export, and retained soft-delete/routing checks.
- `client/src/pages/MyExpenses.tsx`, `client/src/services/expenseService.ts`, and `client/src/components/expenses/ExpenseTable.tsx`: blank required inputs and field errors, role-authorized tabs, separate retained table filters, manager delete actions in both history views, and sticky Actions column.

### Checks actually run

- Isolated local MySQL HTTP integration (`RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`): **1 passed**. The disposable-schema test covers invalid direct API values and returned-claim correction, explicit zero values, existing approval paths, team permission enforcement, history scope and export owner exclusion, and soft deletion. It did not modify the working database.
- Frontend TypeScript (`npx.cmd tsc -b --pretty false`): **passed**.
- Targeted ESLint on the Expenses page, table, and service: **0 errors**; one existing React Compiler warning for TanStack `useReactTable()`.
- Frontend production build (`npm.cmd run build`): **passed**. Vite reports the existing large JavaScript chunk warning (about 1.26 MB minified).
- Signed-in browser/UI automation was not available; required UI behavior was checked in source and by TypeScript/lint/build, not by interactive browser tests.

No push or deployment was performed.

## Feature 3: Monthly Expense Summary (2026-12-09)

### Behavior

- Added monthly summaries inside My History and Team History. The current month uses the existing Asia/Kolkata date helper; month filtering uses `expense_date` with inclusive month start and exclusive next-month start.
- Personal history is owner-only. Team history excludes the viewer. Main managers may select other company users; Department Managers may select only their authorized direct team. The service validates scope and person IDs for the history endpoint and Excel export.
- Summary, status breakdown, matching rows, counts, and export use the same month/person/search/status filters and exclude soft-deleted entries. Totals use current expense rows once; fuel plus other is the company total and kilometres remain informational.
- Excel export includes a Monthly Summary worksheet and all matching detail rows. No database schema change or migration was needed.
- Existing filters in nonmonthly expense tables and pending-review queue behavior remain in place. My History and Team History retain separate filter state.

### Changed files for this feature

- `backend/src/services/expenseService.js`
- `backend/src/controllers/expenseController.js`
- `backend/src/routes/expenseRoutes.js`
- `backend/src/controllers/exportController.js`
- `backend/src/services/excelExportService.js`
- `backend/test/teamExpenses.integration.test.js`
- `client/src/pages/MyExpenses.tsx`
- `client/src/services/expenseService.ts`
- `client/src/components/expenses/ExpenseTable.tsx`
- `client/src/components/expenses/MonthlyExpenseSummary.tsx`
- `docs/reporting-hierarchy-progress.md`

### Checks run

- Isolated local integration test `RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`: **passed (1 test)**. It used a newly created disposable local schema and cleaned it up. Assertions covered authorized person selection and denials, known 300 fuel + 75 other = 375 total and 30 informational kilometres, month boundary, export workbook totals/detail rows, returned/resubmitted claim counted once, and soft-deleted entry exclusion.
- Frontend TypeScript `npx.cmd tsc -b --pretty false`: **passed**.
- Targeted ESLint on the Expenses page/table/summary/service: **0 errors, 1 warning**. The warning is the existing TanStack `useReactTable()` API compatibility warning from the React Compiler.
- Frontend production build `npm.cmd run build`: **passed**. Vite reports the existing large JavaScript chunk warning (~1.27 MB minified).
- Backend `node --check` on the expense service, controller, and export controller: **passed**.
- `git diff --check`: **passed** (Git printed line-ending notices for existing working-tree files).
- Interactive browser checks were unavailable in this environment; visual/mobile/keyboard behavior was not exercised in a browser.

### Remaining checks / manual checklist

- Employee: open My History, confirm only personal claims appear; try month/search/status filters and export; confirm no employee selector or Team History access.
- Department Manager: compare My History with Team History, confirm own rows never appear in Team History and only authorized employees can be selected; verify matching totals and export.
- Main Manager: confirm My History is personal, Team History excludes the managerâ€™s own claims, person and All Team Members filters work, and summary totals match the exported summary and detail rows.
- No migration prerequisite remains for this feature. No migration was applied; no push or deployment was performed.

## Expense Details dialog simplification (2026-12-09)

### Behavior and changed files

- Replaced the two duplicated detail dialogs in the employee/main-manager expense page and Department Manager review page with `client/src/components/expenses/ExpenseDetailsDialog.tsx`.
- The collapsed-by-default normal view shows the employee/date, status, work description, kilometres, fuel, other, total, optional other-expense explanation, assigned team reviewer when known, actual approver names on approved claims, and the latest correction instruction on returned claims. Generic routing banners are removed.
- â€œView Historyâ€ now contains a compact Date and Time / Person / Action / Comment table. Routing explanations are not presented as comments. Earlier submitted values and existing attachment download remain available inside this collapsed section. Version and audit records remain stored as before.
- Both detail handlers continue to call `getExpense(row.id)`. They clear the prior record before loading and use request IDs to ignore stale responses after another selection or close. `getExpense` now returns the assigned team reviewerâ€™s name.
- Changed files: `backend/src/services/expenseService.js`, `backend/test/teamExpenses.integration.test.js`, `client/src/services/expenseService.ts`, `client/src/pages/MyExpenses.tsx`, `client/src/components/expenses/DepartmentExpenseReview.tsx`, `client/src/components/expenses/ExpenseDetailsDialog.tsx`, and this document.

### Checks run and remaining checks

- Isolated local integration `RUN_STEP2_INTEGRATION=1 node --test test/teamExpenses.integration.test.js`: **passed (1 test)**. It checked two separate employee expense IDs with different descriptions and amounts, owner names, assigned reviewer name, and actual approver name using a disposable database schema that the test removed.
- Frontend TypeScript `npx.cmd tsc -b --pretty false`: **passed**.
- Targeted ESLint on both detail entry points and the shared dialog: **passed with 0 errors and 0 warnings**.
- Backend syntax check for the expense service and integration test: **passed**.
- Frontend production build `npm.cmd run build`: **passed**. Vite reports the existing large JavaScript chunk warning (~1.26 MB minified).
- Browser interaction was unavailable; rapid switching and mobile appearance remained for manual review at that checkpoint. Timestamp presentation and timezone limitations are recorded in the later navigation update.
- No workflow, approval, permission, deletion, or export logic was changed; no migration, data rewrite, push, or deployment was performed.

## Expense navigation and timestamp display (2026-12-09)

### Behavior and changed files

- `/my-expenses` now exposes only Add Expense and My History for Employees, Department Managers, and main managers. Its history summary, filters, and export continue to use the signed-in user's personal scope.
- Main managers retain company-wide Pending Review and Team History at the separate `/expense-management` route, added to the manager sidebar as Expense Management. Old `/my-expenses?tab=review|pending|team|history` links redirect by role: managers to company management, Department Managers to their authorized My Team expense tab, and Employees to personal history.
- Department Managers use My Team â†’ Team Expenses â†’ Pending Review / Team History. Team History reuses the monthly summary, authorized person selector, status/search filters, table, pagination, count, and Excel export through the existing team-scoped endpoints. It excludes the viewer's own claims. The authorized direct-team member list and review queue retain their existing permission checks. Team expense data loads when the area is first opened; afterward both inner tabs and the area stay mounted while hidden to preserve local filters.
- Replaced the long monthly explanation with â€œTotal includes matching entries. Kilometres are tracked separately.â€ and shortened the total card label to â€œTotal Expense.â€
- The shared business timestamp formatter and lead timestamp formatter no longer append the visible â€œ(timezone unknown)â€ suffix. The unzoned-value branch and exported ambiguity predicates remain; legacy date/time values keep their current displayed clock time. Explicit-offset timestamps continue to format in Asia/Kolkata. This is presentation-only and does not repair ambiguous historical timestamps or change data, database settings, or export timestamp conversion.
- Changed files: `client/src/App.tsx`, `client/src/pages/MyExpenses.tsx`, `client/src/pages/MyTeam.tsx`, `client/src/components/layout/Sidebar.tsx`, `client/src/components/expenses/DepartmentExpenseReview.tsx`, `client/src/components/expenses/MonthlyExpenseSummary.tsx`, `client/src/utils/businessDateTime.ts`, `client/src/utils/leadDates.ts`, new `client/src/utils/expenseNavigation.ts`, new tests `client/test/businessDateTime.test.mjs` and `client/test/expenseNavigation.test.mjs`, and this document.

### Checks run and remaining checks

- Client tests `npm.cmd test`: **14 passed**, covering personal/management legacy route resolution and timestamp rendering for ambiguous legacy time, explicit IST offset, and UTC conversion.
- Frontend TypeScript `npx.cmd tsc -b --pretty false`: **passed**.
- Targeted ESLint on the changed routing, Expenses, and timestamp files: **0 errors, 1 existing TanStack `useReactTable()` React Compiler compatibility warning**.
- Frontend production build `npm.cmd run build`: **passed**. Vite reports the existing large JavaScript chunk warning (~1.26 MB minified).
- Source search found no user-facing `timezone unknown` suffix in `client/src` or `backend/src`. Interactive role-based browser checks were not available; employee, Department Manager, and manager navigation should still be manually clicked through locally.
- No migrations, data changes, connection-setting changes, push, or deployment were performed.

## Sales employee lead intake and duplicate review (2026-12-11)

### Implemented behavior

- Active, approved accounts whose stored role is `employee` and whose employee profile is in the Sales department can create leads. The backend checks the current account and department inside the transaction; Department Managers and non-Sales employees are rejected. Main managers retain create access.
- Every new lead is created Pending and unassigned. The create payload rejects assignee and other unrecognized privileged fields. Main-manager-created leads get intake state `not_required`; Sales-created leads get `pending`. Existing Sales assignment actions remain the only assignment path.
- Main managers have a separate `New Leads to Review` tab and complete-result count, apart from the existing employee-work `Needs review` queue. They may explicitly mark intake reviewed while leaving the lead unassigned, or assign the lead; a successful assignment marks pending intake reviewed in the same transaction. Opening details does not change intake state. Reviewer, time, and an `intake_reviewed` activity are saved.
- Save-time duplicate protection still runs after locking `lead_mobile_mutex`. It compares both entered numbers with both stored numbers using existing normalization, includes existing lifecycle statuses, deduplicates matches by lead ID, and excludes permanently deleted records as before. Sales users receive only the lead reference, customer name, current status, and submitted matched number; managers may open their existing authorized detail page. No phone search endpoint was added.
- The employee workspace has Create Lead and Created by Me alongside current assignments and history. Its owner-scoped API rechecks active, approved Sales eligibility and returns only the creator's submitted fields plus independent intake/assignment/lifecycle statuses. Existing assignment detail permissions are unchanged. The shared create dialog has no assignment selector; employee creation omits manager scheduling options.
- Create retries with the same idempotency key return the persisted lead before duplicate scanning. Manager notifications are sent after commit and notification failures are logged without turning a saved lead into a reported create failure.

### Schema prerequisite and order

- New additive migration: `backend/migrations/20261211_sales_lead_intake_review.sql`. It adds `intake_review_status` (default `not_required`), nullable reviewer and review timestamp, the queue index, and reviewer foreign key. Existing rows remain outside the intake queue.
- The migration was executed and verified only in a generated disposable loopback schema by `backend/test/leadIntakeMigration.integration.test.js`; the test confirmed old rows default to `not_required`, checked columns/index/FK, then dropped only its generated schema. It was not applied to the configured application database or production.
- For a future release, verify and back up the intended target, apply this migration once, verify its three columns, queue index, and reviewer foreign key, then deploy the compatible backend followed by the frontend. Backend code now requires these columns. No push or deployment occurred.

### Changed files

- Backend: `backend/migrations/20261211_sales_lead_intake_review.sql`, `backend/migrations/README.md`, `backend/src/services/leadPolicy.js`, `backend/src/services/leadService.js`, `backend/src/controllers/leadController.js`, `backend/src/controllers/exportController.js`, `backend/src/routes/leadRoutes.js`, `backend/test/leadScheduling.test.js`, `backend/test/leadServiceAuthorization.test.js`, and new `backend/test/leadIntakeMigration.integration.test.js`.
- Frontend: `client/src/pages/Leads.tsx`, `client/src/pages/EmployeeLeads.tsx`, `client/src/pages/LeadDetails.tsx`, `client/src/services/leadService.ts`, and `client/src/types/lead.ts`.

### Verification and remaining acceptance

- Backend full suite: **142 passed, 0 failed, 7 skipped**. Six skips are pre-existing opt-in database tests (`customerMobileGuard.integration.test.js`, `departmentReporting.integration.test.js`, `leadScheduling.integration.test.js`, `leadsDatabase.integration.test.js`, `localSalesApplication.integration.test.js`, `teamExpenses.integration.test.js`); they were not pointed at the configured business database. The seventh is the new migration integration test, which was run separately with its opt-in flag and **passed** against its isolated disposable schema.
- Targeted lead service tests: **39 passed**, including role and Sales eligibility, forged assignee rejection, cross-field normalized duplicate aggregation, safe Sales summaries, idempotent create retry, explicit mark-reviewed, and assignment-triggered review audit.
- Client tests: **17 passed**. Frontend TypeScript and production build passed. The build retains the existing large-chunk advisory (~1.28 MB minified). Targeted ESLint reports **0 errors** and two existing TanStack React Compiler compatibility warnings at `useReactTable()` in Leads and EmployeeLeads.
- Signed-in browser interaction checks were unavailable, so the Create Lead dialog, duplicate dialog, tab navigation, direct API denial cases, and live notification delivery still need hosted/test-account acceptance after the schema prerequisite is deliberately installed. No production database was connected, migrated, or modified.




## Local Sales lead intake recovery (2026-12-11)

### Cause and local schema repair

- The configured local backend database was verified as `employee_management` on `DESKTOP-RG6D58M` with `@@read_only = 0`; no production host was used. The Leads runtime query requires `leads.intake_reviewed_by_user_id` (and its reviewer join), which was missing. A no-row local probe captured MySQL error `ER_BAD_FIELD_ERROR` (1054): `Unknown column 'intake_reviewed_by_user_id' in 'field list'`. The query returned no lead/customer records.
- Before the migration, all three intake columns, `idx_leads_intake_review`, and `fk_leads_intake_reviewer` were absent. The schema was cleanly unapplied, not partially applied. The existing three Leads rows were preserved.
- Fresh full backup: `C:\Users\Win 11\Desktop\tasks-system\backups\employee_management_before_sales_lead_intake_20261211T123529Z.sql` (73,564 bytes; SHA-256 `985997bf03ce76e62404bfc81022b496a49138f6f4055acc8f5a2c558e95a003`). It was restored into a disposable isolated local schema; all 26 base-table row counts and the original Leads snapshot hash matched. The disposable restore schema was dropped after verification.
- Authorized migration `backend/migrations/20261211_sales_lead_intake_review.sql` was applied exactly once to the verified local `employee_management` database only. Postflight confirmed the three expected columns, queue index, reviewer foreign key, and all three prior Leads rows unchanged (pre/post snapshot hash `cbb9a3280955ae7fc65552a1f839133f4f258b70715521366e1c149899f2da0e`). Existing rows have `not_required` intake state. No other migration was run.
- An initial HTTP test clone used a different default collation and produced a clone-only collation error. Inspection showed the configured database uses `utf8mb4_0900_ai_ci`; the corrected clone used that exact collation and the create flow passed. No Sales lead was created in the configured database during verification.

### Verification

- Authenticated HTTP checks ran against a fresh restore of the verified local backup, with the intake migration applied only to the disposable clone, synthetic leads, and temporary hashed sessions. The clone was dropped afterward.
- Passed: existing three Leads loaded through `GET /api/leads`; Sales creation returned Pending/pending and remained unassigned; Created by Me returned the Sales user's new lead; duplicate phone creation returned HTTP 409 with a safe match summary; the manager review queue contained the pending lead; Sales review was denied with HTTP 403; manager review changed only intake state and left the lead Pending/unassigned; manager assignment created one active Sales assignment, changed status to Follow-up, and marked intake reviewed. Original lead records in the clone matched the pre-test snapshot; the post-test manager list counted the three originals and two synthetic leads.
- HTTP/browser verification against the already-running port 5000 process was not available with a signed-in browser session. The isolated authenticated API process exercised the current backend against the restored local data and correct local schema/collation. Genuine customer records were not output.
- Hardened `backend/src/controllers/leadController.js`: unexpected 5xx errors now return `INTERNAL_ERROR` to browsers; the MySQL code/message remain server-side. The response never includes raw SQL text.
- Error-response regression check: an authenticated request against a pre-migration disposable clone returned HTTP 500 with only `INTERNAL_ERROR`; no MySQL code, missing-column name, or SQL detail appeared in the response.
- A later read-only aggregate observed four Leads in the configured local database, one more than the backup snapshot; that extra post-backup row did not match the synthetic verification names. The three backup Leads were compared by ID across all pre-migration columns and their content hash matched exactly. All create/review/assignment HTTP tests ran against disposable clones, not the configured database.
- No production connection, production change, push, or deployment occurred. The prior release note above stating the migration was not applied to the configured app database is superseded by this local-only recovery record; it remains true that no production database was migrated.

## Live task timestamp investigation (2026-12-11, read-only)

### Current-checkout identity and navigation trace

- The manager create flow is `POST /api/tasks` → controller response `{ task }` → client `createTask()` returns the normalized task, including `id`. `CreateTaskModal` currently ignores that return value, runs `onCreated()` to refresh the current list, then closes. It does not navigate to the returned ID. `TaskTable` navigation uses the selected list row's `row.original.id` to open `/tasks/{id}`.
- `TaskDetails` reads the route parameter and requests `GET /api/tasks/{id}`. It associates loaded state with that route ID and ignores late responses after cleanup, so its current code avoids displaying an old in-flight task response after navigation to another ID. It does not check `response.task.id` against the requested ID in the UI; the backend detail query filters by the requested ID.
- Therefore `/tasks/78` means the page requested task 78. Current code does not prove that task 78 is the task just created. The create response ID is not used for navigation. Since 78 appeared in earlier screenshots, opening an older row is a supported hypothesis, but it remains unconfirmed until the POST response ID is compared with the detail URL and response ID. No production task records were inspected.
- The current API client uses `VITE_API_BASE_URL` or defaults to same-origin `/api`. `client/.env` contains `VITE_API_URL`, which current code does not read. Vite local development proxies `/api` to `http://localhost:5000`; `client/vercel.json` rewrites `/api/:path*` to `https://api.solezz.in/api/:path*`. This describes the checkout only. Vercel's built environment and the deployed rewrite/backend release were not accessible for verification.

### Current-checkout timestamp path

- Task creation writes `tasks.created_at_utc` and `tasks.updated_at_utc` with `UTC_TIMESTAMP(3)`. It stores `assigned_date` using `businessDateISO()`; that is a business date, not a timestamp. The create response reads the new row and serializes its UTC companion.
- The initial assignment event is written through `recordTaskEvent()`, which sets `task_events.created_at_utc = UTC_TIMESTAMP(3)`. Other task events use the same writer. The database's original `task_events.created_at` remains a separate timestamp value.
- Task details select both `task_events.created_at` and `created_at_utc`. When the companion is non-NULL, `serializeTaskDateTimes()` replaces `created_at` with a `...Z` ISO value and removes the companion field. The timeline API then returns that serialized value as `timeline[].created_at`. The client does not reinterpret it in the service layer.
- `formatBusinessTimestamp()` converts explicit UTC/offset ISO timestamps through `Date` and formats them in `Asia/Kolkata` once. For a zone-less legacy timestamp, it preserves the literal date/time fields as a wall-clock value; it does not infer UTC, convert it, or show a timezone-unknown label. If the companion is NULL, the current backend serializer retains this legacy path. A displayed 1:35 PM could therefore be an unconverted legacy wall-clock value, but production response data is required to establish that.
- Read-only metadata inspection of the configured local `employee_management` database on `DESKTOP-RG6D58M` found the UTC companions on `tasks`, `task_events`, `task_handoffs`, and `task_submission_rounds`. It also found that the local `tasks` table has no legacy `created_at` column; it has `assigned_date` and `created_at_utc`. This is local schema evidence only. No task rows were read and no migration was run during this investigation. The earlier migration note saying the UTC-companion migration was prepared but not run is stale for the current local schema; schema presence alone does not prove migration provenance.

### Production evidence and current assessment

- Production is not connected or verified. A read-only public request to `https://tasks.solezz.in/tasks/78` was inaccessible through the available web tool. No signed-in browser/DevTools session, Vercel deployment metadata, backend release identifier, or authorized production database connection is available here. No production settings, data, files, or services were changed.
- **Confirmed in the checkout:** the create dialog does not navigate to the returned new ID; the detail page follows its URL ID; current backend writers and serializer use UTC companions; explicit UTC is converted once in the current frontend; legacy zone-less strings retain their clock fields.
- **Not confirmed in production:** whether the create response ID was 78; whether the current frontend/backend bundles are deployed; whether production has the companion columns; whether the affected event's companion is NULL or populated; which exact timestamp string was returned; or which value the screenshot rendered.
- **Leading hypothesis:** the user opened task 78 from the refreshed list even though it was not the newly created task. This becomes confirmed if the create response `task.id` differs from 78. If those IDs match, next distinguish stale deployed code/schema from a NULL companion or serialization/conversion mismatch using the evidence below. Do not change timestamps based on the screenshot alone.

### Minimal read-only evidence request

In browser DevTools, use Network → Fetch/XHR, enable Preserve log before creating another task only if the original response is no longer available, then:

1. Inspect only the `POST /api/tasks` response and note `task.id` (and `task.created_at` if present). Do not copy the request payload or headers.
2. Inspect the details request for the viewed page: its full request URL and the response `task.id`. For a manager this should be `GET /api/tasks/{id}`; employee details use `/api/tasks/my/{id}/details`.
3. From that response, note only the matching `timeline` event's `event_type` and `created_at`; include `task.assigned_date` and `task.created_at` only if present. Do not share task title, description, employee/customer values, cookies, tokens, or a HAR.
4. In Response Headers, record only any existing release/version header (for example `x-release`, `x-app-version`, `x-vercel-id`) and the hashed frontend JS asset filename. If there is no release header, say “none present.” A Vercel deployment ID/commit may be read from its dashboard if already authorized; do not change deployment settings.

After the task ID is verified, and only through a confirmed read-only SQL route to the backend's actual database, first check column presence:

```sql
SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND ((TABLE_NAME = 'tasks' AND COLUMN_NAME IN ('assigned_date', 'created_at', 'created_at_utc'))
    OR (TABLE_NAME = 'task_events' AND COLUMN_NAME IN ('id', 'task_id', 'event_type', 'created_at', 'created_at_utc')))
ORDER BY TABLE_NAME, ORDINAL_POSITION;
```

Only if the metadata confirms them, run these minimal read-only reads with the verified numeric task ID substituted:

```sql
SELECT id, assigned_date, created_at_utc
FROM tasks
WHERE id = <verified_task_id>;

SELECT id, event_type, created_at, created_at_utc
FROM task_events
WHERE task_id = <verified_task_id>
  AND event_type = 'assigned'
ORDER BY id;
```

These queries intentionally omit titles, descriptions, actor names, and customer/employee data. No production SQL path is assumed; cPanel/phpMyAdmin access does not establish that it reaches the Node application's database.

### Fix decision

No timezone code change is made. If the POST ID differs from the detail URL, fix the create flow to use/navigate to its returned ID (or clearly identify the task in the refreshed list). If IDs match and production lacks companion columns, the release is on an incompatible schema/backend pair; establish backup and a separately authorized migration/deployment plan before any change. If the companion exists but is NULL for this post-deployment assignment event, inspect the deployed event writer and release identity. If the API returns the correct `Z` value but the browser display differs, compare the loaded frontend bundle and conversion path. Legacy NULL values remain ambiguous and must not be relabeled as UTC or shifted without original evidence.

## Lead creation and creation-activity timestamp investigation (2026-12-11, read-only)

### Separate timestamp paths in the current checkout

**Lead header / `leads.created_at`:**

- `createLead()` captures a JavaScript `Date`, formats its calendar and clock fields with `Intl.DateTimeFormat(..., { timeZone: 'Asia/Kolkata' })`, and explicitly inserts the resulting zone-less string into `leads.created_at`. This is an intentional Kolkata wall-clock value, not UTC and not an offset-bearing JavaScript ISO string with its suffix removed. `lead_date` is separately written as a date-only Kolkata business date.
- The detail query selects `l.*`; `mapLead()` returns `createdAt: row.created_at` unchanged. There is no Lead timestamp serializer or UTC companion in this path.
- In the frontend, the header passes `lead.createdAt` to `timestampKolkataDate()`. That helper deliberately returns an empty string for a zone-less date/time, and `formatLeadDate()` renders the empty value as “Not recorded.” This explains the header symptom for a zone-less API field even when the database contains a valid timestamp.

**Creation activity / `lead_activities.created_at`:**

- Both the shared `addActivity()` writer and the direct creation-event insert omit `created_at`. The migration defines `lead_activities.created_at` as `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`; MySQL supplies it using the insertion session's time zone. A `DATETIME` stores no zone or offset.
- The detail query selects `a.*`. `presentActivity()` maps `created_at` directly to API `createdAt`; no conversion, alias, or UTC companion is used.
- `formatLeadTimestamp()` detects a zone-less value and displays its literal date/time fields. It does not convert it. Thus an event inserted as `2026-12-11 13:10:...` under a UTC MySQL session is shown as 1:10 PM, not 6:40 PM IST. The exact 5-hour-30-minute difference is consistent with that mechanism. The earlier production diagnostic showing Node UTC / MySQL session offset 0 supports this explanation, but does not prove the session setting at this event's insertion time or prove the production backend version.

### Lead age behavior

- Current backend `leadAgeDays()` parses the calendar prefix of a valid zone-less `created_at` as its date, computes the difference to today's Kolkata date (or completion date), and clamps negative results to zero. For a valid 11 Dec creation date and 11 Dec Kolkata “today,” `0` is a real same-calendar-day result even if the clock interpretation of a separate activity event is wrong.
- If `created_at` is NULL or invalid, the backend returns `ageDays: null`. `formatLeadAge()` then falls back to `leadElapsedAgeDays()`: a zone-less `createdAt` is rejected by `timestampKolkataDate()`, so the fallback start can be `leadDate`. That can also produce `0` when the date-only business field is 11 Dec. Therefore the screenshot's “0 days” alone cannot distinguish the backend creation-date calculation from the frontend fallback.

### Schema and production boundary

- Read-only metadata inspection of the configured local `employee_management` database on `DESKTOP-RG6D58M` found `leads.created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`, `lead_activities.created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`, and `leads.lead_date DATE NOT NULL`. No Lead UTC companion columns were present in the inspected Lead creation/activity schema. These facts describe the local database only.
- The `20261123_manager_leads.sql` definitions match those local types/defaults. No Lead UTC-companion migration exists in this checkout. No production schema or Lead row was queried, and no production state was changed.
- A read-only request to `https://tasks.solezz.in/leads/241` was inaccessible via the available web tool. No authenticated production browser/API or confirmed production SQL route was available. Current source and local metadata must not be treated as proof of the deployed implementation/schema.

### Confirmed versus unverified

- **Confirmed in the checkout:** the header rejects zone-less `createdAt`; the activity writer relies on MySQL's session-local default; the activity API passes the raw timestamp through; the formatter displays zone-less activity clock fields literally; the backend age calculation uses `leads.created_at` when valid and the frontend has a `leadDate` fallback when age is absent.
- **Supported by the screenshot and prior diagnostics, not proven for the affected production row:** activity time was stored as a UTC wall-clock value and then displayed as local wall time. The 5h30 gap matches exactly.
- **Unverified in production:** actual detail-response `createdAt`; actual `created` activity `createdAt`; whether the activity was stored under a UTC session; whether API fields are from the current backend; deployed frontend formatter/release; and whether `ageDays` was numeric or the frontend calculated it from its fallback.

### Minimal evidence needed from production

If authenticated production access becomes available, inspect the detail request for `/api/leads/241` in DevTools Network and copy only:

```text
lead.id
lead.createdAt
activities[] entries where type = "created": { type, createdAt }
```

Do not copy customer/employee values, request or response headers, cookies, tokens, payloads, or the full response. These values will establish whether the API is returning zone-less values or explicit offsets; they still will not establish the original timezone of a historical zone-less value by themselves.

### Smallest fix proposal (not implemented)

- **Activity clock, forward writes:** make both the direct Lead-created event insert and the shared activity writer store a timestamp with an explicit, stable convention instead of relying on the connection's `CURRENT_TIMESTAMP` default. The smallest no-schema option is to pass a Kolkata-formatted wall-clock value, matching the existing `leads.created_at` contract and current zone-less formatter. A stronger instant-based option is a nullable `lead_activities.created_at_utc` companion written with `UTC_TIMESTAMP(3)` and serialized as ISO UTC; that requires an additive migration before deploying the writer/reader. Either option leaves historical timestamps untouched; old rows remain ambiguous without source evidence.
- **Header date:** for a row confirmed to have been written by the current Kolkata-wall-clock Lead writer, display its recorded calendar-date component instead of sending the zone-less value through the timestamp-to-IST converter. Do not apply that interpretation indiscriminately to historical or unknown-version rows. A nullable `leads.created_at_utc` companion is the unambiguous forward option if deployed writers or legacy rows cannot be distinguished; it also requires an additive migration and must leave old companions NULL rather than infer their timezone.
- **Age:** no change is justified from the screenshot. First distinguish a numeric backend `ageDays` based on a valid `createdAt` from the client fallback. The displayed zero is plausible for either path on the same business date.

No code, migration, timestamp, date-only field, Task behavior, production setting, or production record was changed in this investigation.
