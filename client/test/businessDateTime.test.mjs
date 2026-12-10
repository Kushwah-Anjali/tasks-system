import test from "node:test";
import assert from "node:assert/strict";
import { formatBusinessTimestamp, hasAmbiguousBusinessTimestampZone } from "../src/utils/businessDateTime.ts";
import { formatLeadTimestamp, hasAmbiguousLeadTimestampZone } from "../src/utils/leadDates.ts";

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
