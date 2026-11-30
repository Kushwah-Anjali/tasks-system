export interface ResultDestination {
  path: string;
  headingId: string;
}

/** Maps a confirmed mutation to its explicit, role and entry-point specific destination. */
export function resultDestinationForMutation(method: string, rawUrl: string): ResultDestination | null {
  if (!["post", "patch", "put", "delete"].includes(method.toLowerCase())) return null;
  const url = rawUrl.split("?")[0].replace(/^\/api/, "");
  const pathname = window.location.pathname;
  const state = window.history.state as { usr?: { resultReturnTo?: unknown } } | null;
  const returnTo = state?.usr?.resultReturnTo;

  if (/^\/(?:leads|employee-leads)\/\d+(?:\/history\/\d+)?$/.test(pathname)) {
    const employee = pathname.startsWith("/employee-leads/");
    const validScheduleReturn = employee ? /^\/employee-leads\/scheduled(?:\?.*)?$/.test(String(returnTo || "")) : /^\/leads\/scheduled(?:\?.*)?$/.test(String(returnTo || ""));
    if (typeof returnTo === "string" && validScheduleReturn) {
      return { path: returnTo, headingId: "scheduled-leads-heading" };
    }
    return employee
      ? { path: "/employee-leads", headingId: "employee-leads-heading" }
      : { path: "/leads", headingId: "manager-leads-heading" };
  }
  if (pathname === "/leads/scheduled" || pathname === "/employee-leads/scheduled") {
    return { path: pathname, headingId: "scheduled-leads-heading" };
  }
  if (/^\/leads(?:\/\d+)?$/.test(pathname) && (url === "/leads" || /^\/leads\/\d+/.test(url))) {
    return { path: "/leads", headingId: "manager-leads-heading" };
  }
  if (pathname === "/employee-leads" && /^\/leads\//.test(url)) {
    return { path: "/employee-leads", headingId: "employee-leads-heading" };
  }
  if (pathname === "/tasks" || /^\/tasks\/\d+$/.test(pathname)) {
    return { path: "/tasks", headingId: "manager-tasks-heading" };
  }
  if (pathname === "/employee-tasks") return { path: "/employee-tasks", headingId: "employee-tasks-heading" };
  if (pathname === "/employees" || pathname === "/employees/new") return { path: "/employees", headingId: "employees-heading" };
  if (pathname === "/admin/accounts") return { path: "/admin/accounts", headingId: "admin-accounts-heading" };
  if (pathname === "/attendance") return { path: "/attendance", headingId: "attendance-heading" };
  if (pathname === "/settings") {
    return { path: "/settings", headingId: url === "/profile/avatar" ? "profile-settings-title" : "settings-heading" };
  }
  return null;
}

export function requestResultNavigation(destination: ResultDestination): void {
  window.dispatchEvent(new Event("task-system:refresh-notifications"));
  window.dispatchEvent(new CustomEvent("task-system:result-navigation", { detail: destination }));
}
