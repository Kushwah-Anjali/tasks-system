const crypto = require("node:crypto");
const db = require("../config/db");

const fail = (message, code, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });
const EXPENSE_TIMESTAMP_FIELDS = ["created_at", "updated_at", "submitted_at"];
const serializeExpenseTimestampRows = (rows) => rows.map((row) => {
  const result = { ...row };
  for (const field of EXPENSE_TIMESTAMP_FIELDS) {
    const epochField = `${field}_epoch`;
    if (!Object.hasOwn(result, epochField)) continue;
    const epoch = result[epochField];
    if (epoch === null || epoch === undefined) result[field] = null;
    else if (Number.isFinite(Number(epoch))) result[field] = new Date(Number(epoch) * 1000).toISOString();
    delete result[epochField];
  }
  return result;
});
const requiredNumber = (value) => {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !value.trim() || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return Number.NaN;
  return Number(value.trim());
};
const hasAtMostTwoDecimals = (value) => typeof value !== "string" || (value.trim().split(".")[1]?.length || 0) <= 2;
const amount = (value, field) => {
  const n = requiredNumber(value);
  if (!Number.isFinite(n) || n < 0 || !hasAtMostTwoDecimals(value) || Math.abs(Math.round(n * 100) - n * 100) > 1e-8 || n > 999999999.99) throw fail(`${field} must be a nonnegative amount with at most two decimal places.`, "EXPENSE_INVALID");
  return n.toFixed(2);
};
const kilometres = (value) => {
  const n = requiredNumber(value);
  if (!Number.isFinite(n) || n < 0 || !hasAtMostTwoDecimals(value) || Math.abs(Math.round(n * 100) - n * 100) > 1e-8 || n > 9999999.99) throw fail("Kilometres must be a nonnegative number with at most two decimal places.", "EXPENSE_INVALID");
  return n.toFixed(2);
};
const validateInput = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail("Enter all required expense details.", "EXPENSE_INVALID");
  const date = typeof input.expenseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.expenseDate) ? new Date(`${input.expenseDate}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== input.expenseDate) throw fail("Enter a valid expense date.", "EXPENSE_INVALID");
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const today = `${parts.find(p=>p.type==='year').value}-${parts.find(p=>p.type==='month').value}-${parts.find(p=>p.type==='day').value}`;
  if (input.expenseDate > today) throw fail("Expense date cannot be in the future.", "EXPENSE_INVALID");
  if (typeof input.workDescription !== "string" || !input.workDescription.trim() || input.workDescription.trim().length > 500) throw fail("Enter a short site, customer, or work description.", "EXPENSE_INVALID");
  if (input.otherExplanation != null && (typeof input.otherExplanation !== "string" || input.otherExplanation.trim().length > 500)) throw fail("Other expense explanation is too long.", "EXPENSE_INVALID");
  const otherAmount = amount(input.otherAmount, "Other expense");
  if (Number(otherAmount) > 0 && !input.otherExplanation?.trim()) throw fail("Explain the other expense.", "EXPENSE_INVALID");
  return { expenseDate: input.expenseDate, workDescription: input.workDescription.trim(), kilometres: kilometres(input.kilometres), fuelAmount: amount(input.fuelAmount, "Fuel expense"), otherAmount, otherExplanation: input.otherExplanation?.trim() || null };
};

const routeForSubmitter = async (connection, userId, role) => {
  if (role === "manager") return { status: "recorded", stage: "none", reviewer: null, reason: "Approval not required for main manager expenses." };
  const [mainReviewers] = await connection.query("SELECT id FROM users WHERE role='manager' AND status='approved' AND is_active=1 AND id<>? LIMIT 1 FOR UPDATE", [userId]);
  if (!mainReviewers.length) throw fail("No other active main manager is available for final review. Your entry was not submitted.", "MAIN_REVIEWER_UNAVAILABLE", 409);
  if (role === "department_manager") return { status: "awaiting_final_approval", stage: "final", reviewer: null, reason: "Department Manager submissions go directly to main management." };
  const [rows] = await connection.query(`SELECT p.id FROM user_reporting_relationships r INNER JOIN users p ON p.id=r.reports_to_user_id
    WHERE r.user_id=? AND p.role='department_manager' AND p.status='approved' AND p.is_active=1 AND p.can_review_team_expenses=1 LIMIT 1 FOR UPDATE`, [userId]);
  if (rows[0]) return { status: "awaiting_team_review", stage: "team", reviewer: rows[0].id, reason: null };
  return { status: "awaiting_final_approval", stage: "final", reviewer: null, reason: "No active eligible Department Manager reviewer is assigned; sent directly to main management." };
};

const insertVersion = async (connection, expenseId, version, actorId, data) => {
  await connection.query(`INSERT INTO daily_expense_versions (expense_id,version_number,actor_user_id,expense_date,work_description,kilometres,fuel_amount,other_amount,other_explanation)
    VALUES (?,?,?,?,?,?,?,?,?)`, [expenseId, version, actorId, data.expenseDate, data.workDescription, data.kilometres, data.fuelAmount, data.otherAmount, data.otherExplanation]);
};
const insertEvent = async (connection, expenseId, actorId, action, fromStatus, toStatus, version, reason = null) => {
  await connection.query("INSERT INTO daily_expense_events (expense_id,actor_user_id,action,from_status,to_status,version_number,reason) VALUES (?,?,?,?,?,?,?)", [expenseId, actorId, action, fromStatus, toStatus, version, reason]);
};
const consumeReceipt = async (connection, token, actorId, expenseId, version) => {
  if (!token) return;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw fail("Receipt upload is invalid or expired.", "RECEIPT_INVALID");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const [rows] = await connection.query("SELECT id FROM daily_expense_receipts WHERE upload_token_hash=? AND uploaded_by_user_id=? AND expense_id IS NULL AND expires_at>NOW() LIMIT 1 FOR UPDATE", [hash, actorId]);
  if (!rows[0]) throw fail("Receipt upload is invalid or expired.", "RECEIPT_INVALID");
  await connection.query("UPDATE daily_expense_receipts SET expense_id=?,version_number=?,upload_token_hash=NULL,expires_at=NULL WHERE id=?", [expenseId, version, rows[0].id]);
};

const submitExpense = async (userId, role, rawInput, receiptToken = null) => {
  if (receiptToken != null) throw fail("New expense attachments are paused. Submit the expense without a file.", "RECEIPTS_PAUSED", 410);
  const data = validateInput(rawInput);
  if (!['employee','department_manager','manager'].includes(role)) throw fail("Only Employees, Department Managers, and main managers can submit expenses.", "EXPENSE_FORBIDDEN", 403);
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query("SELECT id,role,status,is_active FROM users WHERE id=? LIMIT 1 FOR UPDATE", [userId]);
    if (!users[0] || users[0].role !== role || users[0].status !== 'approved' || Number(users[0].is_active) !== 1) throw fail("Active account required.", "EXPENSE_FORBIDDEN", 403);
    // Use the locked database role as the authority for approval exemption.
    const authenticatedRole = users[0].role;
    if (!['employee','department_manager','manager'].includes(authenticatedRole)) throw fail("Only Employees, Department Managers, and main managers can submit expenses.", "EXPENSE_FORBIDDEN", 403);
    const routing = await routeForSubmitter(connection, userId, authenticatedRole);
    const [result] = await connection.query(`INSERT INTO daily_expenses
      (submitted_by_user_id,expense_date,work_description,kilometres,fuel_amount,other_amount,other_explanation,status,review_stage,team_reviewer_user_id,routing_reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [userId,data.expenseDate,data.workDescription,data.kilometres,data.fuelAmount,data.otherAmount,data.otherExplanation,routing.status,routing.stage,routing.reviewer,routing.reason]);
    const expenseId = result.insertId;
    await insertVersion(connection, expenseId, 1, userId, data);
    await insertEvent(connection, expenseId, userId, routing.status === "recorded" ? "recorded" : "submitted", null, routing.status, 1, routing.reason);
    await consumeReceipt(connection, receiptToken, userId, expenseId, 1);
    await connection.commit();
    return { id: expenseId, status: routing.status, routingReason: routing.reason, version: 1 };
  } catch (error) { await connection.rollback(); if (error.code === 'ER_DUP_ENTRY') throw fail("An expense entry already exists for this date.", "EXPENSE_DUPLICATE", 409); throw error; }
  finally { connection.release(); }
};

