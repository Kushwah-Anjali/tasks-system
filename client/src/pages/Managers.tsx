import { UsersThree } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { getLeadSourceMembers } from "../services/leadService";
import type { LeadSourceMember } from "../types/lead";
import DashboardLayout from "../components/layout/DashboardLayout";
import { getCurrentUser } from "../utils/authStorage";
export default function Managers() {
 const user = getCurrentUser(); const [members, setMembers] = useState<LeadSourceMember[]>([]); const [error, setError] = useState("");
 useEffect(() => { let active = true; getLeadSourceMembers().then(rows => { if(active) setMembers(rows.filter(row => row.role === "manager")); }).catch(() => { if(active) setError("Unable to load managers."); }); return () => { active = false; }; }, []);
 if (!user) return null;
 return <DashboardLayout user={user}><section className="app-glass rounded-2xl border border-slate-200 p-4"><h1 className="flex items-center gap-2 text-xl font-bold"><UsersThree weight="bold"/>Active Managers</h1>{error && <p role="alert">{error}</p>}<div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Name", "Work email", "Role", "Status"].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{members.map(member => <tr key={member.id} className="border-t border-slate-200"><td className="p-3">{member.fullName}</td><td className="p-3">{member.email}</td><td className="p-3">Manager</td><td className="p-3">Active</td></tr>)}</tbody></table></div></section></DashboardLayout>;
}