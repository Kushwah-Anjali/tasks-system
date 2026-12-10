const bcrypt = require("bcrypt");
const db = require("../config/db");
const { businessDateISO } = require("../utils/businessDateTime");

const employeeSelect = `
  SELECT
    u.id,
    e.id AS employee_id,
    e.registration_number,
    e.date_of_birth,
    e.designation,
    e.joining_date,
    u.full_name,
    u.email,
    u.phone,
    u.status AS account_status,
    u.is_active,
    u.can_manage_attendance,
    u.can_manage_team_attendance,
    u.can_review_team_expenses,
    u.can_add_team_employees,
    u.role,
    r.reports_to_user_id,
    parent.full_name AS reports_to_name,
    d.id AS department_id,
    d.name AS department
  FROM employees e
  INNER JOIN users u ON e.user_id = u.id
  LEFT JOIN departments d ON e.department_id = d.id
  LEFT JOIN user_reporting_relationships r ON r.user_id = u.id
  LEFT JOIN users parent ON parent.id = r.reports_to_user_id
`;

const getAllEmployees = async () => {
  const [employees] = await db.promise().query(`
    ${employeeSelect}
    ORDER BY e.created_at DESC
  `);

  return employees;
};

const getReportingOptions = async () => {
  const [rows] = await db.promise().query("SELECT id, full_name, role FROM users WHERE role IN ('manager', 'department_manager') AND status = 'approved' AND is_active = 1 ORDER BY full_name, id");
  return rows;
};

const getEmployeesForExport = async ({ search, department, status, sortBy, direction, limit }) => {
  const sortColumns = { employee: "u.full_name", registrationNumber: "e.registration_number", department: "d.name", role: "u.role", reportsToName: "parent.full_name", designation: "e.designation", joiningDate: "e.joining_date", status: "CASE WHEN u.is_active = 1 THEN 'Active' ELSE 'Inactive' END" };
  if (!Object.hasOwn(sortColumns, sortBy) || !["asc", "desc"].includes(direction)) throw Object.assign(new Error("Unsupported employee sort option."), { statusCode: 400 });
  const conditions = ["u.role IN ('employee', 'department_manager')"];
  const params = [];
  if (department) { conditions.push("d.name = ?"); params.push(department); }
  if (status === "Active") conditions.push("u.is_active = 1");
  else if (status === "Inactive") conditions.push("u.is_active <> 1");
  else if (status) throw Object.assign(new Error("Unsupported employee status filter."), { statusCode: 400 });
  if (search) {
    const escaped = search.replace(/[!%_]/g, (character) => `!${character}`);
    conditions.push("(LOWER(u.full_name) LIKE LOWER(?) ESCAPE '!' OR LOWER(u.email) LIKE LOWER(?) ESCAPE '!' OR LOWER(e.registration_number) LIKE LOWER(?) ESCAPE '!')");
    params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }
  const [rows] = await db.promise().query(`SELECT e.registration_number, e.designation, e.joining_date, u.full_name, u.email, u.phone, u.role, u.is_active, u.can_manage_attendance, d.name AS department, parent.full_name AS reports_to_name
    FROM employees e INNER JOIN users u ON e.user_id = u.id LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN user_reporting_relationships reporting ON reporting.user_id = u.id LEFT JOIN users parent ON parent.id = reporting.reports_to_user_id
    WHERE ${conditions.join(" AND ")} ORDER BY ${sortColumns[sortBy]} ${direction.toUpperCase()}, u.id ASC LIMIT ?`, [...params, limit]);
  return rows;
};

const lockAndValidateParent = async (connection, { userId, role, parentId }) => {
  // Lock the user keyspace to serialize hierarchy writes and prevent concurrent cycles.
  await connection.query("SELECT id FROM users ORDER BY id FOR UPDATE");
  if (parentId == null) return;
  if (parentId === userId) throw Object.assign(new Error("An account cannot report to itself."), { code: "INVALID_REPORTING" });
  const [rows] = await connection.query("SELECT id, role, status, is_active FROM users WHERE id = ?", [parentId]);
  const parent = rows[0];
  const allowed = role === "employee" ? parent?.role === "department_manager" : parent?.role === "manager";
  if (!parent || parent.status !== "approved" || Number(parent.is_active) !== 1 || !allowed) throw Object.assign(new Error("Select an active, approved reporting manager with the required role."), { code: "INVALID_REPORTING" });
  const visited = new Set();
  let ancestorId = parentId;
  while (ancestorId != null) {
    if (ancestorId === userId || visited.has(ancestorId)) throw Object.assign(new Error("Reporting relationships cannot contain a cycle."), { code: "INVALID_REPORTING" });
    visited.add(ancestorId);
    const [ancestors] = await connection.query("SELECT reports_to_user_id FROM user_reporting_relationships WHERE user_id = ? LIMIT 1", [ancestorId]);
    ancestorId = ancestors[0]?.reports_to_user_id ?? null;
  }
};

