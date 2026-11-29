import api from "./api";
import type { Assignee, CreateLeadInput, EmployeeAssignmentHistory, Lead, LeadListQuery, LeadListResponse, LeadSchedule } from "../types/lead";

const key = () => crypto.randomUUID();
const mutationConfig = (assignmentId?: number) => ({ headers: { "Idempotency-Key": key(), ...(assignmentId ? { "X-Lead-Assignment-Id": String(assignmentId) } : {}) } });

// Leads always use the authenticated backend. Failures are surfaced to the UI without mock fallback.
export const listLeads = async (query: LeadListQuery): Promise<LeadListResponse> =>
  (await api.get<LeadListResponse>("/leads", { params: query })).data;
export const getLead = async (id: string): Promise<Lead> =>
  (await api.get<Lead>(`/leads/${id}`)).data;
export const deleteLead = async (id: string): Promise<void> => {
  await api.delete(`/leads/${id}`, mutationConfig());
};
export const getMyLead = async (id: string, assignmentId?: number): Promise<Lead | EmployeeAssignmentHistory> =>
  (await api.get<Lead | EmployeeAssignmentHistory>(`/leads/${id}`, { params: assignmentId ? { assignmentId } : undefined })).data;
export const listMyLeads = async (leadType: "all" | "Residential" | "Commercial" = "all"): Promise<Lead[]> => (await api.get<Lead[]>("/leads/mine", { params: { leadType } })).data;
export const listMyAssignmentHistory = async (leadType: "all" | "Residential" | "Commercial" = "all"): Promise<EmployeeAssignmentHistory[]> => (await api.get<EmployeeAssignmentHistory[]>("/leads/mine/history", { params: { leadType } })).data;
export interface ScheduleListQuery { bucket: "today" | "tomorrow" | "overdue" | "upcoming" | "all"; leadType: "all" | "Residential" | "Commercial"; search: string; employeeId?: string; page: number; pageSize: 10 | 25 | 50; sortBy: "date" | "customer" | "leadType" | "employee" | "action"; sortDirection: "asc" | "desc"; }
export interface ScheduleListResponse { schedules: LeadSchedule[]; total: number; page: number; pageSize: number; }
export interface ScheduleInput { action: "call" | "visit" | "follow-up"; date: string; time: string; note: string; reason?: string; assignmentId?: number; expectedVersion?: number; }
export const listSalesSchedules = async (query: ScheduleListQuery) => (await api.get<ScheduleListResponse>("/leads/schedules", { params: query })).data;
export const scheduleLeadFollowup = async (leadId: string | number, input: ScheduleInput, assignmentId?: number, scheduleId?: number) => (await api.request<{ lead: Lead; schedules: LeadSchedule[] }>({ method: scheduleId ? "patch" : "post", url: scheduleId ? `/leads/${leadId}/schedules/${scheduleId}` : `/leads/${leadId}/schedules`, data: input, ...mutationConfig(assignmentId) })).data;
export const completeSalesFollowup = async (leadId: string | number, scheduleId: number, outcome: string, assignmentId: number) => (await api.post<{ lead: Lead; schedules: LeadSchedule[] }>(`/leads/${leadId}/schedules/${scheduleId}/outcome`, { outcome }, mutationConfig(assignmentId))).data;
export const cancelSalesFollowup = async (leadId: string | number, scheduleId: number, reason: string, expectedVersion: number) => (await api.post<{ lead: Lead; schedules: LeadSchedule[] }>(`/leads/${leadId}/schedules/${scheduleId}/cancel`, { reason, expectedVersion }, mutationConfig())).data;
export const acknowledgeSalesFollowupEvent = async (leadId: string | number, eventId: number) => (await api.post<Lead>(`/leads/${leadId}/schedule-events/${eventId}/acknowledge`, {}, mutationConfig())).data;
export const getMyAssignmentHistory = async (leadId: string, assignmentId: number): Promise<EmployeeAssignmentHistory> =>
  (await api.get<EmployeeAssignmentHistory>(`/leads/${leadId}/history/${assignmentId}`)).data;
export const submitEmployeeLeadUpdate = async (lead: Lead, remark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${lead.id}/update-submission`, { remark }, mutationConfig(lead.currentAssignmentId || undefined))).data;
export const getSalesAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/sales-assignees")).data.employees;
export const getLeadAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/assignees")).data.employees;
export const getExecutionAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/execution-assignees")).data.employees;
export const createLead = async (input: CreateLeadInput): Promise<Lead> =>
  (await api.post<Lead>("/leads", input, mutationConfig())).data;
export const updateBusinessDetails = async (id: string, input: { channelPartner?: string; suryamitra?: string }): Promise<Lead> =>
  (await api.patch<Lead>(`/leads/${id}/business-details`, input, mutationConfig())).data;
export const assignSalesLead = async (id: string, assigneeId: string, instruction: string, scheduleDisposition?: "transfer" | "cancel", scheduleReason?: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/sales-assignment`, { assigneeId, instruction, ...(scheduleDisposition ? { scheduleDisposition } : {}), ...(scheduleReason ? { scheduleReason } : {}) }, mutationConfig())).data;
export const addManagerRemark = async (id: string, input: { remark: string; nextFollowUp?: string | null }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/manager-remark`, input, mutationConfig())).data;
export const startOrReassignExecution = async (id: string, input: { employeeIds: string[]; instruction: string; instructionOverrides?: Record<string, string> }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/execution`, input, mutationConfig())).data;
export const returnFinalToSales = async (id: string, assigneeId: string, instruction: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/return-to-sales`, { assigneeId, instruction }, mutationConfig())).data;
export const reviewExecutionAssignment = async (id: string, assignmentId: number, input: { decision: "approve" | "rework"; remark?: string; expectedVersion: number }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/assignments/${assignmentId}/review`, input, mutationConfig())).data;
export const reassignExecutionAssignment = async (id: string, assignmentId: number, input: { employeeId: string; instruction: string; reason: string }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/assignments/${assignmentId}/reassign`, input, mutationConfig())).data;
export const endExecutionAssignment = async (id: string, assignmentId: number, reason: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/assignments/${assignmentId}/end`, { reason }, mutationConfig())).data;
export const completeLead = async (id: string, completionRemark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/complete`, { completionRemark }, mutationConfig())).data;
export const setManagerLeadStatus = async (id: string, status: "On Hold" | "Cancelled" | "Final", remark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/status`, { status, remark }, mutationConfig())).data;
export const reviewEmployeeLeadUpdate = async (id: string, assignmentId: number, input: { decision: "acknowledge" | "return"; remark?: string; expectedVersion: number; updateActivityId: number }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/update-review`, input, mutationConfig(assignmentId))).data;