const rowsForUser = async (userId) => {
  const [rows] = await db.promise().query(`SELECT e.id,e.expense_date,e.work_description,e.kilometres,e.fuel_amount,e.other_amount,e.other_explanation,
    e.status,e.review_stage,e.current_version,e.routing_reason,e.created_at,UNIX_TIMESTAMP(e.created_at) AS created_at_epoch,
    (SELECT v.submitted_at FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at,
    (SELECT UNIX_TIMESTAMP(v.submitted_at) FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at_epoch,
    (e.fuel_amount+e.other_amount) AS total_amount,
    (SELECT r.id FROM daily_expense_receipts r WHERE r.expense_id=e.id AND r.version_number=e.current_version LIMIT 1) AS receipt_id
    FROM daily_expenses e WHERE e.submitted_by_user_id=? AND e.deleted_at IS NULL ORDER BY e.expense_date DESC,e.id DESC`, [userId]);
  return serializeExpenseTimestampRows(rows);
};

const reviewQueue = async (user) => {
  let where; let params;
  if (user.role === "manager") { where = "e.status='awaiting_final_approval' AND e.submitted_by_user_id<>?"; params = [user.id]; }
  else if (user.role === "department_manager" && user.can_review_team_expenses) { where = "e.status='awaiting_team_review' AND e.team_reviewer_user_id=? AND r.reports_to_user_id=e.team_reviewer_user_id"; params = [user.id]; }
  else throw fail("Team expense review permission is required.", "EXPENSE_FORBIDDEN", 403);
  const [rows] = await db.promise().query(`SELECT e.id,e.submitted_by_user_id,u.full_name AS submitter_name,e.expense_date,e.work_description,e.kilometres,e.fuel_amount,e.other_amount,e.other_explanation,
    e.status,e.review_stage,e.current_version,e.routing_reason,e.created_at,UNIX_TIMESTAMP(e.created_at) AS created_at_epoch,(SELECT v.submitted_at FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at,(SELECT UNIX_TIMESTAMP(v.submitted_at) FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at_epoch,(e.fuel_amount+e.other_amount) AS total_amount,
    (SELECT x.id FROM daily_expense_receipts x WHERE x.expense_id=e.id AND x.version_number=e.current_version LIMIT 1) AS receipt_id
    FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id
    LEFT JOIN user_reporting_relationships r ON r.user_id=e.submitted_by_user_id
    WHERE e.deleted_at IS NULL AND ${where} ORDER BY e.created_at,e.id`, params);
  return serializeExpenseTimestampRows(rows);
};

