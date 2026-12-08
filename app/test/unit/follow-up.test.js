// Unit tests for follow-up tasks (shared/follow-up.js), run against a temporary project folder.
// A follow-up task is a new task created from a completed task, its parent. The link goes one way only, from the
// follow-up task to its parent, and is kept with the follow-up task, so it moves with it from drafts to ready to
// completed:
//   setFollowUpOf(task, parent)  records that `task` ("status/name") is a follow-up of `parent` ("completed/name")
//   followUpOf(task)             the parent ("completed/name"), or null when `task` is not a follow-up or its
//                                parent no longer exists (it was deleted)
//   followUpChain(task)          the parent, its parent, and so on ("completed/name" each, nearest first); it stops
//                                where the chain breaks (a deleted task)
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const project = require("../../shared/project");
// Loaded when a test runs, so each test reports its own failure while the module does not exist yet.
const followUp = () => require("../../shared/follow-up");
const setFollowUpOf = (...args) => followUp().setFollowUpOf(...args);
const followUpOf = (...args) => followUp().followUpOf(...args);
const followUpChain = (...args) => followUp().followUpChain(...args);

let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-unit-"));
  project.setProject(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeTask(task, spec = "# A task\n") {
  const taskDir = path.join(dir, ".product-loop", "tasks", task);
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, "1-specification.md"), spec);
}

const deleteTask = (task) => fs.rmSync(path.join(dir, ".product-loop", "tasks", task), { recursive: true, force: true });

// Moves a task folder the way the writing module does when a verified draft is saved and closed.
function moveTask(from, to) {
  fs.mkdirSync(path.dirname(path.join(dir, ".product-loop", "tasks", to)), { recursive: true });
  fs.renameSync(path.join(dir, ".product-loop", "tasks", from), path.join(dir, ".product-loop", "tasks", to));
}

test("a follow-up task knows its completed parent task, and a normal task has none", () => {
  makeTask("completed/greet-by-name");
  makeTask("drafts/greet-in-danish");
  makeTask("drafts/dark-mode");

  setFollowUpOf("drafts/greet-in-danish", "completed/greet-by-name");

  assert.equal(followUpOf("drafts/greet-in-danish"), "completed/greet-by-name");
  assert.equal(followUpOf("drafts/dark-mode"), null, "a task that is not a follow-up has no parent");
  assert.equal(followUpOf("completed/greet-by-name"), null, "the link is one way: the parent does not point to its follow-up");
  assert.deepEqual(followUpChain("drafts/dark-mode"), []);
});

test("the link stays with the follow-up task as it moves from drafts to ready to completed", () => {
  makeTask("completed/greet-by-name");
  makeTask("drafts/greet-in-danish");
  setFollowUpOf("drafts/greet-in-danish", "completed/greet-by-name");

  moveTask("drafts/greet-in-danish", "ready/greet-in-danish");
  assert.equal(followUpOf("ready/greet-in-danish"), "completed/greet-by-name", "a ready follow-up task keeps its parent");

  project.completeTask("ready/greet-in-danish");
  assert.equal(followUpOf("completed/greet-in-danish"), "completed/greet-by-name", "a completed follow-up task keeps its parent");
});

test("several follow-up tasks can be created from the same completed task", () => {
  makeTask("completed/greet-by-name");
  makeTask("drafts/greet-in-danish");
  makeTask("drafts/greet-in-german");

  setFollowUpOf("drafts/greet-in-danish", "completed/greet-by-name");
  setFollowUpOf("drafts/greet-in-german", "completed/greet-by-name");

  assert.equal(followUpOf("drafts/greet-in-danish"), "completed/greet-by-name");
  assert.equal(followUpOf("drafts/greet-in-german"), "completed/greet-by-name");
});

test("when the parent task is deleted, the follow-up task no longer has a parent, without an error", () => {
  makeTask("completed/greet-by-name");
  makeTask("ready/greet-in-danish");
  setFollowUpOf("ready/greet-in-danish", "completed/greet-by-name");

  deleteTask("completed/greet-by-name");

  assert.equal(followUpOf("ready/greet-in-danish"), null);
  assert.deepEqual(followUpChain("ready/greet-in-danish"), []);
});

test("a follow-up of a follow-up task knows the whole chain, nearest first, and the chain stops at a deleted task", () => {
  makeTask("completed/greet-by-name");
  makeTask("completed/greet-in-danish");
  makeTask("drafts/greet-formally-in-danish");
  setFollowUpOf("completed/greet-in-danish", "completed/greet-by-name");
  setFollowUpOf("drafts/greet-formally-in-danish", "completed/greet-in-danish");

  assert.equal(followUpOf("drafts/greet-formally-in-danish"), "completed/greet-in-danish");
  assert.deepEqual(followUpChain("drafts/greet-formally-in-danish"), ["completed/greet-in-danish", "completed/greet-by-name"]);

  deleteTask("completed/greet-by-name");
  assert.deepEqual(followUpChain("drafts/greet-formally-in-danish"), ["completed/greet-in-danish"], "the chain ends at the deleted task");

  deleteTask("completed/greet-in-danish");
  assert.equal(followUpOf("drafts/greet-formally-in-danish"), null);
  assert.deepEqual(followUpChain("drafts/greet-formally-in-danish"), [], "a deleted parent breaks the chain");
});
