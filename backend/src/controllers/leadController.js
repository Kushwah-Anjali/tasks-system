const leadService = require("../services/leadService");
const policy = require("../services/leadPolicy");

const CUSTOMER_MOBILE_GUARD_MESSAGE = "Lead creation is temporarily unavailable because database setup is incomplete. Please contact your administrator.";

const sendError = (res, error) => {
  if (error?.sqlState === "45000" && /^CUSTOMER_MOBILE_DUPLICATE:(phone|alternatePhone)$/.test(error.sqlMessage || "")) {
    error = new policy.LeadError("A lead with this mobile number already exists.", 409, "CUSTOMER_MOBILE_DUPLICATE", error.sqlMessage.split(":")[1]);
  }
  const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  const mobileGuardIncomplete = status === 503 && ["CUSTOMER_MOBILE_GUARD_REQUIRED", "CUSTOMER_MOBILE_MUTEX_REQUIRED"].includes(error?.code);
  if (status >= 500) {
    const rawColumn = String(error?.sqlMessage || error?.message || "").match(/(?:column|field)\s+['`"]([A-Za-z0-9_]+)['`"]\s+(?:cannot be null|doesn't have a default value|does not have a default value)/i)?.[1];
    const column = rawColumn && /^[A-Za-z0-9_]{1,64}$/.test(rawColumn) ? rawColumn : null;
    console.error("Lead request failed:", `code=${error?.code || "INTERNAL_ERROR"}`, ...(column ? [`column=${column}`] : []));
  }
  return res.status(status).json({
    message: mobileGuardIncomplete ? CUSTOMER_MOBILE_GUARD_MESSAGE : status >= 500 ? "Unable to process the lead request." : error.message,
    // Database/client error codes stay in server logs; do not expose MySQL
    // diagnostics to browsers.
    code: status >= 500 ? "INTERNAL_ERROR" : error?.code,
    ...(status < 500 && error?.field ? { field: error.field } : {}),
    ...(status < 500 && error?.matches ? { matches: error.matches } : {}),
  });
};

const wrap = (handler, successStatus = 200) => async (req, res) => {
  try {
    const result = await handler(req);
    return res.status(successStatus).json(result === undefined ? { message: "Lead updated." } : result);
  } catch (error) { return sendError(res, error); }
};

const requestKey = (req) => policy.validateRequestKey(req.get("Idempotency-Key"));
const list = wrap((req) => leadService.listLeads(req.query, req.user.id));
const mine = wrap((req) => leadService.listMyLeads(req.user, req.query));
const mineHistory = wrap((req) => leadService.listMyAssignmentHistory(req.user, req.query));
const mineCreated = wrap((req) => leadService.listMyCreatedLeads(req.user, req.query));
const mineHistoryDetail = wrap((req) => leadService.getMyAssignmentHistory(req.params.id, req.params.assignmentId, req.user));
const details = wrap((req) => leadService.getLead(req.params.id, req.user, req.query.assignmentId ?? null));
const salesAssignees = wrap(() => leadService.getSalesAssignees().then((employees) => ({ employees })));
const assignees = wrap(() => leadService.getLeadAssignees().then((employees) => ({ employees })));
const sourceMembers = wrap(() => leadService.getLeadSourceMembers().then((members) => ({ members })));
const executionAssignees = wrap(() => leadService.getExecutionAssignees().then((employees) => ({ employees })));
const create = wrap((req) => leadService.createLead(req.body, req.user, requestKey(req)), 201);
const businessDetails = wrap((req) => leadService.updateBusinessDetails(req.params.id, req.body, req.user, requestKey(req)));
const salesAssignment = wrap((req) => leadService.assignSalesLead(req.params.id, req.body, req.user, requestKey(req)));
const intakeReview = wrap((req) => leadService.markIntakeReviewed(req.params.id, req.user, requestKey(req)));
const execution = wrap((req) => leadService.assignExecution(req.params.id, req.body, req.user, requestKey(req)));
const assignmentReview = wrap((req) => leadService.reviewExecutionAssignment(req.params.id, req.params.assignmentId, req.body, req.user, requestKey(req)));
const complete = wrap((req) => leadService.completeLead(req.params.id, req.body, req.user, requestKey(req)));
const remove = wrap((req) => leadService.deleteLead(req.params.id, req.user).then(() => ({ message: "Lead permanently deleted." })));
const employeeSubmission = wrap((req) => leadService.submitEmployeeUpdate(req.params.id, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req)));
const employeeProgressRemark = wrap((req) => leadService.saveEmployeeProgressRemark(req.params.id, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req)));
const scheduleMethod = wrap((req) => leadService.selectScheduleMethod(req.params.id, req.params.scheduleId, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req)));
const employeeUpdateReview = wrap((req) => leadService.reviewEmployeeUpdate(req.params.id, req.get("X-Lead-Assignment-Id"), req.body, req.user, requestKey(req)));
const managerStatus = wrap((req) => leadService.setManagerLeadStatus(req.params.id, req.body, req.user, requestKey(req)));
const returnFinalToSales = wrap((req) => leadService.returnFinalToSales(req.params.id, req.body, req.user, requestKey(req)));
const scheduleList = wrap((req) => leadService.listSalesSchedules(req.query, req.user));
const leadSchedules = wrap((req) => leadService.getLeadSchedules(req.params.id, req.user, req.query.assignmentId ?? req.get("X-Lead-Assignment-Id")));
const scheduleCreate = wrap((req) => leadService.scheduleLeadFollowup(req.params.id, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req)));
const scheduleChange = wrap((req) => leadService.scheduleLeadFollowup(req.params.id, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req), req.params.scheduleId));
const scheduleComplete = wrap((req) => leadService.completeSalesFollowup(req.params.id, req.params.scheduleId, req.body, req.user, req.get("X-Lead-Assignment-Id"), requestKey(req)));
const scheduleCancel = wrap((req) => leadService.cancelSalesFollowup(req.params.id, req.params.scheduleId, req.body, req.user, requestKey(req)));
const scheduleAcknowledge = wrap((req) => leadService.acknowledgeSalesFollowupEvent(req.params.id, req.params.eventId, req.user, requestKey(req)));

module.exports = {
  list, mine, mineHistory, mineCreated, mineHistoryDetail, details, assignees, salesAssignees, sourceMembers, executionAssignees,
  create, businessDetails, salesAssignment, intakeReview, execution, assignmentReview, complete, remove, employeeSubmission, employeeProgressRemark, scheduleMethod, employeeUpdateReview, managerStatus, returnFinalToSales,
  scheduleList, leadSchedules, scheduleCreate, scheduleChange, scheduleComplete, scheduleCancel, scheduleAcknowledge,
};
