const test = require("node:test");
const assert = require("node:assert/strict");

const db = require("../src/config/db");
const taskService = require("../src/services/taskService");

let task;
let state;
let deletedPending;
let queryLog;
let failTaskDelete;

const makeConnection = () => ({
    async beginTransaction() { queryLog.push("BEGIN"); },
    async commit() {
        queryLog.push("COMMIT");
        if (deletedPending) {
            state.task = null;
            state.notifications = [];
            state.handoffs = [];
            // Model the task foreign keys declared by the additive schema.
            state.submissionRounds = [];
            state.timelineEvents = [];
        }
        deletedPending = false;
    },
    async rollback() { queryLog.push("ROLLBACK"); deletedPending = false; },
    release() {},
    async query(sql) {
        const query = sql.replace(/\s+/g, " ").trim();
        queryLog.push(query);
        if (query.startsWith("SELECT id, created_by, status FROM tasks")) {
            return [state.task ? [{ ...state.task }] : []];
        }
        if (query.startsWith("DELETE FROM notifications")) return [{ affectedRows: 1 }];
        if (query.startsWith("DELETE FROM task_handoffs")) return [{ affectedRows: 1 }];
        if (query.startsWith("DELETE FROM tasks")) {
            if (failTaskDelete) throw new Error("Simulated task row deletion failure");
            deletedPending = true;
            return [{ affectedRows: 1 }];
        }
        throw new Error(`Unexpected mock query: ${query}`);
    },
});

const mockPool = { getConnection: async () => makeConnection() };
const originalPromise = db.promise;

test.before(() => { db.promise = () => mockPool; });
test.after(() => { db.promise = originalPromise; });
test.beforeEach(() => {
    task = { id: 71, created_by: 10, assigned_to: 20, status: "completed" };
    state = {
        task,
        submissionRounds: [
            { round_number: 1, summary: "First submission", decision: "changes_required", review_instructions: "Add detail" },
            { round_number: 2, summary: "Final submission", decision: "approved", review_instructions: null },
        ],
        timelineEvents: [{ event_type: "submitted" }, { event_type: "completed" }],
        notifications: [{ type: "task_review", reference_id: 71 }],
        handoffs: [{ task_id: 71 }],
    };
    deletedPending = false;
    failTaskDelete = false;
    queryLog = [];
});

test("task row failure rolls back the related history cleanup", async () => {
    failTaskDelete = true;
    await assert.rejects(taskService.deleteTask(71, { id: 10, role: "employee" }));

    assert.ok(queryLog.includes("ROLLBACK"));
    assert.equal(queryLog.includes("COMMIT"), false);
    assert.equal(state.task.id, 71);
    assert.equal(state.notifications.length, 1);
    assert.equal(state.handoffs.length, 1);
    assert.equal(state.submissionRounds.length, 2);
    assert.equal(state.timelineEvents.length, 2);
});

test("creator can transactionally delete a completed task and its submission/review history", async () => {
    await taskService.deleteTask(71, { id: 10, role: "employee" });

    assert.equal(state.task, null);
    assert.deepEqual(state.submissionRounds, []);
    assert.deepEqual(state.timelineEvents, []);
    assert.ok(queryLog.includes("COMMIT"));
    assert.ok(queryLog.findIndex((query) => query.startsWith("DELETE FROM tasks")) < queryLog.indexOf("COMMIT"));
});

test("assignee or reviewer who is not the creator cannot delete the task", async () => {
    await assert.rejects(
        taskService.deleteTask(71, { id: 20, role: "employee" }),
        (error) => error.statusCode === 403
    );

    assert.ok(queryLog.includes("ROLLBACK"));
    assert.equal(queryLog.some((query) => query.startsWith("DELETE FROM tasks")), false);
    assert.equal(state.task.id, 71);
    assert.equal(state.submissionRounds.length, 2);
});

test("creator cannot delete before completion, and managers retain existing deletion access", async () => {
    state.task.status = "in_progress";
    await assert.rejects(taskService.deleteTask(71, { id: 10, role: "employee" }), (error) => error.statusCode === 403);
    assert.equal(state.task.id, 71);

    queryLog = [];
    await taskService.deleteTask(71, { id: 99, role: "manager" });
    assert.equal(state.task, null);
    assert.ok(queryLog.includes("COMMIT"));
});

test("unknown roles cannot delete tasks", async () => {
    await assert.rejects(taskService.deleteTask(71, { id: 10, role: "reviewer" }), (error) => error.statusCode === 403);
    assert.equal(queryLog.length, 0);
});
