export type UserRole =
    | "manager"
    | "employee"
    | "department_manager"
    | "admin";

export interface AuthUser {
    id: number;
    full_name: string;
    email: string;
    role: UserRole;
    department?: string | null;
    can_manage_attendance: boolean;
    can_manage_team_attendance?: boolean;
    can_review_team_expenses?: boolean;
    can_add_team_employees?: boolean;
}

export interface LoginResponse {
    message: string;
    user: AuthUser;
}
