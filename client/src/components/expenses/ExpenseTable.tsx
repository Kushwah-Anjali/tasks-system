import { useEffect, useMemo, useRef, useState } from "react";
import { flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from "@tanstack/react-table";
import { Paperclip } from "lucide-react";
import TableScroll from "../ui/TableScroll";
import TablePagination from "../ui/TablePagination";
import ExportExcelButton from "../ui/ExportExcelButton";
import { ArrowDown, ArrowUp, Search } from "../ui/icons";
import { formatBusinessDate, formatBusinessTimestamp } from "../../utils/businessDateTime";
import { expenseStatusLabel } from "../../utils/expenseStatus";
import { getExpenseMonthlyHistory, type ExpenseMonthlyHistory, type ExpensePerson, type ExpenseRow } from "../../services/expenseService";
import { businessMonthISO } from "../../utils/businessDateTime";
import MonthlyExpenseSummary from "./MonthlyExpenseSummary";
import { latestExpensePerPerson, monthCalendarDays } from "../../utils/expenseHistory";

export type ExpenseScope = "mine" | "team" | "company";
export type ExpenseTab = "all" | "pending" | "history";
export interface ExpenseHistoryViewState { search: string; status: string; personId: string; month: string; pageIndex: number; pageSize: number; sortBy: string; sortDirection: "asc" | "desc" }
const PAGE_SIZES = [10, 25, 50] as const;
const STATUSES = ["awaiting_team_review", "awaiting_final_approval", "returned", "approved", "recorded"];
const amount = (value: string | number) => `INR ${Number(value || 0).toFixed(2)}`;

interface ExpenseTableProps {
  rows: ExpenseRow[];
  scope: ExpenseScope;
  tab: ExpenseTab;
  loading?: boolean;
  emptyText: string;
  onDetails: (row: ExpenseRow) => void;
  onCorrect?: (row: ExpenseRow) => void;
  onApprove?: (row: ExpenseRow) => void;
  onReturn?: (row: ExpenseRow, reason: string) => void;
  onDelete?: (row: ExpenseRow) => void;
  busyId?: number | null;
  resultCountLabel?: string;
  monthlySummary?: boolean;
  monthlySummaryEnabled?: boolean;
  people?: ExpensePerson[];
  onMonthlyCount?: (count: number | null) => void;
  summaryRefreshKey?: number;
  groupByPerson?: boolean;
  fixedPersonId?: number;
  initialMonth?: string;
  initialExpenseDate?: string;
  initialHistoryState?: Partial<ExpenseHistoryViewState>;
  hidePersonFilter?: boolean;
  onPersonSelected?: (personId: number, month: string, state: ExpenseHistoryViewState) => void;
  onMonthSelected?: (month: string) => void;
  onExpenseDateSelected?: (date: string) => void;
}

const nextMonthStart = (month: string) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return "";
  const [year, monthNumber] = month.split("-").map(Number);
  return monthNumber === 12 ? `${String(year + 1).padStart(4, "0")}-01-01` : `${String(year).padStart(4, "0")}-${String(monthNumber + 1).padStart(2, "0")}-01`;
};

