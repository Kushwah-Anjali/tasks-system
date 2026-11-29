import Swal from "sweetalert2";

const appToast = Swal.mixin({
  toast: true,
  position: "top-end",
  showConfirmButton: false,
  timer: 3200,
  timerProgressBar: true,
  customClass: { popup: "app-toast" },
});

export function showToast(message: string, icon: "success" | "error" | "info" = "success") {
  void appToast.fire({ icon, title: message });
}

function parseRecord(value: unknown): Record<string, unknown> {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function mutationSuccessMessage(method: string, rawUrl: string, responseData: unknown, requestData?: unknown): string | null {
  const url = rawUrl.split("?")[0].replace(/^\/api/, "");
  const body = parseRecord(responseData);
  const input = parseRecord(requestData);
  const lead = body as { status?: string; assignedToName?: string; assignments?: { employeeName?: string }[] };
  if (url === "/auth/logout" || url.startsWith("/notifications/") || url.startsWith("/ai/")) return null;
  if (url === "/auth/change-password") return "Password changed";
  if (url === "/profile/avatar") return "Profile updated";
  if (url === "/attendance") return "Attendance updated";
  if (url === "/employees") return "Employee created";
  if (/^\/employees\/\d+\/deactivate$/.test(url)) return "Employee deactivated";
  if (/^\/employees\/\d+\/attendance-permission$/.test(url)) return "Attendance access updated";
  if (/^\/employees\/\d+$/.test(url)) return "Employee updated";
  if (url === "/admin/accounts") return "Account created";
  if (/^\/admin\/accounts\/\d+\/status$/.test(url)) return input.isActive ? "Account activated" : "Account deactivated";
  if (/^\/admin\/accounts\/\d+\/password$/.test(url)) return "Password reset completed";
  if (url === "/leads") return "Lead created";
  if (/^\/leads\/\d+$/.test(url) && method.toLowerCase() === "delete") return "Lead permanently deleted";
  if (/^\/leads\/\d+\/update-submission$/.test(url)) return "Work submitted for review";
  if (/^\/leads\/\d+\/update-review$/.test(url)) return body.decision === "return" ? "Changes requested" : "Update acknowledged";
  if (/^\/leads\/\d+\/assignments\/\d+\/review$/.test(url)) return body.decision === "rework" ? "Changes requested" : "Work approved";
  if (/^\/leads\/\d+\/assignments\/\d+\/reassign$/.test(url)) return "Work reassigned";
  if (/^\/leads\/\d+\/assignments\/\d+\/end$/.test(url)) return "Assignment ended";
  if (/^\/leads\/\d+\/sales-assignment$/.test(url)) return `Lead assigned${lead.assignedToName ? ` to ${lead.assignedToName}` : ""}`;
  if (/^\/leads\/\d+\/return-to-sales$/.test(url)) return `Lead returned to ${lead.assignedToName || "Sales"}`;
  if (/^\/leads\/\d+\/execution$/.test(url)) return "Execution work assigned";
  if (/^\/leads\/\d+\/business-details$/.test(url)) return "CP/SM details updated";
  if (/^\/leads\/\d+\/manager-remark$/.test(url)) return "Remark saved";
  if (/^\/leads\/\d+\/schedules$/.test(url)) return method.toLowerCase() === "patch" ? "Appointment updated" : "Appointment scheduled";
  if (/^\/leads\/\d+\/schedules\/\d+$/.test(url)) return "Appointment updated";
  if (/^\/leads\/\d+\/schedules\/\d+\/outcome$/.test(url)) return "Follow-up outcome recorded";
  if (/^\/leads\/\d+\/schedules\/\d+\/cancel$/.test(url)) return "Appointment cancelled";
  if (/^\/leads\/\d+\/schedule-events\/\d+\/acknowledge$/.test(url)) return "Schedule update acknowledged";
  if (/^\/leads\/\d+\/complete$/.test(url)) return "Lead completed";
  if (/^\/leads\/\d+\/status$/.test(url)) return lead.status ? `Lead moved to ${lead.status}` : "Lead status updated";
  if (url === "/tasks") return "Task created";
  if (/^\/tasks\/\d+\/edit$/.test(url)) return "Task updated";
  if (/^\/tasks\/\d+\/accept$/.test(url)) return "Task accepted";
  if (/^\/tasks\/\d+\/reject$/.test(url)) return "Task declined";
  if (/^\/tasks\/\d+\/handoff$/.test(url)) return "Task forwarded";
  if (/^\/tasks\/\d+\/submit$/.test(url)) return "Work submitted for review";
  if (/^\/tasks\/\d+\/review$/.test(url)) return input.status === "changes_required" ? "Changes requested" : "Work approved";
  if (/^\/tasks\/\d+$/.test(url) && method.toLowerCase() === "delete") return "Task deleted";
  return null;
}
