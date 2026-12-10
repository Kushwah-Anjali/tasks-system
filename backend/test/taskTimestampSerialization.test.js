const test = require("node:test");
const assert = require("node:assert/strict");
const { mysqlUtcDateTimeToISO } = require("../src/utils/businessDateTime");
const { serializeTaskDateTimes } = require("../src/services/taskService");

const displayInIst = (value) => new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
}).format(new Date(value)).replace(/\b(am|pm)\b/i, (period) => period.toUpperCase());

test("explicit UTC companion values produce the same IST instant under UTC and IST DB/Node environments", () => {
  const originalTimezone = process.env.TZ;
  try {
    for (const nodeTimezone of ["UTC", "Asia/Calcutta"]) {
      process.env.TZ = nodeTimezone;
      const iso = mysqlUtcDateTimeToISO("2026-12-07 07:30:00.125");
      assert.equal(iso, "2026-12-07T07:30:00.125Z");
      assert.equal(displayInIst(iso), "07 Dec 2026, 01:00 PM");
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test("an imported IST legacy DATETIME is left ambiguous instead of shifted using today's UTC session", () => {
  const imported = "2026-12-07 13:00:00";
  const result = serializeTaskDateTimes({ created_at: imported, created_at_utc: null });
  assert.equal(result.created_at, imported);
  assert.equal(result.created_at_utc, undefined);
  assert.equal(result.created_at.includes("Z"), false);
});

test("timestamps from different origins in one task remain distinguishable", () => {
  const result = serializeTaskDateTimes({
    created_at: "2026-12-07 13:00:00", // legacy/imported origin unknown
    created_at_utc: null,
    responded_at: "2026-12-07 13:01:00", // local DATETIME mirror
    responded_at_utc: "2026-12-07 07:31:00", // verified UTC companion
  });
  assert.equal(result.created_at, "2026-12-07 13:00:00");
  assert.equal(result.responded_at, "2026-12-07T07:31:00.000Z");
  assert.equal(result.responded_at_utc, undefined);
});

test("nulls, date-only values, invalid timestamps, and explicit offsets are not shifted", () => {
  assert.equal(mysqlUtcDateTimeToISO(null), null);
  assert.equal(mysqlUtcDateTimeToISO("2026-12-07"), "2026-12-07");
  assert.equal(mysqlUtcDateTimeToISO("not-a-timestamp"), "not-a-timestamp");
  assert.equal(mysqlUtcDateTimeToISO("2026-12-07T13:00:00+05:30"), "2026-12-07T13:00:00+05:30");
});

test("UTC companion values cross midnight, month, and year boundaries correctly", () => {
  assert.equal(mysqlUtcDateTimeToISO("2026-12-06 18:30:00"), "2026-12-06T18:30:00.000Z");
  assert.equal(displayInIst(mysqlUtcDateTimeToISO("2026-12-06 18:30:00")), "07 Dec 2026, 12:00 AM");
  assert.equal(displayInIst(mysqlUtcDateTimeToISO("2026-12-31 18:30:00")), "01 Jan 2027, 12:00 AM");
  assert.equal(displayInIst(mysqlUtcDateTimeToISO("2026-02-28 18:30:00")), "01 Mar 2026, 12:00 AM");
});
