import Swal from "sweetalert2";

export interface ResultDialogOptions {
  icon: "success" | "error" | "warning" | "info";
  title: string;
  message: string;
  afterConfirm?: () => void | Promise<void>;
}

interface QueuedResultDialog {
  options: ResultDialogOptions;
  resolve: () => void;
  reject: (error: unknown) => void;
}

const resultDialogQueue: QueuedResultDialog[] = [];
let isShowingResultDialog = false;

export function showResultDialog(options: ResultDialogOptions): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    resultDialogQueue.push({ options, resolve, reject });
    showNextResultDialog();
  });
}

function showNextResultDialog() {
  if (isShowingResultDialog) return;
  const queued = resultDialogQueue.shift();
  if (!queued) return;

  isShowingResultDialog = true;
  const openedAt = window.location.href;
  void Swal.fire({
    icon: queued.options.icon,
    title: queued.options.title,
    text: queued.options.message,
    position: "center",
    backdrop: true,
    allowOutsideClick: false,
    allowEscapeKey: true,
    focusConfirm: true,
    returnFocus: true,
    showConfirmButton: true,
    showCancelButton: false,
    confirmButtonText: "OK",
    buttonsStyling: false,
    customClass: {
      container: "app-result-container",
      popup: "app-result-dialog",
      title: "app-result-title",
      htmlContainer: "app-result-message",
      confirmButton: "app-result-confirm",
    },
  })
    .then(async (result) => {
      if (result.isConfirmed && queued.options.afterConfirm && window.location.href === openedAt) {
        await queued.options.afterConfirm();
      }
      queued.resolve();
    })
    .catch(queued.reject)
    .finally(() => {
      isShowingResultDialog = false;
      showNextResultDialog();
    });
}

function parseRecord(value: unknown): Record<string, unknown> {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const unsafeServerMessage = /(?:\bSQLSTATE\b|\bER_[A-Z0-9_]+\b|\b(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b|duplicate entry.*for key|stack trace|at\s+[\w./\\-]+\s+\(|\b(?:mysql|mariadb|sql syntax|foreign key constraint|database error)\b|\b(?:secret|token|authorization)\s*[:=])/i;

export function safeResultMessage(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const message = value.trim();
  if (!message || message.length > 360 || unsafeServerMessage.test(message)) return fallback;
  return message;
}

export function safeMutationErrorMessage(error: unknown, fallback: string): string {
  const errorRecord = parseRecord(error);
  const response = parseRecord(errorRecord.response);
  const data = parseRecord(response.data);
  if (Object.keys(response).length > 0) {
    return safeResultMessage(data.message, fallback);
  }
  if (errorRecord.isAxiosError === true) return fallback;
  if (error instanceof Error) return safeResultMessage(error.message, fallback);
  return fallback;
}

export function mutationSuccessMessage(method: string, rawUrl: string, responseData: unknown, requestData?: unknown): string | null {
  const url = rawUrl.split("?")[0].replace(/^\/api/, "");
  const body = parseRecord(responseData);
  const input = parseRecord(requestData);
  const lead = body as { status?: string; assignedToName?: string; assignments?: { employeeName?: string }[] };
  if (url === "/auth/login" || url === "/auth/logout" || url.startsWith("/notifications/") || url.startsWith("/ai/")) return null;
  if (url === "/auth/change-password") return null;
  if (url === "/profile/avatar") return "Profile updated";
  if (url === "/attendance") return "Attendance updated";
  if (url === "/employees") return "Employee created";
  if (/^\/employees\/\d+\/deactivate$/.test(url)) return "Employee deactivated";
  if (/^\/employees\/\d+\/attendance-permission$/.test(url)) return "Attendance access updated";
  if (/^\/employees\/\d+$/.test(url)) return "Employee updated";
  if (url === "/admin/accounts") return "Account created";
  if (/^\/admin\/accounts\/\d+\/status$/.test(url)) return input.isActive ? "Account activated" : "Account deactivated";
  if (/^\/admin\/accounts\/\d+\/password$/.test(url)) return "Password reset completed";
  if (url === "/leads") return null;
  if (/^\/leads\/\d+$/.test(url) && method.toLowerCase() === "delete") return "Lead deleted";
  if (/^\/leads\/\d+\/update-submission$/.test(url)) return "Work submitted for review";
  if (/^\/leads\/\d+\/update-review$/.test(url)) return body.decision === "return" ? "Changes requested" : "Update acknowledged";
  if (/^\/leads\/\d+\/assignments\/\d+\/review$/.test(url)) return body.decision === "rework" ? "Changes requested" : "Work approved";
  if (/^\/leads\/\d+\/sales-assignment$/.test(url)) return `Lead assigned${lead.assignedToName ? ` to ${lead.assignedToName}` : ""}`;
  if (/^\/leads\/\d+\/return-to-sales$/.test(url)) return `Lead returned to ${lead.assignedToName || "Sales"}`;
  if (/^\/leads\/\d+\/execution$/.test(url)) return "Execution work assigned";
  if (/^\/leads\/\d+\/business-details$/.test(url)) return "CP/SM details updated";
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
