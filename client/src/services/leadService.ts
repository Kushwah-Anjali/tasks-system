import api from "./api";
import type { Assignee, CreateLeadInput, EmployeeAssignmentHistory, EmployeeCreatedLeadResponse, EmployeeLeadListQuery, EmployeeLeadListResponse, Lead, LeadListQuery, LeadListResponse, LeadSchedule, LeadSourceMember } from "../types/lead";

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
export const listMyLeads = async (query: EmployeeLeadListQuery): Promise<EmployeeLeadListResponse> => (await api.get<EmployeeLeadListResponse>("/leads/mine", { params: query })).data;
export const listMyAssignmentHistory = async (query: EmployeeLeadListQuery): Promise<EmployeeLeadListResponse> => (await api.get<EmployeeLeadListResponse>("/leads/mine/history", { params: query })).data;
export const listMyCreatedLeads = async (query: EmployeeLeadListQuery): Promise<EmployeeCreatedLeadResponse> => (await api.get<EmployeeCreatedLeadResponse>("/leads/mine/created", { params: query })).data;
export interface ScheduleListQuery { bucket: "today" | "tomorrow" | "overdue" | "upcoming" | "all"; leadType: "all" | "Residential" | "Commercial"; search: string; employeeId?: string; page: number; pageSize: 10 | 25 | 50; sortBy: "date" | "customer" | "leadType" | "employee" | "action"; sortDirection: "asc" | "desc"; }
export interface ScheduleListResponse { schedules: LeadSchedule[]; total: number; page: number; pageSize: number; }
export interface ScheduleInput { action?: "call" | "visit"; date: string; time: string; note: string; reason?: string; assignmentId?: number; expectedVersion?: number; }
export const listSalesSchedules = async (query: ScheduleListQuery) => (await api.get<ScheduleListResponse>("/leads/schedules", { params: query })).data;
export const scheduleLeadFollowup = async (leadId: string | number, input: ScheduleInput, assignmentId?: number, scheduleId?: number) => (await api.request<{ lead: Lead; schedules: LeadSchedule[] }>({ method: scheduleId ? "patch" : "post", url: scheduleId ? `/leads/${leadId}/schedules/${scheduleId}` : `/leads/${leadId}/schedules`, data: input, ...mutationConfig(assignmentId) })).data;
export const selectScheduleMethod = async (leadId: string | number, scheduleId: number, action: "call" | "visit", assignmentId: number, expectedVersion: number) => (await api.patch<{ lead: Lead; schedules: LeadSchedule[] }>(`/leads/${leadId}/schedules/${scheduleId}/method`, { action, expectedVersion }, mutationConfig(assignmentId))).data;
export const completeSalesFollowup = async (leadId: string | number, scheduleId: number, outcome: string, assignmentId: number, expectedVersion: number) => (await api.post<{ lead: Lead; schedules: LeadSchedule[] }>(`/leads/${leadId}/schedules/${scheduleId}/outcome`, { outcome, expectedVersion }, mutationConfig(assignmentId))).data;
export const cancelSalesFollowup = async (leadId: string | number, scheduleId: number, reason: string, expectedVersion: number) => (await api.post<{ lead: Lead; schedules: LeadSchedule[] }>(`/leads/${leadId}/schedules/${scheduleId}/cancel`, { reason, expectedVersion }, mutationConfig())).data;
export const acknowledgeSalesFollowupEvent = async (leadId: string | number, eventId: number) => (await api.post<Lead>(`/leads/${leadId}/schedule-events/${eventId}/acknowledge`, {}, mutationConfig())).data;
export const getMyAssignmentHistory = async (leadId: string, assignmentId: number): Promise<EmployeeAssignmentHistory> =>
  (await api.get<EmployeeAssignmentHistory>(`/leads/${leadId}/history/${assignmentId}`)).data;
export const submitEmployeeLeadUpdate = async (lead: Lead, remark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${lead.id}/update-submission`, { remark }, mutationConfig(lead.currentAssignmentId || undefined))).data;
export const saveEmployeeProgressRemark = async (lead: Lead, remark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${lead.id}/progress-remark`, { remark }, mutationConfig(lead.currentAssignmentId || undefined))).data;
export const getSalesAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/sales-assignees")).data.employees.map((employee) => ({
    ...employee, id: String(employee.id), departmentId: String(employee.departmentId),
  }));
export const getLeadAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/assignees")).data.employees;
export const getLeadSourceMembers = async (): Promise<LeadSourceMember[]> =>
  (await api.get<{ members: LeadSourceMember[] }>("/leads/source-members")).data.members;
export const getExecutionAssignees = async (): Promise<Assignee[]> =>
  (await api.get<{ employees: Assignee[] }>("/leads/execution-assignees")).data.employees;
export const createLead = async (input: CreateLeadInput, requestKey: string = key()): Promise<Lead> =>
  (await api.post<Lead>("/leads", input, { headers: { "Idempotency-Key": requestKey } })).data;
export const markLeadIntakeReviewed = async (id: string): Promise<Lead> => (await api.post<Lead>(`/leads/${id}/intake-review`, {}, mutationConfig())).data;
export const updateBusinessDetails = async (id: string, input: { channelPartner?: string; suryamitra?: string }): Promise<Lead> =>
  (await api.patch<Lead>(`/leads/${id}/business-details`, input, mutationConfig())).data;
export const assignSalesLead = async (id: string, assigneeId: string, instruction: string, scheduleDisposition?: "transfer" | "cancel", scheduleReason?: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/sales-assignment`, { assigneeId, instruction, ...(scheduleDisposition ? { scheduleDisposition } : {}), ...(scheduleReason ? { scheduleReason } : {}) }, mutationConfig())).data;
export const assignExecution = async (id: string, input: { employeeId: string; instruction?: string }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/execution`, input, mutationConfig())).data;
export const returnFinalToSales = async (id: string, assigneeId: string, instruction: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/return-to-sales`, { assigneeId, instruction }, mutationConfig())).data;
export const reviewExecutionAssignment = async (id: string, assignmentId: number, input: { decision: "approve" | "rework"; remark?: string; expectedVersion: number }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/assignments/${assignmentId}/review`, input, mutationConfig())).data;
export const completeLead = async (id: string, completionRemark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/complete`, { completionRemark }, mutationConfig())).data;
export const setManagerLeadStatus = async (id: string, status: "On Hold" | "Cancelled" | "Final" | "Follow-up", remark: string): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/status`, { status, remark }, mutationConfig())).data;
export const reviewEmployeeLeadUpdate = async (id: string, assignmentId: number, input: { decision: "acknowledge" | "return"; remark?: string; expectedVersion: number; updateActivityId: number }): Promise<Lead> =>
  (await api.post<Lead>(`/leads/${id}/update-review`, input, mutationConfig(assignmentId))).data;

