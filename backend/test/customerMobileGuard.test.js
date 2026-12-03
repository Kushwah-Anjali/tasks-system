const test = require("node:test");
const assert = require("node:assert/strict");
const policy = require("../src/services/leadPolicy");
test("customer mobiles normalize supported equivalent formats and reject self duplicates", () => {
 const base={customerName:"A",phone:"9876543210",address:"Address",leadType:"Residential",initialRemark:"Hello"};
 for(const phone of ["9876543210", "+91 98765-43210", "00919876543210", "919876543210", "(98765) 43210"]) {
  assert.equal(policy.validateCreateLead({...base,phone}).phone,"9876543210");
  assert.throws(()=>policy.validateCreateLead({...base,alternatePhone:phone}),{field:"alternatePhone"});
 }
 assert.equal(policy.validateCreateLead({...base,alternatePhone:" "}).alternatePhone,"");
 assert.throws(()=>policy.validateCreateLead({...base,phone:9876543210}),{field:"phone"});
});
