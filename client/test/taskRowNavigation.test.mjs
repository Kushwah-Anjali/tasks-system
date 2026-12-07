import test from "node:test";
import assert from "node:assert/strict";
import { shouldOpenTaskRow } from "../src/components/tasks/taskRowNavigation.js";

const target = (interactiveElement = "") => ({ closest: (selector) => interactiveElement && selector.includes(interactiveElement) ? {} : null });
const click = (overrides = {}) => shouldOpenTaskRow({
    target: target(),
    start: { x: 10, y: 10 },
    end: { x: 10, y: 10 },
    selectedText: "",
    ...overrides,
});

test("opens a row after an ordinary click", () => {
    assert.equal(click(), true);
});

test("does not open when a nested control, link, or menu item is clicked", () => {
    for (const element of ["button", "a", "select", "[role='menuitem']"]) {
        assert.equal(click({ target: target(element) }), false);
    }
});

test("does not open while the user selects text", () => {
    assert.equal(click({ selectedText: "selected task title" }), false);
});

test("does not open after a horizontal or vertical drag used for scrolling", () => {
    assert.equal(click({ end: { x: 40, y: 10 } }), false);
    assert.equal(click({ end: { x: 10, y: 40 } }), false);
});

test("keyboard activation does not require pointer coordinates", () => {
    assert.equal(click({ start: null }), true);
});
