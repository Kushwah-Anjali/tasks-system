const db = require("../config/db");
const { businessDateISO } = require("../utils/businessDateTime");

const getMyTeam = async (managerUserId) => {
  const [rows] = await db.promise().query(`
    SELECT e.id AS employee_id, u.id AS user_id, u.full_name, u.email, u.phone,
           u.role, e.registration_number, e.designation, e.department_id,
           d.name AS department, u.is_active,
           a.status AS today_attendance, a.is_late AS today_is_late
    FROM user_reporting_relationships r
    INNER JOIN users u ON u.id = r.user_id
    INNER JOIN employees e ON e.user_id = u.id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN attendance a ON a.employee_id = e.id AND a.attendance_date = ?
    WHERE r.reports_to_user_id = ? AND u.role = 'employee' AND u.status = 'approved' AND u.is_active = 1
    ORDER BY u.full_name, u.id`, [businessDateISO(), managerUserId]);
  return rows;
};

module.exports = { getMyTeam };
