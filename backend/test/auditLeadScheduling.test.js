const assert = require("node:assert/strict");
const test = require("node:test");
const { classifyLegacyRecord } = require("../scripts/auditLeadScheduling");

const record = (overrides = {}) => ({
  status: "Follow-up",
  scheduleHistory: null,
  applicablePendingScheduleIds: null,
  pendingEquivalentDateScheduleIds: null,
  ...overrides,
});

test("legacy dates matching an applicable pending schedule keep that schedule", () => {
  assert.equal(classifyLegacyRecord(record({
    applicablePendingScheduleIds: "4,5",
    pendingEquivalentDateScheduleIds: "5",
  })), "keep_current_schedule");
});

test("a different current schedule is preserved and the legacy date is flagged for review", () => {
  assert.equal(classifyLegacyRecord(record({
    applicablePendingScheduleIds: "4",
    pendingEquivalentDateScheduleIds: null,
  })), "current_schedule_exists_legacy_date_differs_review");
});

test("appointment history and unknown ownership or action are reported without recreation", () => {
  assert.equal(classifyLegacyRecord(record({ scheduleHistory: "4:completed:visit:2026-01-02" })), "history_exists_review_do_not_recreate");
  assert.equal(classifyLegacyRecord(record()), "review_action_and_ownership_unknown");
});

test("completed and cancelled leads are never actionable regardless of legacy date", () => {
  for (const status of ["Completed", "Cancelled"]) {
    assert.equal(classifyLegacyRecord(record({ status, applicablePendingScheduleIds: "4" })), "closed_lead_do_not_recreate");
  }
});
