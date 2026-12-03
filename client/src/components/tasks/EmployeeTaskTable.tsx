import TableScroll from "../ui/TableScroll";
import TaskStatusBadge from "./TaskStatusBadge";

import type { Task } from "../../types/task";

interface EmployeeTaskTableProps {
    tasks: Task[];
    onView: (task: Task) => void;
}

const formatDate = (
    value: string | null | undefined
): string => {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
    });
};

export default function EmployeeTaskTable({
    tasks,
    onView,
}: EmployeeTaskTableProps) {
    return (
        <div className="app-glass rounded-2xl border border-[#E2E8F0]  ">
            <TableScroll label="Employee Task Table" className="">
                <table className="app-table w-full min-w-[720px] text-left">
                    <thead>
                        <tr className="border-b border-[#E2E8F0]">
                            <th className="px-6 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Task
                            </th>

                            <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Assigned Date
                            </th>

                            <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Due Date
                            </th>

                            <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Status
                            </th>

                            <th className="px-6 py-3 text-right text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                                Action
                            </th>
                        </tr>
                    </thead>

                    <tbody>
                        {tasks.length === 0 ? (
                            <tr>
                                <td
                                    colSpan={5}
                                    className="px-6 py-16 text-center"
                                >
                                    <p className="text-base font-semibold text-[#0F172A]">
                                        No tasks assigned yet
                                    </p>

                                    <p className="mt-1 text-xs text-[#64748B]">
                                        New tasks assigned to
                                        you will appear here.
                                    </p>
                                </td>
                            </tr>
                        ) : (
                            tasks.map((task) => (
                                <tr
                                    key={task.id}
                                    className="border-b border-[#E2E8F0] transition-colors last:border-none hover:bg-[#F8FAFC]"
                                >
                                    <td className="px-6 py-3.5">
                                        <p className="text-base font-semibold text-[#0F172A]">
                                            {task.title}
                                        </p>
                                    </td>

                                    <td className="px-3 py-3.5 text-sm text-[#334155]">
                                        {formatDate(
                                            task.assigned_date
                                        )}
                                    </td>

                                    <td className="px-3 py-3.5 text-sm text-[#334155]">
                                        {formatDate(
                                            task.due_date
                                        )}
                                    </td>

                                    <td className="px-3 py-3.5">
                                        <TaskStatusBadge
                                            status={
                                                task.status
                                            }
                                        />
                                    </td>

                                    <td className="px-6 py-3.5 text-right">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                onView(task)
                                            }
                                            className="rounded-lg px-3 py-1.5 text-sm font-semibold text-[#2563EB] transition-colors hover:bg-blue-700/10"
                                        >
                                            View
                                        </button>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </TableScroll>
        </div>
    );
}