const teamExpenses = async (user) => {
  let where;let params;
  if(user.role==="manager"){where="e.submitted_by_user_id<>?";params=[user.id]}
  else if(user.role==="department_manager"&&user.can_review_team_expenses){where="r.reports_to_user_id=? AND e.submitted_by_user_id<>?";params=[user.id,user.id]}
  else throw fail("Team expense review permission is required.","EXPENSE_FORBIDDEN",403);
  const [rows]=await db.promise().query(`SELECT e.id,e.submitted_by_user_id,u.full_name AS submitter_name,e.expense_date,e.work_description,e.kilometres,e.fuel_amount,e.other_amount,e.other_explanation,e.status,e.review_stage,e.current_version,e.routing_reason,e.created_at,UNIX_TIMESTAMP(e.created_at) AS created_at_epoch,(SELECT v.submitted_at FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at,(SELECT UNIX_TIMESTAMP(v.submitted_at) FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at_epoch,(e.fuel_amount+e.other_amount) AS total_amount,(SELECT x.id FROM daily_expense_receipts x WHERE x.expense_id=e.id AND x.version_number=e.current_version LIMIT 1) AS receipt_id,reviewer.full_name AS team_reviewer_name,reviewer.can_review_team_expenses AS team_reviewer_can_review FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id LEFT JOIN user_reporting_relationships r ON r.user_id=e.submitted_by_user_id LEFT JOIN users reviewer ON reviewer.id=e.team_reviewer_user_id WHERE e.deleted_at IS NULL AND ${where} ORDER BY e.expense_date DESC,e.id DESC`,params);return serializeExpenseTimestampRows(rows);
};

const EXPENSE_STATUSES = ["approved", "recorded", "awaiting_team_review", "awaiting_final_approval", "returned"];
const nextMonthStart = (month) => {
  const [year, monthNumber] = month.split("-").map(Number);
  return monthNumber === 12 ? `${String(year + 1).padStart(4, "0")}-01-01` : `${String(year).padStart(4, "0")}-${String(monthNumber + 1).padStart(2, "0")}-01`;
};
const validMonth = (month) => typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number(month.slice(0, 4)) >= 1000 && Number(month.slice(0, 4)) <= 9998;
const validDate = (value) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);

