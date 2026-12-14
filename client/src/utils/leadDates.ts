export const LEAD_AGE_THRESHOLDS = { neutralMax: 3, amberMax: 7 } as const;
export const LEAD_TIME_ZONE = "Asia/Kolkata";

export function todayInKolkata(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LEAD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function calendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return date;
}

export function calendarDayDifference(from: string | null | undefined, to: string | null | undefined): number | null {
  const fromDate = calendarDate(from);
  const toDate = calendarDate(to);
  if (!fromDate || !toDate) return null;
  const fromParts = fromDate.split("-").map(Number);
  const toParts = toDate.split("-").map(Number);
  const fromUtc = Date.UTC(fromParts[0], fromParts[1] - 1, fromParts[2]);
  const toUtc = Date.UTC(toParts[0], toParts[1] - 1, toParts[2]);
  return Math.max(0, Math.floor((toUtc - fromUtc) / 86_400_000));
}

export function formatLeadDate(value: string | null | undefined): string {
  const date = calendarDate(value);
  if (!date) return "Not recorded";
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: LEAD_TIME_ZONE }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

export function hasAmbiguousLeadTimestampZone(value: string | null | undefined): boolean {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value));
}

export function formatLeadTimestamp(value: string): string {
  if (hasAmbiguousLeadTimestampZone(value)) {
    const [date, time = ""] = value.replace("T", " ").split(" ");
    const match = /^(\d{2}):(\d{2})(?::\d{2})?/.exec(time);
    if (!match) return `${formatLeadDate(date)} ${time}`;
    const hour = Number(match[1]);
    return `${formatLeadDate(date)} ${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: LEAD_TIME_ZONE, hour12: true }).format(parsed).replace(/\b(am|pm)\b/i, (period) => period.toUpperCase());
}

export function timestampKolkataDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)) return "";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: LEAD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
}

// leads.created_at is written as a Kolkata wall-clock DATETIME. For other
// timezone-naive DATETIME fields, display only the stored calendar component;
// never apply an assumed UTC/IST offset to a value without a zone.
export function leadTimestampCalendarDate(value: string | null | undefined): string {
  if (!value) return "";
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?)?$/.exec(value);
  if (match) return match[1];
  return timestampKolkataDate(value);
}

export function leadDateRange(start: string | null, end: string | null): string {
  if (!start || !end) return "Not recorded";
  const startDate = formatLeadDate(start);
  const endDate = formatLeadDate(end);
  const startParts = startDate.match(/^(\d+) (.+) (\d{4})$/);
  const endParts = endDate.match(/^(\d+) (.+) (\d{4})$/);
  if (startParts && endParts && startParts[2] === endParts[2] && startParts[3] === endParts[3]) return `${startParts[1]}–${endParts[1]} ${endParts[2]} ${endParts[3]}`;
  return `${startDate}–${endDate}`;
}

export function appointmentDateLabel(value: string, today = todayInKolkata()): string {
  const offset = Math.floor((Date.parse(`${value.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const relative = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : offset === -1 ? "Yesterday" : "";
  return relative ? `${relative} · ${formatLeadDate(value)}` : formatLeadDate(value);
}

export function ageLabel(leadDate: string | null | undefined, today = todayInKolkata()): string {
  const days = calendarDayDifference(leadDate, today);
  return days === null ? "Not recorded" : `${days} ${days === 1 ? "day" : "days"}`;
}

export function leadElapsedAgeDays(leadDate: string | null | undefined, createdAt: string | null | undefined, completedAt: string | null | undefined, today = todayInKolkata()): number | null {
  const createdDate = createdAt ? timestampKolkataDate(createdAt) : null;
  const start = calendarDate(createdDate) || calendarDate(leadDate);
  const end = completedAt ? timestampKolkataDate(completedAt) : today;
  return calendarDayDifference(start, end);
}

export function formatLeadAge(days: number | null | undefined, leadDate: string | null | undefined, createdAt: string | null | undefined, completedAt: string | null | undefined, completed = false): string {
  const ageDays = typeof days === "number" && Number.isFinite(days) ? Math.max(0, days) : leadElapsedAgeDays(leadDate, createdAt, completedAt);
  if (ageDays === null) return "Not recorded";
  return `${ageDays} ${ageDays === 1 ? "day" : "days"}${completed ? " total" : ""}`;
}

export function ageTone(days: number): "neutral" | "amber" | "red" {
  if (days <= LEAD_AGE_THRESHOLDS.neutralMax) return "neutral";
  return days <= LEAD_AGE_THRESHOLDS.amberMax ? "amber" : "red";
}

export function isValidIndianPhone(value: string): boolean {
  return /^[6-9]\d{9}$/.test(value);
}

export function phoneLookupKey(value: string): string {
  return value.replace(/[\s().-]/g, "").replace(/^(?:\+?91|0091|0)/, "");
}
