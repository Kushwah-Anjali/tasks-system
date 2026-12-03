const assert = require("node:assert/strict");
const test = require("node:test");
const policy = require("../src/services/leadPolicy");

const lead = (overrides = {}) => ({ status: "Follow-up", assigned_to_user_id: 42, final_confirmed_at: null, needs_creator_review: 0, review_kind: null, ...overrides });
const salesAssignment = (overrides = {}) => ({ id: 7, user_id: 42, assignment_type: "sales", ended_at: null, ...overrides });

test("lead date validation remains available for historical lead updates", () => {
  assert.equal(policy.isCalendarDate("2026-02-29"), false);
  assert.equal(policy.isCalendarDate("2024-02-29"), true);
  const input = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", initialRemark: "Call" };
  assert.equal(policy.validateCreateLead(input).leadType, "Residential");
  assert.equal(policy.validateCreateLead({ ...input, leadDate: "2999-01-01" }).leadType, "Residential", "legacy client dates are ignored for new leads");
});

test("create validation requires complete Indian mobile numbers and accepts optional referrer phone", () => {
  const create = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Call" };
  assert.equal(policy.validateCreateLead(create).leadType, "Residential");
  assert.throws(() => policy.validateCreateLead({ ...create, leadType: "" }), { field: "leadType" });
  assert.throws(() => policy.validateCreateLead({ ...create, leadType: "Industrial" }), { field: "leadType" });
  assert.deepEqual(policy.validateCreateLead({ ...create, referrerPhone: "" }).referrerPhone, "");
  assert.throws(() => policy.validateCreateLead({ ...create, phone: "" }), { field: "phone", message: "Customer phone is required." });
  assert.equal(policy.validateCreateLead({ ...create, alternatePhone: "" }).alternatePhone, "");
  assert.equal(policy.validateCreateLead({ ...create, alternatePhone: "6123456789" }).alternatePhone, "6123456789");
  assert.throws(() => policy.validateCreateLead({ ...create, alternatePhone: "9876543210" }), { field: "alternatePhone", message: "Alternate mobile number must differ from the customer phone." });
  for (const alternatePhone of ["987654321", "98765432101", "1234567890", "abcdefghij"]) {
    assert.throws(() => policy.validateCreateLead({ ...create, alternatePhone }), { field: "alternatePhone", message: "Enter a valid 10-digit alternate mobile number, or leave it blank" });
  }
  for (const phone of ["987654321", "98765432101", "1234567890", "abcdefghij"]) {
    assert.throws(() => policy.validateCreateLead({ ...create, phone }), { field: "phone", message: "Enter a valid 10-digit customer mobile number" });
  }
  assert.equal(policy.validateCreateLead({ ...create, referrerPhone: " \t " }).referrerPhone, "");
  for (const referrerPhone of ["987654321", "98765432101", "1234567890", "letters", "98765-4321"]) {
    assert.throws(() => policy.validateCreateLead({ ...create, referrerPhone }), { field: "referrerPhone", message: "Enter a valid 10-digit referrer mobile number, or leave it blank" });
  }
  assert.throws(() => policy.validateCreateLead({ ...create, category: "Residential" }), /unsupported fields/i);
});

