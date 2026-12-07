import TableScroll from "../ui/TableScroll";
import type {
    RecentAttendanceRecord,
    RecentAttendanceStatus,
} from "../../services/dashboardService";
import ExportExcelButton from "../ui/ExportExcelButton";
import { formatWallTime } from "../../utils/businessDateTime";

interface RecentAttendanceProps {
    rows: RecentAttendanceRecord[];
    isLoading?: boolean;
}

const statusConfig: Record<
    RecentAttendanceStatus,
    {
        label: string;
        className: string;
    }
> = {
    present: {
        label: "Present",
        className:
            "bg-green-50 text-[#16A34A]",
    },
    absent: {
        label: "Absent",
        className:
            "bg-red-50 text-[#DC2626]",
    },
    half_day: {
        label: "Half Day",
        className:
            "bg-amber-50 text-[#D97706]",
    },
};

const getInitials = (name: string): string =>
    name
        .trim()
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

const formatLateTime = (
    value: string | null
): string => {
    if (!value) return "â€”";

    return formatWallTime(value);
};

export default function RecentAttendance({
    rows,
    isLoading = false,
}: RecentAttendanceProps) {
    return (
        <div className="app-glass rounded-2xl border border-[#E2E8F0]  ">
            <div className="flex flex-col gap-3 border-b border-[#E2E8F0] bg-slate-50 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div>
                    <h2 className="text-base font-semibold text-[#0F172A]">Today&apos;s Attendance</h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">Latest attendance records marked today</p>
                </div>
                <ExportExcelButton endpoint="/dashboard/recent-attendance/export" params={{}} disabled={isLoading || rows.length === 0} />
            </div>

            <TableScroll label="Recent Attendance" className="">
                <table className="app-table w-full min-w-[720px] text-left">
                    <thead>
                        <tr className="border-b border-[#E2E8F0]">
                            <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Employee
                            </th>
                            <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Status
                            </th>
                            <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Late
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Marked By
                            </th>
                        </tr>
                    </thead>

                    <tbody>
                        {isLoading ? (
                            <tr>
                                <td
                                    colSpan={4}
                                    className="px-6 py-12 text-center text-sm text-[#64748B]"
                                >
                                    Loading attendance...
                                </td>
                            </tr>
                        ) : rows.length === 0 ? (
                            <tr>
                                <td
                                    colSpan={4}
                                    className="px-6 py-12 text-center"
                                >
                                    <p className="text-base font-semibold text-[#0F172A]">
                                        No attendance recorded today
                                    </p>
                                    <p className="mt-1 text-xs text-[#64748B]">
                                        Attendance records will appear here after they are marked.
                                    </p>
                                </td>
                            </tr>
                        ) : (
                            rows.map((row) => {
                                const status =
                                    statusConfig[row.status];

                                return (
                                    <tr
                                        key={row.id}
                                        className="border-b border-[#E2E8F0] transition-colors last:border-none hover:bg-[#F8FAFC]"
                                    >
                                        <td className="px-6 py-3.5">
                                            <div className="flex items-center gap-3">
                                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E2E8F0] text-xs font-semibold text-[#475569]">
                                                    {getInitials(
                                                        row.full_name
                                                    )}
                                                </div>

                                                <div>
                                                    <p className="text-base font-semibold text-[#0F172A]">
                                                        {row.full_name}
                                                    </p>
                                                    <p className="text-xs text-[#64748B]">
                                                        {row.designation ||
                                                            "Employee"}
                                                    </p>
                                                </div>
                                            </div>
                                        </td>

                                        <td className="px-3 py-3.5">
                                            <span
                                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${status.className}`}
                                            >
                                                {status.label}
                                            </span>
                                        </td>

                                        <td className="px-3 py-3.5 text-sm text-[#334155]">
                                            <span className={row.is_late === 1 ? "inline-flex rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-800" : "text-sm text-slate-500"}>
                                            {row.is_late === 1
                                                ? `Late${
                                                      row.late_time
                                                          ? ` Â· ${formatLateTime(
                                                                row.late_time
                                                            )}`
                                                          : ""
                                                  }`
                                                : "On time"}
                                            </span>
                                        </td>

                                        <td className="px-6 py-3.5 text-right text-sm text-[#334155]">
                                            {row.marked_by_name ||
                                                "â€”"}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </TableScroll>
        </div>
    );
}
