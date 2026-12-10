const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const mysql = require("../node_modules/mysql2/promise");
const bcrypt = require("bcrypt");
const express = require("../node_modules/express");
const cookieParser = require("../node_modules/cookie-parser");

const enabled = process.env.RUN_REPORTING_INTEGRATION === "1";
test("Department Manager reporting, preservation, login, and safeguards on an isolated local database", { skip: !enabled }, async () => {
  const envPath = path.resolve(__dirname, "../.env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST), "integration tests require a loopback DB_HOST");
  const schemaName = `reporting_it_${process.pid}_${Date.now()}`;
  const adminDb = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  let database;
  let schemaCreated = false;
  let httpServer;
  try {
    const [[identity]] = await adminDb.query("SELECT @@hostname AS hostname, @@port AS port, @@read_only AS read_only");
    assert.equal(Number(identity.read_only), 0, "integration target must be a writable local test server");
    const [existing] = await adminDb.query("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [schemaName]);
    assert.equal(existing.length, 0);
    await adminDb.query(`CREATE DATABASE \`${schemaName}\``);
    schemaCreated = true;
    await adminDb.query(`USE \`${schemaName}\``);
    await adminDb.query(`CREATE TABLE users (
      id INT NOT NULL AUTO_INCREMENT, full_name VARCHAR(100) NOT NULL, email VARCHAR(255) NOT NULL UNIQUE,
      phone VARCHAR(20), password VARCHAR(255) NOT NULL, role VARCHAR(50) NOT NULL, status VARCHAR(50) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1, can_manage_attendance TINYINT(1) NOT NULL DEFAULT 0,
      can_manage_team_attendance TINYINT(1) NOT NULL DEFAULT 0, can_review_team_expenses TINYINT(1) NOT NULL DEFAULT 0,
      can_add_team_employees TINYINT(1) NOT NULL DEFAULT 0,
      PRIMARY KEY(id)) ENGINE=InnoDB`);
    await adminDb.query(`CREATE TABLE daily_expenses (
      id BIGINT NOT NULL AUTO_INCREMENT, submitted_by_user_id INT NOT NULL, team_reviewer_user_id INT NULL,
      status VARCHAR(32) NOT NULL, deleted_at TIMESTAMP NULL DEFAULT NULL, PRIMARY KEY(id),
      KEY idx_test_expense_reviewer (team_reviewer_user_id, status, deleted_at)) ENGINE=InnoDB`);
    await adminDb.query("CREATE TABLE departments (id INT NOT NULL AUTO_INCREMENT, name VARCHAR(100) NOT NULL, PRIMARY KEY(id)) ENGINE=InnoDB");
    await adminDb.query(`CREATE TABLE employees (
      id INT NOT NULL AUTO_INCREMENT, user_id INT NOT NULL UNIQUE, registration_number VARCHAR(80) NOT NULL UNIQUE,
      date_of_birth DATE, department_id INT, designation VARCHAR(100), joining_date DATE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(id), CONSTRAINT fk_test_employee_user FOREIGN KEY(user_id) REFERENCES users(id),
      CONSTRAINT fk_test_employee_department FOREIGN KEY(department_id) REFERENCES departments(id)) ENGINE=InnoDB`);
    await adminDb.query(`CREATE TABLE sessions (id INT NOT NULL AUTO_INCREMENT, user_id INT NOT NULL, session_token VARCHAR(128) NOT NULL,
      expires_at DATETIME NOT NULL, PRIMARY KEY(id), UNIQUE KEY(session_token), CONSTRAINT fk_test_session_user FOREIGN KEY(user_id) REFERENCES users(id)) ENGINE=InnoDB`);
    await adminDb.query(`CREATE TABLE attendance (id INT NOT NULL AUTO_INCREMENT, employee_id INT NOT NULL, note VARCHAR(100), PRIMARY KEY(id), CONSTRAINT fk_test_attendance_employee FOREIGN KEY(employee_id) REFERENCES employees(id)) ENGINE=InnoDB`);
    await adminDb.query(`CREATE TABLE tasks (id INT NOT NULL AUTO_INCREMENT, created_by INT NOT NULL, assigned_to INT NOT NULL, title VARCHAR(100), PRIMARY KEY(id), CONSTRAINT fk_test_task_creator FOREIGN KEY(created_by) REFERENCES users(id), CONSTRAINT fk_test_task_assignee FOREIGN KEY(assigned_to) REFERENCES users(id)) ENGINE=InnoDB`);
    await adminDb.query(`CREATE TABLE leads (id INT NOT NULL AUTO_INCREMENT, assigned_to_user_id INT NOT NULL, PRIMARY KEY(id), CONSTRAINT fk_test_lead_assignee FOREIGN KEY(assigned_to_user_id) REFERENCES users(id)) ENGINE=InnoDB`);
    const migration = fs.readFileSync(path.resolve(__dirname, "../migrations/20261208_department_reporting.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const statement of migration.split(";").map((item) => item.trim()).filter(Boolean)) await adminDb.query(statement);
    await adminDb.query("INSERT INTO departments (id, name) VALUES (1, 'Sales'), (2, 'Operations')");
    const passwordHash = await bcrypt.hash("manager-password-123", 10);
    const [managerResult] = await adminDb.query("INSERT INTO users (full_name,email,password,role,status) VALUES ('Test Main Manager','main.manager@example.invalid',?,'manager','approved')", [passwordHash]);
    const managerId = managerResult.insertId;

    process.env.DB_NAME = schemaName;
    const dbPath = require.resolve("../src/config/db");
    delete require.cache[dbPath];
    database = require("../src/config/db");
    const employeeServicePath = require.resolve("../src/services/employeeService");
    const authServicePath = require.resolve("../src/services/authService");
    const adminServicePath = require.resolve("../src/services/adminService");
    delete require.cache[employeeServicePath]; delete require.cache[authServicePath]; delete require.cache[adminServicePath];
    const employees = require(employeeServicePath);
    const auth = require(authServicePath);
    const admins = require(adminServicePath);
    const create = async ({ name, email, role, parent = null, departmentId = 2 }) => employees.createEmployee({
      fullName: name, email, phone: "9876543210", password: "personal-password-123", dateOfBirth: "1990-01-01",
      departmentId, designation: "Analyst", joiningDate: "2024-01-01", role, reportsToUserId: parent, actorUserId: managerId,
    });
    const dmResult = await create({ name: "Test Department Manager", email: "dm@example.invalid", role: "department_manager", parent: managerId });
    const [[dmRow]] = await database.promise().query("SELECT u.id, e.id employee_id FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.email='dm@example.invalid'");
    const employeeResult = await create({ name: "Test Promoted Employee", email: "promote@example.invalid", role: "employee", parent: dmRow.id });
    const [[original]] = await database.promise().query("SELECT u.id,e.id employee_id,e.registration_number,u.password FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.email='promote@example.invalid'");
    await database.promise().query("UPDATE users SET can_manage_attendance=1 WHERE id=?", [original.id]);
    await database.promise().query("INSERT INTO attendance (employee_id,note) VALUES (?,'history-preserved')", [original.employee_id]);
    await database.promise().query("INSERT INTO tasks (created_by,assigned_to,title) VALUES (?,?, 'history-preserved')", [managerId, original.id]);
    await database.promise().query("INSERT INTO leads (assigned_to_user_id) VALUES (?)", [original.id]);
    await database.promise().query("INSERT INTO sessions (user_id,session_token,expires_at) VALUES (?, 'existing-session', DATE_ADD(NOW(), INTERVAL 1 DAY))", [original.id]);
    const updated = await employees.updateEmployee(original.id, {
      fullName: "Test Promoted Employee", email: "promote@example.invalid", phone: "9876543210", registrationNumber: original.registration_number,
      dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true,
      role: "department_manager", reportsToUserId: managerId, actorUserId: managerId,
    });
    assert.equal(Number(updated.id), Number(original.id));
    const [[preserved]] = await database.promise().query(`SELECT u.role,u.can_manage_attendance,u.password,e.id employee_id,e.registration_number,
      (SELECT COUNT(*) FROM attendance WHERE employee_id=e.id) attendance_count,
      (SELECT COUNT(*) FROM tasks WHERE assigned_to=u.id) task_count,
      (SELECT COUNT(*) FROM leads WHERE assigned_to_user_id=u.id) lead_count,
      (SELECT COUNT(*) FROM sessions WHERE user_id=u.id) session_count
      FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.id=?`, [original.id]);
    assert.equal(preserved.role, "department_manager");
    assert.equal(Number(preserved.employee_id), Number(original.employee_id));
    assert.equal(preserved.registration_number, original.registration_number);
    assert.equal(preserved.password, original.password);
    assert.equal(Number(preserved.can_manage_attendance), 1);
    assert.deepEqual([Number(preserved.attendance_count), Number(preserved.task_count), Number(preserved.lead_count), Number(preserved.session_count)], [1, 1, 1, 1]);
    const login = await auth.login({ email: "promote@example.invalid", password: "personal-password-123" });
    assert.equal(login.user.role, "department_manager");
    assert.equal(login.user.can_manage_attendance, true);
    const [[relationship]] = await database.promise().query("SELECT reports_to_user_id FROM user_reporting_relationships WHERE user_id=?", [original.id]);
    assert.equal(Number(relationship.reports_to_user_id), Number(managerId));
    const [[audit]] = await database.promise().query("SELECT actor_user_id,old_role,new_role,old_reports_to_user_id,new_reports_to_user_id FROM user_role_reporting_events WHERE user_id=? AND event_type='changed' ORDER BY id DESC LIMIT 1", [original.id]);
    assert.equal(Number(audit.actor_user_id), Number(managerId));
    assert.equal(audit.old_role, "employee"); assert.equal(audit.new_role, "department_manager");
    assert.equal(Number(audit.old_reports_to_user_id), Number(dmRow.id)); assert.equal(Number(audit.new_reports_to_user_id), Number(managerId));

    const app = express(); app.use(express.json()); app.use(cookieParser()); app.use("/employees", require("../src/routes/employeeRoutes")); app.use("/tasks", require("../src/routes/taskRoutes")); app.use("/leads", require("../src/routes/leadRoutes")); app.use("/dashboard", require("../src/routes/dashboardRoutes"));
    await new Promise((resolve, reject) => { httpServer = app.listen(0, "127.0.0.1", resolve); httpServer.once("error", reject); });
    const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
    const managerLogin = await auth.login({ email: "main.manager@example.invalid", password: "manager-password-123" });
    const deniedList = await fetch(`${baseUrl}/employees`, { headers: { Cookie: `session=${login.sessionToken}` } });
    assert.equal(deniedList.status, 403, "Department Manager cannot use employee management endpoints");
    for (const pathName of ["/tasks", "/leads", "/dashboard/stats"]) {
      const companyWide = await fetch(`${baseUrl}${pathName}`, { headers: { Cookie: `session=${login.sessionToken}` } });
      assert.equal(companyWide.status, 403, `${pathName} remains main-manager only`);
    }
    const deniedRoleChange = await fetch(`${baseUrl}/employees/${original.id}`, { method: "PATCH", headers: { Cookie: `session=${login.sessionToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ fullName: "Test Promoted Employee", email: "promote@example.invalid", registrationNumber: original.registration_number, isActive: true, role: "employee", reports_to_user_id: null }) });
    assert.equal(deniedRoleChange.status, 403);
    const managerList = await fetch(`${baseUrl}/employees`, { headers: { Cookie: `session=${managerLogin.sessionToken}` } });
    assert.equal(managerList.status, 200, "main manager retains existing employee-management access");
    const forgedPermission = await fetch(`${baseUrl}/employees/${original.id}`, { method: "PATCH", headers: { Cookie: `session=${managerLogin.sessionToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ fullName: "Test Promoted Employee", email: "promote@example.invalid", registrationNumber: original.registration_number, isActive: true, role: "department_manager", reports_to_user_id: managerId, can_manage_attendance: false }) });
    assert.equal(forgedPermission.status, 400, "role/report endpoint rejects forged attendance permission changes");
    const [[permissionAfterForgery]] = await database.promise().query("SELECT can_manage_attendance FROM users WHERE id=?", [original.id]);
    assert.equal(Number(permissionAfterForgery.can_manage_attendance), 1);
    const createPayload = (name, email, role, parentId) => ({ full_name: name, email, phone: "9876543210", password: "temporary-password-123", confirm_password: "temporary-password-123", date_of_birth: "1990-01-01", department_id: 2, designation: "Analyst", joining_date: "2024-01-01", role, reports_to_user_id: parentId });
    const createdDmResponse = await fetch(`${baseUrl}/employees`, { method: "POST", headers: { Cookie: `session=${managerLogin.sessionToken}`, "Content-Type": "application/json" }, body: JSON.stringify(createPayload("HTTP Department Manager", "http-dm@example.invalid", "department_manager", managerId)) });
    assert.equal(createdDmResponse.status, 201);
    const [[httpDm]] = await database.promise().query("SELECT id FROM users WHERE email='http-dm@example.invalid'");
    const createdEmployeeResponse = await fetch(`${baseUrl}/employees`, { method: "POST", headers: { Cookie: `session=${managerLogin.sessionToken}`, "Content-Type": "application/json" }, body: JSON.stringify(createPayload("HTTP Employee", "http-employee@example.invalid", "employee", httpDm.id)) });
    assert.equal(createdEmployeeResponse.status, 201);
    const [[httpEmployee]] = await database.promise().query("SELECT u.id,e.id employee_id,e.registration_number FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.email='http-employee@example.invalid'");
    const promoteHttp = await fetch(`${baseUrl}/employees/${httpEmployee.id}`, { method: "PATCH", headers: { Cookie: `session=${managerLogin.sessionToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ fullName: "HTTP Employee", email: "http-employee@example.invalid", phone: "9876543210", registrationNumber: httpEmployee.registration_number, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "department_manager", reports_to_user_id: managerId }) });
    assert.equal(promoteHttp.status, 200);
    const refreshedResponse = await fetch(`${baseUrl}/employees`, { headers: { Cookie: `session=${managerLogin.sessionToken}` } });
    const refreshedEmployees = await refreshedResponse.json();
    const convertedApiRow = refreshedEmployees.employees.find((row) => Number(row.id) === Number(httpEmployee.id));
    assert.equal(convertedApiRow.role, "department_manager");
    assert.equal(Number(convertedApiRow.employee_id), Number(httpEmployee.employee_id));
    assert.equal(convertedApiRow.registration_number, httpEmployee.registration_number);
    assert.equal(convertedApiRow.reports_to_name, "Test Main Manager");

    const secondDm = await create({ name: "Second Department Manager", email: "dm2@example.invalid", role: "department_manager", parent: managerId });
    const [[secondDmRow]] = await database.promise().query("SELECT id FROM users WHERE email='dm2@example.invalid'");
    await create({ name: "Reporting Employee", email: "report@example.invalid", role: "employee", parent: original.id });
    const [[child]] = await database.promise().query("SELECT u.id,e.registration_number FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.email='report@example.invalid'");
    const childInput = { fullName: "Reporting Employee", email: "report@example.invalid", phone: "9876543210", registrationNumber: child.registration_number, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "employee", actorUserId: managerId };
    await employees.updateEmployee(child.id, { ...childInput, reportsToUserId: secondDmRow.id });
    const [[reassigned]] = await database.promise().query("SELECT reports_to_user_id FROM user_reporting_relationships WHERE user_id=?", [child.id]);
    assert.equal(Number(reassigned.reports_to_user_id), Number(secondDmRow.id));

    const [beforeInvalid] = await database.promise().query("SELECT COUNT(*) total FROM users");
    await assert.rejects(create({ name: "Invalid Parent", email: "invalid-parent@example.invalid", role: "employee", parent: managerId }), { code: "INVALID_REPORTING" });
    await assert.rejects(employees.updateEmployee(original.id, { fullName: "Test Promoted Employee", email: "promote@example.invalid", phone: "9876543210", registrationNumber: original.registration_number, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "department_manager", reportsToUserId: original.id, actorUserId: managerId }), { code: "INVALID_REPORTING" });
    await assert.rejects(employees.updateEmployee(secondDmRow.id, { fullName: "Second Department Manager", email: "dm2@example.invalid", phone: "9876543210", registrationNumber: secondDm.registrationNumber, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "department_manager", reportsToUserId: original.id, actorUserId: managerId }), { code: "INVALID_REPORTING" }, "Department Manager to Department Manager links are rejected, preventing a cycle shape");
    await assert.rejects(employees.updateEmployee(secondDmRow.id, { fullName: "Second Department Manager", email: "dm2@example.invalid", phone: "9876543210", registrationNumber: secondDm.registrationNumber, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "employee", reportsToUserId: managerId, actorUserId: managerId }), { code: "HAS_REPORTS" });
    await assert.rejects(employees.deactivateEmployee(secondDmRow.id), { code: "HAS_REPORTS" });
    const [[afterInvalid]] = await database.promise().query("SELECT COUNT(*) total FROM users");
    assert.equal(Number(afterInvalid.total), Number(beforeInvalid[0].total), "rejected creates leave no partial account");
    await assert.rejects(employees.updateEmployee(secondDmRow.id, { fullName: "Second Department Manager", email: "dm2@example.invalid", phone: "9876543210", registrationNumber: secondDm.registrationNumber, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: false, role: "department_manager", reportsToUserId: managerId, actorUserId: managerId }), { code: "HAS_REPORTS" });
    await assert.rejects(admins.setAccountActive(managerId, false), { code: "HAS_REPORTS" });

    const [spareManagerResult] = await database.promise().query("INSERT INTO users (full_name,email,password,role,status) VALUES ('Concurrent Main Manager','concurrent-manager@example.invalid',?,'manager','approved')", [passwordHash]);
    await create({ name: "Concurrent Department Manager", email: "concurrent-dm@example.invalid", role: "department_manager", parent: managerId });
    const [[concurrentDm]] = await database.promise().query("SELECT u.id,e.registration_number FROM users u INNER JOIN employees e ON e.user_id=u.id WHERE u.email='concurrent-dm@example.invalid'");
    const simultaneous = await Promise.allSettled([
      employees.updateEmployee(concurrentDm.id, { fullName: "Concurrent Department Manager", email: "concurrent-dm@example.invalid", phone: "9876543210", registrationNumber: concurrentDm.registration_number, dateOfBirth: "1990-01-01", departmentId: 2, designation: "Analyst", joiningDate: "2024-01-01", isActive: true, role: "department_manager", reportsToUserId: spareManagerResult.insertId, actorUserId: managerId }),
      admins.setAccountActive(spareManagerResult.insertId, false),
    ]);
    const [[concurrentParent]] = await database.promise().query("SELECT u.is_active,r.reports_to_user_id FROM users u LEFT JOIN user_reporting_relationships r ON r.user_id=? WHERE u.id=?", [concurrentDm.id, spareManagerResult.insertId]);
    assert.ok(Number(concurrentParent.is_active) === 0 ? concurrentParent.reports_to_user_id == null : true, "a concurrent deactivate and assignment cannot leave a child under an inactive parent");
    assert.ok(simultaneous.some((item) => item.status === "fulfilled"));

    const [inactiveParent] = await database.promise().query("INSERT INTO users (full_name,email,password,role,status,is_active) VALUES ('Inactive Manager','inactive@example.invalid',?,'manager','approved',0)", [passwordHash]);
    await assert.rejects(create({ name: "Inactive Parent", email: "inactive-child@example.invalid", role: "department_manager", parent: inactiveParent.insertId }), { code: "INVALID_REPORTING" });
    const [unapprovedParent] = await database.promise().query("INSERT INTO users (full_name,email,password,role,status) VALUES ('Unapproved Manager','unapproved@example.invalid',?,'manager','pending')", [passwordHash]);
    await assert.rejects(create({ name: "Unapproved Parent", email: "unapproved-child@example.invalid", role: "department_manager", parent: unapprovedParent.insertId }), { code: "INVALID_REPORTING" });
    assert.ok(dmResult.registrationNumber.startsWith("EMP-"));
    assert.ok(employeeResult.registrationNumber.startsWith("EMP-"));
    assert.ok(secondDm.registrationNumber.startsWith("EMP-"));
  } finally {
    if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
    if (database) await database.end();
    if (schemaCreated) await adminDb.query(`DROP DATABASE \`${schemaName}\``);
    await adminDb.end();
  }
});
