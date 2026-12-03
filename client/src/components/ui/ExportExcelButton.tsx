import { useRef, useState } from "react";
import { Download, LoaderCircle } from "./icons";
import api from "../../services/api";
import { safeResultMessage, showResultDialog } from "../../utils/resultDialog";
import AppModal from "./AppModal";

interface ExportExcelButtonProps {
  endpoint: string;
  params: object;
  disabled?: boolean;
  label?: string;
  compactLabel?: string;
  description?: string;
}

export default function ExportExcelButton({ endpoint, params, disabled = false, label = "Export Excel", compactLabel, description = "Export all records matching your current filters, including all pages." }: ExportExcelButtonProps) {
  const [running, setRunning] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState("");
  const runningRef = useRef(false);

  const download = async () => {
    if (runningRef.current || disabled) return;
    const requestedFrom = window.location.href;
    runningRef.current = true;
    setRunning(true);
    setError("");
    try {
      const response = await api.get<Blob>(endpoint, { params, responseType: "blob" });
      if (window.location.href !== requestedFrom) return;
      const contentType = String(response.headers["content-type"] || "");
      if (!contentType.includes("spreadsheetml.sheet")) {
        const detail = await new Response(response.data).json().catch(() => null) as { message?: string } | null;
        throw new Error(detail?.message || "The server did not return an Excel workbook.");
      }
      const disposition = String(response.headers["content-disposition"] || "");
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "export.xlsx";
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setConfirmOpen(false);
      window.setTimeout(() => {
        void showResultDialog({
          icon: "success",
          title: "Download started",
          message: "Your Excel download has started.",
        });
      }, 0);
    } catch (cause) {
      if (window.location.href !== requestedFrom) return;
      let message = cause instanceof Error ? cause.message : "Unable to generate this Excel file. Please try again.";
      if (cause && typeof cause === "object" && "response" in cause) {
        const response = (cause as { response?: { data?: Blob } }).response;
        if (response?.data instanceof Blob) {
          const detail = await new Response(response.data).json().catch(() => null) as { message?: string } | null;
          if (detail?.message) message = detail.message;
        }
      }
      message = safeResultMessage(message, "Unable to generate this Excel file. Please try again.");
      setError(message);
      void showResultDialog({
        icon: "error",
        title: "Download failed",
        message,
      });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };
  const closeConfirmation = () => {
    if (runningRef.current) return;
    setConfirmOpen(false);
  };

  return (
    <div className="min-w-0 max-w-full">
      <button type="button" aria-label={label} title={label} onClick={() => { setError(""); setConfirmOpen(true); }} disabled={disabled || running}
        className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50">
        {running ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="whitespace-normal text-left">{running ? "Preparing Excel…" : <>{compactLabel && <span className="sm:hidden">{compactLabel}</span>}<span className={compactLabel ? "hidden sm:inline" : ""}>{label}</span></>}</span>
      </button>
      <AppModal
        open={confirmOpen}
        onClose={closeConfirmation}
        title="Download Excel?"
        description={description}
        size="sm"
        closeOnBackdrop={!running}
        closeDisabled={running}
        footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={closeConfirmation} disabled={running} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => void download()} disabled={running || disabled} className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">
            {running && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {running ? "Preparing Excel…" : "Download"}
          </button>
        </div>}
      >
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      </AppModal>
    </div>
  );
}
