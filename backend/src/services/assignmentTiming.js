const TIME_ZONE = "Asia/Kolkata";

const dateInKolkata = (value) => {
  if (!value) return null;
  if (value instanceof Date) return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  return Number.isNaN(parsed.valueOf()) ? null : new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
};

const calendarDays = (from, to) => {
  const fromDate = dateInKolkata(from); const toDate = dateInKolkata(to);
  if (!fromDate || !toDate) return null;
  const [fy, fm, fd] = fromDate.split("-").map(Number); const [ty, tm, td] = toDate.split("-").map(Number);
  return Math.max(0, Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000));
};

const assignmentRounds = ({ startedAt, submittedAt, latestUpdate, workStatus, events = [], now = new Date() }) => {
  const ordered = [...events].sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)) || String(left.id).localeCompare(String(right.id)));
  const rounds = []; let roundStart = startedAt || null; let openRound = null;
  for (const event of ordered) {
    const eventType = event.type === "manager_update_acknowledged" || event.type === "execution_assignment_approved" ? "approved"
      : event.type === "manager_update_returned" || event.type === "execution_assignment_rework_requested" ? "rework_requested" : event.type;
    if (eventType === "assigned" && !roundStart) roundStart = event.createdAt || null;
    if (eventType === "submitted" || eventType === "employee_update_submitted") {
      openRound = { round: rounds.length + 1, assignedAt: roundStart, submittedAt: event.createdAt || null, submission: event.text || "", assignmentDays: calendarDays(roundStart, event.createdAt), reviewAt: null, reviewWaitingDays: null, reviewOutcome: "Awaiting manager review", reviewedBy: null, feedback: null };
      rounds.push(openRound); roundStart = null;
    } else if (["approved", "rework_requested"].includes(eventType) && openRound) {
      openRound.reviewAt = event.createdAt || null;
      openRound.reviewWaitingDays = calendarDays(openRound.submittedAt, event.createdAt);
      openRound.reviewOutcome = eventType === "approved" ? "Acknowledged" : "Reassigned with instructions";
      openRound.reviewedBy = event.actorName || null;
      openRound.feedback = event.text || "";
      openRound = null;
      roundStart = eventType === "rework_requested" ? event.createdAt || null : startedAt || null;
    }
  }
  if (workStatus === "submitted" && !openRound && submittedAt) {
    const start = [...ordered].reverse().find((event) => event.type === "rework_requested")?.createdAt || startedAt || null;
    openRound = { round: rounds.length + 1, assignedAt: start, submittedAt, submission: latestUpdate || "", assignmentDays: calendarDays(start, submittedAt), reviewAt: null, reviewWaitingDays: null, reviewOutcome: "Awaiting manager review", reviewedBy: null, feedback: null };
    rounds.push(openRound);
  }
  const lastRound = rounds.at(-1) || null;
  const currentRoundStart = workStatus === "rework_requested"
    ? [...ordered].reverse().find((event) => ["rework_requested", "manager_update_returned", "execution_assignment_rework_requested"].includes(event.type))?.createdAt || startedAt || null
    : startedAt || null;
  const assignmentElapsedDays = workStatus === "submitted"
    ? lastRound?.assignmentDays ?? calendarDays(startedAt, submittedAt)
    : workStatus === "approved" || workStatus === "ended"
      ? lastRound?.assignmentDays ?? (workStatus === "ended" ? calendarDays(startedAt, now) : null)
      : calendarDays(currentRoundStart, now);
  const reviewWaitingDays = workStatus === "submitted"
    ? calendarDays(lastRound?.submittedAt || submittedAt, now)
    : lastRound?.reviewWaitingDays ?? null;
  return { rounds, assignmentElapsedDays, reviewWaitingDays, reviewOutcome: lastRound?.reviewOutcome || (workStatus === "approved" ? "Acknowledged" : null) };
};

module.exports = { TIME_ZONE, dateInKolkata, calendarDays, assignmentRounds };
