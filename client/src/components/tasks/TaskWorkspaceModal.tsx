import { formatBusinessDate, formatBusinessTimestamp } from "../../utils/businessDateTime";
import TaskStatusBadge, { ResponseStatusBadge as AssignmentStatusBadge } from "./TaskStatusBadge";
import { TaskAgingBadge, TaskPriorityBadge } from "./TaskIndicators";
import { TaskOverviewField, TaskOverviewGrid } from "./TaskOverviewGrid";
import {
    useEffect,
    useMemo,
    useState,
} from "react";

import type {
    ReactNode,
} from "react";

import AppModal from "../ui/AppModal";
import { Trash2 } from "../ui/icons";
import { isAxiosError } from "axios";
import Swal from "sweetalert2";
import { confirmAndDeleteTask } from "./taskDeletion";

import {
    createTask,
    deleteTask,
    handoffTask,
    rejectTask,
    reviewTask,
    submitTask,
    getTaskDetailsForUser,
    updateTask,
} from "../../services/taskService";

import type {
    Task,
    TaskAssignee,
    TaskDetailsResponse,
} from "../../types/task";


export type TaskModalMode =
    | "create"
    | "view"
    | "edit"
    | "delete"
    | "reject"
    | "handoff"
    | "review"
    | null;


interface TaskWorkspaceModalProps {
    mode: TaskModalMode;

    task: Task | null;

    assignees: TaskAssignee[];

    currentUserId: number;

    onClose: () => void;

    onSuccess: (
        message: string
    ) => void;
}


// =====================================
// Helpers
// =====================================

const formatDate = (value: string | null | undefined): string => formatBusinessDate(value);


const getStatusLabel = (
    status: Task["status"],
    assignmentStatus?: Task["assignment_status"]
): string => {
    const labels:
        Record<
            Task["status"],
            string
        > = {
        assigned:
            "Assigned",

        in_progress:
            "In Progress",

        submitted:
            "Submitted",

        under_review:
            "Under Review",

        changes_required:
            "Changes Required",

        completed:
            "Completed",
    };

    if (status === "submitted" || status === "under_review") return "Needs Review";
    if (status === "in_progress") return "Working";
    if (status === "assigned" && assignmentStatus === "accepted") return "Accepted / Working";
    return labels[status];
};


const getAssignmentLabel = (
    status:
        Task["assignment_status"]
): string => {
    const labels:
        Record<
            Task["assignment_status"],
            string
        > = {
        pending:
            "Pending",

        accepted:
            "Accepted",

        rejected:
            "Rejected",
    };

    return labels[status];
};


// =====================================
// Component
// =====================================

