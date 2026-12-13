const assert = require("node:assert/strict");
const test = require("node:test");

const managerMiddleware = require("../src/middleware/managerMiddleware");
const taskUserMiddleware = require("../src/middleware/taskUserMiddleware");
const attendanceViewerMiddleware = require("../src/middleware/attendanceViewerMiddleware");
const salesScheduleAccessMiddleware = require("../src/middleware/salesScheduleAccessMiddleware");
const database = require("../src/config/db");
const leadPolicy = require("../src/services/leadPolicy");
const leadRoutes = require("../src/routes/leadRoutes");
const taskRoutes = require("../src/routes/taskRoutes");
const taskService = require("../src/services/taskService");

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test("Department Managers pass personal task middleware but never main-manager middleware", () => {
  const req = { user: { id: 7, role: "department_manager" } };
  const res = response();
  let taskNext = false;
  taskUserMiddleware(req, res, () => { taskNext = true; });
  assert.equal(taskNext, true);
  let managerNext = false;
  managerMiddleware(req, res, () => { managerNext = true; });
  assert.equal(managerNext, false);
  assert.equal(res.statusCode, 403);
});

test("Department Manager attendance access still depends on the stored attendance flag", () => {
  let next = false;
  const denied = response();
  attendanceViewerMiddleware({ user: { role: "department_manager", can_manage_attendance: false } }, denied, () => { next = true; });
  assert.equal(denied.statusCode, 403);
  assert.equal(next, false);
  const allowed = response();
  attendanceViewerMiddleware({ user: { role: "department_manager", can_manage_attendance: true } }, allowed, () => { next = true; });
  assert.equal(next, true);
  const mainManager = response();
  attendanceViewerMiddleware({ user: { role: "manager", can_manage_attendance: false } }, mainManager, () => { next = true; });
  assert.equal(next, true);
});

test("Department Manager Sales scheduling remains gated by Sales department membership", async () => {
  const originalPromise = database.promise;
  let returnedRows = [];
  let queriedSql = "";
  database.promise = () => ({ query: async (sql) => { queriedSql = sql; return [returnedRows]; } });
  try {
    const denied = response();
    await salesScheduleAccessMiddleware({ user: { id: 7, role: "department_manager" } }, denied, () => assert.fail("non-Sales Department Manager must be denied"));
    assert.equal(denied.statusCode, 403);
    returnedRows = [{ id: 7 }];
    let allowed = false;
    await salesScheduleAccessMiddleware({ user: { id: 7, role: "department_manager" } }, response(), () => { allowed = true; });
    assert.equal(allowed, true);
    assert.match(queriedSql, /LOWER\(TRIM\(d\.name\)\) = 'sales'/);
    assert.match(queriedSql, /u\.role IN \('employee', 'department_manager'\)/);
  } finally { database.promise = originalPromise; }
});

test("Lead employee actions accept Department Managers while manager-only review routes stay restricted", () => {
  assert.doesNotThrow(() => leadPolicy.ensureEmployee({ id: 7, role: "department_manager" }));
  assert.throws(() => leadPolicy.ensureManager({ id: 7, role: "department_manager" }), { code: "FORBIDDEN" });
  const routes = leadRoutes.stack.filter((layer) => layer.route);
  const route = (method, path) => routes.find((layer) => layer.route.path === path && layer.route.methods[method]);
  assert.ok(route("post", "/:id/update-submission"));
  assert.ok(route("post", "/:id/progress-remark"));
  assert.ok(route("post", "/:id/schedules/:scheduleId/outcome"));
  const reviewResponse = response();
  let reviewNext = false;
  route("post", "/:id/update-review").route.stack[0].handle({ user: { role: "department_manager" } }, reviewResponse, () => { reviewNext = true; });
  assert.equal(reviewResponse.statusCode, 403);
  assert.equal(reviewNext, false);
});

test("only lead creation adds Department Managers to its role middleware", () => {
  const routes = leadRoutes.stack.filter((layer) => layer.route);
  const createRoute = routes.find((layer) => layer.route.path === "/" && layer.route.methods.post);
  assert.ok(createRoute);
  const middleware = createRoute.route.stack[0].handle;
  for (const role of ["manager", "employee", "department_manager"]) {
    let allowed = false;
    middleware({ user: { role } }, response(), () => { allowed = true; });
    assert.equal(allowed, true, `${role} should pass the create route role check`);
  }
  const denied = response();
  let allowed = false;
  middleware({ user: { role: "admin" } }, denied, () => { allowed = true; });
  assert.equal(allowed, false);
  assert.equal(denied.statusCode, 403);

  const reviewRoute = routes.find((layer) => layer.route.path === "/:id/intake-review" && layer.route.methods.post);
  assert.ok(reviewRoute);
  const reviewDenied = response();
  reviewRoute.route.stack[0].handle({ user: { role: "department_manager" } }, reviewDenied, () => { allowed = true; });
  assert.equal(reviewDenied.statusCode, 403, "intake review must remain manager-only");
});

test("Created by Me route uses the existing Employee and Department Manager role middleware", () => {
  const routes = leadRoutes.stack.filter((layer) => layer.route);
  const createdRoute = routes.find((layer) => layer.route.path === "/mine/created" && layer.route.methods.get);
  assert.ok(createdRoute);
  const middleware = createdRoute.route.stack[0].handle;
  for (const role of ["employee", "department_manager"]) {
    let allowed = false;
    middleware({ user: { role } }, response(), () => { allowed = true; });
    assert.equal(allowed, true, `${role} should pass the Created by Me route role check`);
  }
  const managerDenied = response();
  let managerAllowed = false;
  middleware({ user: { role: "manager" } }, managerDenied, () => { managerAllowed = true; });
  assert.equal(managerAllowed, false);
  assert.equal(managerDenied.statusCode, 403, "main-manager behavior remains unchanged on this personal endpoint");
});

test("Department Managers have personal task endpoints but cannot reach company-wide task endpoints", () => {
  const routes = taskRoutes.stack.filter((layer) => layer.route);
  const personal = routes.find((layer) => layer.route.path === "/my" && layer.route.methods.get);
  const company = routes.find((layer) => layer.route.path === "/" && layer.route.methods.get);
  assert.ok(personal); assert.ok(company);
  assert.ok(personal.route.stack.some((layer) => layer.handle === taskUserMiddleware));
  assert.equal(company.route.stack.some((layer) => layer.handle === taskUserMiddleware), false);
});

test("Department Manager assigned and created task queries remain restricted to their own ID", async () => {
  const originalPromise = database.promise;
  const queries = [];
  database.promise = () => ({ query: async (sql, params) => { queries.push({ sql, params }); return [[]]; } });
  try {
    await taskService.getMyTasks(7);
    await taskService.getCreatedByMe(7);
  } finally { database.promise = originalPromise; }
  assert.deepEqual(queries[0].params, [7, 7]);
  assert.match(queries[0].sql, /tasks\.assigned_to = \?/);
  assert.match(queries[0].sql, /tasks\.pending_assignee_id = \?/);
  assert.deepEqual(queries[1].params, [7]);
  assert.match(queries[1].sql, /tasks\.created_by = \?/);
});