const createEmployee = async (employeeData) => {
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();
    const role = employeeData.role || "employee";
    if (!["employee", "department_manager"].includes(role)) throw Object.assign(new Error("Only Employee and Department Manager accounts can be created here."), { code: "INVALID_ROLE" });
    await lockAndValidateParent(connection, { role, parentId: employeeData.reportsToUserId ?? null });

    const [departments] = await connection.query(
      "SELECT id FROM departments WHERE id = ? LIMIT 1",
      [employeeData.departmentId]
    );

    if (departments.length === 0) {
      const error = new Error("Selected department does not exist.");
      error.code = "INVALID_DEPARTMENT";
      throw error;
    }

    const [existingUsers] = await connection.query(
      "SELECT id FROM users WHERE email = ? LIMIT 1",
      [employeeData.email]
    );

    if (existingUsers.length > 0) {
      const error = new Error("An account with this email already exists.");
      error.code = "DUPLICATE_EMAIL";
      throw error;
    }

    const passwordHash = await bcrypt.hash(employeeData.password, 10);
    const [userResult] = await connection.query(
      `INSERT INTO users
        (full_name, email, phone, password, role, status, is_active)
       VALUES (?, ?, ?, ?, ?, 'approved', 1)`,
      [
        employeeData.fullName,
        employeeData.email,
        employeeData.phone,
        passwordHash,
        role,
      ]
    );

    const userId = userResult.insertId;
    if (employeeData.reportsToUserId != null) {
      await connection.query("INSERT INTO user_reporting_relationships (user_id, reports_to_user_id) VALUES (?, ?)", [userId, employeeData.reportsToUserId]);
      await connection.query("INSERT INTO user_role_reporting_events (user_id, actor_user_id, event_type, new_role, new_reports_to_user_id) VALUES (?, ?, 'created', ?, ?)", [userId, employeeData.actorUserId, role, employeeData.reportsToUserId]);
    } else {
      await connection.query("INSERT INTO user_role_reporting_events (user_id, actor_user_id, event_type, new_role) VALUES (?, ?, 'created', ?)", [userId, employeeData.actorUserId, role]);
    }
    const registrationNumber =
      `EMP-${businessDateISO().slice(0, 4)}-${String(userId).padStart(4, "0")}`;

    await connection.query(
      `INSERT INTO employees
        (user_id, registration_number, date_of_birth, department_id, designation, joining_date)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        userId,
        registrationNumber,
        employeeData.dateOfBirth,
        employeeData.departmentId,
        employeeData.designation,
        employeeData.joiningDate,
      ]
    );

    await connection.commit();

    return { registrationNumber };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const updateAttendancePermission = async (
  userId,
  canManageAttendance
) => {
  const [result] = await db.promise().query(
    `UPDATE users
     SET can_manage_attendance = ?
     WHERE id = ?
       AND role IN ('employee', 'department_manager')
       AND EXISTS (
         SELECT 1 FROM employees WHERE employees.user_id = users.id
       )`,
    [canManageAttendance ? 1 : 0, userId]
  );

  return result;
};

const updateTeamPermissions = async (userId, permissions) => {
  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query("SELECT id,can_review_team_expenses FROM users WHERE id=? AND role='department_manager' FOR UPDATE", [userId]);
    if (!users[0]) { await connection.rollback(); return { affectedRows: 0 }; }
    if (Number(users[0].can_review_team_expenses) === 1 && !permissions.canReviewTeamExpenses) {
      const [pending] = await connection.query("SELECT id FROM daily_expenses WHERE team_reviewer_user_id=? AND status='awaiting_team_review' AND deleted_at IS NULL LIMIT 1", [userId]);
      if (pending.length) throw Object.assign(new Error("Resolve pending team expenses before disabling Review team expenses."), { code: "HAS_PENDING_EXPENSES", statusCode: 409 });
    }
    const [result] = await connection.query(
      `UPDATE users SET can_manage_team_attendance = ?, can_review_team_expenses = ?, can_add_team_employees = ?
       WHERE id = ? AND role = 'department_manager'
         AND EXISTS (SELECT 1 FROM employees WHERE employees.user_id = users.id)`,
      [permissions.canManageTeamAttendance ? 1 : 0, permissions.canReviewTeamExpenses ? 1 : 0, permissions.canAddTeamEmployees ? 1 : 0, userId]
    );
    await connection.commit();
    return result;
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
};

const updateEmployee = async (userId, employeeData) => {
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();

    await connection.query("SELECT id FROM users ORDER BY id FOR UPDATE");
    const [employeeRows] = await connection.query(
      `SELECT users.id, users.role, users.is_active, r.reports_to_user_id
       FROM users
       INNER JOIN employees ON employees.user_id = users.id
       LEFT JOIN user_reporting_relationships r ON r.user_id = users.id
       WHERE users.id = ?
         AND users.role IN ('employee', 'department_manager')
       LIMIT 1 FOR UPDATE`,
      [userId]
    );

    if (employeeRows.length === 0) {
      await connection.rollback();
      return null;
    }

    const existing = employeeRows[0];
    const newRole = employeeData.role || existing.role;
    const parentId = employeeData.reportsToUserId === undefined ? (existing.reports_to_user_id ?? null) : employeeData.reportsToUserId;
    if (!['employee', 'department_manager'].includes(newRole)) throw Object.assign(new Error("Invalid role transition."), { code: "INVALID_ROLE" });
    const oldParentId = existing.reports_to_user_id ?? null;
    if (oldParentId !== parentId && oldParentId !== null) {
      const [pendingExpenses] = await connection.query("SELECT id FROM daily_expenses WHERE submitted_by_user_id=? AND team_reviewer_user_id=? AND status='awaiting_team_review' AND deleted_at IS NULL LIMIT 1", [userId, oldParentId]);
      if (pendingExpenses.length) throw Object.assign(new Error("Resolve this employee's pending team expense review before changing their reporting manager."), { code: "HAS_PENDING_EXPENSES" });
    }
    if ((existing.role === 'department_manager' && newRole === 'employee') || !employeeData.isActive) {
      const [reports] = await connection.query("SELECT user_id FROM user_reporting_relationships WHERE reports_to_user_id = ? LIMIT 1", [userId]);
      if (reports.length) throw Object.assign(new Error(!employeeData.isActive ? "Reassign direct reports before deactivating this reporting manager." : "Reassign direct reports before changing this Department Manager's role."), { code: "HAS_REPORTS" });
    }
    await lockAndValidateParent(connection, { userId, role: newRole, parentId });
    const oldRole = existing.role;
    await connection.query(
      `UPDATE users
       SET
         full_name = ?,
         email = ?,
         phone = ?,
         role = ?,
         is_active = ?
       WHERE id = ? AND role IN ('employee', 'department_manager')`,
      [
        employeeData.fullName,
        employeeData.email,
        employeeData.phone,
        newRole,
        employeeData.isActive ? 1 : 0,
        userId,
      ]
    );

    await connection.query(`INSERT INTO user_reporting_relationships (user_id, reports_to_user_id) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE reports_to_user_id = VALUES(reports_to_user_id)`, [userId, parentId]);
    if (oldRole !== newRole || oldParentId !== parentId) {
      await connection.query("INSERT INTO user_role_reporting_events (user_id, actor_user_id, event_type, old_role, new_role, old_reports_to_user_id, new_reports_to_user_id) VALUES (?, ?, 'changed', ?, ?, ?, ?)", [userId, employeeData.actorUserId, oldRole, newRole, oldParentId, parentId]);
    }

    await connection.query(
      `UPDATE employees
       SET
         registration_number = ?,
         date_of_birth = ?,
         department_id = ?,
         designation = ?,
         joining_date = ?
       WHERE user_id = ?`,
      [
        employeeData.registrationNumber,
        employeeData.dateOfBirth,
        employeeData.departmentId,
        employeeData.designation,
        employeeData.joiningDate,
        userId,
      ]
    );

    if (!employeeData.isActive) {
      await connection.query(
        "DELETE FROM sessions WHERE user_id = ?",
        [userId]
      );
    }

    const [updatedRows] = await connection.query(
      `${employeeSelect} WHERE u.id = ? LIMIT 1`, [userId]
    );
    await connection.commit();
    return updatedRows[0];
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const deactivateEmployee = async (userId) => {
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();
    await connection.query("SELECT id FROM users ORDER BY id FOR UPDATE");

    const [employeeRows] = await connection.query(
      `SELECT users.id, users.role
       FROM users
       INNER JOIN employees ON employees.user_id = users.id
       WHERE users.id = ?
         AND users.role IN ('employee', 'department_manager')
       LIMIT 1 FOR UPDATE`,
      [userId]
    );

    if (employeeRows.length === 0) {
      await connection.rollback();
      return null;
    }
    const [reports] = await connection.query("SELECT user_id FROM user_reporting_relationships WHERE reports_to_user_id = ? LIMIT 1", [userId]);
    if (reports.length) throw Object.assign(new Error("Reassign direct reports before deactivating this reporting manager."), { code: "HAS_REPORTS" });

    await connection.query(
      `UPDATE users
       SET is_active = 0
       WHERE id = ? AND role IN ('employee', 'department_manager')`,
      [userId]
    );

    await connection.query(
      "DELETE FROM sessions WHERE user_id = ?",
      [userId]
    );

    const [updatedRows] = await connection.query(
      `${employeeSelect} WHERE u.id = ? LIMIT 1`,
      [userId]
    );

    await connection.commit();
    return updatedRows[0] || null;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

module.exports = {
  getAllEmployees,
  getReportingOptions,
  getEmployeesForExport,
  createEmployee,
  updateAttendancePermission,
  updateTeamPermissions,
  updateEmployee,
  deactivateEmployee,
};
