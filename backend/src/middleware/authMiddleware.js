const crypto = require("crypto");
const db = require("../config/db");

const authMiddleware = async (req, res, next) => {
    try {
        const sessionToken = req.cookies?.session;

        // No session cookie was included in the request
        if (!sessionToken) {
            return res.status(401).json({
                message: "Authentication required",
            });
        }

        // Hash the received token because the database
        // stores the hashed session token
        const sessionTokenHash = crypto
            .createHash("sha256")
            .update(sessionToken)
            .digest("hex");

        const [sessions] = await db.promise().query(
            `SELECT
                sessions.user_id,
                users.role,
                users.status,
                users.is_active,
                users.can_manage_attendance
                ,users.can_manage_team_attendance
                ,users.can_review_team_expenses
                ,users.can_add_team_employees
             FROM sessions
             INNER JOIN users
                ON users.id = sessions.user_id
             WHERE sessions.session_token = ?
               AND sessions.expires_at > NOW()
             LIMIT 1`,
            [sessionTokenHash]
        );

        if (sessions.length === 0) {
            return res.status(401).json({
                message: "Invalid or expired session",
            });
        }

        const session = sessions[0];

        if (
            session.status !== "approved" ||
            Number(session.is_active) !== 1
        ) {
            return res.status(403).json({
                message: "Account is not active",
            });
        }

        // Make the authenticated user available
        // to the next middleware and controller
        req.user = {
            id: session.user_id,
            role: session.role,
            can_manage_attendance:
                Number(session.can_manage_attendance) === 1,
            can_manage_team_attendance: Number(session.can_manage_team_attendance) === 1,
            can_review_team_expenses: Number(session.can_review_team_expenses) === 1,
            can_add_team_employees: Number(session.can_add_team_employees) === 1,
        };

        return next();
    } catch (error) {
        console.error("Authentication error:", error);

        return res.status(500).json({
            message: "Authentication failed",
        });
    }
};

module.exports = authMiddleware;
