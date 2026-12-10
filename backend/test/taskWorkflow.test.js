const test = require("node:test");
const assert = require("node:assert/strict");

const db = require("../src/config/db");
const taskService = require("../src/services/taskService");
const taskController = require("../src/controllers/taskController");

const initialTask = () => ({
    id: 71,
    title: "Prepare report",
    created_by: 10,
    assigned_to: 20,
    pending_assignee_id: null,
    status: "assigned",
    progress: 0,
    assignment_status: "pending",
    rejection_reason: null,
    responded_at: null,
    review_note: null,
    completed_at: null,
    due_date: null,
    assigned_date: "2026-12-01",
    priority: "medium",
});

let state;
let poolQueries = [];
let lockOwner = null;
let lockQueue = [];

const releaseLock = (connection) => {
    if (lockOwner !== connection) return;
    const next = lockQueue.shift();
    if (next) {
        lockOwner = next.connection;
        next.resolve();
    } else {
        lockOwner = null;
    }
};

const makeConnection = () => {
    const connection = {
        async beginTransaction() {},
        async commit() { releaseLock(connection); },
        async rollback() { releaseLock(connection); },
        release() {},
        async query(sql, params = []) {
            const query = sql.replace(/\s+/g, " ").trim();
            if (query.includes("FROM tasks") && (query.includes("WHERE id = ?") || query.includes("WHERE tasks.id = ?"))) {
                if (query.includes("FOR UPDATE")) {
                    if (lockOwner && lockOwner !== connection) {
                        await new Promise((resolve) => lockQueue.push({ connection, resolve }));
                    } else {
                        lockOwner = connection;
                    }
                }
                return [[{ ...state.task }]];
            }
            if (query.startsWith("SELECT COALESCE(MAX(round_number)")) {
                return [[{ latest_round: state.rounds.at(-1)?.round_number || 0 }]];
            }
            if (query.startsWith("SELECT id, round_number, decision FROM task_submission_rounds")) {
                return [state.rounds.length ? [{ ...state.rounds.at(-1) }] : []];
            }
            if (query.startsWith("SELECT * FROM task_handoffs")) {
                return [state.handoffs.filter((handoff) => handoff.task_id === params[0] && handoff.to_user_id === params[1] && handoff.status === "pending")];
            }
            if (query.startsWith("UPDATE task_handoffs")) {
                const handoff = state.handoffs.find((item) => item.id === params[0]);
                if (handoff) {
                    handoff.status = "accepted";
                    handoff.responded_at = "2026-12-05 10:01:00";
                    if (query.includes("responded_at_utc = UTC_TIMESTAMP(3)")) handoff.responded_at_utc = "2026-12-05 10:01:00";
                }
                return [{ affectedRows: handoff ? 1 : 0 }];
            }
            if (query.startsWith("INSERT INTO task_submission_rounds")) {
                const round = {
                    id: state.rounds.length + 1,
                    task_id: params[0],
                    round_number: params[1],
                    summary: params[2],
                    submitted_by: params[3],
                    submitted_at: "2026-12-05 10:00:00",
                    submitted_at_utc: query.includes("submitted_at_utc") ? "2026-12-05 10:00:00" : null,
                    decision: null,
                    reviewed_by: null,
                    reviewed_at: null,
                    review_instructions: null,
                };
                state.rounds.push(round);
                return [{ insertId: round.id, affectedRows: 1 }];
            }
            if (query.startsWith("UPDATE task_submission_rounds")) {
                const round = state.rounds.find((item) => item.id === params[3]);
                if (!round || round.decision) return [{ affectedRows: 0 }];
                [round.decision, round.reviewed_by] = params;
                round.reviewed_at = "2026-12-05 10:05:00";
                if (query.includes("reviewed_at_utc = UTC_TIMESTAMP(3)")) round.reviewed_at_utc = "2026-12-05 10:05:00";
                round.review_instructions = params[2];
                return [{ affectedRows: 1 }];
            }
            if (query.startsWith("INSERT INTO task_handoffs")) {
                state.handoffs.push({ id: state.handoffs.length + 1, task_id: params[0], from_user_id: params[1], to_user_id: params[2], note: params[3], status: "pending" });
                return [{ insertId: state.handoffs.length, affectedRows: 1 }];
            }
            if (query.startsWith("UPDATE tasks")) {
                if (query.includes("SET pending_assignee_id = ?")) {
                    state.task.pending_assignee_id = params[0];
                } else if (query.includes("assignment_status = 'accepted'")) {
                    if (query.includes("assigned_to = ?")) {
                        state.task.assigned_to = params[0];
                        state.task.pending_assignee_id = null;
                    }
                    state.task.assignment_status = "accepted";
                    if (state.task.status === "assigned") state.task.status = "in_progress";
                    state.task.responded_at = "2026-12-05 10:01:00";
                    if (query.includes("responded_at_utc = UTC_TIMESTAMP(3)")) state.task.responded_at_utc = "2026-12-05 10:01:00";
                } else if (query.includes("SET progress = ?, status = ?")) {
                    state.task.progress = params[0];
                    state.task.status = params[1];
                } else if (query.includes("SET status = 'submitted'")) {
                    state.task.status = "submitted";
                    state.task.progress = 100;
                    state.task.review_note = null;
                } else if (query.includes("SET status = 'completed'")) {
                    state.task.status = "completed";
                    state.task.completed_at = "2026-12-05 10:05:00";
                    if (query.includes("completed_at_utc = UTC_TIMESTAMP(3)")) state.task.completed_at_utc = "2026-12-05 10:05:00";
                    state.task.review_note = params[0];
                } else if (query.includes("SET status = 'changes_required'")) {
                    state.task.status = "changes_required";
                    state.task.review_note = params[0];
                    state.task.completed_at = null;
                }
                return [{ affectedRows: 1 }];
            }
            if (query.startsWith("INSERT INTO task_events")) {
                state.events.push({ query, params });
                return [{ insertId: state.events.length, affectedRows: 1 }];
            }
            if (query.startsWith("SELECT full_name FROM users")) {
                const id = params[0];
                return [[{ full_name: id === 20 ? "Employee" : "Manager" }]];
            }
            if (query.startsWith("SELECT users.id, users.full_name, users.role")) {
                return [[{ id: params[0], full_name: params[0] === 30 ? "Department Manager" : "Employee", role: params[0] === 30 ? "department_manager" : "employee" }]];
            }
            if (query.startsWith("SELECT role FROM users")) {
                return [[{ role: params[0] === 20 ? "employee" : params[0] === 30 ? "department_manager" : "manager" }]];
            }
            if (query.startsWith("INSERT INTO notifications")) {
                state.notifications.push(params);
                return [{ insertId: state.notifications.length, affectedRows: 1 }];
            }
            throw new Error(`Unexpected mock query: ${query}`);
        },
    };
    return connection;
};

