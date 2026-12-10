import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Swal from "sweetalert2";
import { Link, useSearchParams } from "react-router-dom";
import DashboardLayout from "../components/layout/DashboardLayout";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import ExpenseTable from "../components/expenses/ExpenseTable";
import ExpenseDetailsDialog from "../components/expenses/ExpenseDetailsDialog";
import TeamExpenseHistory from "../components/expenses/TeamExpenseHistory";
import { deleteExpense, getExpense, getExpenseQueue, getExpenseTeamMembers, getReviewerPermissionAlerts, resubmitExpense, reviewExpense, submitExpense, type ExpenseDetail, type ExpenseInput, type ExpensePerson, type ExpenseRow } from "../services/expenseService";
import { businessDateISO, formatBusinessDate } from "../utils/businessDateTime";
import { safeResultMessage, showResultDialog } from "../utils/resultDialog";
import { getInitials } from "../utils/authStorage";
import useFreshAuthUser from "../hooks/useFreshAuthUser";

type ExpenseView = "add" | "mine" | "pending" | "team";
type ExpenseField = keyof ExpenseInput;
type ExpenseFieldErrors = Partial<Record<ExpenseField, string>>;
const blankEntry = (): ExpenseInput => ({ expenseDate: businessDateISO(), workDescription: "", kilometres: "", fuelAmount: "", otherAmount: "", otherExplanation: "" });
const validateEntry = (entry: ExpenseInput): ExpenseFieldErrors => {
  const errors: ExpenseFieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expenseDate) || Number.isNaN(new Date(`${entry.expenseDate}T00:00:00Z`).getTime()) || new Date(`${entry.expenseDate}T00:00:00Z`).toISOString().slice(0, 10) !== entry.expenseDate) errors.expenseDate = "Enter a valid expense date.";
  else if (entry.expenseDate > businessDateISO()) errors.expenseDate = "Expense date cannot be in the future.";
  if (!entry.workDescription.trim()) errors.workDescription = "Enter a site, customer, or work description.";
  else if (entry.workDescription.trim().length > 500) errors.workDescription = "Keep the description within 500 characters.";
  const validateNumber = (value: string, label: string, maximum: number) => {
    const trimmed = value.trim();
    if (!trimmed) return `${label} is required. Enter 0 if none.`;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed) || !Number.isFinite(Number(trimmed)) || Number(trimmed) < 0 || Number(trimmed) > maximum || (trimmed.split(".")[1]?.length || 0) > 2) return `Enter a valid nonnegative ${label.toLowerCase()} with up to two decimal places.`;
    return "";
  };
  errors.kilometres = validateNumber(entry.kilometres, "Kilometres", 9999999.99);
  errors.fuelAmount = validateNumber(entry.fuelAmount, "Fuel amount", 999999999.99);
  errors.otherAmount = validateNumber(entry.otherAmount, "Other-expense amount", 999999999.99);
  if (entry.otherExplanation.trim().length > 500) errors.otherExplanation = "Keep the explanation within 500 characters.";
  if (entry.otherAmount.trim() && Number.isFinite(Number(entry.otherAmount)) && Number(entry.otherAmount) > 0 && !entry.otherExplanation.trim()) errors.otherExplanation = "Explain the other expense.";
  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message)) as ExpenseFieldErrors;
};
const money = (value: string | number) => `INR ${Number(value || 0).toFixed(2)}`;
const errorText = (cause: unknown, fallback: string) => {
  const message = cause && typeof cause === "object" && "response" in cause
    ? (cause as { response?: { data?: { message?: unknown } } }).response?.data?.message
    : cause instanceof Error ? cause.message : undefined;
  return safeResultMessage(message, fallback);
};

