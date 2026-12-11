import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from "@tanstack/react-table";
import LeadTableScroll from "../components/leads/LeadTableScroll";
import LeadTextPreview from "../components/leads/LeadTextPreview";
import { leadSourceText } from "../utils/leadSource";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import ExportExcelButton from "../components/ui/ExportExcelButton";
import { listMyAssignmentHistory, listMyCreatedLeads, listMyLeads } from "../services/leadService";
import type { EmployeeCreatedLeadResponse, EmployeeLeadListQuery, EmployeeLeadListResponse, EmployeeLeadListRow } from "../types/lead";
import { CreateLeadDialog } from "./Leads";
import { getCurrentUser, getInitials } from "../utils/authStorage";
import { formatLeadAge, formatLeadDate, timestampKolkataDate } from "../utils/leadDates";
import { readRouteListState, saveRouteListState } from "../utils/routeListState";

type LeadsTab = "current" | "history" | "created";
const PAGE_SIZES = [10, 25, 50] as const;
const COLUMN_WIDTH = 190;
const cellStyle: React.CSSProperties = { width: COLUMN_WIDTH, minWidth: COLUMN_WIDTH, maxWidth: COLUMN_WIDTH };
const workLabels: Record<string, string> = {
  assigned: "In progress",
  submitted: "Awaiting review",
  rework_requested: "Reassignment instructions",
  approved: "Acknowledged",
  ended: "Ended",
};
const workStatusClass: Record<string, string> = {
  submitted: "bg-red-100 text-red-900",
  rework_requested: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-900",
  assigned: "bg-blue-100 text-blue-900",
  ended: "bg-slate-100 text-slate-700",
};

const assignmentHref = (row: EmployeeLeadListRow) => row.historical
  ? `/employee-leads/${row.leadId}/history/${row.assignmentId}`
  : `/employee-leads/${row.leadId}?assignmentId=${row.assignmentId}`;

const referralText = (row: EmployeeLeadListRow) => leadSourceText(row);

const statusText = (row: EmployeeLeadListRow) =>
  row.historical ? row.myAssignment : workLabels[row.workStatus] || row.workStatus;

const statusClass = (row: EmployeeLeadListRow) =>
  row.historical ? "bg-slate-100 text-slate-700" : workStatusClass[row.workStatus] || "bg-slate-100 text-slate-700";

