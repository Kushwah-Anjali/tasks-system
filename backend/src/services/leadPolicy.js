const { leadStatusLabel } = require("./leadPresentation");
const LEAD_STATUSES = ["Pending", "Follow-up", "On Hold", "Final", "Working", "Completed", "Cancelled"];
const LEAD_SOURCES = ["Referral", "Channel Sales", "Other", "Team Member"];
const LEGACY_LEAD_SOURCES = ["Phone", "WhatsApp", "Website", "Walk-in"];
const OTHER_SOURCE_DETAILS = ["Social Media", "Phone", "WhatsApp", "Walk-in", "Other"];
const LEAD_TYPES = ["Residential", "Commercial"];
const LEAD_VIEWS = ["All", ...LEAD_STATUSES];

class LeadError extends Error {
  constructor(message, statusCode = 400, code = "LEAD_INVALID", field = null) {
    super(message);
    this.name = "LeadError";
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
  }
}

const todayInKolkata = (date = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(date);

const isCalendarDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  return year >= 1000 && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const cleanText = (value, field, { required = false, max = 1000 } = {}) => {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    throw new LeadError(`${field} must be text.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) throw new LeadError(`${field} is required.`);
  if (trimmed.length > max) throw new LeadError(`${field} must be ${max} characters or fewer.`);
  return trimmed;
};

const normalizeCustomerPhone = (value) => {
  if (typeof value !== "string") return value;
  const digits = value.trim().replace(/[ ()-]/g, "");
  return /^(?:\+91|0091|91)[6-9][0-9]{9}$/.test(digits) ? digits.slice(-10) : digits;
};
const isValidIndianPhone = (value) => typeof value === "string" && /^[6-9][0-9]{9}$/.test(value);

const validateCreateLead = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new LeadError("Lead details are required.");
  // Older clients may still submit leadDate. Accept it for compatibility, but
  // never use it to choose a new lead's creation date.
  const allowed = new Set(["customerName", "phone", "alternatePhone", "address", "source", "sourceDetail", "sourceTeamMemberId", "referredBy", "referrerPhone", "channelPartner", "suryamitra", "leadType", "leadDate", "nextFollowUp", "firstContact", "initialRemark", "assignedToId"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) throw new LeadError("Lead details contain unsupported fields.");
  const customerName = cleanText(body.customerName, "Customer name", { required: true, max: 100 });
  if (typeof body.phone !== "string" || !body.phone) throw new LeadError("Customer phone is required.", 400, "LEAD_INVALID", "phone");
  const phone = normalizeCustomerPhone(body.phone);
  if (!isValidIndianPhone(phone)) throw new LeadError("Enter a valid 10-digit customer mobile number", 400, "LEAD_INVALID", "phone");
  const rawAlternatePhone = body.alternatePhone === undefined || body.alternatePhone === null ? "" : body.alternatePhone;
  if (typeof rawAlternatePhone !== "string") throw new LeadError("Alternate mobile number must be text.", 400, "LEAD_INVALID", "alternatePhone");
  const alternatePhone = normalizeCustomerPhone(rawAlternatePhone);
  if (alternatePhone && !isValidIndianPhone(alternatePhone)) throw new LeadError("Enter a valid 10-digit alternate mobile number, or leave it blank", 400, "LEAD_INVALID", "alternatePhone");
  if (alternatePhone && alternatePhone === phone) throw new LeadError("Alternate mobile number must differ from the customer phone.", 400, "LEAD_INVALID", "alternatePhone");
  const address = cleanText(body.address, "Address", { required: true, max: 500 });
  const rawSource = body.source;
  if (rawSource !== undefined && rawSource !== null && typeof rawSource !== "string") throw new LeadError("Choose a valid lead source.", 400, "LEAD_INVALID", "source");
  const source = typeof rawSource === "string" && rawSource.trim() ? rawSource.trim() : null;
  if (source !== null && ![...LEAD_SOURCES, ...LEGACY_LEAD_SOURCES].includes(source)) throw new LeadError("Choose a valid lead source.", 400, "LEAD_INVALID", "source");
  const referredBy = cleanText(body.referredBy, "Referred by", { max: 100 });
  const rawReferrerPhone = body.referrerPhone === undefined || body.referrerPhone === null ? "" : body.referrerPhone;
  if (typeof rawReferrerPhone !== "string") throw new LeadError("Referrer phone must be text.", 400, "LEAD_INVALID", "referrerPhone");
  const referrerPhone = rawReferrerPhone.trim();
  if (referrerPhone && !isValidIndianPhone(referrerPhone)) throw new LeadError("Enter a valid 10-digit referrer mobile number, or leave it blank", 400, "LEAD_INVALID", "referrerPhone");
  const channelPartner = cleanText(body.channelPartner, "Channel partner", { max: 160 });
  const suryamitra = cleanText(body.suryamitra, "Suryamitra", { max: 160 });
  const sourceDetail = cleanText(body.sourceDetail, "Source details", { max: 40 });
  const sourceTeamMemberId = body.sourceTeamMemberId === undefined || body.sourceTeamMemberId === null || body.sourceTeamMemberId === "" ? null : Number(body.sourceTeamMemberId);
  if (sourceTeamMemberId !== null && (!Number.isSafeInteger(sourceTeamMemberId) || sourceTeamMemberId <= 0)) throw new LeadError("Choose a valid team member.", 400, "LEAD_INVALID", "sourceTeamMemberId");
  const hasReferral = Boolean(referredBy || referrerPhone);
  const hasChannelPeople = Boolean(channelPartner || suryamitra);
  const invalidSourceFields = (message) => { throw new LeadError(message, 400, "LEAD_INVALID", "source"); };
  if (source === null && (hasReferral || hasChannelPeople || sourceDetail || sourceTeamMemberId !== null)) invalidSourceFields("Clear the source-specific fields or choose a matching source.");
  if (source === "Referral") {
    if (!referredBy) throw new LeadError("Referral name is required.", 400, "LEAD_INVALID", "referredBy");
    if (!referrerPhone || !isValidIndianPhone(referrerPhone)) throw new LeadError("Enter a valid 10-digit referrer mobile number.", 400, "LEAD_INVALID", "referrerPhone");
    if (hasChannelPeople || sourceDetail || sourceTeamMemberId !== null) invalidSourceFields("Referral cannot include Channel Sales, Other, or Team Member details.");
  } else if (source === "Channel Sales") {
    if (hasReferral || sourceDetail || sourceTeamMemberId !== null) invalidSourceFields("Channel Sales cannot include Referral, Other, or Team Member details.");
  } else if (source === "Other") {
    if (!OTHER_SOURCE_DETAILS.includes(sourceDetail)) throw new LeadError("Choose source details for Other.", 400, "LEAD_INVALID", "sourceDetail");
    if (hasReferral || hasChannelPeople || sourceTeamMemberId !== null) invalidSourceFields("Other cannot include Referral, Channel Sales, or Team Member details.");
  } else if (source === "Team Member") {
    if (sourceTeamMemberId === null) throw new LeadError("Choose a team member.", 400, "LEAD_INVALID", "sourceTeamMemberId");
    if (hasReferral || hasChannelPeople || sourceDetail) invalidSourceFields("Team Member cannot include Referral, Channel Sales, or Other details.");
  } else if (source !== null && (hasReferral || hasChannelPeople || sourceDetail || sourceTeamMemberId !== null)) {
    invalidSourceFields("Legacy lead sources cannot include the new source-specific fields.");
  }
  const leadType = body.leadType;
  if (!LEAD_TYPES.includes(leadType)) throw new LeadError("Choose Residential or Commercial for lead type.", 400, "LEAD_INVALID", "leadType");
  if (body.nextFollowUp !== undefined && body.nextFollowUp !== null && body.nextFollowUp !== "") throw new LeadError("Use firstContact or the schedule endpoints instead of nextFollowUp.", 400, "LEGACY_SCHEDULING_DISABLED", "nextFollowUp");
  const firstContact = body.firstContact ?? null;
  if (firstContact !== null && (typeof firstContact !== "object" || Array.isArray(firstContact) || Object.keys(firstContact).some((key) => !["action", "date", "time", "note"].includes(key)))) throw new LeadError("First contact contains unsupported fields.");
  const initialRemark = cleanText(body.initialRemark, "Initial remark", { required: true, max: 1000 });
  const assignedToId = body.assignedToId === "" || body.assignedToId === undefined || body.assignedToId === null ? null : Number(body.assignedToId);
  if (assignedToId !== null && (!Number.isSafeInteger(assignedToId) || assignedToId <= 0)) throw new LeadError("Choose a valid Sales employee.");
  return { customerName, phone, alternatePhone, address, source, sourceDetail: sourceDetail || null, sourceTeamMemberId, referredBy, referrerPhone, channelPartner, suryamitra, leadType, firstContact, initialRemark, assignedToId };
};

const validateId = (value, label = "Lead id") => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new LeadError(`${label} is invalid.`, 400, "INVALID_ID");
  return id;
};

const validateRequestKey = (value) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,54}$/.test(value)) throw new LeadError("A valid Idempotency-Key header is required.", 400, "INVALID_REQUEST_KEY");
  return value;
};

const validateFollowUp = (value, leadDate) => {
  const nextFollowUp = value === "" || value === undefined ? null : value;
  if (nextFollowUp !== null && !isCalendarDate(nextFollowUp)) throw new LeadError("Enter a valid follow-up date.");
  if (nextFollowUp && nextFollowUp < leadDate) throw new LeadError("Follow-up date cannot be before the lead date.");
  return nextFollowUp;
};

const validateAssignmentId = (value, label = "Assignment id") => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new LeadError(`${label} is required.`, 409, "STALE_ASSIGNMENT");
  return id;
};

const ensureManager = (user) => {
  if (user?.role !== "manager") throw new LeadError("Manager access required.", 403, "FORBIDDEN");
};

const ensureEmployee = (user) => {
  if (!(["employee", "department_manager"].includes(user?.role))) throw new LeadError("Employee access required.", 403, "FORBIDDEN");
};

const ensureActiveAssignment = (lead, assignment, userId, expectedAssignmentId, assignmentType) => {
  if (!assignment || Number(assignment.id) !== Number(expectedAssignmentId) || Number(assignment.user_id) !== Number(userId) || assignment.assignment_type !== assignmentType || assignment.ended_at) {
    throw new LeadError("This assignment is no longer current. Refresh the lead before submitting.", 409, "STALE_ASSIGNMENT");
  }
};

const ensureCurrentSalesAssignment = (lead, assignment, userId, expectedAssignmentId) => {
  ensureActiveAssignment(lead, assignment, userId, expectedAssignmentId, "sales");
  if (lead.status !== "Follow-up") throw new LeadError(`Sales actions are only available while the lead is ${leadStatusLabel("Follow-up")}.`, 409, "INVALID_TRANSITION");
};

const ensureExecutionAssignment = (lead, assignment, userId, expectedAssignmentId) => {
  ensureActiveAssignment(lead, assignment, userId, expectedAssignmentId, "execution");
  if (lead.status !== "Working") throw new LeadError("Execution updates are only available while work is Working.", 409, "INVALID_TRANSITION");
};

const ensureTermsAccess = (lead, assignment, user) => {
  if (user?.role === "manager") return;
  ensureEmployee(user);
  if (!assignment || assignment.assignment_type !== "sales" || assignment.ended_at || Number(assignment.user_id) !== Number(user.id)) {
    throw new LeadError("Only managers and the currently assigned Sales employee can edit these details.", 403, "FORBIDDEN");
  }
};

const ensureCanAssignSales = (lead) => {
  const canAssign = ["Pending", "Follow-up"].includes(lead.status)
    || (lead.status === "On Hold" && !["Final", "Working"].includes(lead.held_from_status));
  if (!canAssign) {
    throw new LeadError("Sales employees can only be assigned while a lead is Pending, In Sales, or held from Sales.", 409, "INVALID_TRANSITION");
  }
};

const ensureCanStartExecution = (lead, assignment) => {
  const mayStartFromFinal = lead.status === "Final";
  const mayResumeHeldExecution = lead.status === "On Hold" && ["Final", "Working"].includes(lead.held_from_status);
  if ((!mayStartFromFinal && !mayResumeHeldExecution) || assignment) {
    throw new LeadError("Execution can start from Final or from a held execution phase.", 409, "INVALID_TRANSITION");
  }
};

const ensureCanComplete = (lead, assignment) => {
  if (lead.status !== "Working") throw new LeadError("Only a Working lead can be completed.", 409, "INVALID_TRANSITION");
};

const validateTermsBody = (body) => {
  const allowed = new Set(["channelPartner", "suryamitra"]);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !allowed.has(key))) throw new LeadError("Only channelPartner and suryamitra may be changed.");
  if (!Object.keys(body).length) throw new LeadError("No business-detail changes were provided.");
  return {
    channelPartner: Object.hasOwn(body, "channelPartner") ? cleanText(body.channelPartner, "Channel partner", { max: 160 }) : undefined,
    suryamitra: Object.hasOwn(body, "suryamitra") ? cleanText(body.suryamitra, "Suryamitra", { max: 160 }) : undefined,
  };
};

const assertLeadStatus = (value) => {
  if (!LEAD_STATUSES.includes(value)) throw new LeadError("Lead status is invalid.");
  return value;
};

module.exports = { normalizeCustomerPhone,
  LEAD_STATUSES, LEAD_SOURCES, LEGACY_LEAD_SOURCES, OTHER_SOURCE_DETAILS, LEAD_TYPES, LEAD_VIEWS, LeadError,
  todayInKolkata, isCalendarDate, cleanText, isValidIndianPhone,
  validateCreateLead, validateId, validateRequestKey, validateFollowUp,
  validateAssignmentId, ensureManager, ensureEmployee, ensureActiveAssignment,
  ensureCurrentSalesAssignment, ensureExecutionAssignment, ensureTermsAccess,
  ensureCanAssignSales, ensureCanStartExecution,
  ensureCanComplete, validateTermsBody,
  assertLeadStatus,
};
