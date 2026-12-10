import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import DepartmentExpenseReview from "../components/expenses/DepartmentExpenseReview";
import { getMyTeam, type TeamEmployee } from "../services/teamService";
import { getInitials } from "../utils/authStorage";
import useFreshAuthUser from "../hooks/useFreshAuthUser";

export default function MyTeam() {
  const { user } = useFreshAuthUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<"team" | "expenses">(() => searchParams.get("tab") === "expenses" ? "expenses" : "team");
  const [expensesVisited, setExpensesVisited] = useState(() => searchParams.get("tab") === "expenses");
  const [expenseTab, setExpenseTab] = useState<"pending" | "history">(() => searchParams.get("expenseTab") === "history" ? "history" : "pending");
  const [employees, setEmployees] = useState<TeamEmployee[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    getMyTeam().then((rows) => { if (active) setEmployees(rows); }).catch(() => { if (active) setError("Unable to load your team."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => { setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (tab === "team") {
      for (const key of ["tab", "expenseTab", "personId", "month", "expenseDate", "overviewSearch", "overviewStatus", "overviewPerson", "overviewMonth", "overviewPage", "overviewPageSize", "overviewSort", "overviewDirection"]) next.delete(key);
    } else {
      next.set("tab", "expenses");
      next.set("expenseTab", expenseTab);
    }
    return next;
  }); }, [tab, expenseTab, setSearchParams]);
  if (!user) return null;
  return <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}>
    <main className="mx-auto min-w-0 max-w-[1500px] space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-bold text-slate-900">My Team</h1><p className="mt-1 text-sm text-slate-600">Your direct reports and team review responsibilities.</p></div><div className="flex flex-wrap gap-2">{user.can_manage_team_attendance && <Link to="/attendance" className="min-h-10 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white">Team Attendance</Link>}{user.can_add_team_employees && <Link to="/employees/new" className="min-h-10 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Add Employee</Link>}</div></header>
      <div role="tablist" aria-label="My Team" className="flex gap-1 border-b border-slate-200"><button type="button" role="tab" aria-selected={tab === "team"} onClick={() => setTab("team")} className={`rounded-t-lg px-3 py-2.5 text-sm font-semibold ${tab === "team" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Team</button><button type="button" role="tab" aria-selected={tab === "expenses"} onClick={() => { setExpensesVisited(true); setTab("expenses"); }} className={`rounded-t-lg px-3 py-2.5 text-sm font-semibold ${tab === "expenses" ? "border-b-2 border-blue-700 text-blue-800" : "text-slate-600"}`}>Team Expenses</button></div>
      {tab === "team" && <section aria-label="Direct repor
      
      
      ts">{error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{loading ? <p className="p-5 text-sm text-slate-600">Loading your team...</p> : employees.length === 0 ? <p className="rounded-xl border border-slate-200 bg-white p-5 text-slate-600">No direct reports are assigned yet.</p> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{employees.map((employee) => <article key={employee.employee_id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="font-semibold text-slate-900">{employee.full_name}</h2><p className="mt-1 text-sm text-slate-600">{employee.designation || "Employee"}{employee.department ? ` · ${employee.department}` : ""}</p><p className="mt-2 text-sm">Today: {employee.today_attendance?.replace("_", " ") || "Not marked"}{employee.today_is_late ? " · Late" : ""}</p><p className="mt-1 text-xs text-slate-500">{employee.is_active ? "Active" : "Inactive"}</p></article>)}</div>}</section>}
      {expensesVisited && <div className={tab === "expenses" ? "" : "hidden"}>{user.role === "department_manager" && user.can_review_team_expenses ? <DepartmentExpenseReview tab={expenseTab} onTabChange={setExpenseTab} /> : <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><h2 className="font-semibold">Expense review permission is not enabled</h2><p className="mt-1">Ask main management to open Employees, select your Department Manager account, and enable <strong>Review team expenses</strong> under Team permissions. Refresh this page after the permission is granted. Claims already assigned to you will appear here once access is enabled.</p></div>}</div>}
    </main>
  </EmployeeDashboardLayout>;
}