export default function MyExpenses({ managementOnly = false }: { managementOnly?: boolean }) {
  const { user, refreshUser } = useFreshAuthUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState<ExpenseView>(() => {
    const initial = searchParams.get("tab");
    if (managementOnly) return initial === "history" || initial === "team" ? "team" : "pending";
    return initial === "mine" ? "mine" : "add";
  });
  const [pending, setPending] = useState<ExpenseRow[]>([]);
  const [claimsNeedingReviewerPermission, setClaimsNeedingReviewerPermission] = useState<ExpenseRow[]>([]);
  const [teamPeople, setTeamPeople] = useState<ExpensePerson[]>([]);
  const [myHistoryCount, setMyHistoryCount] = useState<number | null>(null);
  const [teamHistoryCount, setTeamHistoryCount] = useState<number | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [entry, setEntry] = useState<ExpenseInput>(blankEntry);
  const [fieldErrors, setFieldErrors] = useState<ExpenseFieldErrors>({});
  const [correctingId, setCorrectingId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ExpenseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const savingRef = useRef(false);
  const manager = user?.role === "manager";
  const selectedView: ExpenseView = managementOnly ? (view === "team" ? "team" : "pending") : (view === "mine" ? "mine" : "add");
  const refresh = useCallback(async () => {
    setLoading(true);
    setMyHistoryCount(null);
    setTeamHistoryCount(null);
    setHistoryRefreshKey((current) => current + 1);
    try {
      const current = await refreshUser();
      if (managementOnly && current?.role === "manager") {
        const [queue, people, alerts] = await Promise.all([getExpenseQueue(), getExpenseTeamMembers(), getReviewerPermissionAlerts()]);
        setPending(queue);
        setTeamPeople(people);
        setClaimsNeedingReviewerPermission(alerts);
      } else {
        setPending([]);
        setTeamPeople([]);
        setClaimsNeedingReviewerPermission([]);
      }
    } catch {
      await showResultDialog({ icon: "error", title: "Unable to load expenses", message: "Refresh the page and try again." });
    } finally {
      setLoading(false);
    }
  }, [managementOnly, refreshUser]);

  useEffect(() => { const timer = window.setTimeout(() => { void refresh(); }, 0); return () => window.clearTimeout(timer); }, [refresh]);
  useEffect(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (managementOnly) next.set("tab", selectedView === "team" ? "team" : "review");
      else if (selectedView === "mine") next.set("tab", "mine");
      else next.delete("tab");
      return next;
    });
  }, [managementOnly, selectedView, setSearchParams]);

  const openDetails = async (row: ExpenseRow) => {
    const requestId = ++detailRequestRef.current;
    setDetail(null);
    setDetailLoading(true);
    try {
      const selected = await getExpense(row.id);
      if (requestId === detailRequestRef.current) setDetail(selected);
    } catch (cause) {
      if (requestId === detailRequestRef.current) await showResultDialog({ icon: "error", title: "Unable to open expense", message: errorText(cause, "Refresh the page and try again.") });
    } finally {
      if (requestId === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const closeDetails = () => { detailRequestRef.current += 1; setDetail(null); setDetailLoading(false); };

  const beginCorrection = (row: ExpenseRow) => {
    setCorrectingId(row.id);
    setEntry({ expenseDate: String(row.expense_date).slice(0, 10), workDescription: row.work_description, kilometres: String(row.kilometres), fuelAmount: String(row.fuel_amount), otherAmount: String(row.other_amount), otherExplanation: row.other_explanation || "" });
    setFieldErrors({});
    setView("add");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current) return;
    const errors = validateEntry(entry);
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = correctingId ? await resubmitExpense(correctingId, entry) : await submitExpense(entry);
      setEntry(blankEntry());
      setFieldErrors({});
      setCorrectingId(null);
      const wasCorrection = correctingId !== null;
      await showResultDialog({
        icon: "success", title: "Success",
        message: wasCorrection ? "Expense resubmitted successfully." : saved.status === "recorded" ? "Expense saved successfully." : "Expense submitted successfully.",
        afterConfirm: async () => { setView("mine"); await refresh(); },
      });
    } catch (cause) {
      await showResultDialog({ icon: "error", title: correctingId ? "Resubmission failed" : "Submission failed", message: errorText(cause, "Your entry was not saved. Check your connection and try again.") });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const decide = async (row: ExpenseRow, action: "approve" | "return", reason?: string) => {
    if (busyId === row.id) return;
    setBusyId(row.id);
    try {
      const result = await reviewExpense(row.id, action, reason);
      const message = action === "return" ? "Expense returned for correction." : result.status === "awaiting_final_approval" ? "Department review completed. Sent to main management for final approval." : "Expense approved successfully.";
      await showResultDialog({ icon: "success", title: "Success", message, afterConfirm: refresh });
    } catch (cause) {
      await showResultDialog({ icon: "error", title: "Review failed", message: errorText(cause, "The expense was not changed. Refresh the table and try again.") });
    } finally { setBusyId(null); }
  };

  const remove = async (row: ExpenseRow) => {
    if (!manager || busyId === row.id) return;
    const result = await Swal.fire({
      title: "Delete this expense entry?",
      text: `${row.submitter_name || user.full_name} · ${formatBusinessDate(String(row.expense_date).slice(0, 10))} · ${row.work_description}. It will be removed from expense history and review queues.`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Delete expense",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#DC2626",
      reverseButtons: true,
      focusCancel: true,
    });
    if (!result.isConfirmed) return;
    setBusyId(row.id);
    try {
      await deleteExpense(row.id);
      await showResultDialog({ icon: "success", title: "Success", message: "Expense deleted successfully.", afterConfirm: refresh });
    } catch (cause) {
      await showResultDialog({ icon: "error", title: "Delete failed", message: errorText(cause, "The expense was not deleted. Refresh the table and try again.") });
    } finally {
      setBusyId(null);
    }
  };

  const updateEntry = (field: ExpenseField, value: string) => {
    setEntry((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined, ...(field === "otherAmount" && value.trim() && Number(value) <= 0 ? { otherExplanation: undefined } : {}) }));
  };

  if (!user) return null;
  const tab = (id: ExpenseView, label: string, count?: number | string) => <button key={id} type="button" role="tab" aria-selected={selectedView === id} onClick={() => { if (id !== selectedView) { if (id === "mine") setMyHistoryCount(null); if (id === "team") setTeamHistoryCount(null); setView(id); } }} className={`rounded-t-lg px-3 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${selectedView === id ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600 hover:text-slate-900"}`}>{label}{count !== undefined && <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{count}</span>}</button>;
  const content = <main className="mx-auto min-w-0 max-w-[1500px] space-y-4 p-4 sm:p-6">
    <header><h1 className="text-2xl font-bold text-slate-900">{managementOnly ? "Expense Management" : "My Expenses"}</h1>{!managementOnly && <p className="mt-1 text-sm text-slate-600">Kilometres are informational only. Total expense equals fuel plus other expense.</p>}</header>
    <div role="tablist" aria-label="Expenses" className="flex flex-wrap gap-1 border-b border-slate-200">
      {managementOnly ? <>{tab("pending", "Pending Review", pending.length)}{tab("team", "Team History", teamHistoryCount ?? "…")}</> : <>{tab("add", "Add Expense")}{tab("mine", "My History", myHistoryCount ?? "…")}</>}
    </div>
    {managementOnly && manager && claimsNeedingReviewerPermission.length > 0 && <aside role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><h2 className="font-semibold">Department Manager expense review is not enabled</h2><p className="mt-1">{claimsNeedingReviewerPermission.length} existing claim(s) are waiting for a Department Manager whose Review team expenses permission is off. Open <Link to="/employees" className="font-semibold underline">Employees</Link>, select the assigned Department Manager, and enable <strong>Review team expenses</strong> under Team permissions. The existing claims will then appear in My Team → Team Expenses without changing their saved status or reviewer.</p><p className="mt-1">{[...new Set(claimsNeedingReviewerPermission.map((row) => row.team_reviewer_name).filter(Boolean))].join(", ")}</p></aside>}

    {!managementOnly && selectedView === "add" && <section className="max-w-4xl rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="text-lg font-semibold text-slate-900">{correctingId ? "Correct and resubmit expense" : "Daily expense"}</h2>
      <form noValidate onSubmit={(event) => void submit(event)} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">Date <span className="text-red-700" aria-hidden="true">*</span><input required aria-invalid={Boolean(fieldErrors.expenseDate)} aria-describedby={fieldErrors.expenseDate ? "expense-date-error" : undefined} type="date" max={businessDateISO()} disabled={saving || correctingId !== null} value={entry.expenseDate} onChange={(event) => updateEntry("expenseDate", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.expenseDate && <span id="expense-date-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.expenseDate}</span>}</label>
        <label className="text-sm font-semibold">Kilometres travelled <span className="text-red-700" aria-hidden="true">*</span><input required aria-invalid={Boolean(fieldErrors.kilometres)} aria-describedby={fieldErrors.kilometres ? "expense-kilometres-error" : "expense-kilometres-help"} type="number" min="0" step="0.01" disabled={saving} value={entry.kilometres} onChange={(event) => updateEntry("kilometres", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.kilometres ? <span id="expense-kilometres-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.kilometres}</span> : <span id="expense-kilometres-help" className="mt-1 block text-xs font-normal text-slate-500">Informational only; no mileage rate is applied. Enter 0 if none.</span>}</label>
        <label className="text-sm font-semibold sm:col-span-2">Site/customer or short work description <span className="text-red-700" aria-hidden="true">*</span><input required maxLength={500} aria-invalid={Boolean(fieldErrors.workDescription)} aria-describedby={fieldErrors.workDescription ? "expense-description-error" : undefined} disabled={saving} value={entry.workDescription} onChange={(event) => updateEntry("workDescription", event.target.value)} placeholder="Example: Service visit at customer site" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.workDescription && <span id="expense-description-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.workDescription}</span>}</label>
        <label className="text-sm font-semibold">Fuel expense (₹) <span className="text-red-700" aria-hidden="true">*</span><input required aria-invalid={Boolean(fieldErrors.fuelAmount)} aria-describedby={fieldErrors.fuelAmount ? "expense-fuel-error" : "expense-fuel-help"} type="number" min="0" step="0.01" disabled={saving} value={entry.fuelAmount} onChange={(event) => updateEntry("fuelAmount", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.fuelAmount ? <span id="expense-fuel-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.fuelAmount}</span> : <span id="expense-fuel-help" className="mt-1 block text-xs font-normal text-slate-500">Enter 0 if none.</span>}</label>
        <label className="text-sm font-semibold">Other expense (₹) <span className="text-red-700" aria-hidden="true">*</span><input required aria-invalid={Boolean(fieldErrors.otherAmount)} aria-describedby={fieldErrors.otherAmount ? "expense-other-error" : "expense-other-help"} type="number" min="0" step="0.01" disabled={saving} value={entry.otherAmount} onChange={(event) => updateEntry("otherAmount", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.otherAmount ? <span id="expense-other-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.otherAmount}</span> : <span id="expense-other-help" className="mt-1 block text-xs font-normal text-slate-500">Enter 0 if none.</span>}</label>
        {entry.otherAmount.trim() && Number.isFinite(Number(entry.otherAmount)) && Number(entry.otherAmount) > 0 && <label className="text-sm font-semibold sm:col-span-2">Other-expense explanation <span className="text-red-700" aria-hidden="true">*</span><input required maxLength={500} aria-invalid={Boolean(fieldErrors.otherExplanation)} aria-describedby={fieldErrors.otherExplanation ? "expense-explanation-error" : undefined} disabled={saving} value={entry.otherExplanation} onChange={(event) => updateEntry("otherExplanation", event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3" />{fieldErrors.otherExplanation && <span id="expense-explanation-error" className="mt-1 block text-xs font-medium text-red-700">{fieldErrors.otherExplanation}</span>}</label>}
        <p className="rounded-lg bg-slate-50 p-3 text-sm font-semibold sm:col-span-2">Total: {entry.fuelAmount.trim() && entry.otherAmount.trim() ? money(Number(entry.fuelAmount) + Number(entry.otherAmount)) : "Enter both amounts"} <span className="font-normal text-slate-500">(fuel + other only)</span></p>
        <div className="flex flex-wrap gap-2 sm:col-span-2"><button disabled={saving} type="submit" className="min-h-11 rounded-lg bg-blue-700 px-5 font-semibold text-white disabled:cursor-wait disabled:opacity-60">{saving ? "Saving..." : correctingId ? "Resubmit Expense" : manager ? "Save Expense" : "Submit Expense"}</button>{correctingId !== null && <button type="button" disabled={saving} onClick={() => { setCorrectingId(null); setEntry(blankEntry()); setFieldErrors({}); }} className="min-h-11 rounded-lg border border-slate-300 px-4 font-semibold">Cancel Correction</button>}</div>
      </form>
    </section>}

    {!managementOnly && <div className={selectedView === "mine" ? "" : "hidden"}><ExpenseTable rows={[]} scope="mine" tab="all" loading={loading} emptyText="You have no expense submissions for this month and filter set." resultCountLabel="My expenses" onDetails={(row) => void openDetails(row)} onCorrect={beginCorrection} onDelete={manager ? (row) => void remove(row) : undefined} busyId={busyId} monthlySummary monthlySummaryEnabled={selectedView === "mine"} onMonthlyCount={setMyHistoryCount} summaryRefreshKey={historyRefreshKey} /></div>}
    {managementOnly && manager && <div className={selectedView === "pending" ? "" : "hidden"}><ExpenseTable rows={pending} scope={manager ? "company" : "team"} tab="pending" loading={loading} emptyText={manager ? "No expenses are waiting for final approval." : "No team expenses are waiting for your review."} resultCountLabel="Pending review" onDetails={(row) => void openDetails(row)} onApprove={(row) => void decide(row, "approve")} onReturn={(row, reason) => void decide(row, "return", reason)} onDelete={manager ? (row) => void remove(row) : undefined} busyId={busyId} /></div>}
    {managementOnly && manager && <div className={selectedView === "team" ? "" : "hidden"}><TeamExpenseHistory scope="company" loading={loading} emptyText="No people have matching expenses for this month and filter set." summaryRefreshKey={historyRefreshKey} people={teamPeople} onMonthlyCount={setTeamHistoryCount} onDetails={(row) => void openDetails(row)} onDelete={manager ? (row) => void remove(row) : undefined} /></div>}

    <ExpenseDetailsDialog detail={detail} loading={detailLoading} onClose={closeDetails} />
  </main>;
  return manager ? <DashboardLayout user={user}>{content}</DashboardLayout> : <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>{content}</EmployeeDashboardLayout>;
}
