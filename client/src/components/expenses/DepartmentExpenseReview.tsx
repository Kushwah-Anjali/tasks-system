import { useCallback, useEffect, useRef, useState } from "react";
import ExpenseTable from "./ExpenseTable";
import ExpenseDetailsDialog from "./ExpenseDetailsDialog";
import TeamExpenseHistory from "./TeamExpenseHistory";
import { getExpense, getExpenseQueue, getExpenseTeamMembers, reviewExpense, type ExpenseDetail, type ExpensePerson, type ExpenseRow } from "../../services/expenseService";
import { safeResultMessage, showResultDialog } from "../../utils/resultDialog";

const errorText = (cause: unknown, fallback: string) => {
  const message = cause && typeof cause === "object" && "response" in cause ? (cause as { response?: { data?: { message?: unknown } } }).response?.data?.message : cause instanceof Error ? cause.message : undefined;
  return safeResultMessage(message, fallback);
};

interface DepartmentExpenseReviewProps {
  tab: "pending" | "history";
  onTabChange: (tab: "pending" | "history") => void;
}

export default function DepartmentExpenseReview({ tab, onTabChange }: DepartmentExpenseReviewProps) {
  const [pending, setPending] = useState<ExpenseRow[]>([]);
  const [teamPeople, setTeamPeople] = useState<ExpensePerson[]>([]);
  const [historyCount, setHistoryCount] = useState<number | null>(null);
  const [summaryRefreshKey, setSummaryRefreshKey] = useState(0);
  const [detail, setDetail] = useState<ExpenseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setHistoryCount(null);
    setSummaryRefreshKey((current) => current + 1);
    try {
      const [queue, people] = await Promise.all([getExpenseQueue(), getExpenseTeamMembers()]);
      setPending(queue);
      setTeamPeople(people);
    } catch (cause) {
      await showResultDialog({ icon: "error", title: "Unable to load team expenses", message: errorText(cause, "Refresh this page and try again.") });
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => { void refresh(); }, 0); return () => window.clearTimeout(timer); }, [refresh]);

  const openDetails = async (row: ExpenseRow) => {
    const requestId = ++detailRequestRef.current;
    setDetail(null);
    setDetailLoading(true);
    try {
      const selected = await getExpense(row.id);
      if (requestId === detailRequestRef.current) setDetail(selected);
    } catch (cause) {
      if (requestId === detailRequestRef.current) await showResultDialog({ icon: "error", title: "Unable to open expense", message: errorText(cause, "Refresh the table and try again.") });
    } finally {
      if (requestId === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const closeDetails = () => { detailRequestRef.current += 1; setDetail(null); setDetailLoading(false); };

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

  return <div className="space-y-3">
    <div role="tablist" aria-label="Team expenses" className="flex gap-1 border-b border-slate-200">
      <button type="button" role="tab" aria-selected={tab === "pending"} onClick={() => onTabChange("pending")} className={`rounded-t-lg px-3 py-2.5 text-sm font-semibold ${tab === "pending" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Pending Review <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{pending.length}</span></button>
      <button type="button" role="tab" aria-selected={tab === "history"} onClick={() => { setHistoryCount(null); onTabChange("history"); }} className={`rounded-t-lg px-3 py-2.5 text-sm font-semibold ${tab === "history" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Team History <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs">{historyCount ?? "…"}</span></button>
    </div>

    <div className={tab === "pending" ? "" : "hidden"}>
      <ExpenseTable rows={pending} scope="team" tab="pending" loading={loading} emptyText="No direct-report expenses are waiting for your review." resultCountLabel="Pending review" onDetails={openDetails} onApprove={(row) => void decide(row, "approve")} onReturn={(row, reason) => void decide(row, "return", reason)} busyId={busyId} />
    </div>
    <div className={tab === "history" ? "" : "hidden"}>
      <TeamExpenseHistory scope="team" loading={loading} emptyText="No people have matching team expenses for this month and filter set." people={teamPeople} onMonthlyCount={setHistoryCount} summaryRefreshKey={summaryRefreshKey} onDetails={openDetails} />
    </div>
    <ExpenseDetailsDialog detail={detail} loading={detailLoading} onClose={closeDetails} />
  </div>;
}
