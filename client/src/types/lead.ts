export const LEAD_STATUSES = ["Pending", "Follow-up", "On Hold", "Final", "Working", "Completed", "Cancelled"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_VIEWS = ["All", "New Leads to Review", ...LEAD_STATUSES] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];
export const LEAD_SOURCES = ["Referral", "Channel Sales", "Other", "Team Member"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number] | "Phone" | "WhatsApp" | "Website" | "Walk-in";
export const OTHER_SOURCE_DETAILS = ["Social Media", "Phone", "WhatsApp", "Walk-in", "Other"] as const;
export const LEAD_TYPES = ["Residential", "Commercial"] as const;
export type LeadType = (typeof LEAD_TYPES)[number];

export interface Assignee {
  id: string;
  fullName: string;
  email?: string;
  departmentId: string;
  department: string;
  demo?: boolean;
}
export interface Department { id: string; name: string; }
export interface LeadSourceMember { id: number; fullName: string; email: string; role: "employee" | "manager"; department: string; }

export interface LeadActivity {
  id: string;
  type: string;
  actionLabel: string;
  actorId: number | null;
  actorName: string | null;
  actorRoleLabel: string | null;
  actorAvatarPresetId: string | null;
  actorPhotoUrl: string | null;
  createdAt: string;
  text: string;
  metadata: Record<string, unknown> | null;
}
export interface LeadScheduleEvent {
  id: number; type: "created" | "changed" | "outcome" | "cancelled"; label: string; actorId: number; actorName: string;
  previousDate: string | null; previousTime: string | null; date: string | null; time: string | null;
  action: string | null; previousAction?: string | null; note: string; reason: string; outcome: string; createdAt: string;
  acknowledged: boolean; acknowledgedAt: string | null; acknowledgedBy: string | null;
  reviewClosedAt: string | null; reviewCloseReason: string | null;
}
export interface LeadSchedule {
  id: number; leadId: number; assignmentId: number | null; employeeId: number | null; employeeName: string | null;
  action: "call" | "visit" | "follow-up" | null; date: string; time: string | null; note: string; status: "pending" | "completed" | "cancelled";
  version: number; createdBy: string; updatedBy: string; pendingReviewCount: number; events: LeadScheduleEvent[];
  unreadChangeCount?: number;
  customerName?: string; phone?: string; leadType?: LeadType | "Not specified";
}
export interface LeadAssignment {
  id: number;
  userId: number;
  employeeName: string;
  employeeEmail: string;
  employeeAvatarPresetId: string | null;
  assignedById: number;
  assignedByName: string;
  departmentId: number;
  department: string;
  type: "sales" | "execution";
  instruction: string | null;
  startedAt: string;
  endedAt: string | null;
  endedReason: string | null;
  workStatus: "assigned" | "submitted" | "rework_requested" | "approved" | "ended";
  latestUpdate: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewInstruction: string | null;
  assignmentElapsedDays: number | null;
  reviewWaitingDays: number | null;
  reviewOutcome: string | null;
  rounds: {
    round: number;
    assignedAt: string | null;
    submittedAt: string | null;
    submission: string;
    assignmentDays: number | null;
    reviewAt: string | null;
    reviewWaitingDays: number | null;
    reviewOutcome: string;
    reviewedBy: string | null;
    feedback: string | null;
  }[];
  events: LeadActivity[];
}
export interface EmployeeAssignmentHistory {
  isHistoricalAssignment: true;
  leadId: number;
  leadReference: string;
  customerName: string;
  phone: string;
  alternatePhone: string;
  address: string;
  referredBy: string;
  referrerPhone: string;
  source: LeadSource | null;
  sourceDetail: string | null;
  sourceTeamMemberId: number | null;
  sourceTeamMemberName: string | null;
  channelPartner: string;
  suryamitra: string;
  createdBy: string;
  createdAt: string | null;
  completedAt: string | null;
  ageDays: number | null;
  latestRemark: string;
  leadType: LeadType | "Not specified";
  leadDate: string | null;
  overallLeadStatus: LeadStatus;
  assignment: {
    id: number;
    userId: number;
    employeeName: string;
    type: "sales" | "execution";
    department: string;
    instruction: string | null;
    startedAt: string;
    endedAt: string | null;
    endedReason: string | null;
    workStatus: LeadAssignment["workStatus"];
    outcome: string;
    submittedAt: string | null;
    assignmentElapsedDays: number | null;
    reviewWaitingDays: number | null;
    reviewOutcome: string | null;
    schedules: LeadSchedule[];
    rounds: LeadAssignment["rounds"];
  };
  submittedRemarks: LeadActivity[];
  managerFeedback: LeadActivity[];
  events: LeadActivity[];
}
export interface EmployeeLeadListRow {
  leadId: number;
  assignmentId: number;
  historical: boolean;
  status: LeadStatus;
  leadReference: string;
  customerName: string;
  phone: string;
  alternatePhone: string;
  address: string;
  leadType: LeadType | "Not specified";
  createdBy: string;
  assignedTo: string;
  assignmentDate: string | null;
  pendingSchedules: { id: number; date: string; employeeName: string }[];
  myAssignment: string;
  workStatus: LeadAssignment["workStatus"];
  latestRemark: string;
  source: LeadSource | null;
  sourceDetail: string;
  sourceTeamMemberId: number | null;
  sourceTeamMemberName: string;
  referredBy?: string;
  referrerPhone?: string;
  channelPartner?: string;
  suryamitra?: string;
  referral: string;
  dueDate: string | null;
  ageDays: number | null;
  leadDate: string | null;
  createdAt: string | null;
  completedAt: string | null;
  completed: boolean;
  assignmentDurationDays: number | null;
  instruction: string;
  assignmentType: LeadAssignment["type"];
  startedAt: string | null;
  endedAt: string | null;
}
export interface EmployeeLeadListQuery {
  search: string;
  leadType: "all" | LeadType;
  page: number;
  pageSize: 10 | 25 | 50;
  sortBy: "customerName" | "address" | "leadType" | "createdBy" | "assignedTo" | "myAssignment" | "latestRemark" | "referral" | "dueDate" | "ageDays" | "scheduledDate";
  sortDirection: "asc" | "desc";
}
export interface EmployeeLeadListResponse {
  rows: EmployeeLeadListRow[];
  total: number;
  count: number;
  page: number;
  pageSize: number;
}
export interface Lead {
  id: string;
  customerName: string;
  phone: string;
  alternatePhone: string;
  address: string;
  source: LeadSource | null;
  sourceDetail: string | null;
  sourceTeamMemberId: number | null;
  sourceTeamMemberName: string | null;
  sourceSchemaVersion?: number | null;
  referredBy: string | null;
  referrerPhone: string | null;
  channelPartner: string | null;
  suryamitra: string | null;
  leadType: LeadType | "Not specified";
  department: string | null;
  initialDepartment: string | null;
  leadDate: string | null;
  status: LeadStatus;
  initialRemark: string;
  latestRemark: string;
  nextFollowUp: string | null;
  createdAt: string | null;
  createdBy: string | null;
  creatorId: number;
  assignedToId: string | null;
  assignedToName: string | null;
  assignedDepartmentId: number | null;
  assignedDepartment: string | null;
  lastAssigneeName: string | null;
  nextActionOwnerId: number | null;
  nextActionOwnerName: string;
  needsCreatorReview: boolean;
  intakeReviewStatus: "not_required" | "pending" | "reviewed";
  intakeReviewedAt: string | null;
  intakeReviewedBy: string | null;
  reviewKind: string | null;
  heldFromStatus: LeadStatus | null;
  finalizedAt: string | null;
  workStartedAt: string | null;
  workReviewPending: boolean;
  workReviewSubmittedAt?: string | null;
  needsAssignmentReviewCount: number;
  scheduleReviewCount: number;
  needsReviewCount: number;
  cancelledAt: string | null;
  completedAt: string | null;
  completedBy: string | null;
  ageDays: number | null;
  version: number;
  currentAssignmentId: number | null;
  assignments: LeadAssignment[];
  schedules: LeadSchedule[];
  executionProgress: { total: number; approved: number; unresolved: number; label: string };
  activities: LeadActivity[];
}

