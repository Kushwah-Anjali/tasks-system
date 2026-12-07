import TableScroll from "../components/ui/TableScroll";
import TablePagination from "../components/ui/TablePagination";
import { getCoreRowModel, getFilteredRowModel, getSortedRowModel, getPaginationRowModel, useReactTable, type ColumnDef, type Column } from "@tanstack/react-table";
import TaskStatusBadge, { ResponseStatusBadge as AssignmentBadge } from "../components/tasks/TaskStatusBadge";
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";

import {
    Check,
    Eye,
    Pencil,
    Plus,
    Trash2,
    X,
    ArrowRightLeft,
    ArrowUpDown,
    Search,
} from "../components/ui/icons";

import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import ExportExcelButton from "../components/ui/ExportExcelButton";

import TaskWorkspaceModal, {
    type TaskModalMode,
} from "../components/tasks/TaskWorkspaceModal";
import { shouldOpenTaskRow } from "../components/tasks/taskRowNavigation";
import { formatBusinessDate } from "../utils/businessDateTime";

import {
    acceptTask,
    getCreatedByMe,
    getMyTasks,
    getTaskAssignees,
} from "../services/taskService";

import type {
    Task,
    TaskAssignee,
} from "../types/task";

import {
    getCurrentUser,
} from "../utils/authStorage";


type TaskTab =
    | "assigned"
    | "created";

const taskColumns: ColumnDef<Task>[] = [
    { accessorKey: "title" },
    { accessorKey: "created_by_name" },
    { accessorKey: "assigned_to_name" },
    { accessorKey: "assigned_date" },
    { accessorKey: "assignment_status" },
    { accessorKey: "status" },
];


// =====================================
// Helpers
// =====================================

const getInitials = (
    name: string
): string =>
    name
        .trim()
        .split(/\s+/)
        .map(
            (part) =>
                part[0]
        )
        .join("")
        .slice(0, 2)
        .toUpperCase();


const formatDate = (value: string | null | undefined): string => formatBusinessDate(value);


// =====================================
// Component
// =====================================

