const BUSINESS_TIME_ZONE = "Asia/Kolkata";

const businessDateISO = (value = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
}).format(value);

// UTC companion DATETIME fields are populated with UTC_TIMESTAMP(3). Their
// values have an explicit application convention independent of DB session TZ.
const mysqlUtcDateTimeToISO = (value) => {
  if (value === null || value === undefined || value === "") return value;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?$/.exec(String(value));
  if (!match) return value;
  const [, year, month, day, hour, minute, second, fraction = "0"] = match;
  const millis = Number(fraction.padEnd(3, "0"));
  const wallClockMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), millis);
  const wallClock = new Date(wallClockMs);
  if (wallClock.getUTCFullYear() !== Number(year) || wallClock.getUTCMonth() !== Number(month) - 1 || wallClock.getUTCDate() !== Number(day) || wallClock.getUTCHours() !== Number(hour) || wallClock.getUTCMinutes() !== Number(minute) || wallClock.getUTCSeconds() !== Number(second)) return value;
  return new Date(wallClockMs).toISOString();
};

module.exports = { BUSINESS_TIME_ZONE, businessDateISO, mysqlUtcDateTimeToISO };
