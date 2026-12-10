const bcrypt = require("bcrypt");
const crypto = require("crypto");

const db = require("../config/db");

const login = async ({ email, password }) => {
    const normalizedEmail = email.trim().toLowerCase();

    const [users] = await db.promise().query(
        `SELECT
            id,
            full_name,
            email,
            password,
            role,
            status,
            is_active,
            can_manage_attendance,
            can_manage_team_attendance,
            can_review_team_expenses,
            can_add_team_employees,
            (SELECT d.name FROM employees e INNER JOIN departments d ON d.id = e.department_id WHERE e.user_id = users.id LIMIT 1) AS department
         FROM users
         WHERE email = ?
         LIMIT 1`,
        [normalizedEmail]
    );

    if (users.length === 0) {
        throw new Error("Invalid email or password");
    }

    const user = users[0];

    const isPasswordCorrect = await bcrypt.compare(
        password,
        user.password
    );

    if (!isPasswordCorrect) {
        throw new Error("Invalid email or password");
    }

    if (user.status !== "approved") {
        throw new Error("Your account is pending approval");
    }

    if (Number(user.is_active) !== 1) {
        throw new Error("Your account is disabled");
    }

    const sessionToken = crypto
        .randomBytes(32)
        .toString("hex");

    const sessionTokenHash = crypto
        .createHash("sha256")
        .update(sessionToken)
        .digest("hex");

    const expiresAt = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000
    );

    await db.promise().query(
        `INSERT INTO sessions
            (user_id, session_token, expires_at)
         VALUES (?, ?, ?)`,
        [user.id, sessionTokenHash, expiresAt]
    );

    return {
        message: "Login successful",
        sessionToken,
        user: {
            id: user.id,
            full_name: user.full_name,
            email: user.email,
            role: user.role,
            department: user.department || null,
            can_manage_attendance:
                Number(user.can_manage_attendance) === 1,
            can_manage_team_attendance: Number(user.can_manage_team_attendance) === 1,
            can_review_team_expenses: Number(user.can_review_team_expenses) === 1,
            can_add_team_employees: Number(user.can_add_team_employees) === 1,
        },
    };
};

const getSessionUser = async (userId) => {
    const [users] = await db.promise().query(
        `SELECT id,full_name,email,role,can_manage_attendance,can_manage_team_attendance,can_review_team_expenses,can_add_team_employees,
            (SELECT d.name FROM employees e INNER JOIN departments d ON d.id=e.department_id WHERE e.user_id=users.id LIMIT 1) AS department
         FROM users WHERE id=? AND status='approved' AND is_active=1 LIMIT 1`,
        [userId]
    );
    if (!users[0]) return null;
    const user = users[0];
    return { id:user.id,full_name:user.full_name,email:user.email,role:user.role,department:user.department||null,
        can_manage_attendance:Number(user.can_manage_attendance)===1,can_manage_team_attendance:Number(user.can_manage_team_attendance)===1,
        can_review_team_expenses:Number(user.can_review_team_expenses)===1,can_add_team_employees:Number(user.can_add_team_employees)===1 };
};

const logout = async (sessionToken) => {
    const sessionTokenHash = crypto
        .createHash("sha256")
        .update(sessionToken)
        .digest("hex");

    await db.promise().query(
        "DELETE FROM sessions WHERE session_token = ?",
        [sessionTokenHash]
    );
};

const changePassword = async ({ userId, currentPassword, newPassword }) => {
    const connection = await db.promise().getConnection();

    try {
        await connection.beginTransaction();
        const [users] = await connection.query(
            "SELECT password FROM users WHERE id = ? LIMIT 1 FOR UPDATE",
            [userId]
        );

        if (users.length === 0) {
            const error = new Error("Account not found.");
            error.code = "ACCOUNT_NOT_FOUND";
            throw error;
        }

        const passwordHash = users[0].password;
        if (!(await bcrypt.compare(currentPassword, passwordHash))) {
            const error = new Error("Current password is incorrect.");
            error.code = "CURRENT_PASSWORD_INCORRECT";
            throw error;
        }

        if (await bcrypt.compare(newPassword, passwordHash)) {
            const error = new Error("Choose a new password different from your current password.");
            error.code = "SAME_PASSWORD";
            throw error;
        }

        const newPasswordHash = await bcrypt.hash(newPassword, 10);
        await connection.query(
            "UPDATE users SET password = ? WHERE id = ?",
            [newPasswordHash, userId]
        );
        await connection.query(
            "DELETE FROM sessions WHERE user_id = ?",
            [userId]
        );
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

module.exports = {
    login,
    getSessionUser,
    logout,
    changePassword,
};