export interface CreateLeadInput {
  customerName: string;
  phone: string;
  alternatePhone: string;
  address: string;
  source: LeadSource | null;
  sourceDetail?: string | null;
  sourceTeamMemberId?: number | null;
  leadType: LeadType;
  referredBy?: string;
  referrerPhone?: string;
  channelPartner?: string;
  suryamitra?: string;
  firstContact?: { date: string; time?: string; note?: string } | null;
  initialRemark: string;
}
export interface LeadListQuery {
  view: LeadView;
  search: string;
  assignedTo: string;
  needsReviewOnly: boolean;
  leadType: "all" | LeadType;
  page: number;
  pageSize: number;
  sortBy: "customerName" | "address" | "leadType" | "createdBy" | "status" | "leadDate" | "nextFollowUp" | "assignedToName" | "referral" | "ageDays" | "latestRemark";
  sortDirection: "asc" | "desc";
}
export interface LeadListResponse { leads: Lead[]; total: number; page: number; pageSize: number; counts: Record<LeadView, number>; reviewCount: number; intakeReviewCount: number; }
export interface EmployeeCreatedLeadRow { leadId: number; leadReference: string; customerName: string; phone: string; alternatePhone: string; address: string; source: string; sourceDetail: string; referredBy: string; referrerPhone: string; channelPartner: string; suryamitra: string; leadType: string; status: LeadStatus; intakeReviewStatus: "not_required" | "pending" | "reviewed"; assignmentStatus: string; createdAt: string; }
export interface EmployeeCreatedLeadResponse { rows: EmployeeCreatedLeadRow[]; total: number; page: number; pageSize: number; count: number; }
