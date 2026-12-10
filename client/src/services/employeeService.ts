import api from "./api";

import type {
    Employee,
    EmployeeApiResponse,
    EmployeeStatus,
    UpdateEmployeeInput,
} from "../types/employee";

interface GetEmployeesResponse {
    employees: EmployeeApiResponse[];
}

export interface ReportingOption { id: number; full_name: string; role: "manager" | "department_manager"; }
export const getReportingOptions = async (): Promise<ReportingOption[]> => (await api.get<{ managers: ReportingOption[] }>("/employees/reporting-options")).data.managers;

export interface CreateEmployeePayload {
    full_name: string;
    email: string;
    phone: string;
    password: string;
    confirm_password: string;
    date_of_birth: string;
    department_id: number;
    designation: string;
    joining_date: string;
    role: "employee" | "department_manager";
    reports_to_user_id: number | null;
}

interface CreateEmployeeResponse {
    message: string;
    registrationNumber: string;
}

export const createEmployee = async (payload: CreateEmployeePayload) => {
    const response = await api.post<CreateEmployeeResponse>("/employees", payload);
    return response.data;
};

interface UpdateAttendancePermissionResponse {
    message: string;
}

const mapEmployee = (
    employee: EmployeeApiResponse
): Employee => {
    const status: EmployeeStatus =
        Number(employee.is_active) === 1
            ? "Active"
            : "Inactive";

    return {
        id: employee.id,
        employeeId: employee.employee_id,
        fullName: employee.full_name,
        email: employee.email,
        phone: employee.phone,
        dateOfBirth: employee.date_of_birth,
        departmentId: employee.department_id,
        registrationNumber:
            employee.registration_number,
        department: employee.department,
        designation: employee.designation,
        joiningDate: employee.joining_date,
        status,
        canManageAttendance:
            employee.can_manage_attendance === true ||
            Number(employee.can_manage_attendance) === 1,
        canManageTeamAttendance: employee.can_manage_team_attendance === true || Number(employee.can_manage_team_attendance) === 1,
        canReviewTeamExpenses: employee.can_review_team_expenses === true || Number(employee.can_review_team_expenses) === 1,
        canAddTeamEmployees: employee.can_add_team_employees === true || Number(employee.can_add_team_employees) === 1,
        role: employee.role,
        reportsToUserId: employee.reports_to_user_id,
        reportsToName: employee.reports_to_name,
    };
};

export const getEmployees =
    async (): Promise<Employee[]> => {
        const response =
            await api.get<GetEmployeesResponse>(
                "/employees"
            );

        return response.data.employees.map(
            mapEmployee
        );
    };

export const updateAttendancePermission = async (
    userId: number,
    canManageAttendance: boolean
): Promise<string> => {
    const response =
        await api.patch<UpdateAttendancePermissionResponse>(
            `/employees/${userId}/attendance-permission`,
            { canManageAttendance }
        );

    return response.data.message;
};

export const updateTeamPermissions = async (userId:number, permissions:{canManageTeamAttendance:boolean;canReviewTeamExpenses:boolean;canAddTeamEmployees:boolean}) =>
    (await api.patch(`/employees/${userId}/team-permissions`, permissions)).data;

export const updateEmployee = async (userId: number, data: UpdateEmployeeInput): Promise<Employee> => {
    const response = await api.patch<{ employee: EmployeeApiResponse }>(`/employees/${userId}`, data);
    return mapEmployee(response.data.employee);
};
export const deactivateEmployee = async (userId: number): Promise<Employee> => {
    const response = await api.patch<{ employee: EmployeeApiResponse }>(`/employees/${userId}/deactivate`);
    return mapEmployee(response.data.employee);
};