const getExpenseTeamMembers = async (user) => {
  if (user.role === "manager") {
    const [rows] = await db.promise().query("SELECT id AS user_id,full_name FROM users WHERE id<>? AND role IN ('manager','department_manager','employee') ORDER BY full_name,id", [user.id]);
    return rows;
  }
  if (user.role === "department_manager" && user.can_review_team_expenses) {
    const [rows] = await db.promise().query("SELECT u.id AS user_id,u.full_name FROM users u INNER JOIN user_reporting_relationships r ON r.user_id=u.id WHERE r.reports_to_user_id=? AND u.id<>? AND u.role='employee' ORDER BY u.full_name,u.id", [user.id,user.id]);
    return rows;
  }
  throw fail("Team expense review permission is required.", "EXPENSE_FORBIDDEN", 403);
};

const buildExpenseHistoryFilter = async (user, filters) => {
  const scopes = { employee: ["mine"], department_manager: ["mine", "team"], manager: ["mine", "company"] };
  const scope = filters.scope || "mine";
  if (!scopes[user.role]?.includes(scope)) throw fail("You cannot view expenses for this scope.", "EXPENSE_FORBIDDEN", 403);
  if (scope === "team" && (!user.can_review_team_expenses || user.role !== "department_manager")) throw fail("Team expense review permission is required.", "EXPENSE_FORBIDDEN", 403);
  if (scope === "company" && user.role !== "manager") throw fail("You cannot view company expenses.", "EXPENSE_FORBIDDEN", 403);

  const month = filters.month || "";
  if (month && !validMonth(month)) throw fail("Choose a valid expense month.", "EXPENSE_INVALID");
  const dateFrom = filters.dateFrom || "";
  const dateTo = filters.dateTo || "";
  if (month && (dateFrom || dateTo)) throw fail("Use either a selected month or a custom date range, not both.", "EXPENSE_INVALID");
  if (!validDate(dateFrom) || !validDate(dateTo) || (dateFrom && dateTo && dateFrom > dateTo)) throw fail("Enter a valid expense date range.", "EXPENSE_INVALID");

  const status = filters.status || "";
  if (status && !EXPENSE_STATUSES.includes(status)) throw fail("Invalid expense status.", "EXPENSE_INVALID");
  const expenseDate = filters.expenseDate || "";
  if (expenseDate && (!month || !validDate(expenseDate) || expenseDate.slice(0, 7) !== month)) throw fail("Choose a calendar date from the selected month.", "EXPENSE_INVALID");
  const search = filters.search || "";
  if (typeof search !== "string" || search.length > 120) throw fail("Search text is too long.", "EXPENSE_INVALID");

  let personId = null;
  if (filters.personId !== undefined && filters.personId !== null && filters.personId !== "") {
    personId = Number(filters.personId);
    if (!Number.isSafeInteger(personId) || personId <= 0 || scope === "mine") throw fail("Choose a valid authorized team member.", "EXPENSE_INVALID");
    let authorized;
    if (scope === "company") {
      [authorized] = await db.promise().query("SELECT id,full_name FROM users WHERE id=? AND id<>? AND role IN ('manager','department_manager','employee') LIMIT 1", [personId,user.id]);
    } else {
      [authorized] = await db.promise().query("SELECT u.id,u.full_name FROM users u INNER JOIN user_reporting_relationships r ON r.user_id=u.id WHERE u.id=? AND r.reports_to_user_id=? AND u.id<>? AND u.role='employee' LIMIT 1", [personId,user.id,user.id]);
    }
    if (!authorized.length) throw fail("You cannot view expenses for that person.", "EXPENSE_FORBIDDEN", 403);
    filters = { ...filters, personName: authorized[0].full_name };
  }

  const tab = filters.tab || "all";
  if (!["pending", "history", "all"].includes(tab)) throw fail("Invalid expense tab.", "EXPENSE_INVALID");
  const where = ["e.deleted_at IS NULL"];
  const params = [];
  if (scope === "mine") { where.push("e.submitted_by_user_id=?"); params.push(user.id); }
  else if (scope === "team") { where.push("EXISTS (SELECT 1 FROM user_reporting_relationships scope_r WHERE scope_r.user_id=e.submitted_by_user_id AND scope_r.reports_to_user_id=?)", "e.submitted_by_user_id<>?"); params.push(user.id,user.id); }
  else if (scope === "company") { where.push("e.submitted_by_user_id<>?"); params.push(user.id); }
  if (personId !== null) { where.push("e.submitted_by_user_id=?"); params.push(personId); }
  if (tab === "pending") {
    if (scope === "team") { where.push("e.status='awaiting_team_review' AND e.team_reviewer_user_id=?"); params.push(user.id); }
    else if (scope === "company") where.push("e.status='awaiting_final_approval'");
    else where.push("e.status IN ('awaiting_team_review','awaiting_final_approval')");
  }
  if (tab === "history") {
    if (scope === "team") where.push("e.status<>'awaiting_team_review'");
    else if (scope === "company") where.push("e.status<>'awaiting_final_approval'");
  }
  if (status) { where.push("e.status=?"); params.push(status); }
  if (month) { where.push("e.expense_date>=?", "e.expense_date<?"); params.push(`${month}-01`,nextMonthStart(month)); }
  else {
    if (dateFrom) { where.push("e.expense_date>=?"); params.push(dateFrom); }
    if (dateTo) { where.push("e.expense_date<=?"); params.push(dateTo); }
  }
  if (expenseDate) { where.push("e.expense_date=?"); params.push(expenseDate); }
  if (search) {
    const escaped = search.replace(/[!%_]/g, (character) => `!${character}`);
    where.push("(LOWER(u.full_name) LIKE LOWER(?) ESCAPE '!' OR LOWER(e.work_description) LIKE LOWER(?) ESCAPE '!' OR LOWER(e.status) LIKE LOWER(?) ESCAPE '!')");
    params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }
  return { scope, tab, month, personId, personName: filters.personName || "", status, search, expenseDate, where, params };
};

