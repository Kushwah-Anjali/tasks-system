import type { Table } from "@tanstack/react-table";
import type { Employee } from "../../types/employee";
import TablePagination from "../ui/TablePagination";

export default function EmployeePagination({ table }: { table: Table<Employee> }) {
  return <TablePagination table={table} itemLabel="employees" />;
}
