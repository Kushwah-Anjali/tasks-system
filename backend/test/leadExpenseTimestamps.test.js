const assert = require("node:assert/strict");
const test = require("node:test");
const leadService = require("../src/services/leadService");
const { serializeExpenseTimestampRows } = require("../src/services/expenseService");

test("Lead DATETIME writes use an explicit Kolkata wall-clock expression independent of session timezone", () => {
  assert.equal(leadService.KOLKATA_TIMESTAMP_SQL, "DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 330 MINUTE)");
  const utcNow = "2026-12-09 03:45:00.000";
  const expectedKolkata = "2026-12-09 09:15:00.000";
  const originalTimezone = process.env.TZ;
  try {
    for (const timezone of ["UTC", "Asia/Calcutta"]) {
      process.env.TZ = timezone;
      const [date, time] = utcNow.split(" ");
      const shifted = new Date(`${date}T${time}Z`);
      shifted.setUTCMinutes(shifted.getUTCMinutes() + 330);
      assert.equal(`${shifted.toISOString().slice(0, 10)} ${shifted.toISOString().slice(11, 19)}.000`, expectedKolkata);
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test("Expense TIMESTAMP epochs serialize UTC and Kolkata session representations to the same instant", () => {
  const epoch = Date.parse("2026-12-09T03:45:00.000Z") / 1000;
  const originalTimezone = process.env.TZ;
  try {
    for (const scenario of [
      { nodeTimezone: "UTC", mysqlTimestamp: "2026-12-09 03:45:00" },
      { nodeTimezone: "Asia/Calcutta", mysqlTimestamp: "2026-12-09 09:15:00" },
    ]) {
      process.env.TZ = scenario.nodeTimezone;
      const result = serializeExpenseTimestampRows([{
        created_at: scenario.mysqlTimestamp,
        created_at_epoch: epoch,
        updated_at: scenario.mysqlTimestamp,
        updated_at_epoch: epoch,
        submitted_at: scenario.mysqlTimestamp,
        submitted_at_epoch: epoch,
      }])[0];
      assert.equal(result.created_at, "2026-12-09T03:45:00.000Z");
      assert.equal(result.updated_at, "2026-12-09T03:45:00.000Z");
      assert.equal(result.submitted_at, "2026-12-09T03:45:00.000Z");
      assert.equal(Object.hasOwn(result, "created_at_epoch"), false);
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test("Expense timezone-naive historical strings stay untouched when no epoch is available", () => {
  const historical = "2026-12-09 09:15:00";
  const result = serializeExpenseTimestampRows([{ created_at: historical, submitted_at: historical }])[0];
  assert.equal(result.created_at, historical);
  assert.equal(result.submitted_at, historical);
});
