import test from "node:test";
import assert from "node:assert/strict";
import { formatBusinessTimestamp, hasAmbiguousBusinessTimestampZone } from "../src/utils/businessDateTime.ts";
import { formatLeadTimestamp, hasAmbiguousLeadTimestampZone, leadTimestampCalendarDate, timestampKolkataDate } from "../src/utils/leadDates.ts";

test("legacy unzoned business timestamps keep the same clock time without a suffix", () => {
  const value = "2026-12-09 09:15:00";
  assert.equal(hasAmbiguousBusinessTimestampZone(value), true);
  assert.equal(formatBusinessTimestamp(value), "09 Dec 2026 09:15 AM");
  assert.equal(hasAmbiguousLeadTimestampZone(value), true);
  assert.equal(formatLeadTimestamp(value), "09 Dec 2026 9:15 AM");
});

test("verified IST offsets stay at the same displayed time", () => {
  const value = "2026-12-09T09:15:00+05:30";
  assert.equal(hasAmbiguousBusinessTimestampZone(value), false);
  assert.equal(formatBusinessTimestamp(value), "09 Dec 2026 09:15 AM");
  assert.equal(hasAmbiguousLeadTimestampZone(value), false);
  assert.equal(formatLeadTimestamp(value), "9 Dec 2026, 9:15 AM");
});

test("UTC timestamps convert to IST exactly once", () => {
  assert.equal(formatBusinessTimestamp("2026-12-09T03:45:00Z"), "09 Dec 2026 09:15 AM");
});

test("Lead creation wall-clock values show their recorded Kolkata calendar date without a timezone shift", () => {
  const value = "2026-12-09 23:45:00";
  assert.equal(leadTimestampCalendarDate(value), "2026-12-09");
  assert.equal(timestampKolkataDate(value), "", "ambiguous legacy values remain excluded from elapsed-age conversion");
  assert.equal(formatLeadTimestamp(value), "09 Dec 2026 11:45 PM", "timezone-naive history remains displayed literally");
});

test("explicit UTC and Kolkata offset Lead timestamps resolve to the same Kolkata date", () => {
  const originalTimezone = process.env.TZ;
  try {
    for (const timezone of ["UTC", "Asia/Calcutta"]) {
      process.env.TZ = timezone;
      assert.equal(leadTimestampCalendarDate("2026-12-09T18:30:00Z"), "2026-12-10");
      assert.equal(leadTimestampCalendarDate("2026-12-10T00:00:00+05:30"), "2026-12-10");
      assert.equal(formatLeadTimestamp("2026-12-09T18:30:00Z"), "10 Dec 2026, 12:00 AM");
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});