const monthlyExpenseHistory = async (user, filters) => {
  const visibleQuery = await buildExpenseHistoryFilter(user, filters);
  const query = visibleQuery.expenseDate ? await buildExpenseHistoryFilter(user, { ...filters, expenseDate: "" }) : visibleQuery;
  if (!query.month) throw fail("Choose a month for the expense summary.", "EXPENSE_INVALID");
  const [rows] = await db.promise().query(`SELECT e.id,e.submitted_by_user_id,u.full_name AS submitter_name,e.expense_date,e.work_description,e.kilometres,e.fuel_amount,e.other_amount,e.other_explanation,e.status,e.review_stage,e.current_version,e.routing_reason,e.created_at,UNIX_TIMESTAMP(e.created_at) AS created_at_epoch,(SELECT v.submitted_at FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at,(SELECT UNIX_TIMESTAMP(v.submitted_at) FROM daily_expense_versions v WHERE v.expense_id=e.id AND v.version_number=e.current_version LIMIT 1) AS submitted_at_epoch,(e.fuel_amount+e.other_amount) AS total_amount,(SELECT x.id FROM daily_expense_receipts x WHERE x.expense_id=e.id AND x.version_number=e.current_version LIMIT 1) AS receipt_id FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id WHERE ${query.where.join(" AND ")} ORDER BY e.expense_date DESC,e.id DESC`, query.params);
  const calendarQuery = await buildExpenseHistoryFilter(user, { ...filters, search: "", status: "", expenseDate: "" });
  const [calendarRows] = await db.promise().query(`SELECT DISTINCT DATE_FORMAT(e.expense_date,'%Y-%m-%d') AS expense_date FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id WHERE ${calendarQuery.where.join(" AND ")} ORDER BY expense_date`, calendarQuery.params);
  const visibleRows = filters.expenseDate ? rows.filter((row) => String(row.expense_date).slice(0, 10) === filters.expenseDate) : rows;
  const summary = { recordCount: rows.length, fuelCents: 0, otherCents: 0, kilometreHundredths: 0, statusCounts: Object.fromEntries(EXPENSE_STATUSES.map((status) => [status, 0])) };
  for (const row of rows) {
    summary.fuelCents += Math.round(Number(row.fuel_amount || 0) * 100);
    summary.otherCents += Math.round(Number(row.other_amount || 0) * 100);
    summary.kilometreHundredths += Math.round(Number(row.kilometres || 0) * 100);
    if (Object.hasOwn(summary.statusCounts, row.status)) summary.statusCounts[row.status] += 1;
  }
  return { expenses: serializeExpenseTimestampRows(visibleRows), calendarDates: calendarRows.map((row) => String(row.expense_date).slice(0, 10)), summary: { month: query.month, personId: query.personId, personName: query.personName, recordCount: summary.recordCount, fuelAmount: summary.fuelCents / 100, otherAmount: summary.otherCents / 100, totalCompanyExpense: (summary.fuelCents + summary.otherCents) / 100, kilometres: summary.kilometreHundredths / 100, statusCounts: summary.statusCounts } };
};

