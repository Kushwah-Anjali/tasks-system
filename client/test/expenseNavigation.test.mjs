import test from "node:test";
import assert from "node:assert/strict";
import { legacyExpenseDestination } from "../src/utils/expenseNavigation.ts";

test("legacy main-manager expense links lead to company management", () => {
  assert.equal(legacyExpenseDestination("manager", "/my-expenses", "?tab=review"), "/expense-management?tab=review");
  assert.equal(legacyExpenseDestination("manager", "/my-expenses", "?tab=team"), "/expense-management?tab=team");
});

test("legacy Department Manager expense links lead to authorized My Team views", () => {
  assert.equal(legacyExpenseDestination("department_manager", "/my-expenses", "?tab=pending"), "/my-team?tab=expenses&expenseTab=pending");
  assert.equal(legacyExpenseDestination("department_manager", "/my-expenses", "?tab=history"), "/my-team?tab=expenses&expenseTab=history");
});

test("employees and unrelated paths stay in personal expenses", () => {
  assert.equal(legacyExpenseDestination("employee", "/my-expenses", "?tab=team"), "/my-expenses?tab=mine");
  assert.equal(legacyExpenseDestination("department_manager", "/my-expenses", "?tab=mine"), null);
  assert.equal(legacyExpenseDestination("manager", "/tasks", "?tab=review"), null);
});
