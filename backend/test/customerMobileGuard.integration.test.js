const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

test("local customer mobile guard: API, cross-field duplicates, edits, concurrency and cleanup", {
  skip: process.env.CUSTOMER_MOBILE_DB_TEST !== "1",
}, async () => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(String(process.env.DB_HOST).toLowerCase()));
  assert.ok(process.env.DB_NAME === "employee_management" || /^mobile_guard_test_[0-9]+$/.test(process.env.DB_NAME));
  const pool = require("../src/config/db").promise();
  const marker = `MOBILE-GUARD-TEST-${crypto.randomUUID()}`;
  const token = crypto.randomBytes(32).toString("hex");
  const sessionHash = crypto.createHash("sha256").update(token).digest("hex");
  let server, manager;
  const reports = [];
  const originals = new Map();
  const tables = ["leads", "lead_assignments", "lead_assignment_events", "lead_activities", "lead_sales_followups", "lead_sales_followup_events", "notifications", "sessions"];
  const digest = row => crypto.createHash("sha256").update(JSON.stringify(row)).digest("hex");
  try {
    const [[identity]] = await pool.query("SELECT DATABASE() db, @@hostname serverHost");
    assert.equal(identity.db, process.env.DB_NAME);
    assert.equal(identity.serverHost.toLowerCase(), require("node:os").hostname().toLowerCase());
    const [[guard]] = await pool.query("SELECT COUNT(*) count FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME IN ('leads_mobile_insert','leads_mobile_update','leads_mobile_register','leads_mobile_delete')");
    assert.equal(Number(guard.count), process.env.MOBILE_GUARD_NO_LEGACY === "1" ? 0 : 4);
    if (process.env.MOBILE_GUARD_NO_LEGACY === "1") {
      const [[routine]] = await pool.query("SELECT COUNT(*) n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE() AND ROUTINE_NAME='customer_mobile_key'");
      assert.equal(Number(routine.n), 0);
    }
    for (const table of tables) {
      const [rows] = await pool.query(`SELECT * FROM ${table}`);
      originals.set(table, new Map(rows.map(row => [String(row.id), digest(row)])));
    }
    [[manager]] = await pool.query("SELECT id FROM users WHERE role='manager' AND status='approved' AND is_active=1 ORDER BY id LIMIT 1");
    assert.ok(manager, "an active local manager is required");
    await pool.query("INSERT INTO sessions(user_id,session_token,expires_at) VALUES(?,?,DATE_ADD(NOW(), INTERVAL 15 MINUTE))", [manager.id, sessionHash]);
    server = require("../src/app").listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    const url = `http://127.0.0.1:${server.address().port}/api/leads`;
    const used = new Set();
    async function fresh() {
      for (;;) {
        const phone = "9" + String(crypto.randomInt(0, 1000000000)).padStart(9, "0");
        if (used.has(phone)) continue;
        const [rows] = await pool.query("SELECT lead_id FROM lead_customer_mobiles WHERE mobile=?", [phone]);
        if (!rows.length) { used.add(phone); return phone; }
      }
    }
    async function create(phone, alternatePhone = "", extra = {}) {
      const response = await fetch(url, { method: "POST", headers: {
        Cookie: `session=${token}`, Origin: "http://localhost:5173", "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(),
      }, body: JSON.stringify({ customerName: marker, phone, alternatePhone, address: "Isolated local mobile guard test", leadType: "Residential", initialRemark: marker, ...extra }) });
      return { status: response.status, body: await response.json() };
    }
    async function rejected(phone, alternate, field, extra = {}) {
      const result = await create(phone, alternate, extra);
      assert.equal(result.status, 409, JSON.stringify(result));
      assert.equal(result.body.code, "CUSTOMER_MOBILE_DUPLICATE");
      assert.equal(result.body.field, field);
      assert.equal(result.body.id, undefined, "duplicate responses must not leak lead details");
    }
    const primary = await fresh(), alternate = await fresh();
    const base = await create(primary, alternate);
    assert.equal(base.status, 201, JSON.stringify(base));
    for (const status of ["Pending", "Completed", "Cancelled"]) {
      await pool.query("UPDATE leads SET status=? WHERE id=? AND initial_remark=?", [status, base.body.id, marker]);
      await rejected(primary, "", "phone");
      await rejected(alternate, "", "phone");
      await rejected(await fresh(), primary, "alternatePhone");
      await rejected(await fresh(), alternate, "alternatePhone");
      reports.push(`${status}: all four combinations rejected with 409`);
    }
    for (const phone of [`+91 ${primary.slice(0, 5)}-${primary.slice(5)}`, `0091${primary}`, `91${primary}`]) await rejected(phone, "", "phone");
    await rejected(await fresh(), `+91 ${alternate}`, "alternatePhone");
    const emptyOne = await create(await fresh()), emptyTwo = await create(await fresh());
    assert.equal(emptyOne.status, 201); assert.equal(emptyTwo.status, 201);
    const selfPhone = await fresh();
    assert.equal((await create(selfPhone, selfPhone)).status, 400);
    reports.push("equivalent formats match; blank alternates allowed; identical primary/alternate rejected");
    // Exercise the database guard independently of the API create path.
    if (Number(guard.count)) await assert.rejects(pool.query("UPDATE leads SET customer_phone=? WHERE id=? AND initial_remark=?", [alternate, emptyOne.body.id, marker]), { sqlState: "45000" });
    if (Number(guard.count)) await assert.rejects(pool.query("UPDATE leads SET customer_alternate_phone=? WHERE id=? AND initial_remark=?", [primary, emptyOne.body.id, marker]), { sqlState: "45000" });
    await pool.query("UPDATE leads SET latest_remark=? WHERE id=? AND initial_remark=?", [marker + " unrelated update", emptyOne.body.id, marker]);
    const [[unchanged]] = await pool.query("SELECT customer_phone FROM leads WHERE id=?", [emptyOne.body.id]);
    assert.equal(unchanged.customer_phone, emptyOne.body.phone);
    reports.push(Number(guard.count) ? "legacy triggers reject direct phone edits; unrelated updates succeed" : "unrelated updates succeed; direct SQL phone edits are outside application protection");
    for (let round = 0; round < 4; round++) {
      const shared = await fresh();
      const results = await Promise.all([create(shared), create(await fresh(), shared)]);
      assert.deepEqual(results.map(r => r.status).sort(), [201, 409], JSON.stringify(results));
    }
    reports.push("four concurrent cross-field races: exactly one creation and one 409 each");
    const editing = await pool.getConnection();
    const editNumber = await fresh();
    try {
      await editing.beginTransaction();
      await editing.query('SELECT id FROM lead_mobile_mutex WHERE id=1 FOR UPDATE');
      await editing.query('UPDATE leads SET customer_phone=? WHERE id=?', ['+91 ' + editNumber.slice(0,5) + '-' + editNumber.slice(5), emptyOne.body.id]);
      const racingCreate = create(editNumber);
      await new Promise(resolve => setTimeout(resolve, 100));
      await editing.commit();
      const conflict = await racingCreate;
      assert.equal(conflict.status, 409, JSON.stringify(conflict));
      assert.equal(conflict.body.code, 'CUSTOMER_MOBILE_DUPLICATE');
    } finally { await editing.rollback(); editing.release(); }
    reports.push('separate-connection cooperating phone edit/create conflict rejected; formatted stored number matches');

    const [[sales]] = await pool.query("SELECT u.id FROM users u JOIN employees e ON e.user_id=u.id JOIN departments d ON d.id=e.department_id WHERE u.role='employee' AND u.status='approved' AND u.is_active=1 AND LOWER(TRIM(d.name))='sales' LIMIT 1");
    assert.ok(sales);
    await rejected(primary, "", "phone", { assignedToId: Number(sales.id), firstContact: { date: "2099-01-01", time: "", note: marker } });
    const [partial] = await pool.query("SELECT a.id FROM lead_assignments a JOIN leads l ON l.id=a.lead_id WHERE l.initial_remark=?", [marker]);
    assert.equal(partial.length, 0);
    reports.push("rejected assigned/scheduled create leaves no partial workflow records");
    const scheduled = await create(await fresh(), await fresh(), { assignedToId: Number(sales.id), firstContact: { date: "2099-01-01", time: "10:30", note: marker } });
    assert.equal(scheduled.status, 201, JSON.stringify(scheduled));
    const [[workflow]] = await pool.query("SELECT (SELECT COUNT(*) FROM lead_assignments WHERE lead_id=?) assignments, (SELECT COUNT(*) FROM lead_sales_followups WHERE lead_id=?) schedules", [scheduled.body.id, scheduled.body.id]);
    assert.equal(Number(workflow.assignments), 1); assert.equal(Number(workflow.schedules), 1);
    reports.push("fresh assigned and scheduled creation succeeds atomically");
    if (process.env.MOBILE_GUARD_NO_LEGACY === "1") {
      const countState = async () => {
        const counts = [];
        for (const table of tables) { const [[row]] = await pool.query(`SELECT COUNT(*) n FROM ${table}`); counts.push(Number(row.n)); }
        return counts;
      };
      const before = await countState();
      await pool.query("CREATE TRIGGER isolated_schedule_failure BEFORE INSERT ON lead_sales_followups FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ISOLATED_TEST_FAILURE'");
      try {
        const failed = await create(await fresh(), '', { assignedToId: Number(sales.id), firstContact: { date: "2099-01-01", time: "10:30", note: marker } });
        assert.equal(failed.status, 500);
        assert.notEqual(failed.body.code, 'CUSTOMER_MOBILE_DUPLICATE');
        assert.deepEqual(await countState(), before, 'lead, assignment, activity, schedule and notices roll back');
      } finally { await pool.query('DROP TRIGGER isolated_schedule_failure'); }
      reports.push('injected schedule failure rolls back all related records');
      const sessions = await Promise.all(Array.from({length:10}, () => pool.getConnection()));
      for (const session of sessions) await session.query('SET SESSION innodb_lock_wait_timeout=1');
      for (const session of sessions) session.release();
      const blocker = await pool.getConnection();
      try {
        await blocker.beginTransaction();
        await blocker.query('SELECT id FROM lead_mobile_mutex WHERE id=1 FOR UPDATE');
        const busy = await create(await fresh());
        assert.equal(busy.status, 503, JSON.stringify(busy));
        assert.equal(busy.body.code, 'LEAD_TRANSACTION_BUSY');
      } finally { await blocker.rollback(); blocker.release(); }
      const prior = await countState();
      await pool.query('DELETE FROM lead_mobile_mutex WHERE id=1');
      try {
        const unavailable = await create(await fresh());
        assert.equal(unavailable.status, 503);
        assert.equal(unavailable.body.code, 'CUSTOMER_MOBILE_MUTEX_REQUIRED');
        assert.deepEqual(await countState(), prior);
      } finally { await pool.query('INSERT INTO lead_mobile_mutex(id) VALUES(1)'); }
      reports.push('real mutex timeout and missing-row errors fail closed without partial writes');

    }


  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    // Exact ownership marker + creator; never delete by phone or existing account ID alone.
    if (manager) {
      const [rows] = await pool.query("SELECT id FROM leads WHERE initial_remark=? AND customer_name=? AND created_by_user_id=?", [marker, marker, manager.id]);
      for (const { id } of rows) {
        for (const table of ["lead_sales_followup_events", "lead_sales_followups", "lead_assignment_events", "lead_activities", "lead_assignments"]) await pool.query(`DELETE FROM ${table} WHERE lead_id=?`, [id]);
        await pool.query("DELETE FROM notifications WHERE reference_id=? AND type LIKE 'lead_%'", [id]);
        await pool.query("DELETE FROM leads WHERE id=? AND initial_remark=? AND customer_name=? AND created_by_user_id=?", [id, marker, marker, manager.id]);
      }
      await pool.query("DELETE FROM sessions WHERE session_token=? AND user_id=?", [sessionHash, manager.id]);
      for (const table of tables) {
        const [remaining] = await pool.query(`SELECT * FROM ${table}`);
        const before = originals.get(table);
        assert.equal(remaining.length, before.size, `${table}: test records cleaned up`);
        for (const row of remaining) assert.equal(digest(row), before.get(String(row.id)), `${table}: existing row ${row.id} preserved`);
      }
      const [orphanRegistry] = await pool.query("SELECT r.lead_id FROM lead_customer_mobiles r LEFT JOIN leads l ON l.id=r.lead_id WHERE l.id IS NULL");
      assert.equal(orphanRegistry.length, 0);
      console.log(JSON.stringify({ checks: reports, cleanup: "all test records removed; existing row fingerprints unchanged" }));
    }
    await pool.end();
  }
});
