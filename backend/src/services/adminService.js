const bcrypt = require("bcrypt");
const db = require("../config/db");
const employeeService = require("./employeeService");

const getAccounts = async () => {
  const [accounts] = await db.promise().query(
    `SELECT id, full_name, email, role, is_active
     FROM users
     WHERE role IN ('manager', 'employee')
     ORDER BY role ASC, full_name ASC, id ASC`
  );

  return accounts;
};

const getAccountsForExport = async ({ role, search, status, sortBy = "name", sortDirection = "asc", limit }) => {
  if (!["manager", "employee"].includes(role) || !["all", "active", "inactive"].includes(status)) throw Object.assign(new Error("Invalid account filters."), { statusCode: 400 });
  const sortColumns = { name: "full_name", email: "email", role: "role", status: "is_active" };
  if (!Object.hasOwn(sortColumns, sortBy) || !["asc", "desc"].includes(sortDirection)) throw Object.assign(new Error("Invalid account sorting."), { statusCode: 400 });
  const conditions = ["role = ?"];
  const params = [role];
  if (status === "active") conditions.push("is_active = 1");
  if (status === "inactive") conditions.push("is_active <> 1");
  if (search) {
    const escaped = search.replace(/[!%_]/g, (character) => `!${character}`);
    conditions.push("(LOWER(full_name) LIKE LOWER(?) ESCAPE '!' OR LOWER(email) LIKE LOWER(?) ESCAPE '!')");
    params.push(`%${escaped}%`, `%${escaped}%`);
  }
  const [rows] = await db.promise().query(`SELECT full_name, email, role, is_active FROM users WHERE ${conditions.join(" AND ")} ORDER BY ${sortColumns[sortBy]} ${sortDirection.toUpperCase()}, id ASC LIMIT ?`, [...params, limit]);
  return rows;
};

const createManager = async ({ fullName, email, password }) => {
  const passwordHash = await bcrypt.hash(password, 10);
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();
    const [existingUsers] = await connection.query(
      "SELECT id FROM users WHERE email = ? LIMIT 1 FOR UPDATE",
      [email]
    );

    if (existingUsers.length > 0) {
      const error = new Error("An account with this email already exists.");
      error.code = "DUPLICATE_EMAIL";
      throw error;
    }

    await connection.query(
      `INSERT INTO users
        (full_name, email, phone, password, role, status, is_active)
       VALUES (?, ?, NULL, ?, 'manager', 'approved', 1)`,
      [fullName, email, passwordHash]
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const createEmployee = async (employeeData) => employeeService.createEmployee(employeeData);

const setAccountActive = async (userId, isActive) => {
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();
    await connection.query("SELECT id FROM users ORDER BY id FOR UPDATE");
    const [accounts] = await connection.query(
      `SELECT id, role
       FROM users
       WHERE id = ? AND role IN ('manager', 'employee')
       LIMIT 1
       FOR UPDATE`,
      [userId]
    );

    if (accounts.length === 0) {
      await connection.rollback();
      return null;
    }

    if (!isActive) {
      const [reports] = await connection.query("SELECT user_id FROM user_reporting_relationships WHERE reports_to_user_id = ? LIMIT 1", [userId]);
      if (reports.length) throw Object.assign(new Error("Reassign direct reports before deactivating this reporting manager."), { code: "HAS_REPORTS" });
    }

    await connection.query(
      "UPDATE users SET is_active = ? WHERE id = ? AND role IN ('manager', 'employee')",
      [isActive ? 1 : 0, userId]
    );

    if (!isActive) {
      await connection.query(
        "DELETE FROM sessions WHERE user_id = ?",
        [userId]
      );
    }

    await connection.commit();
    return accounts[0];
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const resetAccountPassword = async ({ adminUserId, targetUserId, currentPassword, newPassword }) => {
  const connection = await db.promise().getConnection();

  try {
    await connection.beginTransaction();

    const [admins] = await connection.query(
      `SELECT id, password
       FROM users
       WHERE id = ? AND role = 'admin'
       LIMIT 1
       FOR UPDATE`,
      [adminUserId]
    );

    if (admins.length === 0 || !(await bcrypt.compare(currentPassword, admins[0].password))) {
      const error = new Error("Admin current password is incorrect.");
      error.code = "ADMIN_PASSWORD_INCORRECT";
      throw error;
    }

    const [targets] = await connection.query(
      `SELECT id, role
       FROM users
       WHERE id = ? AND role IN ('manager', 'employee')
       LIMIT 1
       FOR UPDATE`,
      [targetUserId]
    );

    if (targets.length === 0) {
      const error = new Error("Manager or employee account not found.");
      error.code = "TARGET_ACCOUNT_NOT_FOUND";
      throw error;
    }

    await connection.query(
      `UPDATE users
       SET password = ?
       WHERE id = ? AND role IN ('manager', 'employee')`,
      [await bcrypt.hash(newPassword, 10), targetUserId]
    );
    await connection.query(
      "DELETE FROM sessions WHERE user_id = ?",
      [targetUserId]
    );

    await connection.commit();
    return { role: targets[0].role };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

module.exports = {
  getAccounts,
  getAccountsForExport,
  createManager,
  createEmployee,
  setAccountActive,
  resetAccountPassword,
};