const mockPool = {
    getConnection: async () => makeConnection(),
    async query(sql) {
        const query = sql.replace(/\s+/g, " ").trim();
        poolQueries.push(query);
        if (query.startsWith("SELECT COUNT(*)")) return [[{ total: 27 }]];
        if (query.startsWith("SELECT tasks.*")) {
            return [[{ ...state.task, created_by_name: "Manager", assigned_to_name: "Employee" }]];
        }
        if (query.includes("FROM task_handoffs AS handoffs")) return [state.handoffs];
        if (query.includes("FROM task_events AS events")) return [state.events];
        if (query.includes("FROM task_submission_rounds AS rounds")) return [state.rounds];
        throw new Error(`Unexpected pool query: ${query}`);
    },
};

const originalPromise = db.promise;
test.before(() => { db.promise = () => mockPool; });
test.after(() => { db.promise = originalPromise; });
test.beforeEach(() => {
    state = { task: initialTask(), rounds: [], events: [], notifications: [], handoffs: [] };
    poolQueries = [];
    lockOwner = null;
    lockQueue = [];
});

test("acceptance starts work immediately and a repeated acceptance cannot notify twice", async () => {
    const accepted = await taskService.acceptTask(71, 20);
    assert.equal(accepted.assignment_status, "accepted");
    assert.equal(accepted.status, "in_progress");
    assert.equal(accepted.responded_at, "2026-12-05T10:01:00.000Z");
    assert.equal(state.notifications.length, 1);
    const creatorNotification = state.notifications[0];
    assert.equal(creatorNotification[0], 10);
    const progressUpdated = await taskService.updateTaskProgress(71, 20, 0);
    assert.equal(progressUpdated.status, "in_progress");
    await assert.rejects(taskService.acceptTask(71, 20), /already been responded to/);
    assert.equal(state.notifications.length, 1);
});

test("acceptance never rewinds submitted, changes-required, or completed task progress", async () => {
    for (const status of ["submitted", "changes_required", "completed"]) {
        state.task.assignment_status = "pending";
        state.task.status = status;
        const updated = await taskService.acceptTask(71, 20);
        assert.equal(updated.status, status);
    }
});