export default function EmployeeLeads() {
  const user = getCurrentUser();
  const [savedListState] = useState(() => readRouteListState("employee-leads-list", { tab: "current" as LeadsTab, search: "", leadType: "all" as "all" | "Residential" | "Commercial", pageIndex: 0, pageSize: 10 as (typeof PAGE_SIZES)[number], sorting: [{ id: "customerName", desc: false }] as SortingState }));
  const [current, setCurrent] = useState<EmployeeLeadListResponse>();
  const [history, setHistory] = useState<EmployeeLeadListResponse>();
  const [created, setCreated] = useState<EmployeeCreatedLeadResponse>();
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [tab, setTab] = useState<LeadsTab>(savedListState.tab === "created" && !(user?.role === "employee" && user.department?.trim().toLowerCase() === "sales") ? "current" : savedListState.tab);
  const [search, setSearch] = useState(savedListState.search);
  const [leadType, setLeadType] = useState<"all" | "Residential" | "Commercial">(savedListState.leadType);
  const [pageIndex, setPageIndex] = useState(savedListState.pageIndex);
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>(savedListState.pageSize);
  const [sorting, setSorting] = useState<SortingState>(savedListState.sorting);
  const sort = sorting[0] || { id: "customerName", desc: false };
  const query = useMemo<EmployeeLeadListQuery>(() => ({
    search: search.trim(),
    leadType,
    page: pageIndex + 1,
    pageSize,
    sortBy: (sort.id || "customerName") as EmployeeLeadListQuery["sortBy"],
    sortDirection: sort.desc ? "desc" : "asc",
  }), [leadType, pageIndex, pageSize, search, sort.desc, sort.id]);
  const createdQuery = useMemo(() => ({ ...query, sortBy: ["customerName", "createdBy"].includes(query.sortBy) ? query.sortBy : "createdBy" as EmployeeLeadListQuery["sortBy"] }), [query]);
  const queryKey = useMemo(() => JSON.stringify({ query, refreshKey, tab }), [query, refreshKey, tab]);
  useEffect(() => {
    let active = true;
    (tab === "created" ? listMyCreatedLeads(createdQuery) : tab === "current" ? listMyLeads(query) : listMyAssignmentHistory(query))
      .then((visibleResult) => {
        if (active) {
          const lastValidPage = Math.max(0, Math.ceil(visibleResult.total / pageSize) - 1);
          if (pageIndex > lastValidPage) { setPageIndex(lastValidPage); return; }
          if (tab === "created") setCreated(visibleResult as EmployeeCreatedLeadResponse);
          else if (tab === "current") setCurrent(visibleResult as EmployeeLeadListResponse);
          else setHistory(visibleResult as EmployeeLeadListResponse);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setCurrent(undefined);
          setHistory(undefined);
          setError(cause instanceof Error ? cause.message : "Unable to load your assignments.");
        }
      })
      .finally(() => { if (active) setLoadedKey(queryKey); });
    return () => { active = false; };
  }, [createdQuery, pageIndex, pageSize, query, queryKey, tab]);

  const result = tab === "current" ? current : history;
  const rows = result?.rows || [];
  const activeTotal = tab === "created" ? (created?.total || 0) : (result?.total || 0);
  const pageCount = Math.max(1, Math.ceil(activeTotal / pageSize));
  const isLoading = loadedKey !== queryKey;
  useEffect(() => { saveRouteListState("employee-leads-list", { tab, search, leadType, pageIndex, pageSize, sorting }); }, [leadType, pageIndex, pageSize, search, sorting, tab]);
  const columns = useMemo<ColumnDef<EmployeeLeadListRow>[]>(() => [
    {
      accessorKey: "customerName",
      header: "Customer",
      cell: ({ row }) => <div className="lead-cell-content">
        <Link className="line-clamp-2 font-semibold text-blue-700 hover:underline" to={assignmentHref(row.original)}>{row.original.customerName}</Link>
        <span className="block text-xs text-slate-700">{row.original.phone || "Not recorded"}</span>
        {row.original.alternatePhone && <span className="block text-xs text-slate-700">Alt: {row.original.alternatePhone}</span>}
        <span className="block text-xs text-slate-500">{row.original.leadReference}</span>
      </div>,
    },
    { accessorKey: "address", header: "Address", cell: ({ getValue }) => <LeadTextPreview text={String(getValue() || "")} label="Address" /> },
    { accessorKey: "leadType", header: "Lead type", cell: ({ getValue }) => <div className="lead-cell-content">{String(getValue() || "Not specified")}</div> },
    { accessorKey: "createdBy", header: "Created by", cell: ({ getValue }) => <LeadTextPreview text={String(getValue() || "")} label="Created by" /> },
    { accessorKey: "assignedTo", header: "Assigned to", cell: ({ row }) => <div className="lead-cell-content"><span className="block font-semibold">{row.original.assignedTo || "Unassigned"}</span>{row.original.assignmentDate && <span className="block text-xs text-slate-500">Assigned {formatLeadDate(timestampKolkataDate(row.original.assignmentDate))}</span>}{row.original.pendingSchedules.map((schedule) => <span key={schedule.id} className="mt-1 block text-xs font-semibold text-blue-900">Scheduled · {formatLeadDate(schedule.date)}</span>)}</div> },
    ...(user?.department?.trim().toLowerCase() === "sales" ? [{ id: "scheduledDate", accessorFn: (row: EmployeeLeadListRow) => row.pendingSchedules.map(schedule => schedule.date).sort()[0] || "", header: "Scheduled date", cell: ({ row }: { row: { original: EmployeeLeadListRow } }) => <div className="lead-cell-content">{row.original.pendingSchedules.map(schedule => <span key={schedule.id} className="block">{formatLeadDate(schedule.date)}</span>)}</div> }] : []),
    {
      accessorKey: "myAssignment",
      header: "My assignment",
      cell: ({ row }) => <div className="lead-cell-content">
        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(row.original)}`}>{statusText(row.original)}</span>
        {row.original.status === "On Hold" && <span className="mt-1 block text-xs font-semibold text-amber-900">Lead on hold · work paused</span>}
        {row.original.status === "Cancelled" && <span className="mt-1 block text-xs font-semibold text-rose-800">Lead cancelled</span>}
      </div>,
    },
    { accessorKey: "latestRemark", header: "Latest remark", cell: ({ getValue }) => <LeadTextPreview text={String(getValue() || "")} label="Latest remark" /> },
    {
      id: "referral",
      accessorFn: (row) => row.referral,
      header: "Lead source",
      cell: ({ row }) => { const text = referralText(row.original); return text ? <LeadTextPreview text={text} label="Lead source" /> : <div className="lead-cell-content" />; },
    },
    {
      accessorKey: "ageDays",
      header: "Lead age / duration",
      cell: ({ row }) => {
        const leadAge = formatLeadAge(row.original.ageDays, row.original.leadDate, row.original.createdAt, row.original.completedAt, row.original.completed);
        const createdDate = row.original.createdAt ? timestampKolkataDate(row.original.createdAt) : row.original.leadDate;
        const duration = row.original.assignmentDurationDays;
        return <div className="lead-cell-content">
          <span className="font-semibold">{leadAge}</span>
          <span className="mt-1 block text-[11px] text-slate-500">
            {row.original.historical ? `Assignment: ${duration === null ? "Not recorded" : `${duration} ${duration === 1 ? "day" : "days"}`}` : `Created ${formatLeadDate(createdDate)}`}
          </span>
        </div>;
      },
    },
  ], [user?.department]);
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (row) => String(row.assignmentId),
    state: { sorting, pagination: { pageIndex, pageSize } },
    manualPagination: true,
    manualSorting: true,
    pageCount,
    onSortingChange: (updater) => {
      setSorting(updater);
      setPageIndex(0);
    },
    onPaginationChange: (updater) => {
      const next = typeof updater === "function" ? updater({ pageIndex, pageSize }) : updater;
      setPageIndex(next.pageSize !== pageSize ? 0 : next.pageIndex);
      setPageSize(next.pageSize as (typeof PAGE_SIZES)[number]);
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });
  const first = activeTotal ? pageIndex * pageSize + 1 : 0;
  const last = Math.min((pageIndex + 1) * pageSize, activeTotal);

  if (!user) return null;
  return <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>
    <main className="mx-auto min-w-0 max-w-[1500px] space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 id="employee-leads-heading" tabIndex={-1} className="text-2xl font-bold text-slate-900">My Leads</h1><p className="mt-1 text-sm text-slate-600">Your assigned leads and work history.</p></div>
        <div className="flex gap-2">{user?.role === "employee" && user.department?.trim().toLowerCase() === "sales" && <button type="button" onClick={() => setCreateOpen(true)} className="rounded-lg bg-blue-700 px-3 py-2.5 text-sm font-semibold text-white">Create Lead</button>}{user?.department?.trim().toLowerCase() === "sales" && <Link to="/employee-leads/scheduled" className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold text-slate-700">Scheduled Leads</Link>}</div>
      </header>
      <div role="tablist" aria-label="My Leads" className="flex gap-2 border-b border-slate-200">
        <button id="current-assignments-tab" role="tab" aria-selected={tab === "current"} onClick={() => { setTab("current"); setPageIndex(0); }} className={`rounded-t-lg px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${tab === "current" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Current Assignments <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{current?.count ?? 0}</span></button>
        <button id="my-history-tab" role="tab" aria-selected={tab === "history"} onClick={() => { setTab("history"); setPageIndex(0); }} className={`rounded-t-lg px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${tab === "history" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>My History <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{history?.count ?? 0}</span></button>
        {user?.role === "employee" && user.department?.trim().toLowerCase() === "sales" && <button id="created-by-me-tab" role="tab" aria-selected={tab === "created"} onClick={() => { setTab("created"); setPageIndex(0); }} className={`rounded-t-lg px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${tab === "created" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Created by Me <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{created?.count ?? 0}</span></button>}
      </div>
      <section className="app-glass rounded-xl border border-slate-200  p-3  sm:p-4" aria-label="Assignment filters">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-0 max-w-md flex-1 text-sm font-medium text-slate-700">Search {tab === "current" ? "current assignments" : tab === "created" ? "leads you created" : "my history"}
            <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPageIndex(0); }} placeholder="Customer, phone, reference, or instructions" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
          </label>
          <div role="group" aria-label="Lead type" className="flex gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
            {(["all", "Residential", "Commercial"] as const).map((type) => <button type="button" key={type} aria-pressed={leadType === type} onClick={() => { setLeadType(type); setPageIndex(0); }} className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${leadType === type ? "bg-white text-blue-800 shadow-sm" : "text-slate-600"}`}>{type === "all" ? "All types" : type}</button>)}
          </div>
          <ExportExcelButton endpoint="/leads/mine/export" params={{ tab, search, leadType, sortBy: tab === "created" ? createdQuery.sortBy : query.sortBy, sortDirection: query.sortDirection }} disabled={isLoading || activeTotal === 0} />
        </div>
      </section>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={() => setRefreshKey((value) => value + 1)} className="ml-3 font-semibold underline">Retry</button></div>}
      {tab === "created" ? <section className="app-glass overflow-hidden rounded-xl border border-slate-200" aria-label="Created by Me">
        {isLoading ? <div className="p-8 text-center" role="status">Loading your submissions…</div> : error ? <div className="p-8 text-center text-red-700">Unable to show submissions.</div> : !(created?.rows.length) ? <div className="p-8 text-center text-sm text-slate-600">You have not created any leads.</div> : <LeadTableScroll><table className="app-table table-fixed text-left" style={{ width: 6 * COLUMN_WIDTH }}><thead className="sticky top-0 z-20 bg-slate-50"><tr>{["Customer", "Lead status", "Intake review", "Assignment", "Lead type", "Created"].map((label) => <th key={label} className="border-b px-2 py-2.5" style={cellStyle}>{label === "Customer" || label === "Created" ? <button type="button" className="inline-flex items-center gap-1" onClick={() => { const id = label === "Customer" ? "customerName" : "createdBy"; setSorting([{ id, desc: sorting[0]?.id === id ? !sorting[0].desc : false }]); setPageIndex(0); }}>{label}{sorting[0]?.id === (label === "Customer" ? "customerName" : "createdBy") ? sorting[0].desc ? <CaretDown size={14} aria-hidden="true" /> : <CaretUp size={14} aria-hidden="true" /> : null}</button> : label}</th>)}</tr></thead><tbody>{created.rows.map((row) => <tr key={row.leadId} className="lead-data-row"><td className="border-b p-2 align-top" style={cellStyle}><span className="font-semibold">{row.customerName}</span><span className="block text-xs">{row.phone}{row.alternatePhone ? ` · Alt ${row.alternatePhone}` : ""}</span><span className="block text-xs text-slate-500">{row.leadReference}</span></td><td className="border-b p-2" style={cellStyle}>{row.status}</td><td className="border-b p-2 capitalize" style={cellStyle}>{row.intakeReviewStatus.replaceAll("_", " ")}</td><td className="border-b p-2" style={cellStyle}>{row.assignmentStatus}</td><td className="border-b p-2" style={cellStyle}>{row.leadType}</td><td className="border-b p-2" style={cellStyle}>{formatLeadDate(timestampKolkataDate(row.createdAt))}</td></tr>)}</tbody></table></LeadTableScroll>}
        {!isLoading && !error && activeTotal > 0 && <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-3 py-3 text-sm"><span>Showing {first} to {Math.min((pageIndex + 1) * pageSize, activeTotal)} of {activeTotal}</span><div className="flex items-center gap-2"><button type="button" onClick={() => setPageIndex((value) => Math.max(0, value - 1))} disabled={pageIndex === 0} className="rounded border px-3 py-2 disabled:opacity-50">Previous</button><span>Page {pageIndex + 1} of {pageCount}</span><button type="button" onClick={() => setPageIndex((value) => Math.min(pageCount - 1, value + 1))} disabled={pageIndex + 1 >= pageCount} className="rounded border px-3 py-2 disabled:opacity-50">Next</button></div></footer>}
      </section> : <section className="app-glass overflow-hidden rounded-xl border border-slate-200  " aria-label={tab === "current" ? "Current assignments" : "My assignment history"}>
        {isLoading ? <div className="p-8 text-center text-sm text-slate-600" role="status">Loading your assignments…</div> : error ? <div className="p-8 text-center text-sm text-slate-600">Unable to show assignments.</div> : !rows.length
          ? <div className="p-8 text-center text-sm text-slate-600">{tab === "current" ? "You have no current assignments." : "You have no ended assignments in your history."}</div>
          : <LeadTableScroll><table className="app-table table-fixed text-left" style={{ width: COLUMN_WIDTH * columns.length }}>
            <colgroup>{columns.map((column) => <col key={column.id || (column as { accessorKey?: string }).accessorKey} style={cellStyle} />)}</colgroup>
            <thead>{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header, index) => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"} style={cellStyle} className={`sticky top-0 border-b border-slate-200 bg-slate-50 px-2 py-2.5 ${index === 0 ? "left-0 z-30" : "z-20"}`}>
              {header.isPlaceholder ? null : <button type="button" onClick={header.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 text-left"><span>{flexRender(header.column.columnDef.header, header.getContext())}</span>{header.column.getIsSorted() === "asc" ? <CaretUp size={14} aria-hidden="true" /> : header.column.getIsSorted() === "desc" ? <CaretDown size={14} aria-hidden="true" /> : null}</button>}
            </th>)}</tr>)}</thead>
            <tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} data-lead-id={row.original.leadId} data-row-href={assignmentHref(row.original)} className="lead-data-row">{row.getVisibleCells().map((cell, index) => <td key={cell.id} style={cellStyle} className={`border-b border-slate-100 p-1 align-top ${index === 0 ? "sticky left-0 z-10 bg-white" : ""}`}><div className="lead-cell-frame">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div></td>)}</tr>)}</tbody>
          </table></LeadTableScroll>}
        {!isLoading && !error && (result?.total || 0) > 0 && <footer className="flex flex-col gap-2 border-t border-slate-200 px-3 py-3 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><label className="flex items-center gap-2">Rows<select aria-label="Rows per page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value) as (typeof PAGE_SIZES)[number]); setPageIndex(0); }} className="min-h-9 rounded-md border border-slate-300 bg-white px-2">{PAGE_SIZES.map((size) => <option key={size}>{size}</option>)}</select></label><span>Showing {first} to {last} of {result?.total || 0}</span></div>
          <div className="flex items-center justify-between gap-2 sm:justify-end"><button type="button" onClick={() => setPageIndex((value) => Math.max(0, value - 1))} disabled={pageIndex === 0} className="inline-flex min-h-10 items-center rounded-lg border px-2.5 font-semibold disabled:opacity-50">Previous</button><span className="whitespace-nowrap">Page {pageIndex + 1} of {pageCount}</span><button type="button" onClick={() => setPageIndex((value) => Math.min(pageCount - 1, value + 1))} disabled={pageIndex + 1 >= pageCount} className="inline-flex min-h-10 items-center rounded-lg border px-2.5 font-semibold disabled:opacity-50">Next</button></div>
        </footer>}
      </section>}
    </main>
    {createOpen && <CreateLeadDialog employeeMode onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); setRefreshKey((value) => value + 1); }} />}
  </EmployeeDashboardLayout>;
}
