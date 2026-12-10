const attendanceManagerMiddleware = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({
            message: "Authentication required",
        });
    }

    if (!req.user.can_manage_attendance && !(req.user.role === "department_manager" && req.user.can_manage_team_attendance === true)) {
        return res.status(403).json({
            message: "You do not have permission to manage attendance",
        });
    }

    next();
};

module.exports = attendanceManagerMiddleware;
