import test from "node:test";
import assert from "node:assert/strict";
import { latestExpensePerPerson, monthCalendarDays } from "../src/utils/expenseHistory.ts";

test("grouping uses user IDs and the latest expense date, with ID as a deterministic tie-breaker", () => {
  const rows = [
    { id: 2, submitted_by_user_id: 10, submitter_name: "Same Name", expense_date: "2026-04-12", fuel_amount: 64 },
    { id: 4, submitted_by_user_id: 10, submitter_name: "Same Name", expense_date: "2026-04-10", fuel_amount: 900 },
    { id: 9, submitted_by_user_id: 20, submitter_name: "Same Name", expense_date: "2026-04-12", fuel_amount: 12 },
    { id: 7, submitted_by_user_id: 10, submitter_name: "Same Name", expense_date: "2026-04-12", fuel_amount: 40 },
  ];
  const grouped = latestExpensePerPerson(rows);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map((row) => [row.submitted_by_user_id, row.id, row.fuel_amount]), [[10, 7, 40], [20, 9, 12]]);
});

test("grouping consolidates the complete result set before any page slicing", () => {
  const rows = Array.from({ length: 120 }, (_, index) => ({
    id: index + 1,
    submitted_by_user_id: Math.floor(index / 3) + 1,
    expense_date: `2026-04-${String(index % 28 + 1).padStart(2, "0")}`,
  }));
  const grouped = latestExpensePerPerson(rows);
  assert.equal(rows.length, 120);
  assert.equal(grouped.length, 40);
});

test("calendar uses DATE strings directly and returns compact weekday-aligned months", () => {
  const april = monthCalendarDays("2026-04");
  assert.equal(april.length, 33);
  assert.equal(april[3], "2026-04-01");
  assert.equal(april.at(-1), "2026-04-30");
  assert.equal(monthCalendarDays("2026-02").length, 28);
  assert.deepEqual(monthCalendarDays("invalid"), []);
});