const reviewerPermissionAlerts = async (user) => {
  if (user.role !== "manager") throw fail("Only main managers can view reviewer permission alerts.", "EXPENSE_FORBIDDEN", 403);
  const [rows] = await db.promise().query("SELECT e.id,e.submitted_by_user_id,u.full_name AS submitter_name,e.expense_date,e.work_description,e.status,e.team_reviewer_user_id,reviewer.full_name AS team_reviewer_name,reviewer.can_review_team_expenses AS team_reviewer_can_review FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id LEFT JOIN users reviewer ON reviewer.id=e.team_reviewer_user_id WHERE e.deleted_at IS NULL AND e.status='awaiting_team_review' AND COALESCE(reviewer.can_review_team_expenses,0)<>1 ORDER BY e.expense_date DESC,e.id DESC");
  return rows;
};

const listForExport = async (user, filters) => {
  const query = await buildExpenseHistoryFilter(user, filters);
  const sortColumns = { date: "e.expense_date", employee: "u.full_name", description: "e.work_description", status: "e.status", submittedAt: "v.submitted_at", kilometres: "e.kilometres", fuel: "e.fuel_amount", other: "e.other_amount", total: "(e.fuel_amount+e.other_amount)" };
  const sortBy = filters.sortBy || "date";
  const sortDirection = filters.sortDirection || "desc";
  if (!sortColumns[sortBy] || !["asc", "desc"].includes(sortDirection)) throw fail("Unsupported expense sort option.", "EXPENSE_INVALID");
  const [rows] = await db.promise().query(`SELECT e.id,e.submitted_by_user_id,e.expense_date,u.full_name AS submitter_name,e.work_description,e.kilometres,e.fuel_amount,e.other_amount,(e.fuel_amount+e.other_amount) AS total_amount,e.status,UNIX_TIMESTAMP(v.submitted_at) AS submitted_at_epoch FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id INNER JOIN daily_expense_versions v ON v.expense_id=e.id AND v.version_number=e.current_version WHERE ${query.where.join(" AND ")} ORDER BY ${sortColumns[sortBy]} ${sortDirection.toUpperCase()},e.id DESC`, query.params);
  return rows;
};

const authorizeExpense = async (connection, expense, user) => {
  if (user.role === "manager") return;
  if (Number(expense.submitted_by_user_id) === Number(user.id)) return;
  if (user.role === "department_manager" && user.can_review_team_expenses) {
    const [rows] = await connection.query("SELECT 1 FROM user_reporting_relationships WHERE user_id=? AND reports_to_user_id=? LIMIT 1", [expense.submitted_by_user_id,user.id]);
    if (rows.length) return;
  }
  throw fail("Expense not found.", "EXPENSE_FORBIDDEN", 404);
};

const getExpense = async (id, user) => {
  const [rows] = await db.promise().query("SELECT e.*,UNIX_TIMESTAMP(e.created_at) AS created_at_epoch,UNIX_TIMESTAMP(e.updated_at) AS updated_at_epoch,u.full_name AS submitter_name,reviewer.full_name AS team_reviewer_name,(e.fuel_amount+e.other_amount) AS total_amount FROM daily_expenses e INNER JOIN users u ON u.id=e.submitted_by_user_id LEFT JOIN users reviewer ON reviewer.id=e.team_reviewer_user_id WHERE e.id=? AND e.deleted_at IS NULL LIMIT 1", [id]);
  if (!rows[0]) throw fail("Expense not found.", "EXPENSE_NOT_FOUND", 404);
  const connection = await db.promise().getConnection();
  try { await authorizeExpense(connection, rows[0], user); const [versions] = await connection.query("SELECT version_number,actor_user_id,expense_date,work_description,kilometres,fuel_amount,other_amount,other_explanation,submitted_at,UNIX_TIMESTAMP(submitted_at) AS submitted_at_epoch FROM daily_expense_versions WHERE expense_id=? ORDER BY version_number", [id]); const [events] = await connection.query("SELECT ev.id,ev.actor_user_id,u.full_name AS actor_name,ev.action,ev.from_status,ev.to_status,ev.version_number,ev.reason,ev.created_at,UNIX_TIMESTAMP(ev.created_at) AS created_at_epoch FROM daily_expense_events ev INNER JOIN users u ON u.id=ev.actor_user_id WHERE ev.expense_id=? ORDER BY ev.created_at,ev.id", [id]); const [receipt] = await connection.query("SELECT id,version_number,original_name,mime_type,byte_length FROM daily_expense_receipts WHERE expense_id=? AND version_number=? LIMIT 1", [id,rows[0].current_version]); return { ...serializeExpenseTimestampRows([rows[0]])[0], versions: serializeExpenseTimestampRows(versions), events: serializeExpenseTimestampRows(events), receipt: receipt[0] || null }; } finally { connection.release(); }
};

