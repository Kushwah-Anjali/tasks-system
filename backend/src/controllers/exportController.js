const { leadStatusLabel } = require("../services/leadPresentation");
const taskService = require("../services/taskService");
const leadService = require("../services/leadService");
const attendanceService = require("../services/attendanceService");
const employeeService = require("../services/employeeService");
const adminService = require("../services/adminService");
const dashboardService = require("../services/dashboardService");
const expenseService = require("../services/expenseService");
const { sendWorkbook, MAX_EXPORT_ROWS } = require("../services/excelExportService");
const { listMyLeads } = leadService;

const error = (res, cause) => {
  if (res.headersSent) return res.destroy(cause);
  const status = cause.statusCode || 500;
  if (status >= 500) console.error("Excel export failed:", cause.code || "INTERNAL_ERROR");
  return res.status(status).json({ message: status >= 500 ? "Unable to generate this Excel export. Please try again." : cause.message });
};

const text = (query, key, fallback = "") => {
  const value = query[key] ?? fallback;
  if (typeof value !== "string" || value.length > 255) throw Object.assign(new Error(`Invalid ${key}.`), { statusCode: 400 });
  return value;
};
const asText = (value) => value == null ? "" : String(value);
const asDate = (value) => {
  if (value == null) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return "";
  const [, year, month, day] = match;
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (new Date(utc).toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return "";
  return utc / 86400000 + 25569;
};
const asTime = (value) => {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || ""));
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] || 0) > 59) return "";
  return (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0)) / 86400;
};
const asKolkataDateTime = (value) => {
  if (!value) return "";
  const date = typeof value === "number" ? new Date(value * 1000) : value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (name) => Number(parts.find((item) => item.type === name)?.value || 0);
  return (Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) / 86400000) + 25569;
};
const spreadsheetText = (value) => {
  const result = asText(value);
  return /^[=+\-@\t\r]/.test(result) ? `'${result}` : result;
};
const dateColumn = { numFmt: "dd mmm yyyy" };
const timeColumn = { numFmt: "hh:mm AM/PM" };
const filenameDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const filenameSlug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "list";

async function* arrayRows(items, map = (row) => row) { for (const item of items) yield map(item); }
async function* pagedTasks(query, userId) {
  let page = 1;
  while (true) {
    const result = await taskService.getAllTasks({ ...query, page: String(page), pageSize: "50" }, userId);
    for (const task of result.tasks) yield { ...task, assigned_date: asDate(task.assigned_date), due_date: asDate(task.due_date), status: taskStatus(task.status, task.assignment_status), priority: String(task.priority || "medium").replace(/^./, (letter) => letter.toUpperCase()) };
    if (page * 50 >= result.total) break;
    if (page * 50 >= MAX_EXPORT_ROWS) throw Object.assign(new Error("This export contains more than 20,000 records. Narrow your filters and try again."), { statusCode: 413 });
    page += 1;
  }
}
const taskStatus = (status, assignmentStatus) => status === "in_progress"
  ? "Working"
  : status === "submitted" || status === "under_review"
    ? "Needs Review"
    : status === "assigned" && assignmentStatus === "accepted"
      ? "Accepted / Working"
      : ({ assigned: "Assigned", changes_required: "Changes Required", completed: "Completed" }[status] || status || "Assigned");
async function* pagedLeads(query, userId) {
  let page = 1;
  while (true) {
    const result = await leadService.listLeads({ ...query, page: String(page), pageSize: "50" }, userId, { exportOnly: true });
    for (const lead of result.leads) yield lead;
    if (page * 50 >= result.total) break;
    if (page * 50 >= MAX_EXPORT_ROWS) throw Object.assign(new Error("This export contains more than 20,000 records. Narrow your filters and try again."), { statusCode: 413 });
    page += 1;
  }
}