export default function EmployeeTasks() {
    const user =
        getCurrentUser();
    const rowPointerStart = useRef<{ x: number; y: number } | null>(null);

    const [
        activeTab,
        setActiveTab,
    ] =
        useState<TaskTab>(
            "assigned"
        );

    const [
        assignedTasks,
        setAssignedTasks,
    ] =
        useState<Task[]>([]);

    const [
        createdTasks,
        setCreatedTasks,
    ] =
        useState<Task[]>([]);

    const [
        assignees,
        setAssignees,
    ] =
        useState<
            TaskAssignee[]
        >([]);

    const [
        selectedTask,
        setSelectedTask,
    ] =
        useState<Task | null>(
            null
        );

    const [
        modalMode,
        setModalMode,
    ] =
        useState<TaskModalMode>(
            null
        );

    const [
        isLoading,
        setIsLoading,
    ] =
        useState(true);

    const [
        acceptingTaskId,
        setAcceptingTaskId,
    ] =
        useState<
            number | null
        >(null);

    const [
        errorMessage,
        setErrorMessage,
    ] =
        useState("");



    // =====================================
    // Load Tasks
    // =====================================

    const loadTasks =
        useCallback(
            async () => {
                try {
                    setIsLoading(
                        true
                    );

                    setErrorMessage(
                        ""
                    );

                    const [
                        assigned,
                        created,
                        employees,
                    ] =
                        await Promise.all(
                            [
                                getMyTasks(),
                                getCreatedByMe(),
                                getTaskAssignees(),
                            ]
                        );

                    setAssignedTasks(
                        assigned
                    );

                    setCreatedTasks(
                        created
                    );

                    setAssignees(
                        employees
                    );

                } catch {
                    setErrorMessage(
                        "Unable to load tasks."
                    );

                } finally {
                    setIsLoading(
                        false
                    );
                }
            },
            []
        );


    useEffect(() => {
        queueMicrotask(() => void loadTasks());
    }, [loadTasks]);


    const tasks = activeTab === "assigned" ? assignedTasks : createdTasks;
    const taskTable = useReactTable({
        data: tasks,
        columns: taskColumns,
        initialState: { sorting: [{ id: "assigned_date", desc: true }], pagination: { pageIndex: 0, pageSize: 10 } },
        getCoreRowModel: getCoreRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        getSortedRowModel: getSortedRowModel(),
        getPaginationRowModel: getPaginationRowModel(),
    });

    if (!user) {
        return null;
    }


    // =====================================
    // Modal
    // =====================================

    const openModal = (
        mode: TaskModalMode,
        task: Task | null =
            null
    ) => {
        setSelectedTask(
            task
        );

        setModalMode(
            mode
        );
    };


    const closeModal = () => {
        setSelectedTask(
            null
        );

        setModalMode(
            null
        );
    };


    // =====================================
    // Refresh After Changes
    // =====================================

    const handleSuccess = () => {
        setErrorMessage(
            ""
        );

        void loadTasks();
    };


    // =====================================
    // Accept
    //
    // Works for:
    // - initial assignment
    // - handoff request
    // =====================================

    const handleAccept =
        async (
            task: Task
        ) => {
            try {
                setAcceptingTaskId(
                    task.id
                );

                setErrorMessage(
                    ""
                );


                await acceptTask(
                    task.id
                );

                await loadTasks();

            } catch {
                setErrorMessage(
                    "Unable to accept task."
                );

            } finally {
                setAcceptingTaskId(
                    null
                );
            }
        };




    // =====================================
    // Render
    // =====================================

    return (
        <EmployeeDashboardLayout
            employeeId={user.id}
            employeeName={
                user.full_name
            }
            employeeInitials={
                getInitials(
                    user.full_name
                )
            }
        >

            {/* Header */}

            <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">

                <div>
                    <h1 id="employee-tasks-heading" tabIndex={-1} className="text-2xl font-bold text-[#0F172A]">
                        Tasks
                    </h1>

                    <p className="mt-1 text-sm text-[#64748B]">
                        Manage tasks assigned to you and work you assign to others.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={() =>
                        openModal(
                            "create"
                        )
                    }
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800"
                >
                    <Plus className="h-4 w-4" />

                    Create Task
                </button>

            </div>


            {/* Error */}

            {errorMessage ? (
                <div className="mb-5 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-600">
                    {
                        errorMessage
                    }
                </div>
            ) : null}


            {/* Table Container */}

            <div className="app-glass overflow-hidden rounded-2xl border border-[#E2E8F0] ">

                {/* Tabs */}

                <div className="flex overflow-x-auto border-b border-[#E2E8F0] p-2">

                    <Tab
                        active={
                            activeTab ===
                            "assigned"
                        }
                        onClick={() =>
                            (taskTable.resetPageIndex(), setActiveTab("assigned"))
                        }
                    >
                        Assigned to Me{" "}
                        (
                        {
                            assignedTasks.length
                        }
                        )
                    </Tab>


                    <Tab
                        active={
                            activeTab ===
                            "created"
                        }
                        onClick={() =>
                            (taskTable.resetPageIndex(), setActiveTab("created"))
                        }
                    >
                        Created by Me{" "}
                        (
                        {
                            createdTasks.length
                        }
                        )
                    </Tab>

                </div>

                <div className="app-glass flex flex-wrap items-center gap-3 rounded-xl border border-slate-200  p-3">
                    <label className="min-w-0 flex-1 text-sm font-semibold text-slate-700">Search tasks
                        <span className="relative mt-1 block"><Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-slate-500" aria-hidden="true" /><input type="search" value={taskTable.getState().globalFilter || ""} onChange={(event) => taskTable.setGlobalFilter(event.target.value)} placeholder="Task or team member" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-10 pr-3 font-normal" /></span>
                    </label>
                    <label className="text-sm font-semibold text-slate-700">Status
                        <select value={String(taskTable.getColumn("status")?.getFilterValue() || "")} onChange={(event) => taskTable.getColumn("status")?.setFilterValue(event.target.value)} className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal"><option value="">All statuses</option>{["assigned", "in_progress", "submitted", "under_review", "changes_required", "completed"].map((status) => <option key={status} value={status}>{status === "in_progress" ? "Working" : status === "submitted" || status === "under_review" ? "Needs Review" : status.replaceAll("_", " ")}</option>)}</select>
                    </label>
                    <ExportExcelButton endpoint="/tasks/my/export" params={{ tab: activeTab }} label="Export all tasks" description="Export all tasks in the selected assignment tab. Search and status filters apply only to this table." disabled={isLoading || tasks.length === 0} />
                </div>


                <p className="border-b border-slate-200 bg-slate-50 px-5 py-4 text-sm text-slate-600">
                    {activeTab === "assigned" ? "Highlighted rows need your response. Accept or reject new assignments; open View / Submit when your work is ready." : "Track the work you assigned, make edits, and review submitted tasks."}
                </p>

                {/* Loading */}

                {isLoading ? (

                    <div className="p-12 text-center text-sm text-[#64748B]">
                        Loading tasks...
                    </div>

                ) : taskTable.getFilteredRowModel().rows.length === 0 ? (

                    <div className="p-12 text-center text-sm text-[#64748B]">
                        No tasks found.
                    </div>

                ) : (

                    <TableScroll label="Employee Tasks" className="">

                        <table className="app-table app-action-table w-full min-w-[1000px] text-left">

                            {/* Header */}

                            <thead className="bg-[#F8FAFC]">

                                <tr>

                                    <Th column={taskTable.getColumn("title")}>
                                        Task
                                    </Th>

                                    <Th column={taskTable.getColumn(activeTab === "assigned" ? "created_by_name" : "assigned_to_name")}>
                                        {activeTab ===
                                        "assigned"
                                            ? "Assigned By"
                                            : "Assigned To"}
                                    </Th>

                                    <Th column={taskTable.getColumn("assigned_date")}>
                                        Assigned
                                    </Th>

                                    <Th column={taskTable.getColumn("assignment_status")}>
                                        Acceptance
                                    </Th>

                                    <Th column={taskTable.getColumn("status")}>
                                        Status
                                    </Th>

                                    <Th>
                                        Forward
                                    </Th>

                                    <Th>
                                        Actions
                                    </Th>

                                </tr>

                            </thead>


                            {/* Body */}

                            <tbody>

                                {taskTable.getRowModel().rows.map((row) => row.original).map(
                                    (
                                        task
                                    ) => {

                                        // ---------------------------------
                                        // Initial assignment waiting
                                        // ---------------------------------

                                        const isInitialPending =
                                            task.assigned_to ===
                                                user.id &&
                                            task.assignment_status ===
                                                "pending";


                                        // ---------------------------------
                                        // This user is receiving a handoff
                                        // ---------------------------------

                                        const isPendingHandoffReceiver =
                                            task.pending_assignee_id ===
                                            user.id;


                                        // ---------------------------------
                                        // User can accept/reject
                                        // ---------------------------------

                                        const canRespond =
                                            activeTab ===
                                                "assigned" &&
                                            (
                                                isInitialPending ||
                                                isPendingHandoffReceiver
                                            );


                                        // ---------------------------------
                                        // Current owner can hand off
                                        // ---------------------------------

                                        const canHandoff =
                                            activeTab ===
                                                "assigned" &&
                                            task.assigned_to ===
                                                user.id &&
                                            task.assignment_status ===
                                                "accepted" &&
                                            !task.pending_assignee_id &&
                                            task.status !==
                                                "submitted" &&
                                            task.status !==
                                                "completed";


                                        // ---------------------------------
                                        // Creator actions
                                        // ---------------------------------

                                        const canEdit =
                                            activeTab ===
                                                "created" &&
                                            task.status !==
                                                "completed";
                                        const canDelete = activeTab === "created" && task.status === "completed" && task.created_by === user.id;


                                        const canReview =
                                            activeTab ===
                                                "created" &&
                                            task.status ===
                                                "submitted";


                                        return (
                                            <tr
                                                key={
                                                    task.id
                                                }
                                                onPointerDown={(event) => { rowPointerStart.current = { x: event.clientX, y: event.clientY }; }}
                                                onClick={(event) => {
                                                    const shouldOpen = shouldOpenTaskRow({ target: event.target as HTMLElement, start: rowPointerStart.current, end: { x: event.clientX, y: event.clientY }, selectedText: window.getSelection()?.toString() || "" });
                                                    rowPointerStart.current = null;
                                                    if (!shouldOpen) return;
                                                    openModal("view", task);
                                                }}
                                                className={"cursor-pointer border-t border-[#E2E8F0] transition hover:bg-[#F8FAFC]/70 " + (canRespond ? "task-row-attention" : "")}
                                            >

                                                {/* Task */}

                                                <Td>

                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            openModal(
                                                                "view",
                                                                task
                                                            )
                                                        }
                                                        className="max-w-[280px] text-left text-base font-bold text-[#0F172A] hover:text-[#2563EB]"
                                                    >
                                                        {
                                                            task.title
                                                        }
                                                    </button>

                                                </Td>


                                                {/* Assigned By / To */}

                                                <Td>
                                                    {activeTab ===
                                                    "assigned"
                                                        ? task.created_by_name ||
                                                          "â€”"
                                                        : task.assigned_to_name ||
                                                          "â€”"}
                                                </Td>


                                                {/* Assigned Date */}

                                                <Td>
                                                    {
                                                        formatDate(
                                                            task.assigned_date
                                                        )
                                                    }
                                                </Td>


                                                {/* Due */}


                                                {/* Acceptance */}

                                                <Td>

                                                    {isPendingHandoffReceiver ? (

                                                        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
                                                            Forward Pending
                                                        </span>

                                                    ) : (

                                                        <AssignmentBadge
                                                            status={
                                                                task.assignment_status
                                                            }
                                                        />

                                                    )}

                                                </Td>


                                                {/* Status */}

                                                <Td>
                                                    <TaskStatusBadge
                                                        status={
                                                            task.status
                                                        }
                                                        assignmentStatus={task.assignment_status}
                                                    />
                                                </Td>


                                                {/* Handoff */}

                                                <Td>

                                                    {task.pending_assignee_id ? (

                                                        <div className="max-w-[180px]">

                                                            <p className="text-xs font-medium text-amber-700">
                                                                Waiting for
                                                            </p>

                                                            <p className="mt-0.5 text-sm font-semibold text-[#334155]">
                                                                {
                                                                    task.pending_assignee_name ||
                                                                    "Employee"
                                                                }
                                                            </p>

                                                        </div>

                                                    ) : (

                                                        <span className="text-sm text-[#64748B]">
                                                            â€”
                                                        </span>

                                                    )}

                                                </Td>


                                                {/* Actions */}

                                                <Td>

                                                    <div className="flex min-w-[260px] flex-wrap items-center gap-2">

                                                        {/* Accept / Reject */}

                                                        {canRespond ? (
                                                            <>

                                                                <button
                                                                    type="button"
                                                                    disabled={
                                                                        acceptingTaskId ===
                                                                        task.id
                                                                    }
                                                                    onClick={() =>
                                                                        void handleAccept(
                                                                            task
                                                                        )
                                                                    }
                                                                    title="Accept"
                                                                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-current/15 px-3 text-xs font-semibold bg-green-600 text-white transition hover:bg-green-700 disabled:opacity-50"
                                                                >
                                                                    <Check className="h-4 w-4" /> Accept
                                                                </button>


                                                                <button
                                                                    type="button"
                                                                    disabled={
                                                                        acceptingTaskId ===
                                                                        task.id
                                                                    }
                                                                    onClick={() =>
                                                                        openModal(
                                                                            "reject",
                                                                            task
                                                                        )
                                                                    }
                                                                    title="Reject"
                                                                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-current/15 px-3 text-xs font-semibold bg-red-50 text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                                                                >
                                                                    <X className="h-4 w-4" /> Reject
                                                                </button>

                                                            </>
                                                        ) : null}


                                                        {/* View */}

                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                openModal(
                                                                    "view",
                                                                    task
                                                                )
                                                            }
                                                            title="View"
                                                            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-current/15 px-3 text-xs font-semibold text-[#64748B] transition hover:bg-[#F1F5F9]"
                                                        >
                                                            <Eye className="h-4 w-4" />
                                                            {canHandoff ? "View / Submit" : "View"}
                                                        </button>


                                                        {/* Forward Task */}

                                                        {canHandoff ? (

                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    openModal(
                                                                        "handoff",
                                                                        task
                                                                    )
                                                                }
                                                                title="Forward Task"
                                                                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#475569] transition hover:bg-[#F8FAFC]"
                                                            >
                                                                <ArrowRightLeft className="h-4 w-4" />

                                                                Forward Task
                                                            </button>

                                                        ) : null}


                                                        {/* Creator Edit/Delete */}

                                                        {canEdit ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        openModal(
                                                                            "edit",
                                                                            task
                                                                        )
                                                                    }
                                                                    title="Edit"
                                                                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-current/15 px-3 text-xs font-semibold text-[#64748B] transition hover:bg-[#F1F5F9]"
                                                                >
                                                                    <Pencil className="h-4 w-4" /> Edit
                                                                </button>

                                                        ) : null}

                                                        {canDelete ? (
                                                            <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        openModal(
                                                                            "view",
                                                                            task
                                                                        )
                                                                    }
                                                                    title="Delete"
                                                                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-current/15 px-3 text-xs font-semibold text-red-500 transition hover:bg-red-50"
                                                                >
                                                                    <Trash2 className="h-4 w-4" /> Delete
                                                            </button>
                                                        ) : null}


                                                        {/* Review */}

                                                        {canReview ? (

                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    openModal(
                                                                        "review",
                                                                        task
                                                                    )
                                                                }
                                                                className="ml-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-violet-700"
                                                            >
                                                                Review
                                                            </button>

                                                        ) : null}

                                                    </div>

                                                </Td>

                                            </tr>
                                        );
                                    }
                                )}

                            </tbody>

                        </table>

                    </TableScroll>
                )}

                {!isLoading && <TablePagination table={taskTable} itemLabel="tasks" />}

            </div>


            {/* Modal */}

            <TaskWorkspaceModal
                mode={
                    modalMode
                }
                task={
                    selectedTask
                }
                assignees={
                    assignees
                }
                currentUserId={
                    user.id
                }
                onClose={
                    closeModal
                }
                onSuccess={
                    handleSuccess
                }
            />

        </EmployeeDashboardLayout>
    );
}