export default function ExpenseTable({ rows, scope, tab, loading = false, emptyText, onDetails, onCorrect, onApprove, onReturn, onDelete, busyId, resultCountLabel = "expenses", monthlySummary = false, monthlySummaryEnabled = true, people = [], onMonthlyCount, summaryRefreshKey = 0, groupByPerson = false, fixedPersonId, initialMonth, initialExpenseDate, initialHistoryState, hidePersonFilter = false, onPersonSelected, onMonthSelected, onExpenseDateSelected }: ExpenseTableProps) {
  const [search, setSearch] = useState(initialHistoryState?.search || "");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [status, setStatus] = useState(initialHistoryState?.status || "");
  const [month, setMonth] = useState(initialMonth || initialHistoryState?.month || businessMonthISO);
  const [expenseDate, setExpenseDate] = useState(initialExpenseDate || "");
  const [personId, setPersonId] = useState(fixedPersonId ? String(fixedPersonId) : initialHistoryState?.personId || "");
  const [summaryResult, setSummaryResult] = useState<{ key: string; data?: ExpenseMonthlyHistory; error?: string } | null>(null);
  const [returnReasons, setReturnReasons] = useState<Record<number, string>>({});
  const [sorting, setSorting] = useState<SortingState>([{ id: initialHistoryState?.sortBy || "expense_date", desc: initialHistoryState?.sortDirection !== "asc" }]);
  const historyStateRef = useRef<() => ExpenseHistoryViewState>(() => ({ search, status, personId, month, pageIndex: 0, pageSize: PAGE_SIZES[0], sortBy: sorting[0]?.id || "expense_date", sortDirection: sorting[0]?.desc ? "desc" : "asc" }));
  const columns = useMemo<ColumnDef<ExpenseRow>[]>(() => groupByPerson ? [
    { accessorKey: "submitter_name", header: "Employee name" },
    { accessorKey: "expense_date", header: "Latest expense date", cell: ({ getValue }) => formatBusinessDate(String(getValue() || "").slice(0, 10)) },
    { accessorKey: "work_description", header: "Latest site / description", cell: ({ getValue }) => <div className="max-w-sm whitespace-pre-wrap break-words">{String(getValue() || "")}</div> },
    { accessorKey: "fuel_amount", header: "Latest fuel", cell: ({ getValue }) => amount(getValue() as string | number), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "other_amount", header: "Latest other expense", cell: ({ getValue }) => amount(getValue() as string | number), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "total_amount", header: "Latest total", cell: ({ getValue }) => <strong>{amount(getValue() as string | number)}</strong>, sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "kilometres", header: "Latest kilometres", cell: ({ getValue }) => Number(getValue() || 0).toFixed(2), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "status", header: "Latest status", cell: ({ getValue }) => <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900">{expenseStatusLabel(String(getValue()))}</span> },
    { id: "actions", header: "History", enableSorting: false, cell: ({ row }) => <button type="button" aria-label={`View all entries for ${row.original.submitter_name || "employee"}`} onClick={(event) => { event.stopPropagation(); onPersonSelected?.(Number(row.original.submitted_by_user_id), month, historyStateRef.current()); }} className="min-h-9 whitespace-nowrap rounded-lg border border-blue-300 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">View All Entries</button> },
  ] : [
    { accessorKey: "expense_date", header: "Date", cell: ({ getValue }) => formatBusinessDate(String(getValue() || "").slice(0, 10)) },
    ...(scope === "mine" ? [] : [{ accessorKey: "submitter_name", header: "Employee" } as ColumnDef<ExpenseRow>]),
    { accessorKey: "work_description", header: "Site / Description", cell: ({ getValue }) => <div className="max-w-sm whitespace-pre-wrap break-words">{String(getValue() || "")}</div> },
    { accessorKey: "kilometres", header: "Kilometres", cell: ({ getValue }) => Number(getValue() || 0).toFixed(2), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "fuel_amount", header: "Fuel", cell: ({ getValue }) => amount(getValue() as string | number), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "other_amount", header: "Other", cell: ({ getValue }) => amount(getValue() as string | number), sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "total_amount", header: "Total", cell: ({ getValue }) => <strong>{amount(getValue() as string | number)}</strong>, sortingFn: (a, b, id) => Number(a.getValue(id) || 0) - Number(b.getValue(id) || 0) },
    { accessorKey: "status", header: "Status", cell: ({ getValue }) => <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900">{expenseStatusLabel(String(getValue()))}</span> },
    { accessorKey: "submitted_at", header: "Submitted At", cell: ({ getValue }) => formatBusinessTimestamp(String(getValue() || "")) },
    { id: "receipts", header: "Receipts", enableSorting: false, cell: ({ row }) => Number(row.original.receipt_count || 0) > 0 ? <button type="button" aria-label={`View ${row.original.receipt_count} receipt${row.original.receipt_count === 1 ? "" : "s"}`} onClick={(event) => { event.stopPropagation(); onDetails(row.original); }} onMouseDown={(event) => event.stopPropagation()} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Paperclip aria-hidden="true" className="h-3.5 w-3.5" /><span>{row.original.receipt_count}</span></button> : <span className="text-slate-400">—</span> },
    { id: "actions", header: "Actions", enableSorting: false, cell: ({ row }) => {
      const entry = row.original;
      const reason = returnReasons[entry.id] || "";
      const busy = busyId === entry.id;
      return <div className="flex min-w-52 flex-col gap-2" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => onDetails(entry)} className="min-h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold">View Details</button>
          {onCorrect && entry.status === "returned" && <button type="button" disabled={busy} onClick={() => onCorrect(entry)} className="min-h-9 rounded-lg border border-amber-300 px-2.5 text-xs font-semibold text-amber-900 disabled:opacity-50">Correct and Resubmit</button>}
          {onApprove && <button type="button" disabled={busy} onClick={() => onApprove(entry)} className="min-h-9 rounded-lg bg-green-700 px-2.5 text-xs font-semibold text-white disabled:opacity-50">Approve</button>}
          {onDelete && <button type="button" disabled={busy} onClick={() => onDelete(entry)} className="min-h-9 rounded-lg border border-red-300 px-2.5 text-xs font-semibold text-red-800 disabled:opacity-50">Delete</button>}
        </div>
        {onReturn && <div className="flex min-w-52 flex-col gap-1.5"><input aria-label={`Reason to return expense ${entry.id}`} value={reason} maxLength={500} onChange={(event) => setReturnReasons((current) => ({ ...current, [entry.id]: event.target.value }))} placeholder="Reason required to return" className="min-h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs" /><button type="button" disabled={busy || !reason.trim()} onClick={() => onReturn(entry, reason.trim())} className="min-h-9 rounded-lg border border-amber-500 px-2.5 text-xs font-semibold text-amber-900 disabled:opacity-50">Return for Correction</button></div>}
      </div>;
    } },
  ], [groupByPerson, scope, onDetails, onCorrect, onApprove, onReturn, onDelete, onPersonSelected, busyId, returnReasons, month]);
  const summaryQuery = useMemo(() => ({ scope, month, ...(personId ? { personId: Number(personId) } : {}), search, status, ...(expenseDate ? { expenseDate } : {}) }), [scope, month, personId, search, status, expenseDate]);
  const summaryKey = useMemo(() => JSON.stringify([summaryQuery, summaryRefreshKey]), [summaryQuery, summaryRefreshKey]);
  useEffect(() => { if (initialMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(initialMonth)) setMonth(initialMonth); }, [initialMonth]);
  useEffect(() => { if (fixedPersonId) setPersonId(String(fixedPersonId)); }, [fixedPersonId]);
  useEffect(() => { setExpenseDate(initialExpenseDate || ""); }, [initialExpenseDate]);
  useEffect(() => {
    if (!monthlySummary || !monthlySummaryEnabled || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    let active = true;
    void getExpenseMonthlyHistory(summaryQuery).then((data) => { if (active) { setSummaryResult({ key: summaryKey, data }); onMonthlyCount?.(groupByPerson ? latestExpensePerPerson(data.expenses).length : data.summary.recordCount); } }).catch((cause: unknown) => {
      if (!active) return;
      const message = cause instanceof Error ? cause.message : "Refresh the history and try again.";
      setSummaryResult({ key: summaryKey, error: message });
      onMonthlyCount?.(null);
    });
    return () => { active = false; };
  }, [monthlySummary, monthlySummaryEnabled, month, onMonthlyCount, summaryKey, summaryQuery, groupByPerson]);
  const monthlyResult = summaryResult?.key === summaryKey ? summaryResult.data || null : null;
  const summaryForCurrentFilters = monthlyResult?.summary || null;
  const sourceRows = useMemo(() => monthlySummary ? monthlyResult?.expenses || [] : rows, [monthlySummary, monthlyResult, rows]);
  const tableSourceRows = useMemo(() => groupByPerson ? latestExpensePerPerson(sourceRows) : sourceRows, [groupByPerson, sourceRows]);
  const summaryError = summaryResult?.key === summaryKey ? summaryResult.error || "" : "";
  const summaryLoading = monthlySummary && (loading || !summaryResult || summaryResult.key !== summaryKey);
  const filtered = useMemo(() => tableSourceRows.filter((row) => {
    const day = String(row.expense_date).slice(0, 10);
    const matchesTab = monthlySummary || tab === "all" || (tab === "pending" && row.status === (scope === "team" ? "awaiting_team_review" : "awaiting_final_approval")) || (tab === "history" && row.status !== (scope === "team" ? "awaiting_team_review" : scope === "company" ? "awaiting_final_approval" : ""));
    const matchesMonth = !monthlySummary || (day >= `${month}-01` && day < nextMonthStart(month));
    const matchesPerson = !monthlySummary || !personId || Number(row.submitted_by_user_id) === Number(personId);
    return matchesTab && matchesMonth && matchesPerson && (monthlySummary || !dateFrom || day >= dateFrom) && (monthlySummary || !dateTo || day <= dateTo) && (!status || row.status === status);
  }), [tableSourceRows, scope, tab, dateFrom, dateTo, status, monthlySummary, month, personId]);
  const table = useReactTable({
    data: filtered, columns, state: { globalFilter: search, sorting }, onGlobalFilterChange: setSearch, onSortingChange: setSorting,
    globalFilterFn: (row, _columnId, filterValue) => groupByPerson || [row.original.submitter_name, row.original.work_description, row.original.status].some((value) => String(value || "").toLowerCase().includes(String(filterValue || "").toLowerCase())),
    getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: initialHistoryState?.pageIndex || 0, pageSize: initialHistoryState?.pageSize || PAGE_SIZES[0] } },
  });
  historyStateRef.current = () => ({ search, status, personId, month, pageIndex: table.getState().pagination.pageIndex, pageSize: table.getState().pagination.pageSize, sortBy: sorting[0]?.id || "expense_date", sortDirection: sorting[0]?.desc ? "desc" : "asc" });
  const sortKey = sorting[0]?.id || "expense_date";
  const sortBy = sortKey === "submitted_at" ? "submittedAt" : sortKey === "total_amount" ? "total" : sortKey === "submitter_name" ? "employee" : sortKey === "work_description" ? "description" : sortKey === "kilometres" ? "kilometres" : sortKey === "fuel_amount" ? "fuel" : sortKey === "other_amount" ? "other" : sortKey === "status" ? "status" : "date";
  const params = { scope, tab: monthlySummary ? "all" : tab, search, dateFrom: monthlySummary ? undefined : dateFrom, dateTo: monthlySummary ? undefined : dateTo, month: monthlySummary ? month : undefined, personId: monthlySummary && personId ? Number(personId) : undefined, status, expenseDate: monthlySummary && expenseDate ? expenseDate : undefined, sortBy, sortDirection: sorting[0]?.desc ? "desc" : "asc" };
  const handleMonthChange = (value: string) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) { table.setPageIndex(0); if (value !== month) { setMonth(value); setExpenseDate(""); onMonthlyCount?.(null); onMonthSelected?.(value); onExpenseDateSelected?.(""); } } };
  const handlePersonChange = (value: string) => { setPersonId(value); table.setPageIndex(0); onMonthlyCount?.(null); };
  const calendarDates = new Set(monthlyResult?.calendarDates || []);
  const calendarDays = monthCalendarDays(month);
  const handleCalendarDate = (date: string) => {
    const value = date === expenseDate ? "" : date;
    setExpenseDate(value);
    table.setPageIndex(0);
    onExpenseDateSelected?.(value);
  };
  const openPerson = (person: ExpenseRow) => {
    if (!groupByPerson || !onPersonSelected || window.getSelection()?.toString()) return;
    onPersonSelected(Number(person.submitted_by_user_id), month, historyStateRef.current());
  };
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label={resultCountLabel}>
    <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-3 sm:p-4">
      <label className="block min-w-48 flex-1 text-sm font-medium text-slate-700">Search expenses<span className="relative mt-1 block"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" aria-hidden="true" /><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); table.setPageIndex(0); onMonthlyCount?.(null); }} placeholder="Employee, site, or status" className="min-h-10 w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3" /></span></label>
      {!monthlySummary && <label className="text-sm font-medium text-slate-700">From<input aria-label="From date" type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); table.setPageIndex(0); }} className="mt-1 block min-h-10 rounded-lg border border-slate-300 px-2" /></label>}
      {!monthlySummary && <label className="text-sm font-medium text-slate-700">To<input aria-label="To date" type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); table.setPageIndex(0); }} className="mt-1 block min-h-10 rounded-lg border border-slate-300 px-2" /></label>}
      <label className="text-sm font-medium text-slate-700">Status<select value={status} onChange={(event) => { setStatus(event.target.value); table.setPageIndex(0); onMonthlyCount?.(null); }} className="mt-1 block min-h-10 rounded-lg border border-slate-300 bg-white px-2"><option value="">All statuses</option>{STATUSES.map((value) => <option key={value} value={value}>{expenseStatusLabel(value)}</option>)}</select></label>
      <ExportExcelButton endpoint="/expenses/export" params={params} label={groupByPerson ? "Export All Entries" : "Export Excel"} description={groupByPerson ? "Export every matching expense entry underlying this people summary, including entries beyond the current page." : "Export all entries matching the visible filters, including all pages."} disabled={loading || summaryLoading || Boolean(summaryError) || table.getFilteredRowModel().rows.length === 0} />
    </div>
    {monthlySummary && <div className="border-b border-slate-200 p-3 sm:p-4 space-y-3"><MonthlyExpenseSummary month={month} onMonthChange={handleMonthChange} scope={scope} people={people} personId={personId} onPersonChange={handlePersonChange} search={search} status={status} hidePersonFilter={hidePersonFilter} totalLabel={fixedPersonId ? "Total Money" : undefined} summary={summaryForCurrentFilters} loading={summaryLoading} error={summaryError} />{fixedPersonId && <div className="space-y-2"><details className="rounded-lg border border-slate-200 bg-white"><summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">Expense calendar · {month}</summary><div className="max-w-sm p-3"><p className="mb-2 text-xs text-slate-600">Highlighted dates have recorded expense entries. Unmarked dates mean no expense was recorded; they say nothing about attendance.</p><div className="grid grid-cols-7 gap-1 text-center">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day} className="py-1 text-[11px] font-semibold text-slate-500">{day}</span>)}{calendarDays.map((date, index) => date ? <button key={date} type="button" aria-label={`${date}${calendarDates.has(date) ? ", expenses recorded" : ", no recorded expense"}`} aria-pressed={expenseDate === date} onClick={() => handleCalendarDate(date)} className={`min-h-9 rounded-lg border text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${expenseDate === date ? "border-blue-700 bg-blue-700 font-bold text-white" : calendarDates.has(date) ? "border-blue-200 bg-blue-50 font-semibold text-blue-900 hover:bg-blue-100" : "border-transparent text-slate-600 hover:border-slate-300 hover:bg-slate-50"}`}>{Number(date.slice(-2))}</button> : <span key={`blank-${index}`} aria-hidden="true" />)}</div></div></details>{expenseDate ? <div className="flex flex-wrap items-center gap-2 text-xs text-blue-900"><p>Table filtered to {formatBusinessDate(expenseDate)}. Monthly summary above still covers the selected month and active search/status filters.</p><button type="button" onClick={() => handleCalendarDate(expenseDate)} className="min-h-8 rounded-md border border-blue-300 px-2.5 font-semibold hover:bg-blue-50">Show Full Month</button></div> : <p className="text-xs text-slate-600">Table shows the full selected month.</p>}</div>}</div>}
    {loading || summaryLoading ? <p className="p-8 text-center text-sm text-slate-600" role="status">Loading expenses...</p> : summaryError ? <p role="alert" className="p-8 text-center text-sm text-red-800">History records could not be loaded. Refine filters or try again.</p> : table.getFilteredRowModel().rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-600">{emptyText}</p> : <>
      <TableScroll label={`${resultCountLabel} table`}><table className="app-table min-w-[1180px] text-left text-sm"><thead><tr>{table.getHeaderGroups().map((group) => group.headers.map((header) => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"} className={`sticky top-0 bg-slate-50 px-3 py-3 ${header.column.id === "actions" ? "right-0 z-30 shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.45)]" : "z-20"}`}><button type="button" disabled={!header.column.getCanSort()} onClick={header.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 text-left font-semibold">{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === "asc" ? <ArrowUp size={14} /> : header.column.getIsSorted() === "desc" ? <ArrowDown size={14} /> : null}</button></th>))}</tr></thead><tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} role={groupByPerson ? "link" : undefined} tabIndex={groupByPerson ? 0 : undefined} aria-label={groupByPerson ? `View all entries for ${row.original.submitter_name || "employee"}` : undefined} onClick={groupByPerson ? () => openPerson(row.original) : undefined} onKeyDown={groupByPerson ? (event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openPerson(row.original); } } : undefined} className={`align-top ${groupByPerson ? "group cursor-pointer hover:bg-slate-50 focus-visible:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600" : "hover:bg-slate-50"}`}>{row.getVisibleCells().map((cell) => <td key={cell.id} className={`border-b border-slate-100 px-3 py-3 ${cell.column.id === "actions" ? `sticky right-0 z-10 shadow-[-4px_0_8px_-6px_rgba(15,23,42,0.35)] ${groupByPerson ? "bg-white group-hover:bg-slate-50 group-focus:bg-blue-50" : "bg-white"}` : ""}`}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody></table></TableScroll>
      <TablePagination table={table} itemLabel={resultCountLabel} />
    </>}
  </section>;
}
