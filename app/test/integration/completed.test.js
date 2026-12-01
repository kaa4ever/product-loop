// Integration tests for completed tasks: when the last step of the loop passes, the task moves to
// the completed folder and is listed under "Completed", below "Ready". A completed task is read-only.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work whose
// task folders are kept in `tasks`. window.work.completeTask("ready/name") moves a task to completed and
// resolves with { task: "completed/name" }. Agent runs are answered by hand (deferred promises).
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const readyTask = "ready/1-greet-by-name";
const completedTask = "completed/1-greet-by-name";

// Everything the window asks the main process for that a test does not care about.
const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

let tasks; // the task folders per status, as the fake main process has them
let completeCalls; // the tasks passed to window.work.completeTask
let runs; // the agent runs the window started: "testing", "testWriting", "implementation", "review" or "correctness"

// An agent API whose run() waits until the test answers it.
function agentApi(name, extra = {}) {
  const api = {
    pending: null,
    onProgress: () => {},
    run: () => {
      runs.push(name);
      return new Promise((resolve) => (api.pending = resolve));
    },
    stop: () => {},
    ...extra,
  };
  return api;
}

const openTask = async (name) => ({ result: "# Greet by name\n\nThe greeting says the user's name.", task: name });
const testingApi = agentApi("testing", {
  openTask,
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
});
const testWritingApi = agentApi("testWriting");
const implementationApi = agentApi("implementation");
const reviewApi = agentApi("review");
const correctnessApi = agentApi("correctness");

let shell;
let refreshTasks;
let testing;
let testWriting;
let loop;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  const document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => JSON.parse(JSON.stringify(tasks)),
    completeTask: async (task) => {
      completeCalls.push(task);
      const name = String(task).split("/")[1];
      tasks.ready = tasks.ready.filter((n) => n !== name);
      tasks.completed = [name, ...tasks.completed];
      return { task: `completed/${name}` };
    },
    deleteTask: async () => ({ cancelled: true }),
    writing: anything({ openTask }),
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    correctness: correctnessApi,
    setup: anything({ config: async () => ({ testSuites: [{ name: "Unit", command: "npm test" }] }) }),
  });
  globalThis.window = window;
  globalThis.document = document;
  globalThis.marked = marked;
  globalThis.DOMPurify = { sanitize: (s) => s };
  globalThis.TurndownService = TurndownService;
  // Preact runs effects on the next frame (or only after 100 ms without one).
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const preact = await import("preact");
  ({ shell, refreshTasks } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  testWriting = await import("../../modules/test-writing/renderer.js");
  loop = await import("../../modules/loop/renderer.js");
  const { html } = await import("../../ui/shell.js");
  tasks = { drafts: [], ready: [], completed: [] };
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  tasks = { drafts: ["3-a-draft"], ready: ["1-greet-by-name", "4-dark-mode"], completed: ["2-old-feature", "5-older-feature"] };
  completeCalls = [];
  runs = [];
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await refreshTasks();
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// --- Reading the sidebar ------------------------------------------------------------

const heads = () => $$(".sidebar .col-head");
const headText = (head) => head.querySelector("span")?.textContent.trim() ?? head.textContent.trim();

// The task list right below a section head ("Ready", "Completed").
function sectionList(title) {
  const head = heads().find((h) => headText(h) === title);
  assert.ok(head, `a "${title}" section is in the sidebar, got: ${JSON.stringify(heads().map(headText))}`);
  let el = head.nextElementSibling;
  while (el && !el.classList.contains("task-list")) el = el.nextElementSibling;
  assert.ok(el, `a task list follows the "${title}" head`);
  return el;
}

const rowsOf = (title) => [...sectionList(title).querySelectorAll("li")].filter((li) => !li.classList.contains("empty"));
const namesOf = (title) => rowsOf(title).map((li) => li.querySelector(".task-name").textContent.trim());

// --- The Completed section ----------------------------------------------------------

test("the sidebar lists completed tasks under a Completed section below Ready, without delete buttons", async () => {
  const titles = heads().map(headText);
  const ready = titles.indexOf("Ready");
  const completed = titles.indexOf("Completed");
  assert.ok(completed >= 0, `a "Completed" section is in the sidebar, got: ${JSON.stringify(titles)}`);
  assert.ok(completed > ready, "the Completed section is below the Ready section");

  assert.deepEqual(namesOf("Completed"), ["Old feature", "Older feature"], "completed tasks are listed in the order given");
  assert.deepEqual(namesOf("Ready"), ["Greet by name", "Dark mode"]);
  for (const row of rowsOf("Completed")) {
    assert.equal(row.querySelector(".task-delete"), null, "a completed task has no delete button");
  }
  assert.ok(rowsOf("Ready")[0].querySelector(".task-delete"), "ready tasks still have a delete button");
});

// --- Completing a task --------------------------------------------------------------

test("when the last step of the loop passes, the task moves to Completed and stays open there", async () => {
  await testing.open(readyTask);
  await settle();
  // The steps before the last one are done.
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();

  const run = loop.startLoop();
  await settle();
  implementationApi.pending({ result: { ok: true, summary: "Added the name.", failures: [] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["implementation", "review"], "the implemented task is reviewed next");
  assert.deepEqual(completeCalls, [], "the task does not move before the last step passes");
  reviewApi.pending({ result: { ok: true, summary: "Approved.", issues: [], testGaps: [], failures: [] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["implementation", "review", "correctness"], "the reviewed task's correctness is reviewed next");
  assert.deepEqual(completeCalls, [], "the task does not move before the last step passes");
  correctnessApi.pending({ result: { ok: true, summary: "No bugs.", bugs: [], failures: [] } });
  await run;
  await settle();
  await settle();

  assert.deepEqual(completeCalls, [readyTask], "the task is moved to completed, without asking the user");
  assert.deepEqual(namesOf("Ready"), ["Dark mode"], "the task is no longer listed under Ready");
  assert.deepEqual(namesOf("Completed"), ["Greet by name", "Old feature", "Older feature"], "the task is listed under Completed");

  assert.equal(shell.get().active, completedTask, "the open task is the completed one");
  assert.equal(shell.get().view, "tests", "the task's steps are still shown");
  const active = rowsOf("Completed").find((li) => li.classList.contains("active"));
  assert.ok(active, "the open task is highlighted in the Completed section");
  assert.equal(active.querySelector(".task-name").textContent.trim(), "Greet by name");
  assert.equal($("#implement-step")?.getAttribute("data-state"), "done", "the steps still show that they passed");
  assert.equal($("#review-step")?.getAttribute("data-state"), "done");
  assert.equal($("#correctness-step")?.getAttribute("data-state"), "done");
});

// --- A completed task is read-only --------------------------------------------------

test("a completed task can be opened and browsed, but its loop and steps cannot be run", async () => {
  click(rowsOf("Completed")[0]);
  await settle();
  await settle();

  assert.equal(shell.get().active, "completed/2-old-feature", "the completed task is open");
  assert.equal(shell.get().view, "tests", "its steps are shown");
  assert.ok($("#test-step") && $("#write-tests-step") && $("#implement-step"), "all the steps can be browsed");

  const loopButton = $(".loop-button");
  if (loopButton) {
    assert.equal(loopButton.disabled, true, "the loop's play button is disabled");
  }
  // A disabled icon cannot be clicked; any other icon must not start anything.
  for (const icon of $$(".steps .step-icon")) if (!icon.disabled) click(icon);
  await settle();
  assert.deepEqual(runs, [], "nothing runs from a completed task");
  assert.equal(shell.get().busy, false);
});