const exportTasks = async (req, res) => {
  try {
    const query = { ...req.query };
    query.page = "1"; query.pageSize = "50";
    const labels = { active: "Active tasks", completed: "Completed tasks", needs_review: "Needs review" };
    const view = text(query, "view", "active"); const scope = text(query, "scope", "all"); const assignedTo = text(query, "assignedTo");
    const assignedName = assignedTo ? await taskService.getTaskAssigneeName(assignedTo) : null;
    await sendWorkbook(res, { filename: `manager-${filenameSlug(scope)}-${filenameSlug(view)}-tasks-${filenameDate()}.xlsx`, sheetName: "Tasks", filters: `${labels[view] || "Tasks"}; scope ${scope}; priority ${text(query, "priority", "all")}; assignee ${assignedTo ? assignedName || "Unavailable" : "all"}; search ${text(query, "search") || "none"}`,
      columns: [
        { key: "title", label: "Task", width: 34, wrap: true }, { key: "assigned_to_name", label: "Assigned to", width: 24 },
        { key: "created_by_name", label: "Created by", width: 24 }, { key: "assigned_date", label: "Assigned date", width: 16, ...dateColumn },
        { key: "due_date", label: "Due date", width: 16, ...dateColumn }, { key: "priority", label: "Priority", width: 14 }, { key: "status", label: "Status", width: 20 },
      ], rows: pagedTasks(query, req.user.id) });
  } catch (cause) { return error(res, cause); }
};

