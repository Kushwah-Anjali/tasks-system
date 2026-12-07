import test from "node:test";
import assert from "node:assert/strict";
import { confirmAndDeleteTask, taskDeletionConfirmation } from "../src/components/tasks/taskDeletion.js";

const task = { id: 27, title: "Close the quarter" };

test("cancelling the existing deletion confirmation does not delete", async () => {
    let deleted = false;
    let options;
    const result = await confirmAndDeleteTask(task, async (value) => {
        options = value;
        return { isConfirmed: false };
    }, async () => { deleted = true; });

    assert.equal(result, false);
    assert.equal(deleted, false);
    assert.equal(options.title, "Permanently delete this task?");
    assert.match(options.text, /associated history will be permanently deleted/);
});

test("confirmed deletion calls the delete action once", async () => {
    const deletedIds = [];
    const result = await confirmAndDeleteTask(task, async () => ({ isConfirmed: true }), async (id) => deletedIds.push(id));
    assert.equal(result, true);
    assert.deepEqual(deletedIds, [27]);
});

test("confirmation explains permanent task and history removal", () => {
    assert.equal(taskDeletionConfirmation(task.title).showCancelButton, true);
    assert.match(taskDeletionConfirmation(task.title).text, /cannot be undone/i);
});
