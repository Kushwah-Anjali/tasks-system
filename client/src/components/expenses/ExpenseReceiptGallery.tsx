import { useEffect, useState } from "react";
import { getExpenseReceiptBlob, type ExpenseReceipt } from "../../services/expenseService";

function ReceiptThumbnail({ receipt, onOpen, onRemove }: { receipt: ExpenseReceipt; onOpen: (receipt: ExpenseReceipt, src: string) => void; onRemove?: (receipt: ExpenseReceipt) => void }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void getExpenseReceiptBlob(receipt).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [receipt]);

  return <div className="flex w-24 flex-col gap-1.5">
    <button type="button" disabled={!src} onClick={() => src && onOpen(receipt, src)} aria-label={`Open ${receipt.label}`} className="flex h-20 w-24 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 disabled:opacity-60">
      {src ? <img src={src} alt={receipt.label} className="h-full w-full object-cover" /> : <span role="status" className="px-1 text-center text-[11px] text-slate-500">{error ? "Preview unavailable" : "Loading…"}</span>}
    </button>
    {src && <a href={src} download={`receipt-${receipt.id}.webp`} className="text-center text-xs font-semibold text-blue-700 underline">Download</a>}
    {onRemove && <button type="button" onClick={() => onRemove(receipt)} className="min-h-7 rounded border border-slate-300 text-xs font-semibold text-slate-700">Remove</button>}
  </div>;
}

export default function ExpenseReceiptGallery({ receipts, title = "Receipts", onRemove }: { receipts: ExpenseReceipt[]; title?: string; onRemove?: (receipt: ExpenseReceipt) => void }) {
  const [selected, setSelected] = useState<{ receipt: ExpenseReceipt; src: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  if (!receipts.length) return null;
  return <section className="mt-4 rounded-xl border border-slate-200 p-3" aria-label={title}>
    <h3 className="text-sm font-semibold text-slate-800">{title} <span className="font-normal text-slate-500">({receipts.length})</span></h3>
    <div className="mt-2 flex flex-wrap gap-2">{receipts.map((receipt, index) => <ReceiptThumbnail key={`${receipt.kind}-${receipt.id}-${index}`} receipt={receipt} onOpen={(item, src) => { setSelected({ receipt: item, src }); setZoom(1); }} onRemove={onRemove} />)}</div>
    {selected && <div role="dialog" aria-modal="true" aria-label="Receipt image preview" className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-3 sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
      <section className="flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 p-3">
          <p className="font-semibold text-slate-800">Receipt preview</p>
          <div className="flex items-center gap-2"><label className="flex items-center gap-2 text-xs text-slate-600"><span>Zoom</span><input aria-label="Zoom receipt" type="range" min="1" max="3" step="0.1" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} /></label><a href={selected.src} download={`receipt-${selected.receipt.id}.webp`} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-semibold text-blue-700">Download</a><button type="button" autoFocus onClick={() => setSelected(null)} className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-semibold">Close</button></div>
        </header>
        <div className="min-h-0 overflow-auto bg-slate-100 p-3 text-center"><img src={selected.src} alt="Expense receipt" className="mx-auto max-h-[78dvh] max-w-full origin-top object-contain transition-transform" style={{ transform: `scale(${zoom})` }} /></div>
      </section>
    </div>}
  </section>;
}
