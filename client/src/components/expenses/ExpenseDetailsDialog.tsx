import { useState } from "react";
import type { ExpenseDetail } from "../../services/expenseService";
import ExpenseReceiptGallery from "./ExpenseReceiptGallery";
import TableScroll from "../ui/TableScroll";
import { formatBusinessDate, formatBusinessTimestamp } from "../../utils/businessDateTime";
import { expenseStatusLabel } from "../../utils/expenseStatus";

const money = (value: string | number) => `INR ${Number(value || 0).toFixed(2)}`;
const actionLabels: Record<string, string> = {
  submitted: "Submitted",
  recorded: "Recorded",
  returned: "Returned for Correction",
  return: "Returned for Correction",
  resubmitted: "Resubmitted",
  approve: "Approved",
};

interface ExpenseDetailsDialogProps {
  detail: ExpenseDetail | null;
  loading: boolean;
  onClose: () => void;
}

export default function ExpenseDetailsDialog({ detail, loading, onClose }: ExpenseDetailsDialogProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!detail && !loading) return null;

  const approvedBy = detail?.events.filter((event) => event.action === "approve").map((event) => event.actor_name).filter(Boolean) || [];
  const returnInstruction = [...(detail?.events || [])].reverse().find((event) => event.action === "return")?.reason;

  return <div role="dialog" aria-modal="true" aria-labelledby="expense-details-title" className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/50 p-2 sm:items-center sm:p-5">
    <section className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-4 shadow-xl sm:p-5">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="expense-details-title" className="text-xl font-bold">Expense Details</h2>
          {detail && <p className="mt-1 break-words text-sm text-slate-600">{detail.submitter_name || "Employee"} · {formatBusinessDate(String(detail.expense_date).slice(0, 10))}</p>}
        </div>
        <button type="button" onClick={onClose} className="min-h-10 shrink-0 rounded-lg border border-slate-300 px-3">Close</button>
      </header>

      {loading ? <p role="status" className="py-10 text-center text-sm text-slate-600">Loading expense details…</p> : detail && <>
        <div className="mt-4 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
          <p><strong>Status:</strong> {expenseStatusLabel(detail.status)}</p>
          <p><strong>Kilometres:</strong> {Number(detail.kilometres).toFixed(2)}</p>
          <p><strong>Fuel:</strong> {money(detail.fuel_amount)}</p>
          <p><strong>Other:</strong> {money(detail.other_amount)}</p>
          <p><strong>Total:</strong> {money(detail.total_amount)} <span className="font-normal text-slate-500">(kilometres excluded)</span></p>
          <p className="sm:col-span-2 break-words"><strong>Site / Work Description:</strong> {detail.work_description}</p>
          {detail.other_explanation && <p className="sm:col-span-2 break-words"><strong>Other-expense explanation:</strong> {detail.other_explanation}</p>}
          {detail.status === "awaiting_team_review" && detail.team_reviewer_name && <p className="sm:col-span-2"><strong>Current reviewer:</strong> {detail.team_reviewer_name}</p>}
          {detail.status === "approved" && approvedBy.length > 0 && <p className="sm:col-span-2"><strong>Approved by:</strong> {[...new Set(approvedBy)].join(", ")}</p>}
          {detail.status === "returned" && <p className="sm:col-span-2 break-words"><strong>Correction instructions:</strong> {returnInstruction || "Review the returned claim and make the requested correction."}</p>}
        </div>

        <ExpenseReceiptGallery receipts={detail.receipts || []} />
        <details className="mt-4 rounded-xl border border-slate-200" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-800">View History</summary>
          <div className="border-t border-slate-200 p-3">
            {historyOpen && detail.versions.filter((version) => version.version_number !== detail.current_version && version.receipts?.length).map((version) => <ExpenseReceiptGallery key={version.version_number} receipts={version.receipts} title={`Earlier submission receipts`} />)}
            {detail.events.length === 0 ? <p className="text-sm text-slate-600">No history is available.</p> : <TableScroll label="Expense event history" className="rounded-lg border border-slate-200">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-slate-50"><tr><th scope="col" className="sticky top-0 z-20 bg-slate-50 px-2 py-2">Date and Time</th><th scope="col" className="sticky top-0 z-20 bg-slate-50 px-2 py-2">Person</th><th scope="col" className="sticky top-0 z-20 bg-slate-50 px-2 py-2">Action</th><th scope="col" className="sticky top-0 z-20 bg-slate-50 px-2 py-2">Comment</th></tr></thead>
                <tbody>{detail.events.filter((event) => actionLabels[event.action]).map((event) => {
                  const earlier = detail.versions.find((version) => version.version_number === event.version_number && version.version_number < detail.current_version);
                  const comment = event.action === "return" ? event.reason : null;
                  return <tr key={event.id} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-2 py-2">{formatBusinessTimestamp(event.created_at)}</td>
                    <td className="px-2 py-2">{event.actor_name}</td>
                    <td className="px-2 py-2">{actionLabels[event.action]}</td>
                    <td className="max-w-xs break-words px-2 py-2">{comment || "—"}{earlier && <details className="mt-1"><summary className="cursor-pointer text-xs font-semibold text-blue-700">View earlier submission</summary><div className="mt-1 space-y-1 rounded bg-slate-50 p-2 text-xs"><p>{earlier.work_description}</p><p>Kilometres: {Number(earlier.kilometres).toFixed(2)} · Fuel: {money(earlier.fuel_amount)} · Other: {money(earlier.other_amount)}</p>{earlier.other_explanation && <p>Other-expense explanation: {earlier.other_explanation}</p>}</div></details>}</td>
                  </tr>;
                })}</tbody>
              </table>
            </TableScroll>}
          </div>
        </details>
      </>}
    </section>
  </div>;
}
