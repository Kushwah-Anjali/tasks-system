const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcrypt");

const databasePath = require.resolve("../src/config/db");
const employeeServicePath = require.resolve("../src/services/employeeService");
const insertedValues = [];
const reportingValues = [];
const connection = {
  async beginTransaction() {},
  async query(sql, params) {
    if (sql.includes("SELECT id FROM users ORDER BY id FOR UPDATE")) return [[], []];
    if (sql.includes("SELECT id, role, status, is_active FROM users WHERE id = ?")) return [[{ id: params[0], role: "manager", status: "approved", is_active: 1 }], []];
    if (sql.includes("SELECT reports_to_user_id FROM user_reporting_relationships WHERE user_id = ? LIMIT 1")) return [[], []];
    if (sql.includes("FROM departments")) return [[{ id: 3 }], []];
    if (sql.includes("SELECT id FROM users WHERE email")) return [[], []];
    if (sql.includes("INSERT INTO users")) {
      insertedValues.push(params);
      return [{ insertId: 81 }, []];
    }
    if (sql.includes("INSERT INTO employees")) return [{ insertId: 19 }, []];
    if (sql.includes("INSERT INTO user_role_reporting_events")) return [{ insertId: 1 }, []];
    if (sql.includes("INSERT INTO user_reporting_relationships")) {
      reportingValues.push(params);
      return [{ affectedRows: 1 }, []];
    }
    throw new Error(`Unexpected SQL in unit test: ${sql}`);
  },
  async commit() {},
  async rollback() {},
  release() {},
};
const fakeDb = { promise: () => ({ getConnection: async () => connection }) };
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: fakeDb,
};
delete require.cache[employeeServicePath];
const employeeService = require(employeeServicePath);

test("employee initial password is hashed before the user insert", async () => {
  insertedValues.length = 0;
  const plainPassword = "temporary-123";
  const result = await employeeService.createEmployee({
    fullName: "Test Employee",
    email: "employee@example.invalid",
    phone: "1234567890",
    password: plainPassword,
    dateOfBirth: "1990-01-01",
    departmentId: 3,
    designation: "Analyst",
    joiningDate: "2025-01-01",
    role: "employee",
    actorUserId: 9,
  });

  const savedHash = insertedValues[0][3];
  assert.equal(result.registrationNumber.startsWith("EMP-"), true);
  assert.notEqual(savedHash, plainPassword);
  assert.equal(await bcrypt.compare(plainPassword, savedHash), true);
  assert.equal(insertedValues[0][4], "employee");
});

test("Department Manager creation stores the selected role and direct manager", async () => {
  insertedValues.length = 0;
  reportingValues.length = 0;
  const result = await employeeService.createEmployee({
    fullName: "Test Department Manager", email: "department-manager@example.invalid", phone: "1234567890",
    password: "temporary-123", dateOfBirth: "1990-01-01", departmentId: 3, designation: "Lead", joiningDate: "2025-01-01",
    role: "department_manager", reportsToUserId: 99, actorUserId: 9,
  });
  assert.equal(result.registrationNumber.startsWith("EMP-"), true);
  assert.equal(insertedValues[0][4], "department_manager");
  assert.deepEqual(reportingValues, [[81, 99]]);
});
