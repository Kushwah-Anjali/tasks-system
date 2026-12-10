import { useEffect, useState } from "react";
import EmployeeDashboardLayout from "../components/layout/EmployeeDashboardLayout";
import AttendanceHistoryModal from "../components/attendance/AttendanceHistoryModal";
import { getMyAttendanceIdentity } from "../services/attendanceService";
import type { AttendanceEmployee } from "../types/attendance";
import { getCurrentUser,getInitials } from "../utils/authStorage";

export default function MyAttendance(){
  const user=getCurrentUser();const [employee,setEmployee]=useState<AttendanceEmployee|null>(null);const [error,setError]=useState("");const [open,setOpen]=useState(false);
  useEffect(()=>{let active=true;getMyAttendanceIdentity().then(item=>{if(active)setEmployee({employeeId:item.employee_id,fullName:item.full_name,email:item.email,department:item.department,designation:item.designation})}).catch(()=>{if(active)setError("Unable to load your attendance profile.")});return()=>{active=false}},[]);
  if(!user)return null;
  return <EmployeeDashboardLayout employeeId={user.id} employeeName={user.full_name} employeeInitials={getInitials(user.full_name)}><h1 className="text-2xl font-bold text-slate-900">My Attendance · मेरी हाज़िरी</h1><p className="mt-2 text-sm text-slate-600">Your own attendance history is private to your account.</p>{error&&<p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}<button type="button" disabled={!employee} onClick={()=>setOpen(true)} className="mt-5 min-h-12 rounded-xl bg-blue-700 px-5 font-semibold text-white disabled:opacity-50">View attendance history · इतिहास देखें</button>{employee&&open?<AttendanceHistoryModal employee={employee} onClose={()=>setOpen(false)}/>:null}</EmployeeDashboardLayout>;
}