// =====================================
// Tab
// =====================================

function Tab({
    active,
    children,
    onClick,
}: {
    active: boolean;
    children: ReactNode;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={
                onClick
            }
            className={`whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                active
                    ? "bg-blue-100 text-blue-800 shadow-[inset_0_-3px_0_#2563EB]"
                    : "text-[#64748B] hover:bg-[#F8FAFC]"
            }`}
        >
            {
                children
            }
        </button>
    );
}


// =====================================
// Table Header
// =====================================

function Th({
    children,
    column,
}: {
    children: ReactNode;
    column?: Column<Task>;
}) {
    return (
        <th scope="col" aria-sort={column?.getIsSorted() === "asc" ? "ascending" : column?.getIsSorted() === "desc" ? "descending" : "none"} className="whitespace-nowrap px-4 py-3 text-xs font-semibold text-slate-600">
            {column ? <button type="button" onClick={column.getToggleSortingHandler()} className="inline-flex items-center gap-2 text-left">{children}<ArrowUpDown className="h-4 w-4" aria-hidden="true" /></button> : children}
        </th>
    );
}


// =====================================
// Table Cell
// =====================================

function Td({
    children,
}: {
    children: ReactNode;
}) {
    return (
        <td className="px-4 py-4 align-middle text-sm text-[#334155]">
            {
                children
            }
        </td>
    );
}