function TaskWorkspaceForm({
    mode,
    task,
    assignees,
    currentUserId,
    onClose,
    onSuccess,
}: TaskWorkspaceModalProps) {

    // ---------------------------------
    // Create / Edit
    // ---------------------------------

    const [
        title,
        setTitle,
    ] = useState(mode === "edit" ? task?.title || "" : "");

    const [
        assignedTo,
        setAssignedTo,
    ] = useState(mode === "edit" && task ? String(task.assigned_to) : "");

    const [
        dueDate,
        setDueDate,
    ] = useState(mode === "edit" ? task?.due_date?.slice(0, 10) || "" : "");


    // ---------------------------------
    // Reject
    // ---------------------------------

    const [
        rejectionReason,
        setRejectionReason,
    ] = useState("");


    // ---------------------------------
    // Handoff
    // ---------------------------------

    const [
        handoffTo,
        setHandoffTo,
    ] = useState("");

    const [
        handoffNote,
        setHandoffNote,
    ] = useState("");


    // ---------------------------------
    // Review
    // ---------------------------------

    const [
        reviewNote,
        setReviewNote,
    ] = useState("");
    const [workSummary, setWorkSummary] = useState("");
    const [taskDetails, setTaskDetails] = useState<TaskDetailsResponse | null>(null);
    const [detailsFailed, setDetailsFailed] = useState(false);
    const [detailsRetry, setDetailsRetry] = useState(0);
    const isLoadingDetails = Boolean(task && (mode === "view" || mode === "review") && !taskDetails && !detailsFailed);


    // ---------------------------------
    // UI State
    // ---------------------------------

    const [
        isSaving,
        setIsSaving,
    ] = useState(false);

    const [
        errorMessage,
        setErrorMessage,
    ] = useState("");

    useEffect(() => {
        if (!task || (mode !== "view" && mode !== "review")) return;
        let active = true;
        getTaskDetailsForUser(task.id)
            .then((details) => { if (active) setTaskDetails(details); })
            .catch(() => { if (active) { setDetailsFailed(true); setErrorMessage("Unable to load task submission history."); } })
        return () => { active = false; };
    }, [detailsRetry, mode, task]);


    // =====================================
    // Reset form when modal changes
    // =====================================




    // =====================================
    // Modal Title
    // =====================================

    const modalTitle =
        useMemo(() => {

            switch (mode) {

                case "create":
                    return "Create Task";

                case "edit":
                    return "Edit Task";

                case "delete":
                    return "Delete Task";

                case "reject":
                    return "Reject Task";

                case "handoff":
                    return "Forward Task";

                case "review":
                    return "Review Task";

                default:
                    return "Task Details";
            }

        }, [mode]);


    // =====================================
    // Create
    // =====================================

    const handleCreate =
        async () => {

            if (
                !title.trim() ||
                !assignedTo ||
                !dueDate
            ) {
                setErrorMessage(
                    "Title, team member and due date are required."
                );

                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await createTask({
                    title:
                        title.trim(),

                    assigned_to:
                        Number(
                            assignedTo
                        ),

                    due_date:
                        dueDate,
                });

                onSuccess(
                    "Task created successfully."
                );

                onClose();

            } catch {
                setErrorMessage(
                    "Unable to create task."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Edit
    // =====================================

    const handleEdit =
        async () => {

            if (
                !task ||
                !title.trim() ||
                !assignedTo ||
                !dueDate
            ) {
                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await updateTask(
                    task.id,
                    {
                        title:
                            title.trim(),

                        assigned_to:
                            Number(
                                assignedTo
                            ),

                        due_date:
                            dueDate,
                    }
                );

                onSuccess(
                    "Task updated successfully."
                );

                onClose();

            } catch {
                setErrorMessage(
                    "Unable to update task."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Reject
    // =====================================

    const handleReject =
        async () => {

            if (!task) {
                return;
            }

            if (
                !rejectionReason.trim()
            ) {
                setErrorMessage(
                    "Please give a reason for rejecting this task."
                );

                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await rejectTask(
                    task.id,
                    rejectionReason.trim()
                );

                onSuccess(
                    "Task rejected."
                );

                onClose();

            } catch {
                setErrorMessage(
                    "Unable to reject task."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Hand Off
    // =====================================

    const handleHandoff =
        async () => {

            if (!task) {
                return;
            }

            if (
                !handoffTo
            ) {
                setErrorMessage(
                    "Please select a team member."
                );

                return;
            }

            if (
                !handoffNote.trim()
            ) {
                setErrorMessage(
                    "Please write a reply."
                );

                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await handoffTask(
                    task.id,
                    {
                        assigned_to:
                            Number(
                                handoffTo
                            ),

                        note:
                            handoffNote,
                    }
                );

                onSuccess(
                    "Forward request sent."
                );

                onClose();

            } catch {
                setErrorMessage(
                    "Unable to forward task."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Delete
    // =====================================

    const handleDelete =
        async () => {

            if (!task) {
                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await deleteTask(
                    task.id
                );

                onSuccess(
                    "Task deleted successfully."
                );

                onClose();

            } catch {
                setErrorMessage(
                    "Unable to delete task."
                );

            } finally {
                setIsSaving(false);
            }
        };

    const handleDeleteWithConfirmation = async () => {
        if (!task || task.status !== "completed" || task.created_by !== currentUserId) return;
        try {
            setIsSaving(true);
            setErrorMessage("");
            const deleted = await confirmAndDeleteTask(task, (options) => Swal.fire(options), deleteTask);
            if (!deleted) return;
            onSuccess("Task deleted successfully.");
        } catch {
            setErrorMessage("Unable to delete task.");
        } finally {
            setIsSaving(false);
        }
    };


    // =====================================
    // Submit
    // =====================================

    const handleSubmit =
        async () => {

            if (!task) {
                return;
            }

            const summary = workSummary.trim();
            if (!summary || summary.length > 5000) {
                setErrorMessage("Enter a work summary of 1 to 5,000 characters.");
                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await submitTask(
                    task.id,
                    summary
                );

                onSuccess(
                    "Work submitted for review."
                );

                onClose();

            } catch (error: unknown) {
                setErrorMessage(
                    isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || "Unable to submit work." : "Unable to submit work."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Review
    // =====================================

    const handleReview =
        async (decision: "completed" | "changes_required") => {

            if (!task) {
                return;
            }

            if (
                decision === "changes_required" &&
                !reviewNote.trim()
            ) {
                setErrorMessage(
                    "Please explain what needs to be changed."
                );

                return;
            }

            try {
                setIsSaving(true);
                setErrorMessage("");

                await reviewTask(
                    task.id,
                    {
                        status: decision,

                        review_note:
                            reviewNote.trim() ||
                            null,
                        expected_round: taskDetails?.submission_rounds.at(-1)?.round_number ?? 0,
                    }
                );

                onSuccess(
                    decision ===
                        "completed"
                        ? "Task completed."
                        : "Changes requested."
                );

                onClose();

            } catch (error: unknown) {
                setErrorMessage(
                    isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || "Unable to review task." : "Unable to review task."
                );

            } finally {
                setIsSaving(false);
            }
        };


    // =====================================
    // Styles
    // =====================================

    const fieldClass =
        "h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-sm text-[#0F172A] outline-none transition focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/10";

    const textareaClass =
        "w-full resize-none rounded-xl border border-[#E2E8F0] bg-slate-50 p-4.5 text-sm text-[#0F172A] outline-none transition placeholder:text-[#64748B] focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/10";


    // =====================================
    // Footer
    // =====================================

    let footer:
        ReactNode |
        undefined;


    if (
        mode === "create"
    ) {
        footer = (
            <ModalButtons
                onCancel={
                    onClose
                }
                actionLabel={
                    isSaving
                        ? "Creating..."
                        : "Create Task"
                }
                onAction={() =>
                    void handleCreate()
                }
                disabled={
                    isSaving
                }
            />
        );
    }


    if (
        mode === "edit"
    ) {
        footer = (
            <ModalButtons
                onCancel={
                    onClose
                }
                actionLabel={
                    isSaving
                        ? "Saving..."
                        : "Save Changes"
                }
                onAction={() =>
                    void handleEdit()
                }
                disabled={
                    isSaving
                }
            />
        );
    }


    if (
        mode === "reject"
    ) {
        footer = (
            <ModalButtons
                onCancel={
                    onClose
                }
                actionLabel={
                    isSaving
                        ? "Rejecting..."
                        : "Reject Task"
                }
                onAction={() =>
                    void handleReject()
                }
                disabled={
                    isSaving
                }
                danger
            />
        );
    }


    if (
        mode === "handoff"
    ) {
        footer = (
            <ModalButtons
                onCancel={
                    onClose
                }
                actionLabel={
                    isSaving
                        ? "Sending..."
                        : "Forward Task"
                }
                onAction={() =>
                    void handleHandoff()
                }
                disabled={
                    isSaving
                }
            />
        );
    }


    if (
        mode === "delete"
    ) {
        footer = (
            <ModalButtons
                onCancel={
                    onClose
                }
                actionLabel={
                    isSaving
                        ? "Deleting..."
                        : "Delete Task"
                }
                onAction={() =>
                    void handleDelete()
                }
                disabled={
                    isSaving
                }
                danger
            />
        );
    }

    if (mode === "view" && task?.status === "completed" && task.created_by === currentUserId) {
        footer = (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <button type="button" onClick={onClose} disabled={isSaving} className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-60">Close</button>
                <button type="button" onClick={() => void handleDeleteWithConfirmation()} disabled={isSaving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"><Trash2 className="h-4 w-4" weight="bold" />Delete</button>
            </div>
        );
    }


    // =====================================
    // Render
    // =====================================

    return (
        <AppModal
            open={
                mode !== null
            }
            onClose={
                onClose
            }
            title={
                modalTitle
            }
            size="lg"
            footer={
                footer
            }
        >
            <div className="flex flex-col gap-6">

                {/* Error */}

                {errorMessage ? (
                    <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-600">
                        {
                            errorMessage
                        }
                        {detailsFailed ? <button type="button" onClick={() => { setErrorMessage(""); setDetailsFailed(false); setDetailsRetry((value) => value + 1); }} className="ml-3 font-semibold underline">Retry</button> : null}
                    </div>
                ) : null}


                {/* =================================
                    CREATE / EDIT
                ================================= */}

                {(
                    mode ===
                        "create" ||
                    mode ===
                        "edit"
                ) ? (
                    <>

                        {/* Title */}

                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Task title
                            </label>

                            <input
                                value={
                                    title
                                }
                                onChange={(
                                    event
                                ) =>
                                    setTitle(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                placeholder="What needs to be done?"
                                className={
                                    fieldClass
                                }
                            />
                        </div>


                        {/* Employee */}

                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Assign to
                            </label>

                            <select
                                value={
                                    assignedTo
                                }
                                onChange={(
                                    event
                                ) =>
                                    setAssignedTo(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                className={
                                    fieldClass
                                }
                            >
                                <option value="">
                                    Select team member
                                </option>

                                {assignees.map(
                                    (
                                        employee
                                    ) => (
                                        <option
                                            key={
                                                employee.id
                                            }
                                            value={
                                                employee.id
                                            }
                                        >
                                            {employee.full_name} — {employee.role === "manager" ? "Manager" : employee.role === "department_manager" ? "Department Manager" : "Employee"}
                                        </option>
                                    )
                                )}
                            </select>
                        </div>


                        {/* Due Date */}

                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Due date
                            </label>

                            <input
                                type="date"
                                value={
                                    dueDate
                                }
                                onChange={(
                                    event
                                ) =>
                                    setDueDate(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                className={
                                    fieldClass
                                }
                            />
                        </div>
                    </>
                ) : null}


                {/* =================================
                    VIEW
                ================================= */}

                {mode === "view" &&
                task ? (
                    <>

                        <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">

                            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">

                                <div>
                                    <h3 className="text-lg font-bold text-[#0F172A]">
                                        {
                                            task.title
                                        }
                                    </h3>

                                    <div className="mt-3"><TaskStatusBadge status={task.status} assignmentStatus={task.assignment_status} /></div>
                                </div>

                                <AssignmentStatusBadge
                                    status={
                                        task.assignment_status
                                    }
                                />

                            </div>
                        </div>


                        {/* Task Info */}

                        <TaskOverviewGrid>
                            <TaskOverviewField label="Creator">
                                {task.created_by_name || "\u2014"}
                            </TaskOverviewField>
                            <TaskOverviewField label="Current Assignee">
                                {task.assigned_to_name || "\u2014"}
                            </TaskOverviewField>
                            <TaskOverviewField label="Due Date">
                                <span className="block">{formatDate(task.due_date)}</span>
                                <span className="mt-1 flex flex-col items-start">
                                    <TaskAgingBadge task={task} wrap />
                                </span>
                            </TaskOverviewField>
                            <TaskOverviewField label="Assigned Date">
                                {formatDate(task.assigned_date)}
                            </TaskOverviewField>
                            <TaskOverviewField label="Task Status">
                                {getStatusLabel(task.status, task.assignment_status)}
                            </TaskOverviewField>
                            <TaskOverviewField label="Priority">
                                <TaskPriorityBadge priority={task.priority} />
                            </TaskOverviewField>
                            <TaskOverviewField label="Acceptance">
                                {getAssignmentLabel(task.assignment_status)}
                            </TaskOverviewField>
                            {task.assignment_status === "accepted" && task.responded_at ? <TaskOverviewField label="Accepted at">{formatBusinessTimestamp(task.responded_at)}</TaskOverviewField> : null}
                            {task.completed_at ? <TaskOverviewField label="Completed at">{formatBusinessTimestamp(task.completed_at)}</TaskOverviewField> : null}
                        </TaskOverviewGrid>

                        {(isLoadingDetails || taskDetails?.submission_rounds.length || task.status === "submitted") ? (
                            <section className="rounded-xl border border-violet-200 bg-violet-50/60 p-4" aria-label="Submission history">
                                <h3 className="font-semibold text-violet-950">Submission history</h3>
                                {isLoadingDetails ? <p className="mt-2 text-sm text-violet-800">Loading submission history...</p> : null}
                                {!isLoadingDetails && task.status === "submitted" && !taskDetails?.submission_rounds.length ? <p className="mt-2 text-sm text-violet-900">No submission summary recorded for this older task.</p> : null}
                                {taskDetails?.submission_rounds.map((round) => (
                                    <article key={round.id} className="mt-3 rounded-lg border border-violet-200 bg-white p-4">
                                        <p className="text-sm font-semibold text-slate-900">Round {round.round_number} · {round.submitted_by_name || `User #${round.submitted_by}`} · {formatBusinessTimestamp(round.submitted_at)}</p>
                                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{round.summary}</p>
                                        {round.decision ? <p className="mt-3 text-xs font-semibold text-slate-600">{round.decision === "approved" ? "Approved" : "Changes requested"}{round.reviewed_by_name ? ` by ${round.reviewed_by_name}` : ""}{round.reviewed_at ? ` · ${formatBusinessTimestamp(round.reviewed_at)}` : ""}</p> : <p className="mt-3 text-xs font-semibold text-violet-800">Awaiting review</p>}
                                        {round.review_instructions ? <p className="mt-2 whitespace-pre-wrap text-sm text-orange-900">Instructions: {round.review_instructions}</p> : null}
                                    </article>
                                ))}
                            </section>
                        ) : null}

                        {task.status === "changes_required" && task.review_note && !taskDetails?.submission_rounds.length ? <div className="rounded-xl border border-orange-200 bg-orange-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-orange-800">Change instructions</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-orange-950">{task.review_note}</p></div> : null}


                        {/* Pending Handoff */}

                        {task.pending_assignee_id ? (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">

                                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
                                    Forward Pending
                                </p>

                                <p className="mt-2 text-sm text-amber-800">
                                    Waiting for{" "}
                                    <strong>
                                        {
                                            task.pending_assignee_name ||
                                            "the selected team member"
                                        }
                                    </strong>{" "}
                                    to accept or reject this task.
                                </p>

                            </div>
                        ) : null}


                        {/* Initial rejection */}

                        {task.rejection_reason ? (
                            <div className="rounded-xl border border-red-100 bg-red-50 p-4">

                                <p className="text-xs font-semibold uppercase tracking-wide text-red-500">
                                    Rejection Reason
                                </p>

                                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-red-700">
                                    {
                                        task.rejection_reason
                                    }
                                </p>

                            </div>
                        ) : null}


                        {/* Submit */}

                        {task.assigned_to ===
                            currentUserId &&
                        task.assignment_status ===
                            "accepted" &&
                        !task.pending_assignee_id &&
                        task.status !==
                            "submitted" &&
                        task.status !==
                            "completed" ? (
                            <div className="flex flex-col gap-2">
                            <label htmlFor="task-work-summary" className="block text-sm font-semibold text-[#334155]">Work summary <span className="text-red-600">*</span></label>
                            <textarea id="task-work-summary" value={workSummary} onChange={(event) => setWorkSummary(event.target.value)} maxLength={5000} rows={5} placeholder="Summarize the work completed..." className={textareaClass} aria-required="true" />
                            <p className="text-right text-xs text-slate-500">{workSummary.length}/5000</p>
                            <button
                                type="button"
                                disabled={
                                    isSaving || !workSummary.trim()
                                }
                                onClick={() =>
                                    void handleSubmit()
                                }
                                className="w-full rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {
                                    isSaving
                                        ? "Submitting..."
                                        : "Submit Work"
                                }
                            </button>
                            </div>

                        ) : null}

                    </>
                ) : null}


                {/* =================================
                    REJECT
                ================================= */}

                {mode === "reject" &&
                task ? (
                    <>

                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">

                            <p className="text-xs font-medium text-[#64748B]">
                                Task
                            </p>

                            <p className="mt-1 text-sm font-semibold text-[#0F172A]">
                                {
                                    task.title
                                }
                            </p>

                        </div>

                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Why are you rejecting this task?
                            </label>

                            <textarea
                                value={
                                    rejectionReason
                                }
                                onChange={(
                                    event
                                ) =>
                                    setRejectionReason(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                rows={5}
                                placeholder="Example: This task belongs to another department, I do not have access to the required information..."
                                className={
                                    textareaClass
                                }
                            />
                        </div>

                    </>
                ) : null}


                {/* =================================
                    FORWARD
                ================================= */}

                {mode === "handoff" &&
                task ? (
                    <>

                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">

                            <p className="text-xs font-medium text-[#64748B]">
                                Current Task
                            </p>

                            <p className="mt-1 font-semibold text-[#0F172A]">
                                {
                                    task.title
                                }
                            </p>

                            <p className="mt-2 text-xs text-[#64748B]">
                                You remain responsible until the next team member accepts the forward request.
                            </p>

                        </div>


                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Forward to
                            </label>

                            <select
                                value={
                                    handoffTo
                                }
                                onChange={(
                                    event
                                ) =>
                                    setHandoffTo(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                className={
                                    fieldClass
                                }
                            >
                                <option value="">
                                    Select team member
                                </option>

                                {assignees
                                    .filter(
                                        (
                                            employee
                                        ) =>
                                            employee.id !==
                                            currentUserId
                                    )
                                    .map(
                                        (
                                            employee
                                        ) => (
                                            <option
                                                key={
                                                    employee.id
                                                }
                                                value={
                                                    employee.id
                                                }
                                            >
                                                {employee.full_name} — {employee.role === "manager" ? "Manager" : employee.role === "department_manager" ? "Department Manager" : "Employee"}
                                            </option>
                                        )
                                    )}
                            </select>
                        </div>


                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Reply
                            </label>

                            <textarea
                                value={
                                    handoffNote
                                }
                                onChange={(
                                    event
                                ) =>
                                    setHandoffNote(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                rows={5}
                                placeholder="Write your reply…"
                                className={
                                    textareaClass
                                }
                            />

                            <p className="mt-1.5 text-xs text-[#64748B]">
                                This reply will appear in the task timeline.
                            </p>
                        </div>

                    </>
                ) : null}


                {/* =================================
                    DELETE
                ================================= */}

                {mode === "delete" &&
                task ? (
                    <div className="rounded-xl border border-red-100 bg-red-50 p-4">

                        <p className="text-sm text-red-700">
                            Are you sure you want to delete{" "}
                            <strong>
                                {
                                    task.title
                                }
                            </strong>
                            ?
                        </p>

                        <p className="mt-2 text-xs text-red-500">
                            This action cannot be undone.
                        </p>

                    </div>
                ) : null}


                {/* =================================
                    REVIEW
                ================================= */}

                {mode === "review" &&
                task ? (
                    <>

                        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">

                            <p className="text-xs text-[#64748B]">
                                Submitted Task
                            </p>

                            <p className="mt-1 font-semibold text-[#0F172A]">
                                {
                                    task.title
                                }
                            </p>

                        </div>

                        {isLoadingDetails ? <p role="status" className="text-sm text-slate-600">Loading submission...</p> : null}
                        {!isLoadingDetails && !taskDetails?.submission_rounds.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No submission summary recorded for this older task.</div> : null}
                        {taskDetails?.submission_rounds.length ? (() => {
                            const round = taskDetails.submission_rounds[taskDetails.submission_rounds.length - 1];
                            return <article className="rounded-xl border border-violet-200 bg-violet-50 p-4">
                                <p className="text-sm font-semibold text-violet-950">Round {round.round_number} · {round.submitted_by_name || `User #${round.submitted_by}`} · {formatBusinessTimestamp(round.submitted_at)}</p>
                                <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{round.summary}</p>
                            </article>;
                        })() : null}


                        <div>
                            <label className="mb-1.5 block text-sm font-semibold text-[#334155]">
                                Change instructions <span className="font-normal text-slate-500">(required when requesting changes)</span>
                            </label>

                            <textarea
                                value={
                                    reviewNote
                                }
                                onChange={(
                                    event
                                ) =>
                                    setReviewNote(
                                        event
                                            .target
                                            .value
                                    )
                                }
                                rows={5}
                                maxLength={5000}
                                placeholder="Explain what needs to change. This is optional when approving."
                                className={
                                    textareaClass
                                }
                            />
                        </div>

                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                            <button type="button" onClick={onClose} disabled={isSaving} className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-60">Cancel</button>
                            <button type="button" onClick={() => void handleReview("changes_required")} disabled={isSaving || isLoadingDetails || !taskDetails || !reviewNote.trim()} className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-2.5 text-sm font-semibold text-orange-900 disabled:opacity-50">{isSaving ? "Saving..." : "Request Changes"}</button>
                            <button type="button" onClick={() => void handleReview("completed")} disabled={isSaving || isLoadingDetails || !taskDetails} className="rounded-xl bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50">{isSaving ? "Saving..." : "Approve & Complete"}</button>
                        </div>

                    </>
                ) : null}

            </div>
        </AppModal>
    );
}


// =====================================
// Assignment Badge
// =====================================

// =====================================
// Footer Buttons
// =====================================

function ModalButtons({
    onCancel,
    actionLabel,
    onAction,
    disabled,
    danger = false,
}: {
    onCancel: () => void;
    actionLabel: string;
    onAction: () => void;
    disabled: boolean;
    danger?: boolean;
}) {
    return (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">

            <button
                type="button"
                disabled={
                    disabled
                }
                onClick={
                    onCancel
                }
                className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#475569] transition hover:bg-[#F8FAFC] disabled:opacity-60"
            >
                Cancel
            </button>

            <button
                type="button"
                disabled={
                    disabled
                }
                onClick={
                    onAction
                }
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    danger
                        ? "bg-red-600 hover:bg-red-700"
                        : "bg-blue-700 hover:bg-blue-800"
                }`}
            >
                {
                    actionLabel
                }
            </button>

        </div>
    );
}

export default function TaskWorkspaceModal(props: TaskWorkspaceModalProps) {
  if (!props.mode) return null;
  return <TaskWorkspaceForm key={`${props.mode}:${props.task?.id || "new"}`} {...props} />;
}
