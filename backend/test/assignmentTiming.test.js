const test = require("node:test");
const assert = require("node:assert/strict");
const { calendarDays, assignmentRounds } = require("../src/services/assignmentTiming");

test("calendar elapsed days use Asia/Kolkata dates and keep same-day duration at zero", () => {
  assert.equal(calendarDays("2026-04-10 23:50:00", "2026-04-10 23:59:00"), 0);
  assert.equal(calendarDays("2026-04-10T18:20:00Z", "2026-04-10T18:40:00Z"), 1);
  assert.equal(calendarDays("2026-04-11", "2026-04-10"), 0);
});

test("submission freezes assignment age and starts an independent review timer", () => {
  const timing = assignmentRounds({
    startedAt: "2026-04-01 10:00:00", submittedAt: "2026-04-04 10:00:00",
    latestUpdate: "Submitted work", workStatus: "submitted", now: new Date("2026-04-06T08:00:00Z"),
    events: [{ id: 1, type: "submitted", createdAt: "2026-04-04 10:00:00", text: "Submitted work" }],
  });
  assert.equal(timing.assignmentElapsedDays, 3);
  assert.equal(timing.reviewWaitingDays, 2);
  assert.equal(timing.rounds[0].assignmentDays, 3);
  assert.equal(timing.rounds[0].reviewAt, null);
});

test("rework starts a new round without changing the submitted round timestamps", () => {
  const timing = assignmentRounds({
    startedAt: "2026-04-01 10:00:00", workStatus: "rework_requested", now: new Date("2026-04-08T10:00:00Z"),
    events: [
      { id: 1, type: "submitted", createdAt: "2026-04-03 10:00:00", text: "First submission" },
      { id: 2, type: "rework_requested", createdAt: "2026-04-05 10:00:00", text: "Please revise", actorName: "Manager" },
    ],
  });
  assert.equal(timing.rounds.length, 1);
  assert.equal(timing.rounds[0].submittedAt, "2026-04-03 10:00:00");
  assert.equal(timing.rounds[0].reviewAt, "2026-04-05 10:00:00");
  assert.equal(timing.rounds[0].reviewOutcome, "Rework requested");
  assert.equal(timing.assignmentElapsedDays, 3);
});
