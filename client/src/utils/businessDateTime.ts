export const BUSINESS_TIME_ZONE = "Asia/Kolkata";

export function businessDateISO(value = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

export function businessMonthISO(value = new Date()): string {
  return businessDateISO(value).slice(0, 7);
}

export function formatBusinessDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return value;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return value;
  return new Intl.DateTimeFormat("en-IN", { timeZone: BUSINESS_TIME_ZONE, day: "2-digit", month: "short", year: "numeric" }).format(parsed);
}

export function formatWallTime(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return value;
  return `${String(hour % 12 || 12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export function hasAmbiguousBusinessTimestampZone(value: string | null | undefined): boolean {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value));
}

export function formatBusinessTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  if (hasAmbiguousBusinessTimestampZone(value)) {
    const [date, time = ""] = value.replace("T", " ").split(" ");
    return `${formatBusinessDate(date)} ${formatWallTime(time)}`;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-IN", { timeZone: BUSINESS_TIME_ZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return `${part("day")} ${part("month")} ${part("year")} ${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()}`;
}