const exportExpenses = async (req, res) => {
  try {
    const filters = {
      scope: text(req.query, "scope", "mine"), tab: text(req.query, "tab", "history"),
      search: text(req.query, "search"), dateFrom: text(req.query, "dateFrom"), dateTo: text(req.query, "dateTo"),
      month: text(req.query, "month"), personId: text(req.query, "personId"), status: text(req.query, "status"), expenseDate: text(req.query, "expenseDate"), sortBy: text(req.query, "sortBy", "date"), sortDirection: text(req.query, "sortDirection", "desc"),
    };
    const scopeName = { mine: "My expenses", team: "Team expenses", company: "Team expenses (company-wide authority)" }[filters.scope] || "Expenses";
    const statusName = { awaiting_team_review: "Awaiting Team Review", awaiting_final_approval: "Awaiting Final Approval", returned: "Returned", approved: "Approved", recorded: "Recorded" };
    const rows = await expenseService.listForExport(req.user, filters);
    const monthly = Boolean(filters.month);
    const monthName = monthly ? new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${filters.month}-01T12:00:00Z`)) : "";
    const selectedPerson = monthly && filters.personId ? (await expenseService.getExpenseTeamMembers(req.user)).find((person) => Number(person.user_id) === Number(filters.personId))?.full_name || `User ${filters.personId}` : "All Team Members";
    const summaryFilters = monthly ? `${monthName}; ${scopeName}; person ${selectedPerson}; status ${filters.status ? statusName[filters.status] : "all"}; search ${filters.search || "none"}${filters.expenseDate ? `; date ${filters.expenseDate}` : ""}` : "";
    const cents = (value) => Math.round(Number(value || 0) * 100);
    const fuelCents = rows.reduce((sum, row) => sum + cents(row.fuel_amount), 0);
    const otherCents = rows.reduce((sum, row) => sum + cents(row.other_amount), 0);
    const kilometreHundredths = rows.reduce((sum, row) => sum + cents(row.kilometres), 0);
    const statusCounts = { approved: 0, recorded: 0, awaiting_team_review: 0, awaiting_final_approval: 0, returned: 0 };
    for (const row of rows) if (Object.hasOwn(statusCounts, row.status)) statusCounts[row.status] += 1;
    await sendWorkbook(res, {
      filename: `${filenameSlug(filters.scope)}-expenses-${filenameDate()}.xlsx`, sheetName: "Expenses",
      filters: `${scopeName}; tab ${filters.tab}; ${monthly ? summaryFilters : `status ${filters.status ? statusName[filters.status] : "all"}; dates ${filters.dateFrom || "any"} to ${filters.dateTo || "any"}; search ${filters.search || "none"}`}`,
      ...(monthly ? { summarySheet: {
        name: "Monthly Summary", filters: summaryFilters,
        columns: [{ key: "metric", label: "Monthly Summary", width: 34 }, { key: "value", label: "Value", width: 20 }],
        rows: [
          { metric: "Total Fuel Expense", value: fuelCents / 100, numFmt: '₹#,##0.00' },
          { metric: "Total Other Expense", value: otherCents / 100, numFmt: '₹#,##0.00' },
          { metric: "Total Company Expense", value: (fuelCents + otherCents) / 100, numFmt: '₹#,##0.00' },
          { metric: "Total Kilometres (informational)", value: kilometreHundredths / 100, numFmt: "0.00" },
          { metric: "Matching Entries", value: rows.length, numFmt: "0" },
          { metric: "Approved", value: statusCounts.approved, numFmt: "0" },
          { metric: "Recorded", value: statusCounts.recorded, numFmt: "0" },
          { metric: "Awaiting Team Review", value: statusCounts.awaiting_team_review, numFmt: "0" },
          { metric: "Awaiting Final Approval", value: statusCounts.awaiting_final_approval, numFmt: "0" },
          { metric: "Returned for Correction", value: statusCounts.returned, numFmt: "0" },
        ],
      } } : {}),
      columns: [
        { key: "expense_date", label: "Date", width: 15, ...dateColumn },
        ...(filters.scope === "mine" ? [] : [{ key: "submitter_name", label: "Employee", width: 24 }]),
        { key: "work_description", label: "Site / Description", width: 40, wrap: true },
        { key: "kilometres", label: "Kilometres", width: 14, numFmt: "0.00" },
        { key: "fuel_amount", label: "Fuel", width: 14, numFmt: '₹#,##0.00' },
        { key: "other_amount", label: "Other", width: 14, numFmt: '₹#,##0.00' },
        { key: "total_amount", label: "Total", width: 14, numFmt: '₹#,##0.00' },
        { key: "status", label: "Status", width: 24 },
        { key: "submitted_at", label: "Submitted At (IST)", width: 23, numFmt: "dd mmm yyyy hh:mm AM/PM" },
      ],
      rows: arrayRows(rows, (row) => ({
        ...row, work_description: spreadsheetText(row.work_description), submitter_name: spreadsheetText(row.submitter_name),
        expense_date: asDate(row.expense_date), submitted_at: asKolkataDateTime(row.submitted_at_epoch),
        kilometres: Number(row.kilometres), fuel_amount: Number(row.fuel_amount), other_amount: Number(row.other_amount),
        total_amount: Number(row.total_amount), status: statusName[row.status] || spreadsheetText(row.status),
      })),
    });
  } catch (cause) { return error(res, cause); }
};

const exportLeads = async (req, res) => {
  try {
    const query = { ...req.query }; query.page = "1"; query.pageSize = "50";
    const view = text(query, "view", "All");
    const assignedTo = text(query, "assignedTo", "all");
    const assigneeName = assignedTo === "all" || assignedTo === "unassigned" ? null : await leadService.getLeadAssigneeName(assignedTo);
    const leadType = text(query, "leadType", "all");
    if (!["all", "Residential", "Commercial"].includes(leadType)) throw Object.assign(new Error("Invalid lead type filter."), { statusCode: 400 });
    await sendWorkbook(res, { filename: `manager-${filenameSlug(view)}-leads-${filenameDate()}.xlsx`, sheetName: "Leads", filters: `Tab ${leadStatusLabel(view)}; type ${leadType}; search ${text(query, "search") || "none"}; assignee ${assignedTo === "unassigned" ? "unassigned" : assignedTo === "all" ? "all" : assigneeName || "Unavailable"}; needs review ${text(query, "needsReviewOnly", "false")}`,
      columns: [
        { key: "customerName", label: "Customer", width: 26 }, { key: "phone", label: "Primary phone", width: 16 }, { key: "alternatePhone", label: "Alternate phone", width: 18 }, { key: "address", label: "Address", width: 42, wrap: true }, { key: "leadType", label: "Lead type", width: 18 }, { key: "createdBy", label: "Created by", width: 24 }, { key: "assignedToName", label: "Assigned to", width: 24 },
        { key: "status", label: "Status", width: 16 }, { key: "latestRemark", label: "Latest remark", width: 38, wrap: true }, { key: "source", label: "Lead source", width: 20 }, { key: "sourceDetail", label: "Source details", width: 24 }, { key: "sourceTeamMemberName", label: "Source team member", width: 26 }, { key: "referredBy", label: "Referred by", width: 24 }, { key: "referrerPhone", label: "Referral mobile", width: 18 }, { key: "channelPartner", label: "CP", width: 24 }, { key: "suryamitra", label: "SM", width: 24 },
        { key: "age", label: "Age / duration", width: 20 }, { key: "nextFollowUp", label: "Next scheduled contact", width: 24, ...dateColumn },
      ], rows: (async function* () { for await (const lead of pagedLeads(query, req.user.id)) yield { ...lead, status: leadStatusLabel(lead.status), phone: asText(lead.phone), alternatePhone: asText(lead.alternatePhone), age: lead.status === "Completed" ? `${lead.ageDays} day${lead.ageDays === 1 ? "" : "s"} duration` : `${lead.ageDays} days open`, nextFollowUp: asDate(lead.nextFollowUp) }; })() });
  } catch (cause) { return error(res, cause); }
};

const exportAttendance = async (req, res) => {
  try {
    const date = text(req.query, "date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > filenameDate()) throw Object.assign(new Error("Choose a valid attendance date that is not in the future."), { statusCode: 400 });
    const sortBy = text(req.query, "sortBy", "employee"); const sortDirection = text(req.query, "sortDirection", "asc");
    if (!["employee", "department", "designation", "status", "late"].includes(sortBy) || !["asc", "desc"].includes(sortDirection)) throw Object.assign(new Error("Unsupported attendance sort option."), { statusCode: 400 });
    const rows = await attendanceService.getDailyAttendance(date, MAX_EXPORT_ROWS + 1, sortBy, sortDirection, req.user.role === "department_manager" && !req.user.can_manage_attendance ? req.user.id : null);
    await sendWorkbook(res, { filename: `attendance-${date}.xlsx`, sheetName: "Attendance", filters: `Date ${date}; sort ${sortBy} ${sortDirection}`,
      columns: [ { key: "full_name", label: "Employee", width: 24 }, { key: "email", label: "Email", width: 30 }, { key: "department", label: "Department", width: 20 },
        { key: "designation", label: "Designation", width: 22 }, { key: "attendance_status", label: "Attendance", width: 16 }, { key: "late", label: "Late", width: 12 },
        { key: "late_time", label: "Late time", width: 14, ...timeColumn } ],
      rows: arrayRows(rows, (row) => ({ ...row, attendance_status: row.status || "Not marked", late: row.is_late ? "Yes" : "No", late_time: asTime(row.late_time) })) });
  } catch (cause) { return error(res, cause); }
};

const exportEmployeeAttendance = async (req, res) => {
  try {
    const employeeId = Number(req.params.employeeId); const year = Number(text(req.query, "year")); const month = Number(text(req.query, "month"));
    if (!Number.isSafeInteger(employeeId) || employeeId <= 0 || !Number.isInteger(year) || year < 1000 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw Object.assign(new Error("Choose a valid employee and month."), { statusCode: 400 });
    }
    const records = await attendanceService.getEmployeeAttendance(employeeId, year, month, MAX_EXPORT_ROWS + 1, req.user);
    await sendWorkbook(res, { filename: `attendance-history-${year}-${String(month).padStart(2, "0")}.xlsx`, sheetName: "Attendance history", filters: `Month ${year}-${String(month).padStart(2, "0")}`,
      columns: [ { key: "attendance_date", label: "Date", width: 16, ...dateColumn }, { key: "attendance_status", label: "Status", width: 16 }, { key: "late", label: "Late", width: 12 }, { key: "late_time", label: "Late time", width: 14, ...timeColumn }, { key: "marked_by_name", label: "Marked by", width: 24 } ],
      rows: arrayRows(records, (record) => ({ ...record, attendance_date: asDate(record.attendance_date), attendance_status: ({ present: "Present", absent: "Absent", half_day: "Half Day" }[record.status] || record.status), late: record.is_late ? "Yes" : "No", late_time: asTime(record.late_time) })) });
  } catch (cause) { return error(res, cause); }
};

const exportTodayAttendance = async (req, res) => {
  try {
    const rows = await dashboardService.getRecentAttendance(MAX_EXPORT_ROWS + 1, MAX_EXPORT_ROWS + 1);
    await sendWorkbook(res, { filename: `todays-attendance-${filenameDate()}.xlsx`, sheetName: "Today's attendance", filters: `Date ${filenameDate()}`,
      columns: [ { key: "full_name", label: "Employee", width: 24 }, { key: "status_display", label: "Status", width: 16 }, { key: "late", label: "Late", width: 12 }, { key: "late_time", label: "Late time", width: 14, ...timeColumn }, { key: "marked_by_name", label: "Marked by", width: 24 } ],
      rows: arrayRows(rows, (row) => ({ ...row, status_display: ({ present: "Present", absent: "Absent", half_day: "Half Day" }[row.status] || row.status), late: row.is_late ? "Yes" : "No", late_time: asTime(row.late_time) })) });
  } catch (cause) { return error(res, cause); }
};

const exportLeadAssignments = async (req, res) => {
  try {
    const leadId = req.params.id;
    const { leadName, assignments } = await leadService.listLeadExecutionAssignments(leadId, req.user, MAX_EXPORT_ROWS + 1);
    await sendWorkbook(res, { filename: `lead-${leadId}-assigned-work-${filenameDate()}.xlsx`, sheetName: "Assigned work", filters: `Lead ${leadName}; execution assignments`,
      columns: [ { key: "employeeName", label: "Employee", width: 24 }, { key: "employeeEmail", label: "Email", width: 30 }, { key: "department", label: "Department", width: 20 },
        { key: "instruction", label: "Instructions", width: 38, wrap: true }, { key: "workStatus", label: "State", width: 18 }, { key: "latestUpdate", label: "Latest update", width: 38, wrap: true }, { key: "reviewInstruction", label: "Rework", width: 38, wrap: true } ],
      rows: arrayRows(assignments, (assignment) => ({ ...assignment, workStatus: ({ assigned: "In progress", submitted: "Awaiting manager review", rework_requested: "Rework requested", approved: "Approved", ended: "Ended" }[assignment.workStatus] || String(assignment.workStatus || "").replaceAll("_", " ")) })) });
  } catch (cause) { return error(res, cause); }
};

const exportEmployees = async (req, res) => {
  try {
    const search = text(req.query, "search").trim().toLowerCase();
    const department = text(req.query, "department"); const status = text(req.query, "status");
    const sortBy = text(req.query, "sortBy", "employee"); const direction = text(req.query, "sortDirection", "asc");
    const sortColumns = { employee: "full_name", registrationNumber: "registration_number", department: "department", role: "role", reportsToName: "reports_to_name", designation: "designation", joiningDate: "joining_date", status: "is_active" };
    if (!Object.hasOwn(sortColumns, sortBy) || !["asc", "desc"].includes(direction)) throw Object.assign(new Error("Unsupported employee sort option."), { statusCode: 400 });
    if (status && !["Active", "Inactive"].includes(status)) throw Object.assign(new Error("Unsupported employee status filter."), { statusCode: 400 });
    const matching = await employeeService.getEmployeesForExport({ search, department, status, sortBy, direction, limit: MAX_EXPORT_ROWS + 1 });
    await sendWorkbook(res, { filename: `employees-${filenameDate()}.xlsx`, sheetName: "Employees", filters: `Department ${department || "all"}; status ${status || "all"}; search ${search || "none"}`,
      columns: [ { key: "full_name", label: "Employee", width: 25 }, { key: "registration_number", label: "Registration number", width: 22 }, { key: "email", label: "Email", width: 30 },
        { key: "department", label: "Department", width: 20 }, { key: "role", label: "Role", width: 20 }, { key: "reports_to_name", label: "Reports to", width: 24 }, { key: "designation", label: "Designation", width: 22 },
        { key: "joining_date", label: "Joining date", width: 16, ...dateColumn }, { key: "employee_status", label: "Status", width: 14 }, { key: "attendance_access", label: "Attendance access", width: 20 } ],
      rows: arrayRows(matching, (row) => ({ ...row, registration_number: asText(row.registration_number), joining_date: asDate(row.joining_date), employee_status: Number(row.is_active) ? "Active" : "Inactive", attendance_access: Number(row.can_manage_attendance) ? "Granted" : "Not granted" })) });
  } catch (cause) { return error(res, cause); }
};

const exportAccounts = async (req, res) => {
  try {
    const role = text(req.query, "role", "manager"); const search = text(req.query, "search").trim().toLowerCase(); const status = text(req.query, "status", "all");
    const sortBy = text(req.query, "sortBy", "name"); const sortDirection = text(req.query, "sortDirection", "asc");
    if (!["manager", "employee"].includes(role) || !["all", "active", "inactive"].includes(status) || !["name", "email", "role", "status"].includes(sortBy) || !["asc", "desc"].includes(sortDirection)) throw Object.assign(new Error("Invalid account filters or sorting."), { statusCode: 400 });
    const matching = await adminService.getAccountsForExport({ role, search: search.trim(), status, sortBy, sortDirection, limit: MAX_EXPORT_ROWS + 1 });
    await sendWorkbook(res, { filename: `admin-${role}-accounts-${filenameDate()}.xlsx`, sheetName: "Accounts", filters: `Tab ${role}; status ${status}; search ${search || "none"}; sort ${sortBy} ${sortDirection}`,
      columns: [ { key: "full_name", label: "Name", width: 28 }, { key: "email", label: "Email", width: 34 }, { key: "role", label: "Role", width: 16 }, { key: "account_status", label: "Status", width: 14 } ],
      rows: arrayRows(matching, (row) => ({ ...row, account_status: Number(row.is_active) ? "Active" : "Inactive" })) });
  } catch (cause) { return error(res, cause); }
};

const exportEmployeeTasks = async (req, res) => {
  try {
    const tab = text(req.query, "tab", "assigned"); const search = text(req.query, "search").trim().toLowerCase();
    if (!["assigned", "created"].includes(tab)) throw Object.assign(new Error("Invalid task tab."), { statusCode: 400 });
    const rows = tab === "assigned" ? await taskService.getMyTasks(req.user.id, MAX_EXPORT_ROWS + 1) : await taskService.getCreatedByMe(req.user.id, MAX_EXPORT_ROWS + 1);
    if (rows.length > MAX_EXPORT_ROWS) throw Object.assign(new Error("This export contains more than 20,000 records. Narrow your results and try again."), { statusCode: 413 });
    const matching = rows.filter((row) => !search || `${row.title} ${row.assigned_to_name} ${row.created_by_name} ${row.status}`.toLowerCase().includes(search));
    await sendWorkbook(res, { filename: `my-${tab}-tasks-${filenameDate()}.xlsx`, sheetName: tab === "assigned" ? "Assigned tasks" : "Created tasks", filters: `Tab ${tab}; search ${search || "none"}`,
      columns: [ { key: "title", label: "Task", width: 34, wrap: true }, { key: tab === "assigned" ? "created_by_name" : "assigned_to_name", label: tab === "assigned" ? "Assigned by" : "Assigned to", width: 24 },
        { key: "assigned_date", label: "Assigned date", width: 16, ...dateColumn }, { key: "assignment_status", label: "Acceptance", width: 16 },
        { key: "status", label: "Status", width: 20 }, { key: "pending_assignee_name", label: "Forward", width: 24 } ], rows: arrayRows(matching, (task) => ({ ...task, assigned_date: asDate(task.assigned_date), status: taskStatus(task.status, task.assignment_status), assignment_status: ({ pending: "Pending", accepted: "Accepted", rejected: "Rejected" }[task.assignment_status] || task.assignment_status) })) });
  } catch (cause) { return error(res, cause); }
};

const exportEmployeeLeads = async (req, res) => {
  try {
    const tab = text(req.query, "tab", "current"); const search = text(req.query, "search").trim().toLowerCase(); const leadType = text(req.query, "leadType", "all");
    if (!["current", "history", "created"].includes(tab)) throw Object.assign(new Error("Invalid lead tab."), { statusCode: 400 });
    if (!["all", "Residential", "Commercial"].includes(leadType)) throw Object.assign(new Error("Invalid lead type filter."), { statusCode: 400 });
    const sortBy = text(req.query, "sortBy", "customerName");
    const sortDirection = text(req.query, "sortDirection", "asc");
    const options = { search, leadType, sortBy, sortDirection, limit: MAX_EXPORT_ROWS + 1, exportOnly: true };
    const rows = tab === "created"
      ? await leadService.listMyCreatedLeads(req.user, options, { exportOnly: true })
      : tab === "current"
      ? await listMyLeads(req.user, options)
      : await leadService.listMyAssignmentHistoryForExport(req.user, options);
    if (rows.length > MAX_EXPORT_ROWS) throw Object.assign(new Error("This export contains more than 20,000 records. Narrow your results and try again."), { statusCode: 413 });
    const assignmentLabel = (row) => row.historical ? row.myAssignment : ({ submitted: "Awaiting review", rework_requested: "Changes requested", approved: "Approved", assigned: "In progress", ended: "Ended" }[row.workStatus] || row.workStatus);
    const elapsed = (days) => days == null ? "Not recorded" : `${days} ${days === 1 ? "day" : "days"}`;
    await sendWorkbook(res, {
      filename: `my-${tab === "current" ? "current-leads" : tab === "created" ? "created-leads" : "assignment-history"}-${filenameDate()}.xlsx`,
      sheetName: tab === "current" ? "Current assignments" : tab === "created" ? "Created by me" : "My history",
      filters: `Tab ${tab}; lead type ${leadType}; search ${search || "none"}; sort ${sortBy} ${sortDirection}`,
      columns: tab === "created" ? [
        { key: "leadReference", label: "Lead reference", width: 18 }, { key: "customerName", label: "Customer", width: 26 }, { key: "phone", label: "Phone", width: 18 },
        { key: "alternatePhone", label: "Alternate phone", width: 18 }, { key: "address", label: "Address", width: 38, wrap: true }, { key: "leadType", label: "Lead type", width: 18 },
        { key: "status", label: "Lead status", width: 18 }, { key: "intakeReviewStatus", label: "Intake review", width: 18 }, { key: "assignmentStatus", label: "Assignment", width: 24 },
        { key: "source", label: "Source", width: 20 }, { key: "createdAt", label: "Created", width: 20 },
      ] : [
        { key: "customerName", label: "Customer", width: 26 },
        { key: "phone", label: "Phone", width: 18 },
        { key: "alternatePhone", label: "Alternate phone", width: 18 },
        { key: "leadReference", label: "Lead reference", width: 18 },
        { key: "address", label: "Address", width: 38, wrap: true },
        { key: "leadType", label: "Lead type", width: 18 },
        { key: "createdBy", label: "Created by", width: 24 },
        { key: "assignedTo", label: "Assigned to", width: 24 },
        { key: "myAssignment", label: "My assignment", width: 24 },
        { key: "latestRemark", label: "Latest remark", width: 38, wrap: true },
        { key: "source", label: "Lead source", width: 20 },
        { key: "sourceDetail", label: "Source details", width: 24 },
        { key: "sourceTeamMemberName", label: "Source team member", width: 26 },
        { key: "referredBy", label: "Referred by", width: 22 },
        { key: "referrerPhone", label: "Referrer phone", width: 18 },
        { key: "channelPartner", label: "CP", width: 24 },
        { key: "suryamitra", label: "SM", width: 24 },
        { key: "leadAge", label: "Lead age", width: 16 },
        { key: "assignmentDuration", label: "Assignment duration", width: 20 },
      ],
      rows: arrayRows(rows, (row) => ({
        customerName: row.customerName,
        phone: asText(row.phone),
        alternatePhone: asText(row.alternatePhone),
        leadReference: row.leadReference,
        address: row.address,
        leadType: row.leadType,
        createdBy: row.createdBy || "Not recorded",
        assignedTo: row.assignedTo || "Not recorded",
        myAssignment: assignmentLabel(row),
        latestRemark: row.latestRemark,
        source: row.source || "",
        sourceDetail: row.sourceDetail || "",
        sourceTeamMemberName: row.sourceTeamMemberName || "",
        referredBy: row.referredBy,
        channelPartner: row.channelPartner,
        suryamitra: row.suryamitra,
        leadAge: elapsed(row.ageDays),
        assignmentDuration: elapsed(row.assignmentDurationDays),
      })),
    });
  } catch (cause) { return error(res, cause); }
};

module.exports = { exportTasks, exportExpenses, exportLeads, exportLeadAssignments, exportAttendance, exportEmployeeAttendance, exportTodayAttendance, exportEmployees, exportAccounts, exportEmployeeTasks, exportEmployeeLeads };
