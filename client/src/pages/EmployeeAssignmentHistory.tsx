import { leadStatusLabel, contactActionLabel } from "../utils/leadPresentation";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import UserAvatar from "../components/profile/UserAvatar";
import { getMyAssignmentHistory } from "../services/leadService";
import type { EmployeeAssignmentHistory } from "../types/lead";
import { getCurrentUser, getInitials } from "../utils/authStorage";
import { formatLeadDate, formatLeadTimestamp } from "../utils/leadDates";
import { leadSourceText } from "../utils/leadSource";
import { formatWallTime } from "../utils/businessDateTime";

const elapsedLabel = (days: number | null) => days === null ? "Not recorded" : days === 0 ? "Today" : `${days} days`;
const timestampLabel = (value: string | null) => value ? formatLeadTimestamp(value) : "Not recorded";

export default function EmployeeAssignmentHistory() {
  const { leadId = "", assignmentId = "" } = useParams();
  const user = getCurrentUser();
  const [history, setHistory] = useState<EmployeeAssignmentHistory | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    // Keep the detail in a loading state while changing assignment periods.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true); setError("");
    getMyAssignmentHistory(leadId, Number(assignmentId))
      .then((result) => { if (active) setHistory(result); })
      .catch((cause: unknown) => { if (active) { const status = typeof cause === "object" && cause !== null && "response" in cause ? (cause as { response?: { status?: number } }).response?.status : undefined; setError(status === 404 ? "This lead is no longer available." : cause instanceof Error ? cause.message : "This assignment history is unavailable."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [leadId, assignmentId]);

  if (!user) return null;
  return <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <Link to="/employee-leads" className="text-sm font-semibold text-blue-700 hover:underline">â† My Leads</Link>
      {loading ? <section className="app-glass rounded-xl border  p-8 text-center text-slate-600">Loading assignment historyâ€¦</section> : !history ? <section role="alert" className="app-glass rounded-xl border  p-8 text-center text-slate-700">{error || "This assignment history is unavailable."}</section> : <>
        <header className="app-glass rounded-xl border border-slate-200  p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Read-only assignment history Â· {history.leadReference} Â· Assignment #{history.assignment.id}</p>
          <h1 className="mt-1 break-words text-2xl font-bold text-slate-900">{history.customerName}</h1>
          <p className="mt-2 text-sm text-slate-600">Lead date: {formatLeadDate(history.leadDate)} Â· {history.assignment.type === "execution" ? "Execution work" : "Sales follow-up"} Â· {history.assignment.department}</p>
          {leadSourceText(history) && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">Lead source: {leadSourceText(history)}</p>}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Assignment outcome</p><p className="mt-1 font-semibold text-slate-900">{history.assignment.outcome}</p></div>
            <div className="rounded-lg bg-blue-50 p-3"><p className="text-xs font-semibold uppercase text-blue-700">Overall lead status</p><p className="mt-1 font-semibold text-slate-900">{leadStatusLabel(history.overallLeadStatus)}</p></div>
            <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Elapsed time to submit</p><p className="mt-1 font-semibold text-slate-900">{elapsedLabel(history.assignment.assignmentElapsedDays)}</p></div>
            <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase text-slate-500">Review waiting</p><p className="mt-1 font-semibold text-slate-900">{elapsedLabel(history.assignment.reviewWaitingDays)}</p></div>
          </div>
          <p className="mt-3 text-xs text-slate-500">Elapsed calendar days in Asia/Kolkata; these are not labor hours.</p>
        </header>

        <section className="app-glass rounded-xl border border-slate-200  p-5" aria-labelledby="assignment-period-title">
          <h2 id="assignment-period-title" className="font-bold text-slate-900">Assignment period</h2>
          <dl className="mt-3 grid gap-4 sm:grid-cols-2"><div><dt className="text-xs text-slate-500">Assigned</dt><dd className="mt-1 text-sm font-medium">{timestampLabel(history.assignment.startedAt)}</dd></div><div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm font-medium">{timestampLabel(history.assignment.submittedAt)}</dd></div><div><dt className="text-xs text-slate-500">Ended</dt><dd className="mt-1 text-sm font-medium">{timestampLabel(history.assignment.endedAt)}</dd></div><div><dt className="text-xs text-slate-500">Review outcome</dt><dd className="mt-1 text-sm font-medium">{history.assignment.reviewOutcome || "Not recorded"}</dd></div><div className="sm:col-span-2"><dt className="text-xs text-slate-500">Instructions</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{history.assignment.instruction || "Not recorded"}</dd></div>{history.assignment.endedReason && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">End reason</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{history.assignment.endedReason}</dd></div>}</dl>
        </section>

        <section className="app-glass rounded-xl border border-slate-200  p-5" aria-labelledby="round-history-title">
          <h2 id="round-history-title" className="font-bold text-slate-900">Assignment and rework rounds</h2>
          {history.assignment.rounds.length ? <ol className="mt-3 space-y-3">{history.assignment.rounds.map((round) => <li key={round.round} className="rounded-lg bg-slate-50 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-slate-900">Round {round.round} Â· {round.reviewOutcome}</h3><span className="text-xs text-slate-600">Time to submit: {elapsedLabel(round.assignmentDays)} Â· Review waiting: {elapsedLabel(round.reviewWaitingDays)}</span></div><dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2"><div><dt className="text-slate-500">Assigned / rework requested</dt><dd className="mt-0.5 text-slate-800">{timestampLabel(round.assignedAt)}</dd></div><div><dt className="text-slate-500">Submitted</dt><dd className="mt-0.5 text-slate-800">{timestampLabel(round.submittedAt)}</dd></div><div><dt className="text-slate-500">Decision</dt><dd className="mt-0.5 text-slate-800">{timestampLabel(round.reviewAt)}</dd></div>{round.reviewedBy && <div><dt className="text-slate-500">Reviewed by</dt><dd className="mt-0.5 text-slate-800">{round.reviewedBy}</dd></div>}</dl>{round.submission && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">Your submission: {round.submission}</p>}{round.feedback && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">Manager feedback: {round.feedback}</p>}</li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No submission rounds are recorded for this assignment.</p>}
        </section>

        {history.assignment.schedules.length > 0 && <section className="app-glass rounded-xl border border-slate-200  p-5" aria-labelledby="sales-schedule-history-title"><h2 id="sales-schedule-history-title" className="font-bold text-slate-900">Sales appointment history</h2><ol className="mt-3 space-y-3">{history.assignment.schedules.map((schedule) => <li key={schedule.id} className="rounded-lg bg-slate-50 p-3"><p className="text-sm font-semibold capitalize text-slate-900">{(schedule.action ? contactActionLabel(schedule.action) : "Not selected")} Â· {formatLeadDate(schedule.date)}{schedule.time ? ` at ${formatWallTime(schedule.time)}` : ""} Â· {schedule.status}</p>{schedule.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">Note: {schedule.note}</p>}{schedule.events.map((event) => <p key={event.id} className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600">{event.label} Â· {event.actorName} Â· {formatLeadTimestamp(event.createdAt)}{event.reason ? ` Â· Reason: ${event.reason}` : ""}{event.outcome ? ` Â· Outcome: ${event.outcome}` : ""}</p>)}</li>)}</ol></section>}

        <section className="app-glass rounded-xl border border-slate-200  p-5" aria-labelledby="submitted-remarks-title">
          <h2 id="submitted-remarks-title" className="font-bold text-slate-900">Your submitted remarks</h2>
          {history.submittedRemarks.length ? <ol className="mt-3 space-y-3">{history.submittedRemarks.map((entry) => <li key={entry.id} className="rounded-lg bg-slate-50 p-3"><time className="text-xs text-slate-500" dateTime={entry.createdAt}>{formatLeadTimestamp(entry.createdAt)}</time><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{entry.text}</p></li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No submitted remarks are recorded for this assignment.</p>}
        </section>

        <section className="app-glass rounded-xl border border-slate-200  p-5" aria-labelledby="manager-feedback-title">
          <h2 id="manager-feedback-title" className="font-bold text-slate-900">Manager feedback for this assignment</h2>
          {history.managerFeedback.length ? <ol className="mt-3 space-y-4">{history.managerFeedback.map((entry) => <li key={entry.id} className="flex min-w-0 items-start gap-3"><UserAvatar userId={entry.actorId ?? 0} name={entry.actorName || "User unavailable"} presetId={entry.actorAvatarPresetId} photoUrl={entry.actorPhotoUrl} size={34} /><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-slate-900">{entry.actorName || "User unavailable"}<span className="ml-2 font-medium text-slate-600">{entry.actionLabel}</span></p><time className="mt-0.5 block text-xs text-slate-500" dateTime={entry.createdAt}>{formatLeadTimestamp(entry.createdAt)}</time>{entry.text && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{entry.text}</p>}</div></li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No manager feedback is recorded for this assignment.</p>}
        </section>
      </>}
    </div>
  </EmployeeDashboardLayout>;
}
