export function validateContactDateTime(date: string, time: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const clock = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const today = `${clock.year}-${clock.month}-${clock.day}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return "Choose a valid contact date.";
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "Choose a valid contact time.";
  if (date < today || (date === today && time && time < `${clock.hour}:${clock.minute}`)) return "Contact must be in the future in Asia/Kolkata time.";
  return "";
}
