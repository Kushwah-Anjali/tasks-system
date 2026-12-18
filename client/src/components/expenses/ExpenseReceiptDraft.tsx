import { useEffect, useState } from "react";

export default function ExpenseReceiptDraft({ file, selected, disabled, onRemove }: { file: File; selected: boolean; disabled: boolean; onRemove: () => void }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    const reader = new FileReader();
    reader.onload = () => { if (active && typeof reader.result === "string") setSrc(reader.result); };
    reader.readAsDataURL(file);
    return () => { active = false; reader.abort(); };
  }, [file]);
  return <div className={`flex w-24 flex-col gap-1 rounded-lg border p-1.5 ${selected ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white"}`}>
    {src && <img src={src} alt="Selected receipt preview" className="h-16 w-full rounded object-cover" />}
    <p className="truncate text-[10px] text-slate-600" title={file.name}>{file.name}</p>
    <button type="button" disabled={disabled} onClick={onRemove} className="min-h-7 rounded border border-slate-300 text-xs font-semibold text-slate-700 disabled:opacity-50">Remove</button>
  </div>;
}
