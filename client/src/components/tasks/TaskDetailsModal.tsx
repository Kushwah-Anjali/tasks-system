import {
    useState,
} from "react";

import {
    submitTask,
} from "../../services/taskService";

import type { Task } from "../../types/task";

import Modal from "./Modal";
import TaskStatusBadge from "./TaskStatusBadge";
import { formatBusinessDate } from "../../utils/businessDateTime";

interface TaskDetailsModalProps {
    task: Task | null;
    onClose: () => void;
    onUpdated: (task: Task) => void;
}

const formatDate = (value: string | null | undefined): string => formatBusinessDate(value);

function TaskDetailsForm({
    task,
    onClose,
    onUpdated,
}: TaskDetailsModalProps) {
    const [isSubmitting, setIsSubmitting] =
        useState(false);

    const [errorMessage, setErrorMessage] =
        useState("");
    const [summary, setSummary] = useState("");


    if (!task) return null;

    const handleSubmitForReview = async () => {
        if (!summary.trim()) {
            setErrorMessage("Enter a work summary before submitting.");
            return;
        }
        try {
            setIsSubmitting(true);
            setErrorMessage("");

            const updatedTask = await submitTask(task.id, summary.trim());

            onUpdated(updatedTask);

            onClose();
        } catch {
            setErrorMessage(
                "Failed to submit the task. Please try again."
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    const cannotUpdate =
        task.assignment_status !== "accepted" ||
        task.pending_assignee_id !== null ||
        task.status === "under_review" ||
        task.status === "submitted" ||
        task.status === "completed";

    return (
        <Modal
            open={Boolean(task)}
            onClose={onClose}
            title={task.title}
        >
            <div className="flex flex-col gap-5">
                {errorMessage ? (
                    <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-[#EF4444]">
                        {errorMessage}
                    </div>
                ) : null}

                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <p className="text-xs font-medium text-[#64748B]">
                            Assigned Date
                        </p>

                        <p className="mt-1 text-sm font-semibold text-[#0F172A]">
                            {formatDate(
                                task.assigned_date
                            )}
                        </p>
                    </div>

                    <div>
                        <p className="text-xs font-medium text-[#64748B]">
                            Due Date
                        </p>

                        <p className="mt-1 text-sm font-semibold text-[#0F172A]">
                            {formatDate(
                                task.due_date
                            )}
                        </p>
                    </div>
                </div>

                <div>
                    <p className="text-xs font-medium text-[#64748B]">
                        Status
                    </p>

                    <div className="mt-1.5">
                        <TaskStatusBadge
                            status={task.status}
                            assignmentStatus={task.assignment_status}
                        />
                    </div>
                </div>

                {!cannotUpdate ? <div>
                    <label htmlFor="task-details-summary" className="mb-1.5 block text-sm font-semibold text-[#334155]">Work summary <span className="text-red-600">*</span></label>
                    <textarea id="task-details-summary" value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={5000} rows={5} className="w-full resize-y rounded-xl border border-[#E2E8F0] bg-white p-3 text-sm" placeholder="Summarize the work completed..." />
                    <p className="mt-1 text-right text-xs text-slate-500">{summary.length}/5000</p>
                </div> : null}

                <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">


                    <button
                        type="button"
                        onClick={
                            handleSubmitForReview
                        }
                        disabled={
                            cannotUpdate ||
                            isSubmitting
                        }
                        className="h-11 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {isSubmitting
                            ? "Submitting..."
                            : "Submit for Review"}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
export default function TaskDetailsModal(props: TaskDetailsModalProps) {
  if (!props.task) return null;
  return <TaskDetailsForm key={props.task.id} {...props} />;
}
