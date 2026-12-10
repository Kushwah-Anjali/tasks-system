const db = require("../config/db");

const salesScheduleAccessMiddleware = async (req, res, next) => {
  if (req.user?.role === "manager") return next();
  if (!(["employee", "department_manager"].includes(req.user?.role))) return res.status(403).json({ message: "Sales employee access is required.", code: "FORBIDDEN" });
  try {
    const [rows] = await db.promise().query(
      `SELECT u.id FROM users u
       INNER JOIN employees e ON e.user_id = u.id
       INNER JOIN departments d ON d.id = e.department_id
       WHERE u.id = ? AND u.role IN ('employee', 'department_manager') AND u.status = 'approved' AND u.is_active = 1
         AND LOWER(TRIM(d.name)) = 'sales' LIMIT 1`,
      [req.user.id]
    );
    if (!rows.length) return res.status(403).json({ message: "Sales employee access is required.", code: "FORBIDDEN" });
    return next();
  } catch (error) {
    return next(error);
  }
};

module.exports = salesScheduleAccessMiddleware;
