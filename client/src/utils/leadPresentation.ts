import labels from "../../../backend/src/data/leadPresentation.json";

export const leadStatusLabel = (status: string) => labels.statuses[status as keyof typeof labels.statuses] || status;
export const contactActionLabel = (action: string) => labels.actions[action as keyof typeof labels.actions] || action;
