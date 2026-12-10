import type { ReactNode } from "react";
import TableScroll from "../ui/TableScroll";

export default function LeadTableScroll({ children }: { children: ReactNode }) {
  return <TableScroll label="Leads table" className="app-lead-table lead-table-scroll">{children}</TableScroll>;
}
