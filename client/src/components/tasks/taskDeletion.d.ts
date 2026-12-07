import type { Task } from "../../types/task";

export function taskDeletionConfirmation(title: string): {
    title: string;
    text: string;
    icon: "warning";
    showCancelButton: boolean;
    confirmButtonText: string;
    cancelButtonText: string;
    confirmButtonColor: string;
    reverseButtons: boolean;
    focusCancel: boolean;
};

export function confirmAndDeleteTask(
    task: Pick<Task, "id" | "title">,
    confirm: (options: ReturnType<typeof taskDeletionConfirmation>) => Promise<{ isConfirmed?: boolean }>,
    deleteAction: (taskId: number) => Promise<unknown> | unknown
): Promise<boolean>;
