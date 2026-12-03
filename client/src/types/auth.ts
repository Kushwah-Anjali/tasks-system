export type UserRole =
    | "manager"
    | "employee"
    | "admin";

export interface AuthUser {
    id: number;
    full_name: string;
    email: string;
    role: UserRole;
    department?: string | null;
    can_manage_attendance: boolean;
}

export interface LoginResponse {
    message: string;
    user: AuthUser;
}
