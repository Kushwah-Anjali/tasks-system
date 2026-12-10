import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import ExpenseTable, { type ExpenseHistoryViewState, type ExpenseScope } from "./ExpenseTable";
import type { ExpensePerson, ExpenseRow } from "../../services/expenseService";
import { businessMonthISO } from "../../utils/businessDateTime";

interface TeamExpenseHistoryProps {
  scope: Extract<ExpenseScope, "team" | "company">;
  people: ExpensePerson[];
  loading?: boolean;
  summaryRefreshKey: number;
  emptyText: string;
  onMonthlyCount?: (count: number | null) => void;
  onDetails: (row: ExpenseRow) => void;
  onDelete?: (row: ExpenseRow) => void;
  onMonthChanged?: (month: string) => void;
}

const parsePositiveId = (value: string | null) => value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;

export default function TeamExpenseHistory({ scope, people, loading = false, summaryRefreshKey, emptyText, onMonthlyCount, onDetails, onDelete, onMonthChanged }: TeamExpenseHistoryProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedIdValue = searchParams.get("personId");
  const personId = parsePositiveId(selectedIdValue);
  const personView = selectedIdValue !== null;
  const requestedMonth = searchParams.get("month") || businessMonthISO();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : businessMonthISO();
  const expenseDate = searchParams.get("expenseDate") || "";
  const personName = people.find((person) => Number(person.user_id) === personId)?.full_name || (personId ? `Employee ${personId}` : "");
  const initialHistoryState = useMemo<Partial<ExpenseHistoryViewState>>(() => ({
    search: searchParams.get("overviewSearch") || "",
    status: searchParams.get("overviewStatus") || "",
    personId: searchParams.get("overviewPerson") || "",
    month: searchParams.get("overviewMonth") || businessMonthISO(),
    pageIndex: Number.isSafeInteger(Number(searchParams.get("overviewPage") || 0)) ? Math.max(0, Number(searchParams.get("overviewPage") || 0)) : 0,
    pageSize: [10, 25, 50].includes(Number(searchParams.get("overviewPageSize"))) ? Number(searchParams.get("overviewPageSize")) : 10,
    sortBy: searchParams.get("overviewSort") || "expense_date",
    sortDirection: searchParams.get("overviewDirection") === "asc" ? "asc" : "desc",
  }), [searchParams]);

  const openPerson = (employeeId: number, selectedMonth: string, state: ExpenseHistoryViewState) => {
    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) return;
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set("personId", String(employeeId));
      next.set("month", selectedMonth);
      next.delete("expenseDate");
      next.set("overviewSearch", state.search);
      next.set("overviewStatus", state.status);
      next.set("overviewPerson", state.personId);
      next.set("overviewMonth", state.month);
      next.set("overviewPage", String(state.pageIndex));
      next.set("overviewPageSize", String(state.pageSize));
      next.set("overviewSort", state.sortBy);
      next.set("overviewDirection", state.sortDirection);
      return next;
    });
  };

  const returnToOverview = () => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    next.delete("personId");
    next.delete("month");
    next.delete("expenseDate");
    return next;
  }, { replace: true });

  const updatePersonMonth = (value: string) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set("month", value);
      next.delete("expenseDate");
      return next;
    });
    onMonthChanged?.(value);
  };

  const updateExpenseDate = (value: string) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set("expenseDate", value);
    else next.delete("expenseDate");
    return next;
  });

  return <div className="space-y-4">
    <div className={personView ? "hidden" : ""}>
      <ExpenseTable rows={[]} scope={scope} tab="all" loading={loading} emptyText={emptyText} resultCountLabel="people" onDetails={onDetails} onDelete={onDelete} monthlySummary monthlySummaryEnabled={!personView} people={people} onMonthlyCount={onMonthlyCount} summaryRefreshKey={summaryRefreshKey} groupByPerson onPersonSelected={openPerson} initialHistoryState={initialHistoryState} />
    </div>
    {personView && <section aria-label={`${personName} expense history`} className="space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div><h2 className="text-lg font-bold text-slate-900">{personName}</h2><p className="mt-1 text-sm text-slate-600">All expense entries for this person and month.</p></div>
        <button type="button" onClick={returnToOverview} className="min-h-10 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">Back to Team History</button>
      </header>
      {!personId ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">This employee link is invalid. Return to Team History and choose a person.</p> : <ExpenseTable key={`person-${personId}`} rows={[]} scope={scope} tab="all" loading={loading} emptyText="No expense entries match this month and filter set." resultCountLabel="expense entries" onDetails={onDetails} onDelete={onDelete} monthlySummary monthlySummaryEnabled={personView} people={people} summaryRefreshKey={summaryRefreshKey} fixedPersonId={personId} initialMonth={month} initialExpenseDate={expenseDate} hidePersonFilter onMonthSelected={updatePersonMonth} onExpenseDateSelected={updateExpenseDate} />}
    </section>}
  </div>;
}