test("required create text is trimmed, legacy dates are ignored, and unsupported options are rejected", () => {
  const create = { customerName: " A ", phone: "9876543210", address: " Somewhere ", leadType: "Commercial", leadDate: "2026-11-23", initialRemark: " Call " };
  const cleaned = policy.validateCreateLead(create);
  assert.equal(cleaned.customerName, "A"); assert.equal(cleaned.address, "Somewhere"); assert.equal(cleaned.initialRemark, "Call");
  for (const field of ["customerName", "address", "initialRemark"]) {
    assert.throws(() => policy.validateCreateLead({ ...create, [field]: "  \t " }), /is required/);
  }
  assert.equal(policy.validateCreateLead({ ...create, leadDate: "" }).leadType, "Commercial");
  assert.equal(policy.validateCreateLead({ ...create, leadDate: "2026-02-30" }).leadType, "Commercial");
  assert.throws(() => policy.validateCreateLead({ ...create, source: "A made up source" }), /valid lead source/);
  assert.throws(() => policy.validateCreateLead({ ...create, referredBy: "x".repeat(101) }), /100 characters/);
  assert.throws(() => policy.validateCreateLead({ ...create, channelPartner: "x".repeat(161) }), /160 characters/);
  assert.throws(() => policy.validateCreateLead({ ...create, nextFollowUp: "2026-02-30" }), { code: "LEGACY_SCHEDULING_DISABLED" });
  assert.throws(() => policy.validateCreateLead({ ...create, nextFollowUp: "2026-11-22" }), { code: "LEGACY_SCHEDULING_DISABLED" });
});

test("Lead Source is optional, normalized, and rejects orphan source fields", () => {
  const create = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Call" };
  for (const source of [undefined, null, "", "   "]) assert.equal(policy.validateCreateLead({ ...create, ...(source === undefined ? {} : { source }) }).source, null);
  assert.throws(() => policy.validateCreateLead({ ...create, source: "  ", channelPartner: "Stale CP" }), { field: "source" });
  assert.throws(() => policy.validateCreateLead({ ...create, source: null, sourceDetail: "Phone" }), { field: "source" });
  assert.equal(policy.validateCreateLead({ ...create, source: "Channel Sales ", channelPartner: "x" }).channelPartner, "x");
});

test("Referral requires a name and valid referral mobile number", () => {
  const create = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Call", source: "Referral" };
  assert.throws(() => policy.validateCreateLead(create), { field: "referredBy", message: "Referral name is required." });
  assert.throws(() => policy.validateCreateLead({ ...create, referredBy: "Riya" }), { field: "referrerPhone", message: "Enter a valid 10-digit referrer mobile number." });
  assert.throws(() => policy.validateCreateLead({ ...create, referredBy: "Riya", referrerPhone: "1234567890" }), { field: "referrerPhone" });
  const valid = policy.validateCreateLead({ ...create, referredBy: " Riya ", referrerPhone: "9876543211" });
  assert.equal(valid.referredBy, "Riya"); assert.equal(valid.referrerPhone, "9876543211");
  assert.throws(() => policy.validateCreateLead({ ...create, referredBy: "Riya", referrerPhone: "9876543211", suryamitra: "stale" }), { field: "source" });
});

test("Channel Sales allows CP and SM independently and trims names", () => {
  const create = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Call", source: "Channel Sales" };
  for (const fields of [{}, { channelPartner: "CP" }, { suryamitra: "SM" }, { channelPartner: " CP ", suryamitra: " SM " }]) {
    const result = policy.validateCreateLead({ ...create, ...fields });
    assert.equal(result.channelPartner, fields.channelPartner?.trim() || "");
    assert.equal(result.suryamitra, fields.suryamitra?.trim() || "");
  }
  assert.throws(() => policy.validateCreateLead({ ...create, referredBy: "Riya" }), { field: "source" });
  assert.throws(() => policy.validateCreateLead({ ...create, channelPartner: "x".repeat(161) }), /160 characters/);
});

test("Team Member and Other sources require their own selections and reject conflicts", () => {
  const create = { customerName: "A", phone: "9876543210", address: "Somewhere", leadType: "Residential", leadDate: policy.todayInKolkata(), initialRemark: "Call" };
  assert.throws(() => policy.validateCreateLead({ ...create, source: "Team Member" }), { field: "sourceTeamMemberId" });
  assert.throws(() => policy.validateCreateLead({ ...create, source: "Team Member", sourceTeamMemberId: "abc" }), { field: "sourceTeamMemberId" });
  assert.equal(policy.validateCreateLead({ ...create, source: "Team Member", sourceTeamMemberId: "9" }).sourceTeamMemberId, 9);
  assert.throws(() => policy.validateCreateLead({ ...create, source: "Other" }), { field: "sourceDetail" });
  for (const sourceDetail of policy.OTHER_SOURCE_DETAILS) assert.equal(policy.validateCreateLead({ ...create, source: "Other", sourceDetail }).sourceDetail, sourceDetail);
  assert.throws(() => policy.validateCreateLead({ ...create, source: "Other", sourceDetail: "Email" }), { field: "sourceDetail" });
  assert.throws(() => policy.validateCreateLead({ ...create, source: "Other", sourceDetail: "Phone", channelPartner: "stale" }), { field: "source" });
});

