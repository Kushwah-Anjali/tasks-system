// Read-only: no phone numbers, names, credentials, or contact details printed.
require("dotenv").config({ quiet: true });
const { normalizeCustomerPhone } = require("../src/services/leadPolicy");
async function main() {
 const pool = require("../src/config/db").promise();
 try {
 const [schema] = await pool.query("SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads'");
 const [columns] = await pool.query("SELECT COLUMN_NAME AS name, DATA_TYPE AS type, CHARACTER_MAXIMUM_LENGTH AS maxLength FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME IN ('customer_phone', 'customer_alternate_phone')");
 console.log(JSON.stringify({leadStorage:schema,customerColumns:columns}));
 const [rows] = await pool.query({sql:"SELECT id, customer_phone, customer_alternate_phone FROM leads", timeout:10000});
 const numbers = new Map();
 for(const row of rows) for(const raw of [row.customer_phone,row.customer_alternate_phone]) { const phone=normalizeCustomerPhone(raw || ""); if(!phone) continue; if(!numbers.has(phone)) numbers.set(phone,new Set()); numbers.get(phone).add(Number(row.id)); }
 const groups=[...numbers.values()].filter(ids=>ids.size>1).map(ids=>[...ids].sort((a,b)=>a-b));
 console.log(JSON.stringify({leadCount: rows.length, duplicateGroups:groups.length, conflictingLeadIds:groups}));
 } catch(error) { console.error("Mobile audit unavailable; code=" + (/^[A-Z0-9_]+$/.test(error.code || "") ? error.code : "AUDIT_FAILED")); process.exitCode=1; } finally { await pool.end(); }
}
main();
