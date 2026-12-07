export const taskDeletionConfirmation = (title) => ({
    title: "Permanently delete this task?",
    text: `“${title}” and its associated history will be permanently deleted. This cannot be undone.`,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Delete permanently",
    cancelButtonText: "Cancel",
    confirmButtonColor: "#DC2626",
    reverseButtons: true,
    focusCancel: true,
});

export const confirmAndDeleteTask = async (task, confirm, deleteAction) => {
    const result = await confirm(taskDeletionConfirmation(task.title));
    if (!result?.isConfirmed) return false;
    await deleteAction(task.id);
    return true;
};
