import api from "./api";
export interface TeamEmployee { employee_id:number;user_id:number;full_name:string;email:string;phone:string|null;role:"employee";registration_number:string;designation:string|null;department_id:number|null;department:string|null;is_active:number;today_attendance:string|null;today_is_late:number|null }
export const getMyTeam=async()=> (await api.get<{employees:TeamEmployee[]}>("/team")).data.employees;
