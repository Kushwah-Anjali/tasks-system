const db = require("../config/db");
const noAccess = () => Object.assign(new Error("You do not have permission to access this employee's attendance."), { statusCode: 403 });
const getOwnEmployeeIdentity = async (userId) => {
    const [rows] = await db.promise().query(`SELECT e.id AS employee_id,u.full_name,u.email,d.name AS department,e.designation
      FROM employees e INNER JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id WHERE u.id=? AND u.role IN ('employee','department_manager') LIMIT 1`, [userId]);
    return rows[0] || null;
};
const authorizeEmployee = async (employeeId, user) => {
    const [rows] = await db.promise().query("SELECT e.user_id FROM employees e WHERE e.id=? LIMIT 1", [employeeId]);
    const ownerId = rows[0]?.user_id;
    if (!ownerId) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
    if (user.role === "manager" || user.can_manage_attendance === true || Number(ownerId) === Number(user.id)) return;
    if (user.role === "department_manager" && user.can_manage_team_attendance === true) {
        const [reports] = await db.promise().query("SELECT 1 FROM user_reporting_relationships WHERE user_id=? AND reports_to_user_id=? LIMIT 1", [ownerId,user.id]);
        if (reports.length) return;
    }
    throw noAccess();
};

const markAttendance = async ({
    employeeId,
    attendanceDate,
    status,
    isLate,
    lateTime,
    markedBy,
    teamScopeUserId = null,
}) => {
    const connection = db.promise();

    // Make sure employee exists
    const [employees] = await connection.query(
        `SELECT e.id, e.user_id FROM employees e WHERE e.id = ? LIMIT 1`,
        [employeeId]
    );

    if (employees.length === 0) {
        throw new Error("Employee not found");
    }
    if (teamScopeUserId !== null) {
        const [reports] = await connection.query("SELECT 1 FROM user_reporting_relationships WHERE user_id=? AND reports_to_user_id=? LIMIT 1", [employees[0].user_id,teamScopeUserId]);
        if (!reports.length) throw noAccess();
    }

    let finalIsLate = isLate ? 1 : 0;
    let finalLateTime = lateTime || null;

    // An absent employee cannot be late
    if (status === "absent") {
        finalIsLate = 0;
        finalLateTime = null;
    }

    // If Late is not selected, don't save a late time
    if (!finalIsLate) {
        finalLateTime = null;
    }

    await connection.query(
        `INSERT INTO attendance
            (
                employee_id,
                attendance_date,
                status,
                is_late,
                late_time,
                marked_by
            )
         VALUES (?, ?, ?, ?, ?, ?)

         ON DUPLICATE KEY UPDATE
            status = VALUES(status),
            is_late = VALUES(is_late),
            late_time = VALUES(late_time),
            marked_by = VALUES(marked_by)`,
        [
            employeeId,
            attendanceDate,
            status,
            finalIsLate,
            finalLateTime,
            markedBy,
        ]
    );

    const [attendance] = await connection.query(
        `SELECT
            id,
            employee_id,
            attendance_date,
            status,
            is_late,
            late_time,
            marked_by
         FROM attendance
         WHERE employee_id = ?
           AND attendance_date = ?
         LIMIT 1`,
        [employeeId, attendanceDate]
    );

    return attendance[0];
};


/**
 * Get all employees with their attendance
 * for one selected date.
 *
 * LEFT JOIN is important:
 * employees without attendance will still appear.
 */
const getDailyAttendance = async (attendanceDate, limit = null, sortBy = "employee", sortDirection = "asc", teamScopeUserId = null) => {
    const connection = db.promise();
    const sortColumns = {
        employee: "users.full_name",
        department: "departments.name",
        designation: "employees.designation",
        // Stable status order: Not marked, Present, Half Day, Absent.
        status: "FIELD(COALESCE(attendance.status, 'not_marked'), 'not_marked', 'present', 'half_day', 'absent')",
        late: "COALESCE(attendance.is_late, 0)",
    };
    if (!Object.hasOwn(sortColumns, sortBy) || !["asc", "desc"].includes(sortDirection)) throw Object.assign(new Error("Unsupported attendance sort option."), { statusCode: 400 });

   const [employees] = await connection.query(
    `SELECT
        employees.id AS employee_id,
        users.full_name,
        users.email,
        employees.designation,
        departments.name AS department,

        attendance.id AS attendance_id,
        attendance.attendance_date,
        attendance.status,
        attendance.is_late,
        attendance.late_time,
        attendance.marked_by,

        marker.full_name AS marked_by_name

     FROM employees

     INNER JOIN users
        ON users.id = employees.user_id

     LEFT JOIN departments
        ON departments.id = employees.department_id

     LEFT JOIN attendance
        ON attendance.employee_id = employees.id
        AND attendance.attendance_date = ?

     LEFT JOIN users AS marker
        ON marker.id = attendance.marked_by

     WHERE users.is_active = 1
       ${teamScopeUserId === null ? "" : "AND users.id IN (SELECT r.user_id FROM user_reporting_relationships r WHERE r.reports_to_user_id = ?)"}

     ORDER BY (${sortColumns[sortBy]} IS NULL) ASC, ${sortColumns[sortBy]} ${sortDirection.toUpperCase()}, employees.id ASC${limit === null ? "" : " LIMIT ?"}`,
    teamScopeUserId === null ? (limit === null ? [attendanceDate] : [attendanceDate, limit]) : (limit === null ? [attendanceDate, teamScopeUserId] : [attendanceDate, teamScopeUserId, limit])
);

    return employees;
};


/**
 * Get attendance history for one employee.
 */
const getEmployeeAttendance = async (
    employeeId,
    year,
    month,
    limit = null,
    user = {}
) => {
    await authorizeEmployee(employeeId, user);
    const connection = db.promise();

    const [attendance] = await connection.query(
        `SELECT
            attendance.id,
            attendance.employee_id,
            attendance.attendance_date,
            attendance.status,
            attendance.is_late,
            attendance.late_time,
            attendance.marked_by,
            marker.full_name AS marked_by_name

         FROM attendance

         LEFT JOIN users AS marker
            ON marker.id = attendance.marked_by

         WHERE attendance.employee_id = ?
           AND YEAR(attendance.attendance_date) = ?
           AND MONTH(attendance.attendance_date) = ?

         ORDER BY attendance.attendance_date DESC${limit === null ? "" : " LIMIT ?"}`,
        limit === null ? [employeeId, year, month] : [employeeId, year, month, limit]
    );

    return attendance;
};

const getEmployeeAttendanceSummary = async (
  employeeId,
  year,
    month,
    user = {}
) => {
  await authorizeEmployee(employeeId, user);
  const connection = db.promise();

  const [summary] = await connection.query(
    `SELECT
        SUM(status = 'present') AS present,
        SUM(status = 'absent') AS absent,
        SUM(status = 'half_day') AS half_day,
        SUM(is_late = 1) AS late,
        COUNT(*) AS total_marked_days
     FROM attendance
     WHERE employee_id = ?
       AND YEAR(attendance_date) = ?
       AND MONTH(attendance_date) = ?`,
    [employeeId, year, month]
  );

  const data = summary[0];

  return {
    present: Number(data.present) || 0,
    absent: Number(data.absent) || 0,
    half_day: Number(data.half_day) || 0,
    late: Number(data.late) || 0,
    total_marked_days: Number(data.total_marked_days) || 0,
  };
};
module.exports = {
    getOwnEmployeeIdentity,
    markAttendance,
    getDailyAttendance,
    getEmployeeAttendance,
    getEmployeeAttendanceSummary,
};