test("locked customer fields and actor IDs are rejected by the CP/SM allowlist", () => {
  assert.deepEqual(policy.validateTermsBody({ channelPartner: " Partner ", suryamitra: " Suryamitra " }), { channelPartner: "Partner", suryamitra: "Suryamitra" });
  assert.throws(() => policy.validateTermsBody({ customerName: "Changed" }), /Only channelPartner and suryamitra/);
  assert.throws(() => policy.validateTermsBody({ channelPartner: "Partner", actorId: 42 }), /Only channelPartner and suryamitra/);
  assert.throws(() => policy.validateTermsBody({ channelPartner: "x".repeat(161) }), /160 characters/);
});

test("employee role and current assignment checks reject another employee and stale assignments", () => {
  assert.throws(() => policy.ensureCurrentSalesAssignment(lead(), salesAssignment(), 99, 7), { code: "STALE_ASSIGNMENT" });
  assert.throws(() => policy.ensureCurrentSalesAssignment(lead(), salesAssignment(), 42, 6), { code: "STALE_ASSIGNMENT" });
  assert.throws(() => policy.ensureCurrentSalesAssignment(lead(), salesAssignment({ ended_at: new Date() }), 42, 7), { code: "STALE_ASSIGNMENT" });
  assert.throws(() => policy.ensureEmployee({ id: 1, role: "manager" }), { code: "FORBIDDEN" });
});

test("manager Final is the finalization decision and execution starts without a second approval", () => {
  assert.doesNotThrow(() => policy.ensureCanStartExecution(lead({ status: "Final", final_confirmed_at: null }), null));
  assert.throws(() => policy.ensureCanStartExecution(lead({ status: "Final", final_confirmed_at: new Date() }), salesAssignment()), { code: "INVALID_TRANSITION" });
  assert.doesNotThrow(() => policy.ensureCanStartExecution(lead({ status: "On Hold", held_from_status: "Final" }), null));
  assert.doesNotThrow(() => policy.ensureCanStartExecution(lead({ status: "On Hold", held_from_status: "Working" }), null));
  assert.throws(() => policy.ensureCanStartExecution(lead({ status: "On Hold", held_from_status: "Follow-up" }), null), { code: "INVALID_TRANSITION" });
});

test("only managers may complete a Working lead", () => {
  const executionLead = lead({ status: "Working", assigned_to_user_id: 50 });
  const assignment = { id: 11, user_id: 50, assignment_type: "execution", ended_at: null };
  assert.throws(() => policy.ensureManager({ id: 50, role: "employee" }), { code: "FORBIDDEN" });
  assert.doesNotThrow(() => policy.ensureCanComplete(executionLead));
});

test("Sales assignment cannot turn held Final or execution work into fresh follow-up", () => {
  assert.throws(() => policy.ensureCanAssignSales(lead({ status: "On Hold", held_from_status: "Final" }), null), { code: "INVALID_TRANSITION" });
  assert.throws(() => policy.ensureCanAssignSales(lead({ status: "On Hold", held_from_status: "Working" }), null), { code: "INVALID_TRANSITION" });
  assert.doesNotThrow(() => policy.ensureCanAssignSales(lead({ status: "On Hold", held_from_status: "Follow-up" }), null));
  assert.throws(() => policy.ensureCanComplete(lead({ status: "Completed" }), null), { code: "INVALID_TRANSITION" });
});
