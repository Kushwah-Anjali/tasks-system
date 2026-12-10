import TableScroll from "../ui/TableScroll";
import { useMemo, useState } from "react";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowUpDown,
  ShieldCheck,
  Users,
} from "../ui/icons";

import EmployeeStatusBadge from "./EmployeeStatusBadge";
import EmployeeActionsMenu from "./EmployeeActionMenu";
import EmployeePagination from "./EmployeePagination";
import type { Employee } from "../../types/employee";

function getInitials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2);
}

const columnHelper = createColumnHelper<Employee>();

interface EmployeeTableProps {
  employees: Employee[];
  isLoading?: boolean;
  updatingPermissionUserId?: number | null;

  onAttendancePermissionChange?: (
    employee: Employee,
    canManageAttendance: boolean
  ) => void;

  onViewEmployee: (employee: Employee) => void;
  onEditEmployee: (employee: Employee) => void;
  onDeactivateEmployee: (employee: Employee) => void;
  onSortingChange?: (sorting: SortingState) => void;
}

export default function EmployeeTable({
  employees,
  isLoading = false,
  updatingPermissionUserId = null,
  onAttendancePermissionChange,
  onViewEmployee,
  onEditEmployee,
  onDeactivateEmployee,
  onSortingChange,
}: EmployeeTableProps) {
  const [sorting, setSortingState] =
    useState<SortingState>([
      { id: "employee", desc: false },
    ]);
  const updateSorting = (updater: SortingState | ((old: SortingState) => SortingState)) => {
    const next = typeof updater === "function" ? updater(sorting) : updater;
    setSortingState(next);
    onSortingChange?.(next);
  };

  const data = useMemo(
    () => employees,
    [employees]
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("fullName", {
        id: "employee",
        header: "Employee",
        cell: (info) => {
          const employee = info.row.original;

          return (
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-[#E2E8F0] text-xs font-semibold text-[#475569]">
                {getInitials(employee.fullName)}
              </div>

              <div>
                <p className="text-base font-semibold text-[#0F172A]">
                  {employee.fullName}
                </p>
                <p className="text-xs text-[#64748B]">
                  {employee.email}
                </p>
              </div>
            </div>
          );
        },
      }),

      columnHelper.accessor(
        "registrationNumber",
        {
          header: "Registration No.",
          cell: (info) => (
            <span className="text-sm text-[#334155]">
              {info.getValue()}
            </span>
          ),
        }
      ),

      columnHelper.accessor("department", {
        header: "Department",
        cell: (info) => (
          <span className="text-sm text-[#334155]">
            {info.getValue() || "—"}
          </span>
        ),
      }),

      columnHelper.accessor("role", { header: "Role", cell: info => <span className="text-sm text-[#334155]">{info.getValue() === "department_manager" ? "Department Manager" : "Employee"}</span> }),
      columnHelper.accessor("reportsToName", { header: "Reports to", cell: info => <span className="text-sm text-[#334155]">{info.getValue() || "Unassigned"}</span> }),

      columnHelper.accessor("designation", {
        header: "Designation",
        cell: (info) => (
          <span className="text-sm text-[#334155]">
            {info.getValue() || "—"}
          </span>
        ),
      }),

      columnHelper.accessor("joiningDate", {
        header: "Joining Date",
        cell: (info) => (
          <span className="text-sm text-[#334155]">
            {info.getValue() || "—"}
          </span>
        ),
      }),

      columnHelper.accessor("status", {
        header: "Status",
        cell: (info) => (
          <EmployeeStatusBadge
            status={info.getValue()}
          />
        ),
      }),

      columnHelper.display({
        id: "attendanceAccess",
        header: "Attendance Access",
        cell: (info) => {
          const employee = info.row.original;
          const isUpdating =
            updatingPermissionUserId ===
            employee.id;

          return (
            <div className="flex min-w-[210px] flex-col items-start gap-2">
              <span
                className={
                  employee.canManageAttendance
                    ? "inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700"
                    : "inline-flex items-center rounded-full bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#64748B]"
                }
              >
                {employee.canManageAttendance ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Granted
                  </>
                ) : (
                  "Not granted"
                )}
              </span>

              <button
                type="button"
                disabled={
                  isUpdating ||
                  !onAttendancePermissionChange
                }
                onClick={() =>
                  onAttendancePermissionChange?.(
                    employee,
                    !employee.canManageAttendance
                  )
                }
                className={
                  employee.canManageAttendance
                    ? "h-10 rounded-lg border border-red-200 px-2.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    : "h-10 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 text-xs font-semibold text-[#2563EB] transition-colors hover:bg-[#DBEAFE] disabled:cursor-not-allowed disabled:opacity-50"
                }
              >
                {isUpdating
                  ? "Updating..."
                  : employee.canManageAttendance
                    ? "Revoke access"
                    : "Grant access"}
              </button>
            </div>
          );
        },
        enableSorting: false,
      }),
columnHelper.display({
  id: "actions",
  header: "Actions",

  cell: (info) => {
    const employee =
      info.row.original;

    return (
      <EmployeeActionsMenu
        employee={employee}
        onView={onViewEmployee}
        onEdit={onEditEmployee}
        onDeactivate={onDeactivateEmployee}
      />
    );
  },

  enableSorting: false,
}),
    ],
  [
  onAttendancePermissionChange,
  updatingPermissionUserId,
  onViewEmployee,
  onEditEmployee,
  onDeactivateEmployee,
]
  );

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: updateSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel:
      getPaginationRowModel(),
    initialState: {
      pagination: { pageSize: 10 },
    },
  });

  const rows = table.getRowModel().rows;

  return (
    <div className="app-glass rounded-2xl border border-[#E2E8F0]  ">
      <TableScroll label="Employee Table" className="">
        <table className="app-table app-action-table w-full min-w-[1180px] text-left">
          <thead>
            {table
              .getHeaderGroups()
              .map((headerGroup) => (
                <tr
                  key={headerGroup.id}
                  className="border-b border-[#E2E8F0]"
                >
                  {headerGroup.headers.map(
                    (header) => (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"}
                        className="px-5 py-3 text-xs font-semibold uppercase tracking-wide text-[#64748B] first:pl-6 last:pr-6"
                      >
                        {header.isPlaceholder
                          ? null
                          : header.column.getCanSort()
                            ? (
                              <button
                                onClick={header.column.getToggleSortingHandler()}
                                className="flex items-center gap-1.5 transition-colors duration-150 hover:text-[#0F172A]"
                              >
                                {flexRender(
                                  header.column.columnDef.header,
                                  header.getContext()
                                )}
                                <ArrowUpDown className="h-3 w-3" />
                              </button>
                            )
                            : flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )}
                      </th>
                    )
                  )}
                </tr>
              ))}
          </thead>

          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }).map(
                (_, rowIndex) => (
                  <tr
                    key={rowIndex}
                    className="border-b border-[#E2E8F0] last:border-none"
                  >
                    {columns.map(
                      (_, cellIndex) => (
                        <td
                          key={cellIndex}
                          className="px-5 py-4 first:pl-6 last:pr-6"
                        >
                          <div className="h-4 w-full max-w-[140px] animate-pulse rounded bg-[#F1F5F9]" />
                        </td>
                      )
                    )}
                  </tr>
                )
              )
            ) : rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-6 py-16 text-center"
                >
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F1F5F9] text-[#64748B]">
                      <Users className="h-5 w-5" />
                    </div>
                    <p className="text-base font-semibold text-[#0F172A]">
                      No employees found
                    </p>
                    <p className="text-xs text-[#64748B]">
                      Try adjusting your search or filters.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  tabIndex={0}
                  aria-label={`Open details for ${row.original.fullName}`}
                  onClick={(event) => { if (!(event.target as HTMLElement).closest("a,button,input,select,textarea,[role='button']")) onViewEmployee(row.original); }}
                  onKeyDown={(event) => { if ((event.key === "Enter" || event.key === " ") && event.target === event.currentTarget) { event.preventDefault(); onViewEmployee(row.original); } }}
                  className="border-b border-[#E2E8F0] last:border-none transition-colors duration-150 hover:bg-[#F8FAFC]"
                >
                  {row
                    .getVisibleCells()
                    .map((cell) => (
                      <td
                        key={cell.id}
                        className="px-5 py-3.5 first:pl-6 last:pr-6"
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </td>
                    ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableScroll>

      {!isLoading && rows.length > 0 ? (
        <EmployeePagination table={table} />
      ) : null}
    </div>
  );
}
