const assert = require("node:assert/strict");
const test = require("node:test");
const leadService = require("../src/services/leadService");
const leadController = require("../src/controllers/leadController");

test("incomplete customer mobile guard returns actionable message without losing the error code", async () => {
  const previousCreateLead = leadService.createLead;
  const previousConsoleError = console.error;
  leadService.createLead = async () => {
    throw Object.assign(new Error("internal setup detail"), {
      statusCode: 503,
      code: "CUSTOMER_MOBILE_GUARD_REQUIRED",
    });
  };
  console.error = () => {};
  const response = {
    statusCode: null,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this; },
    json(body) { this.body = body; return this; },
  };

  try {
    await leadController.create({
      body: {},
      user: {},
      get: () => "123e4567-e89b-42d3-a456-426614174000",
    }, response);
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, {
      message: "Lead creation is temporarily unavailable because database setup is incomplete. Please contact your administrator.",
      code: "CUSTOMER_MOBILE_GUARD_REQUIRED",
    });
  } finally {
    leadService.createLead = previousCreateLead;
    console.error = previousConsoleError;
  }
});
