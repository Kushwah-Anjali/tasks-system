import type { ReactNode } from "react";

import { Navigate } from "react-router-dom";

import type { UserRole } from "../../types/auth";

import { getCurrentUser } from "../../utils/authStorage";

interface ProtectedRouteProps {
    allowedRole?: UserRole;
    requireAttendanceView?: boolean;
    requiredDepartment?: string;
    children: ReactNode;
}

export default function ProtectedRoute({
    allowedRole,
    requireAttendanceView = false,
    requiredDepartment,
    children,
}: ProtectedRouteProps) {
    const user = getCurrentUser();

    if (!user) {
        return (
            <Navigate
                to="/login"
                replace
            />
        );
    }

    const destination = user.role === "admin"
        ? "/admin/accounts"
        : user.role === "manager"
            ? "/dashboard"
            : "/employee-dashboard";

    const roleAllowed = !allowedRole || user.role === allowedRole || (allowedRole === "employee" && user.role === "department_manager");
    if (!roleAllowed) {
        return (
            <Navigate
                to={destination}
                replace
            />
        );
    }

    if (
        requireAttendanceView &&
        user.role !== "manager" &&
        user.can_manage_attendance !== true && !(user.role === "department_manager" && user.can_manage_team_attendance === true)
    ) {
        return (
            <Navigate
                to={destination}
                replace
            />
        );
    }

    if (requiredDepartment && (!(["employee", "department_manager"].includes(user.role)) || user.department?.trim().toLowerCase() !== requiredDepartment.trim().toLowerCase())) {
        return <Navigate to={destination} replace />;
    }

    return children;
}
