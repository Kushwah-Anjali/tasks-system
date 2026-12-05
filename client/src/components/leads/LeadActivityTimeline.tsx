import { Clock3, UserRound } from "../ui/icons";
import type { Lead } from "../../types/lead";
import UserAvatar from "../profile/UserAvatar";
import { formatLeadTimestamp } from "../../utils/leadDates";

type Activity = Lead["activities"][number];
type Assignment = Lead["assignments"][number];

interface Props {
  activities: Activity[];
  assignments?: Assignment[];
  title?: string;
  description?: string;
}

export default function LeadActivityTimeline({
  activities,
  assignments = [],
  title = "Lead Activity",
  description = "Recorded lead activity, updates, and decisions in chronological order.",
}: Props) {
  const entries = [...activities].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <section aria-labelledby="lead-activity-timeline" className="app-panel">
      <div className="app-panel-header">
        <h2 id="lead-activity-timeline" className="app-section-title"><Clock3 aria-hidden="true" />{title}</h2>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
      </div>
      <div className="p-4 sm:p-6">
        {entries.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-slate-600">No recorded activity events are available for this lead.</p>
        ) : (
          <ol className="ml-2 border-l-2 border-slate-200 sm:ml-3">
            {entries.map((entry) => (
              <li key={entry.id} className="relative pb-5 pl-5 last:pb-0 sm:pl-7">
                <span aria-hidden="true" className="absolute -left-[7px] top-7 h-3 w-3 rounded-full bg-blue-500 ring-4 ring-white" />
                <article className="app-glass rounded-xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h3 className="flex min-w-0 items-start gap-2 font-semibold text-slate-800">
                      <UserRound className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
                      <span className="flex min-w-0 items-center gap-2">
                        <UserAvatar userId={entry.actorId ?? 0} name={entry.actorName || "User unavailable"} presetId={entry.actorAvatarPresetId} photoUrl={entry.actorPhotoUrl} size={28} />
                        <span>{entry.actorName || "User unavailable"} <span className="ml-1 text-xs font-normal text-slate-500">{entry.actorRoleLabel}</span></span>
                      </span>
                    </h3>
                    <time className="shrink-0 text-xs text-slate-500" dateTime={entry.createdAt}>{formatLeadTimestamp(entry.createdAt)}</time>
                  </div>
                  <p className="mt-2 text-sm font-semibold text-slate-800">{entry.actionLabel || "Activity update"}</p>
                  {entry.text ? <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-4"><p className="whitespace-pre-wrap break-words leading-7 text-slate-800">{entry.text}</p></div> : null}
                  {entry.type === "business_details_updated" && entry.metadata ? <div className="mt-3 space-y-1 text-xs text-slate-600">{Object.entries(entry.metadata as Record<string, { oldValue?: string | null; newValue?: string | null }>).map(([field, values]) => <p key={field}>{field === "channelPartner" ? "CP (Channel Partner)" : "SM (Suryamitra)"}: {values.oldValue || "Unknown"} → {values.newValue || "Unknown"}</p>)}</div> : null}
                </article>
              </li>
            ))}
          </ol>
        )}
        {assignments.length > 0 ? <div className="mt-6"><h3 className="mb-2 text-sm font-bold text-slate-800">Assignment history</h3>{assignments.map((assignment) => <p key={assignment.id} className="mb-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{assignment.type === "sales" ? "Sales follow-up" : assignment.department} · {assignment.employeeName} · {formatLeadTimestamp(assignment.startedAt)}{assignment.endedAt ? ` – ended ${formatLeadTimestamp(assignment.endedAt)}${assignment.endedReason ? ` · ${assignment.endedReason}` : ""}` : " · Current assignment"}</p>)}</div> : null}
      </div>
    </section>
  );
}
