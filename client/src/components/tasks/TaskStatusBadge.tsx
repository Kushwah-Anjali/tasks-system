import type { HandoffStatus, TaskStatus } from "../../types/task";
import StatusBadge, { type StatusTone } from "../ui/StatusBadge";

const statuses: Record<TaskStatus, { label: string; tone: StatusTone }> = {
    assigned: { label: "Assigned", tone: "neutral" },
    in_progress: { label: "In Progress", tone: "blue" },
    submitted: { label: "Submitted", tone: "info" },
    under_review: { label: "Under Review", tone: "info" },
    changes_required: { label: "Changes Required", tone: "orange" },
    completed: { label: "Completed", tone: "success" },
};

export default function TaskStatusBadge({ status, assignmentStatus, prominent = false, wrap = false }: { status: TaskStatus; assignmentStatus?: "pending" | "accepted" | "rejected"; prominent?: boolean; wrap?: boolean }) {
    const config = statuses[status];
    const label = status === "submitted" || status === "under_review"
        ? "Needs Review"
        : status === "in_progress"
            ? "Working"
            : status === "assigned" && assignmentStatus === "accepted"
                ? "Accepted / Working"
                : config.label;
    return <StatusBadge tone={config.tone} prominent={prominent} wrap={wrap}>{label}</StatusBadge>;
}

const responses: Record<HandoffStatus, { label: string; tone: StatusTone }> = {
    pending: { label: "Pending", tone: "warning" },
    accepted: { label: "Accepted", tone: "success" },
    rejected: { label: "Rejected", tone: "danger" },
};

export function ResponseStatusBadge({ status, prominent = false, wrap = false }: { status: HandoffStatus; prominent?: boolean; wrap?: boolean }) {
    const config = responses[status];
    return <StatusBadge tone={config.tone} prominent={prominent} wrap={wrap}>{config.label}</StatusBadge>;
}
