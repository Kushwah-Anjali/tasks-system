export function legacyExpenseDestination(role: string, pathname: string, search: string): string | null {
  if (pathname !== "/my-expenses") return null;
  const oldTab = new URLSearchParams(search).get("tab");
  if (!["review", "pending", "team", "history"].includes(oldTab || "")) return null;

  const destinationTab = oldTab === "review" || oldTab === "pending" ? "pending" : "history";
  if (role === "manager") return `/expense-management?tab=${destinationTab === "pending" ? "review" : "team"}`;
  if (role === "department_manager") return `/my-team?tab=expenses&expenseTab=${destinationTab}`;
  return "/my-expenses?tab=mine";
}