test("submission saves a round and prevents duplicate or unauthorized submission", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    await taskService.submitTask(71, 20, "  Report is complete.  ");
    assert.equal(state.task.status, "submitted");
    assert.equal(state.rounds.length, 1);
    assert.equal(state.rounds[0].summary, "Report is complete.");
    assert.equal(state.rounds[0].submitted_by, 20);
    assert.ok(state.rounds[0].submitted_at_utc);
    assert.ok(state.events.some((event) => event.query.includes("created_at_utc") && event.query.includes("UTC_TIMESTAMP(3)")));
    assert.equal(state.notifications.length, 1);
    await assert.rejects(taskService.submitTask(71, 20, "duplicate"), /not in a state/);
    await assert.rejects(taskService.submitTask(71, 99, "unauthorized"), /cannot submit/);
    assert.equal(state.rounds.length, 1);
});

test("request changes needs instructions and resubmission preserves the prior review round", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    await taskService.submitTask(71, 20, "First summary");
    await assert.rejects(taskService.reviewTask(71, "changes_required", "  ", { id: 10, role: "manager" }, 1), /instructions are required/);
    await taskService.reviewTask(71, "changes_required", "Add the totals.", { id: 10, role: "manager" }, 1);
    assert.equal(state.task.status, "changes_required");
    assert.equal(state.rounds[0].decision, "changes_required");
    assert.equal(state.rounds[0].review_instructions, "Add the totals.");
    await taskService.submitTask(71, 20, "Revised summary");
    assert.equal(state.rounds.length, 2);
    assert.equal(state.rounds[0].summary, "First summary");
    assert.equal(state.rounds[0].review_instructions, "Add the totals.");
    assert.equal(state.rounds[1].round_number, 2);
    assert.equal(state.task.status, "submitted");
});

test("one pending submission receives one review; stale and concurrent decisions fail", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    await taskService.submitTask(71, 20, "Ready for review");
    const decisions = await Promise.allSettled([
        taskService.reviewTask(71, "completed", null, { id: 10, role: "manager" }, 1),
        taskService.reviewTask(71, "changes_required", "Please revise.", { id: 10, role: "manager" }, 1),
    ]);
    assert.equal(decisions.filter((decision) => decision.status === "fulfilled").length, 1);
    assert.equal(state.events.filter((event) => event.params[1] === "completed" || event.params[1] === "changes_requested").length, 1);
    assert.ok(state.rounds[0].reviewed_at_utc);
    assert.equal(state.rounds[0].reviewed_by, 10);
    await assert.rejects(taskService.reviewTask(71, "completed", null, { id: 10, role: "manager" }, 0));
});

test("a legacy submitted task without rounds remains reviewable without fabricated history", async () => {
    state.task.status = "submitted";
    state.task.assignment_status = "accepted";
    await taskService.reviewTask(71, "completed", null, { id: 10, role: "manager" }, 0);
    assert.equal(state.task.status, "completed");
    assert.ok(state.task.completed_at_utc);
    assert.equal(state.rounds.length, 0);
    assert.equal(state.events.length, 1);
});

test("legacy progress updates do not turn accepted work back into Assigned", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    await taskService.updateTaskProgress(71, 20, 0);
    assert.equal(state.task.status, "in_progress");
    state.task.status = "changes_required";
    await taskService.updateTaskProgress(71, 20, 0);
    assert.equal(state.task.status, "changes_required");
});

test("a Department Manager can accept a forwarded task and complete the existing handoff", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    state.task.pending_assignee_id = 30;
    state.handoffs.push({ id: 91, task_id: 71, to_user_id: 30, status: "pending", responded_at: null });
    const updated = await taskService.acceptTask(71, 30);
    assert.equal(updated.assigned_to, 30);
    assert.equal(updated.pending_assignee_id, null);
    assert.equal(state.handoffs[0].status, "accepted");
    assert.ok(state.handoffs[0].responded_at_utc);
    assert.equal(state.notifications.length, 1);
});

test("an employee can forward an accepted task to a Department Manager", async () => {
    state.task.assignment_status = "accepted";
    state.task.status = "in_progress";
    state.task.assigned_to = 20;
    const result = await taskService.handoffTask(71, 20, 30, "Please take over");
    assert.equal(result.pending_assignee_id, 30);
    assert.equal(state.notifications.at(-1).at(-1), "/employee-tasks");
    assert.equal(state.handoffs.at(-1).to_user_id, 30);
});