const resubmitExpense = async (id, user, rawInput, receiptToken = null) => {
  if (receiptToken != null) throw fail("New expense attachments are paused. Resubmit without a file.", "RECEIPTS_PAUSED", 410);
  const data = validateInput(rawInput); const connection = await db.promise().getConnection();
  try { await connection.beginTransaction(); const [rows] = await connection.query("SELECT * FROM daily_expenses WHERE id=? LIMIT 1 FOR UPDATE", [id]); const expense=rows[0]; if(!expense||expense.deleted_at||Number(expense.submitted_by_user_id)!==Number(user.id)) throw fail("Expense not found.","EXPENSE_NOT_FOUND",404); if(expense.status!=="returned") throw fail("Only returned expenses can be corrected and resubmitted.","EXPENSE_INVALID_STATE",409);
    if (data.expenseDate !== String(expense.expense_date).slice(0, 10)) throw fail("The expense date is locked after the entry is saved.", "EXPENSE_DATE_LOCKED", 409);
    const version=Number(expense.current_version)+1; let routing;
    if(expense.review_stage==="team" && user.role==="employee") routing=await routeForSubmitter(connection,user.id,user.role);
    else routing={status:"awaiting_final_approval",stage:"final",reviewer:null,reason:user.role==="department_manager"?"Department Manager submissions go directly to main management.":null};
    await connection.query(`UPDATE daily_expenses SET current_version=?,work_description=?,kilometres=?,fuel_amount=?,other_amount=?,other_explanation=?,status=?,review_stage=?,team_reviewer_user_id=?,routing_reason=? WHERE id=?`,[version,data.workDescription,data.kilometres,data.fuelAmount,data.otherAmount,data.otherExplanation,routing.status,routing.stage,routing.reviewer,routing.reason,id]);
    await insertVersion(connection,id,version,user.id,data); await insertEvent(connection,id,user.id,"resubmitted","returned",routing.status,version,routing.reason); await consumeReceipt(connection,receiptToken,user.id,id,version); await connection.commit(); return {id,status:routing.status,version,routingReason:routing.reason};
  } catch(error){await connection.rollback();if(error.code==='ER_DUP_ENTRY')throw fail("An expense entry already exists for this date.","EXPENSE_DUPLICATE",409);throw error} finally{connection.release()}
};

const reviewExpense = async (id, reviewer, action, reason) => {
  if(!["approve","return"].includes(action))throw fail("Choose approve or return.","EXPENSE_INVALID");
  if(action==="return"&&(!reason||typeof reason!=="string"||!reason.trim()||reason.trim().length>500))throw fail("A short reason is required when returning an expense.","EXPENSE_INVALID");
  const connection=await db.promise().getConnection();
  try{await connection.beginTransaction();const [rows]=await connection.query("SELECT * FROM daily_expenses WHERE id=? LIMIT 1 FOR UPDATE",[id]);const expense=rows[0];if(!expense||expense.deleted_at)throw fail("Expense not found.","EXPENSE_NOT_FOUND",404);const [reviewers]=await connection.query("SELECT role,status,is_active,can_review_team_expenses FROM users WHERE id=? LIMIT 1 FOR UPDATE",[reviewer.id]);if(!reviewers[0]||reviewers[0].role!==reviewer.role||reviewers[0].status!=="approved"||Number(reviewers[0].is_active)!==1)throw fail("An active approved account is required to review this expense.","EXPENSE_FORBIDDEN",403);reviewer={...reviewer,can_review_team_expenses:Number(reviewers[0].can_review_team_expenses)===1};if(Number(expense.submitted_by_user_id)===Number(reviewer.id))throw fail("You cannot approve or return your own expense.","EXPENSE_SELF_REVIEW",403);if(!["awaiting_team_review","awaiting_final_approval"].includes(expense.status))throw fail("This expense is no longer waiting for review.","EXPENSE_INVALID_STATE",409);
    let allowed=false;if(reviewer.role==="manager"&&expense.status==="awaiting_final_approval")allowed=true;else if(reviewer.role==="department_manager"&&reviewer.can_review_team_expenses&&expense.status==="awaiting_team_review"&&Number(expense.team_reviewer_user_id)===Number(reviewer.id)){const [reports]=await connection.query("SELECT 1 FROM user_reporting_relationships WHERE user_id=? AND reports_to_user_id=? LIMIT 1 FOR UPDATE",[expense.submitted_by_user_id,reviewer.id]);allowed=reports.length>0}if(!allowed)throw fail("You do not have permission to review this expense at this approval stage.","EXPENSE_FORBIDDEN",403);
    if(action==="approve"&&expense.status==="awaiting_team_review"){const [managers]=await connection.query("SELECT id FROM users WHERE role='manager' AND status='approved' AND is_active=1 AND id<>? LIMIT 1 FOR UPDATE",[expense.submitted_by_user_id]);if(!managers.length)throw fail("No active main manager is available for final review; this expense remains waiting for team review.","MAIN_REVIEWER_UNAVAILABLE",409)}
    const next=action==="return"?"returned":(expense.status==="awaiting_team_review"?"awaiting_final_approval":"approved");const stage=action==="approve"&&expense.status==="awaiting_team_review"?"final":expense.review_stage;const reviewerId=next==="awaiting_team_review"?expense.team_reviewer_user_id:null;
    await connection.query("UPDATE daily_expenses SET status=?,review_stage=?,team_reviewer_user_id=? WHERE id=?",[next,stage,reviewerId,id]);await insertEvent(connection,id,reviewer.id,action,expense.status,next,expense.current_version,reason?.trim()||null);await connection.commit();return {id,status:next,reviewStage:stage};
  }catch(error){await connection.rollback();throw error}finally{connection.release()}
};

