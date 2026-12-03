import { useState } from "react";
import { ArrowsOutSimple } from "@phosphor-icons/react";
import AppModal from "../ui/AppModal";

export default function LeadTextPreview({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 60 || text.includes("\n");
  return <div className="lead-cell-content">
    <p className="whitespace-pre-wrap">{text ? (long ? `${text.slice(0, 60)}…` : text) : "Not recorded"}</p>
    {long && <button type="button" aria-label={`Show more: ${label}`} aria-haspopup="dialog" onClick={() => setOpen(true)} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 underline underline-offset-2" title={`Show more: ${label}`}><ArrowsOutSimple size={14} aria-hidden="true" />Show more</button>}
    {open && <div onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}><AppModal open onClose={() => setOpen(false)} title={label} size="sm"><p className="whitespace-pre-wrap break-words text-sm">{text}</p></AppModal></div>}
  </div>;
}
