import type { ExpenseMonthlySummary, ExpensePerson, ExpenseHistoryScope } from "../../services/expenseService";
import { businessMonthISO } from "../../utils/businessDateTime";
import { expenseStatusLabel } from "../../utils/expenseStatus";

const statusItems = [
  ["approved", "Approved"],
  ["recorded", "Recorded"],
  ["awaiting_team_review", "Awaiting Team Review"],
  ["awaiting_final_approval", "Awaiting Final Approval"],
  ["returned", "Returned for Correction"],
] as const;

const monthOffset = (month: string, offset: number) => {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

const monthLabel = (month: string) => {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(Date.UTC(year, monthNumber - 1, 1, 12)));
};

const money = (value: number) => `INR ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusLabel = (value: string) => value === "recorded" ? "Recorded" : expenseStatusLabel(value);

interface MonthlyExpenseSummaryProps {
  month: string;
  onMonthChange: (month: string) => void;
  scope: ExpenseHistoryScope;
  people: ExpensePerson[];
  personId: string;
  onPersonChange: (personId: string) => void;
  search: string;
  status: string;
  hidePersonFilter?: boolean;
  totalLabel?: string;
  summary: ExpenseMonthlySummary | null;
  loading: boolean;
  error: string;
}

export default function MonthlyExpenseSummary({ month, onMonthChange, scope, people, personId, onPersonChange, search, status, hidePersonFilter = false, totalLabel = "Total Expense", summary, loading, error }: MonthlyExpenseSummaryProps) {
  const selectedPerson = people.find((person) => String(person.user_id) === personId)?.full_name;
  const currentMonth = businessMonthISO();
  const filters = [monthLabel(month), scope === "mine" ? "My History" : selectedPerson || "All Team Members", search.trim() ? `Search: ${search.trim()}` : "Search: all", status ? `Status: ${statusLabel(status)}` : "Status: all"];
  const cards = [
    ["Total Fuel Expense", summary ? money(summary.fuelAmount) : "INR 0.00"],
    ["Total Other Expense", summary ? money(summary.otherAmount) : "INR 0.00"],
    [totalLabel, summary ? money(summary.totalCompanyExpense) : "INR 0.00"],
    ["Total Kilometres", summary ? `${Number(summary.kilometres).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km` : "0.00 km"],
  ];

  return <section aria-label="Monthly expense summary" className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
    <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
      <div className="min-w-0">
        <h2 className="text-base font-bold text-slate-900">Monthly Expense Summary</h2>
        <p className="mt-0.5 text-sm font-semibold text-blue-900">{monthLabel(month)}</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <label className="text-xs font-semibold text-slate-700">Month and year<input aria-label="Summary month and year" type="month" max="9998-12" value={month} onChange={(event) => onMonthChange(event.target.value)} className="mt-1 block min-h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm" /></label>
        {scope !== "mine" && !hidePersonFilter && <label className="min-w-44 flex-1 text-xs font-semibold text-slate-700">Person<select aria-label="Team history person" value={personId} onChange={(event) => onPersonChange(event.target.value)} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm"><option value="">All Team Members</option>{people.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select></label>}
        <button type="button" onClick={() => onMonthChange(currentMonth)} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">This Month</button>
        <button type="button" onClick={() => onMonthChange(monthOffset(currentMonth, -1))} className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100">Last Month</button>
      </div>
    </div>

    <p className="text-xs text-slate-600">Filters: {filters.join(" · ")}</p>
    {loading ? <p role="status" className="rounded-lg border border-blue-100 bg-white px-3 py-2 text-sm text-slate-600">Calculating totals for {monthLabel(month)}…</p> : error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">Monthly summary could not be loaded. {error}</p> : <>
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {cards.map(([label, value]) => <article key={label} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm"><h3 className="text-xs font-medium text-slate-600">{label}</h3><p className="mt-1 break-words text-base font-bold text-slate-900 sm:text-lg">{value}</p></article>)}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Expense status breakdown">
        <span className="mr-1 text-xs font-semibold text-slate-700">Status breakdown</span>
        {statusItems.map(([key, label]) => <span key={key} className="inline-flex min-h-7 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700"><span>{label}</span><strong>{summary?.statusCounts[key] ?? 0}</strong></span>)}
        <span className="text-xs text-slate-600">{summary?.recordCount ?? 0} matching entries</span>
      </div>
      <p className="text-xs text-slate-600">Total includes matching entries. Kilometres are tracked separately.</p>
    </>}
  </section>;
}
