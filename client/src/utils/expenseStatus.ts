export const expenseStatusLabel = (status: string) => ({
  awaiting_team_review: "Awaiting Team Review",
  awaiting_final_approval: "Awaiting Final Approval",
  returned: "Returned for Correction",
  approved: "Approved",
  recorded: "Recorded",
}[status] || status.replaceAll("_", " "));
