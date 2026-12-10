import { useCallback, useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import AttendanceDateSelector from "../components/attendance/AttendanceDateSelector";
import AttendanceHistoryModal from "../components/attendance/AttendanceHistoryModal";
import AttendanceTable from "../components/attendance/AttendanceTable";
import ExportExcelButton from "../components/ui/ExportExcelButton";
import DashboardLayout from "../components/layout/DashboardLayout";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import {
    getDailyAttendance,
    markAttendance,
} from "../services/attendanceService";
import type {
    AttendanceDraft,
    AttendanceEmployee,
    AttendanceStatus,
} from "../types/attendance";
import { getCurrentUser } from "../utils/authStorage";
import { businessDateISO } from "../utils/businessDateTime";

const getTodayIso = (): string => businessDateISO();

const emptyEntry = (): AttendanceDraft => ({
    status: null,
    isLate: false,
    lateTime: "",
    hasExistingRecord: false,
});

type AttendanceStatusFilter = AttendanceStatus | "all";
const validDateParam = (value: string | null): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const statusParam = (value: string | null): AttendanceStatusFilter =>
    value === "present" || value === "absent" || value === "half_day" ? value : "all";

export default function AttendanceManagement() {
    const user = getCurrentUser();
    const today = getTodayIso();
    const [searchParams, setSearchParams] = useSearchParams();
    const dateFromUrl = searchParams.get("date");
    const selectedDate = validDateParam(dateFromUrl) && dateFromUrl <= today ? dateFromUrl : today;
    const statusFilter = statusParam(searchParams.get("status"));
    const [employees, setEmployees] = useState<
        AttendanceEmployee[]
    >([]);
    const [entries, setEntries] = useState<
        Record<number, AttendanceDraft>
    >({});
    const [isLoading, setIsLoading] =
        useState(true);
    const [savingEmployeeId, setSavingEmployeeId] =
        useState<number | null>(null);
    const [historyEmployee, setHistoryEmployee] =
        useState<AttendanceEmployee | null>(null);
    const [attendanceSort, setAttendanceSort] = useState<{ sortBy: "employee" | "department" | "designation" | "status" | "late"; direction: "asc" | "desc" }>({ sortBy: "employee", direction: "asc" });
    const [errorMessage, setErrorMessage] =
        useState("");

    const loadAttendance = useCallback(async () => {
        try {
            setIsLoading(true);
            setErrorMessage("");

            const dailyAttendance =
                await getDailyAttendance(selectedDate);

            const attendanceEmployees =
                dailyAttendance.map((record) => ({
                    employeeId: record.employee_id,
                    fullName: record.full_name,
                    email: record.email,
                    department: record.department,
                    designation: record.designation,
                }));
            const attendanceByEmployee = new Map(
                dailyAttendance.map((record) => [
                    record.employee_id,
                    record,
                ])
            );
            const nextEntries: Record<
                number,
                AttendanceDraft
            > = {};

            attendanceEmployees.forEach((employee) => {
                const attendance =
                    attendanceByEmployee.get(
                        employee.employeeId
                    );

                nextEntries[employee.employeeId] =
                    attendance?.attendance_id
                        ? {
                            status: attendance.status,
                            isLate:
                                attendance.is_late === 1,
                            lateTime:
                                attendance.late_time?.slice(
                                    0,
                                    5
                                ) ?? "",
                            hasExistingRecord: true,
                        }
                        : emptyEntry();
            });

            setEmployees(attendanceEmployees);
            setEntries(nextEntries);
        } catch {
            setEmployees([]);
            setEntries({});
            setErrorMessage(
                "Unable to load attendance. Please try again."
            );
        } finally {
            setIsLoading(false);
        }
    }, [selectedDate]);

    useEffect(() => {
        queueMicrotask(() => void loadAttendance());
    }, [loadAttendance]);

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    const hasEditPermission =
        user.can_manage_attendance === true || (user.role === "department_manager" && user.can_manage_team_attendance === true);
    const canEdit =
        hasEditPermission && selectedDate <= today;
    const visibleEmployees = statusFilter === "all"
        ? employees
        : employees.filter((employee) => entries[employee.employeeId]?.hasExistingRecord && entries[employee.employeeId]?.status === statusFilter);

    const updateFilterUrl = (date: string, status: AttendanceStatusFilter) => {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set("date", date);
        if (status === "all") nextParams.delete("status");
        else nextParams.set("status", status);
        setSearchParams(nextParams, { replace: true });
    };

    const updateEntry = (
        employeeId: number,
        changes: Partial<AttendanceDraft>
    ) => {
        if (!canEdit) return;

        setEntries((currentEntries) => ({
            ...currentEntries,
            [employeeId]: {
                ...(currentEntries[employeeId] ??
                    emptyEntry()),
                ...changes,
            },
        }));
    };

    const handleDateChange = (value: string) => {
        if (!value || value > today) {
            setErrorMessage(
                "Attendance cannot be selected for a future date."
            );
            return;
        }

        setErrorMessage("");
        updateFilterUrl(value, statusFilter);
    };

    const handleStatusChange = (
        employeeId: number,
        status: AttendanceStatus
    ) => {
        updateEntry(
            employeeId,
            status === "absent"
                ? {
                    status,
                    isLate: false,
                    lateTime: "",
                }
                : { status }
        );
    };

    const handleLateToggle = (
        employeeId: number,
        checked: boolean
    ) => {
        updateEntry(employeeId, {
            isLate: checked,
            lateTime: checked
                ? entries[employeeId]?.lateTime ?? ""
                : "",
        });
    };

    const handleSave = async (
        employee: AttendanceEmployee
    ) => {
        const entry = entries[employee.employeeId];

        if (!canEdit || !entry?.status) return;

        try {
            setSavingEmployeeId(employee.employeeId);
            setErrorMessage("");

            const savedAttendance = await markAttendance({
                employeeId: employee.employeeId,
                attendanceDate: selectedDate,
                status: entry.status,
                isLate: entry.isLate,
                lateTime:
                    entry.isLate && entry.lateTime
                        ? entry.lateTime
                        : null,
            });

            setEntries((currentEntries) => ({
                ...currentEntries,
                [employee.employeeId]: {
                    status: savedAttendance.status,
                    isLate:
                        savedAttendance.is_late === 1,
                    lateTime:
                        savedAttendance.late_time?.slice(
                            0,
                            5
                        ) ?? "",
                    hasExistingRecord: true,
                },
            }));
        } catch {
            setErrorMessage(
                `Unable to save attendance for ${employee.fullName}.`
            );
        } finally {
            setSavingEmployeeId(null);
        }
    };

    const pageContent = (
        <>
            <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <h1 id="attendance-heading" tabIndex={-1} className="text-2xl font-bold tracking-tight text-[#0F172A]">
                        Attendance
                    </h1>
                    <p className="mt-1 text-sm text-[#64748B]">
                        {canEdit
                            ? "Mark and manage employee attendance."
                            : "View employee attendance records."}
                    </p>
                </div>

                <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-end">
                    <AttendanceDateSelector
                        value={selectedDate}
                        max={today}
                        onChange={handleDateChange}
                    />
                    <label className="text-sm font-medium text-slate-700">Status filter<select aria-label="Filter attendance by status" value={statusFilter} onChange={(event) => { const next = event.target.value as AttendanceStatusFilter; updateFilterUrl(selectedDate, next); }} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 sm:w-40"><option value="all">All statuses</option><option value="present">Present</option><option value="absent">Absent</option><option value="half_day">Half Day</option></select></label>
                    <ExportExcelButton endpoint="/attendance/export" params={{ date: selectedDate, sortBy: attendanceSort.sortBy, sortDirection: attendanceSort.direction }} disabled={isLoading || employees.length === 0 || !(user.role === "manager" || user.can_manage_attendance === true)} />
                </div>
            </div>

            <div className="flex flex-col gap-5">
                {errorMessage ? (
                    <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-[#EF4444]">
                        {errorMessage}
                    </div>
                ) : null}

                <div className="app-glass rounded-xl border border-slate-200  px-5 py-4">
                    <h2 className="text-lg font-semibold text-slate-800">Daily attendance</h2>
                    <p className="mt-1 text-sm text-slate-600">{canEdit ? "Choose a status, mark late arrivals separately, then save each employee row." : "Attendance status and late arrivals are shown separately for the selected date."}</p>
                </div>

                {!isLoading && statusFilter !== "all" && visibleEmployees.length === 0 ? (
                    <div className="app-glass rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-600" role="status">No {statusFilter === "half_day" ? "half-day" : statusFilter} attendance records for {selectedDate}.</div>
                ) : <AttendanceTable
                    employees={visibleEmployees}
                    entries={entries}
                    canEdit={canEdit}
                    isLoading={isLoading}
                    savingEmployeeId={savingEmployeeId}
                    onStatusChange={handleStatusChange}
                    onLateToggle={handleLateToggle}
                    onLateTimeChange={(employeeId, value) =>
                        updateEntry(employeeId, {
                            lateTime: value,
                        })
                    }
                    onSave={(employee) =>
                        void handleSave(employee)
                    }
                    onViewHistory={setHistoryEmployee}
                    sortBy={attendanceSort.sortBy}
                    sortDirection={attendanceSort.direction}
                    onSortChange={(sortBy, direction) => setAttendanceSort({ sortBy, direction })}
                />}
            </div>

            <AttendanceHistoryModal
                employee={historyEmployee}
                onClose={() => setHistoryEmployee(null)}
            />
        </>
    );

    if (user.role === "manager") {
        return (
            <DashboardLayout user={user}>
                {pageContent}
            </DashboardLayout>
        );
    }

    const employeeInitials = user.full_name
        .trim()
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

    return (
        <EmployeeDashboardLayout
            employeeId={user.id}
            employeeName={user.full_name}
            employeeInitials={employeeInitials}
        >
            {pageContent}
        </EmployeeDashboardLayout>
    );
}