test("Department Manager retains personal task acceptance, progress, and submission", async () => {
    state.task.assigned_to = 30;
    const accepted = await taskService.acceptTask(71, 30);
    assert.equal(accepted.assigned_to, 30);
    await taskService.updateTaskProgress(71, 30, 40);
    await taskService.submitTask(71, 30, "Department Manager's own work");
    assert.equal(state.task.status, "submitted");
    assert.equal(state.rounds.at(-1).submitted_by, 30);
});

test("employee creators can review their own assigned task; unrelated employees cannot", async () => {
    state.task.status = "submitted";
    await assert.rejects(taskService.reviewTask(71, "completed", null, { id: 30, role: "employee" }, 0), /cannot review/);
    await taskService.reviewTask(71, "completed", null, { id: 10, role: "manager" }, 0);
});

test("Department Manager cannot review another user's task but retains creator review behavior", async () => {
    state.task.status = "submitted";
    await assert.rejects(taskService.reviewTask(71, "completed", null, { id: 30, role: "department_manager" }, 0), /cannot review/);
    state.task.created_by = 30;
    await taskService.reviewTask(71, "completed", null, { id: 30, role: "department_manager" }, 0);
    assert.equal(state.task.status, "completed");
});

test("Needs Review filtering uses a separate all-match count query", async () => {
    const result = await taskService.getAllTasks({
        page: "2",
        pageSize: "10",
        view: "needs_review",
        scope: "all",
        priority: "all",
        assignedTo: "",
        search: "",
        sortBy: "due_date",
        sortDirection: "asc",
    }, 10);
    assert.equal(result.total, 27);
    assert.equal(result.page, 2);
    assert.equal(poolQueries.length, 2);
    assert.ok(poolQueries[0].includes("COUNT(*)"));
    assert.match(poolQueries[0], /tasks\.status = 'submitted'/);
});

test("HTTP controller rejects blank/oversized summaries and blank change instructions", async () => {
    const originalSubmit = taskService.submitTask;
    const originalReview = taskService.reviewTask;
    let serviceCalled = false;
    taskService.submitTask = async () => { serviceCalled = true; };
    taskService.reviewTask = async () => { serviceCalled = true; };
    const respond = () => ({
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    });
    try {
        for (const summary of ["  ", "x".repeat(5001)]) {
            const res = respond();
            await taskController.submitTask({ params: { id: "71" }, body: { summary }, user: { id: 20 } }, res);
            assert.equal(res.statusCode, 400);
        }
        const reviewRes = respond();
        await taskController.reviewTask({ params: { id: "71" }, body: { status: "changes_required", review_note: "  ", expected_round: 1 }, user: { id: 10, role: "manager" } }, reviewRes);
        assert.equal(reviewRes.statusCode, 400);
        assert.equal(serviceCalled, false);
    } finally {
        taskService.submitTask = originalSubmit;
        taskService.reviewTask = originalReview;
    }
});

test("reading employee task details does not change status or decide a pending submission", async () => {
    state.task.status = "submitted";
    state.task.assignment_status = "accepted";
    state.task.responded_at = "2026-12-07 13:01:00";
    state.task.responded_at_utc = "2026-12-07 07:31:00";
    state.events.push({ id: 1, task_id: 71, event_type: "accepted", created_at: "2026-12-07 13:00:00", created_at_utc: "2026-12-07 07:30:00" });
    state.rounds.push({
        id: 1,
        task_id: 71,
        round_number: 1,
        summary: "Saved work summary",
        submitted_by: 20,
        submitted_at: "2026-12-07 13:02:00",
        submitted_at_utc: "2026-12-07 07:32:00",
        decision: null,
        reviewed_by: null,
        reviewed_at: null,
        review_instructions: null,
    });
    const details = await taskService.getTaskDetailsForUser(71, { id: 20, role: "employee" });
    assert.equal(details.submission_rounds[0].summary, "Saved work summary");
    assert.equal(details.task.responded_at, "2026-12-07T07:31:00.000Z");
    assert.equal(details.timeline[0].created_at, "2026-12-07T07:30:00.000Z");
    assert.equal(details.submission_rounds[0].submitted_at, "2026-12-07T07:32:00.000Z");
    assert.equal(details.submission_rounds[0].decision, null);
    assert.equal(state.task.status, "submitted");
    assert.equal(state.notifications.length, 0);
    await assert.rejects(taskService.getTaskDetailsForUser(71, { id: 99, role: "employee" }), /cannot view/);
});