const deleteExpense = async (id, actor) => {
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query("SELECT * FROM daily_expenses WHERE id=? LIMIT 1 FOR UPDATE", [id]);
    const expense = rows[0];
    if (!expense || expense.deleted_at) throw fail("Expense not found.", "EXPENSE_NOT_FOUND", 404);
    const [actors] = await connection.query("SELECT role,status,is_active FROM users WHERE id=? LIMIT 1 FOR UPDATE", [actor.id]);
    if (!actors[0] || actors[0].role !== "manager" || actors[0].role !== actor.role || actors[0].status !== "approved" || Number(actors[0].is_active) !== 1) {
      throw fail("Only an active main manager can delete expenses.", "EXPENSE_FORBIDDEN", 403);
    }
    await connection.query("UPDATE daily_expenses SET deleted_by_user_id=?,deleted_at=NOW() WHERE id=? AND deleted_at IS NULL", [actor.id, id]);
    await insertEvent(connection, id, actor.id, "deleted", expense.status, expense.status, expense.current_version, "Expense deleted by main management.");
    await connection.commit();
    return { id, deleted: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const uploadReceipt = async (userId, originalName, mimeType, content) => {
  if(!Buffer.isBuffer(content)||content.length<12||content.length>5*1024*1024)throw fail("Receipt photo must be 5 MB or smaller.","RECEIPT_INVALID");
  const signatures={"image/jpeg":content[0]===0xff&&content[1]===0xd8&&content[2]===0xff,"image/png":content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),"image/webp":content.subarray(0,4).toString()==="RIFF"&&content.subarray(8,12).toString()==="WEBP"};
  if(!signatures[mimeType])throw fail("Use a JPEG, PNG, or WebP bill photo.","RECEIPT_INVALID");
  const name=String(originalName||"bill").replace(/[\\/\x00-\x1f]/g,"_").slice(0,160)||"bill";const token=crypto.randomBytes(32).toString("hex");const hash=crypto.createHash("sha256").update(token).digest("hex");
  await db.promise().query("INSERT INTO daily_expense_receipts (upload_token_hash,uploaded_by_user_id,original_name,mime_type,byte_length,contents,expires_at) VALUES (?,?,?,?,?,?,DATE_ADD(NOW(),INTERVAL 30 MINUTE))",[hash,userId,name,mimeType,content.length,content]);return token;
};

const downloadReceipt = async (receiptId, user) => {
  const [rows]=await db.promise().query("SELECT r.contents,r.mime_type,r.original_name,r.byte_length,e.* FROM daily_expense_receipts r INNER JOIN daily_expenses e ON e.id=r.expense_id WHERE r.id=? AND e.deleted_at IS NULL LIMIT 1",[receiptId]);if(!rows[0])throw fail("Receipt not found.","RECEIPT_NOT_FOUND",404);const connection=await db.promise().getConnection();try{await authorizeExpense(connection,rows[0],user);return rows[0]}finally{connection.release()}
};

module.exports={submitExpense,rowsForUser,reviewQueue,teamExpenses,getExpenseTeamMembers,monthlyExpenseHistory,reviewerPermissionAlerts,listForExport,getExpense,resubmitExpense,reviewExpense,deleteExpense,uploadReceipt,downloadReceipt,validateInput,serializeExpenseTimestampRows};
