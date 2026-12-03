import { ChevronLeft, ChevronRight } from "./icons";
import type { Table } from "@tanstack/react-table";

interface TablePaginationProps<T> {
  table: Table<T>;
  itemLabel?: string;
}

export default function TablePagination<T>({ table, itemLabel = "results" }: TablePaginationProps<T>) {
  const { pageIndex, pageSize } = table.getState().pagination;
  const totalRows = table.getFilteredRowModel().rows.length;
  const start = totalRows === 0 ? 0 : pageIndex * pageSize + 1;
  const end = Math.min(totalRows, (pageIndex + 1) * pageSize);

  return (
    <div className="flex flex-col gap-3 border-t border-[#E2E8F0] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-[#64748B]">Rows per page<select aria-label="Rows per page" value={pageSize} onChange={(event) => table.setPageSize(Number(event.target.value))} className="h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-[#0F172A]">{[10, 25, 50].map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
        <p className="text-sm text-[#64748B]">Showing <span className="font-medium text-[#0F172A]">{start}</span>–<span className="font-medium text-[#0F172A]">{end}</span> of <span className="font-medium text-[#0F172A]">{totalRows}</span> {itemLabel}</p>
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] text-[#64748B] transition-colors duration-150 hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Previous page" title="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-medium text-[#0F172A]">
          Page {pageIndex + 1} of {Math.max(table.getPageCount(), 1)}
        </span>
        <button
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] text-[#64748B] transition-colors duration-150 hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Next page" title="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
