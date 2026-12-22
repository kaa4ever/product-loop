// Integration tests for a task that keeps running in the background: while the loop of a ready task
// runs, the user can move around the app (drafts, completed tasks, other ready tasks). Only starting
// another run is not possible. The loop goes on through all its steps while the user is elsewhere.
// The sidebar shows the state of the running task at the right of its row: a status icon
// `.task-status` with data-state "running" (animated play icon), "failed" (an X, until the task is
// opened) or "completed" (on the task in Completed, right after it passed).
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work whose
// task folders are kept in `tasks`. Agent runs are answered by hand (deferred promises), and their
// progress is sent by the test.
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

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
let runs; // the agent runs the window started: "testing", "testWriting", "implementation", "review" or "uat"
let stops; // the agent runs the window stopped

// An agent API whose run() waits until the test answers it, and whose progress the test sends.
function agentApi(name, extra = {}) {
  const api = {
    progress: null,
    pending: null,
    onProgress: (fn) => (api.progress = fn),
    run: () => {
      runs.push(name);
      return new Promise((resolve) => (api.pending = resolve));
    },
    stop: () => stops.push(name),
    ...extra,
  };
  return api;
}

const openTask = async (name) => ({ result: "# A task\n\nWhat it does.", task: name });
const testingApi = agentApi("testing", {
  openTask,
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
});
const testWritingApi = agentApi("testWriting");
const implementationApi = agentApi("implementation");
const reviewApi = agentApi("review");
const uatApi = agentApi("uat");
const apis = [testingApi, testWritingApi, implementationApi, reviewApi, uatApi];

let shell;
let refreshTasks;
let testing;
let testWriting;
let writing;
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
    writing: anything({ openTask, newTask: async () => ({ result: "# New task\n", task: "" }) }),
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    uat: uatApi,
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
  writing = await import("../../modules/writing/renderer.js");
  loop = await import("../../modules/loop/renderer.js");
  const { html } = await import("../../ui/shell.js");
  tasks = { drafts: [], ready: [], completed: [] };
  runs = [];
  stops = [];
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  tasks = {
    drafts: ["3-a-draft"],
    ready: ["1-greet-by-name", "4-dark-mode", "6-sign-in", "7-export-csv", "8-search"],
    completed: ["2-old-feature"],
  };
  completeCalls = [];
  runs = [];
  stops = [];
  writing.store.set({ current: null, qa: null, accepted: false });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await refreshTasks();
  await settle();
});

// Ends any agent run a test left waiting, so the next test starts with nothing running.
afterEach(async () => {
  for (let i = 0; i < 3; i++) {
    for (const api of apis) {
      const resolve = api.pending;
      api.pending = null;
      resolve?.({ stopped: true });
    }
    await settle();
  }
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// --- Reading the sidebar and the chat -------------------------------------------------

const heads = () => $$(".sidebar .col-head");
const headText = (head) => head.querySelector("span")?.textContent.trim() ?? head.textContent.trim();

// The task list right below a section head ("Tasks", "Ready", "Completed").
function sectionList(title) {
  const head = heads().find((h) => headText(h) === title);
  assert.ok(head, `a "${title}" section is in the sidebar`);
  let el = head.nextElementSibling;
  while (el && !el.classList.contains("task-list")) el = el.nextElementSibling;
  assert.ok(el, `a task list follows the "${title}" head`);
  return el;
}

const rowsOf = (title) => [...sectionList(title).querySelectorAll("li")].filter((li) => !li.classList.contains("empty"));
const namesOf = (title) => rowsOf(title).map((li) => li.querySelector(".task-name").textContent.trim());
const rowOf = (title, name) => {
  const row = rowsOf(title).find((li) => li.querySelector(".task-name").textContent.trim() === name);
  assert.ok(row, `"${name}" is listed under ${title}, got: ${JSON.stringify(namesOf(title))}`);
  return row;
};
// The status icon at the right of a task row: "running", "failed", "completed" or null without one.
const statusOf = (title, name) => rowOf(title, name).querySelector(".task-status")?.getAttribute("data-state") ?? null;

// Whether the Agent Chat is shown. It is only shown in the editor.
const hasChat = () => Boolean($(".chat") || $("#messages"));
const contentText = () => $(".content").textContent;

// Opens a ready task from the sidebar and starts its loop with the play button.
async function startTask(name) {
  click(rowOf("Ready", name));
  await settle();
  await settle();
  click($(".loop-button"));
  await settle();
}

// --- Moving around while a task runs ------------------------------------------------

test("while a task runs, the user can open a draft, start a new task and browse a completed task, and the sidebar shows it running", async () => {
  await startTask("Greet by name");
  assert.deepEqual(runs, ["testing"], "the loop started");
  assert.equal(statusOf("Ready", "Greet by name"), "running", "the running task shows a play icon in the sidebar");

  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft", "the draft opens while the task runs");
  assert.equal(shell.get().view, "editor");
  assert.equal(statusOf("Ready", "Greet by name"), "running", "the play icon stays while the user is elsewhere");
  assert.equal(statusOf("Tasks", "A draft"), null, "other tasks show no status icon");

  // The play icon in the sidebar does not pause the task.
  click(rowOf("Ready", "Greet by name").querySelector(".task-status"));
  await settle();
  assert.deepEqual(stops, [], "clicking the play icon in the sidebar does not pause the task");

  // + shows the start screen, where the user picks the kind of task.
  click($('.sidebar [aria-label="New task"]'));
  await settle();
  const draftChoice = $$(".content *").filter((el) => el.textContent.trim() === "Draft a new task").pop();
  click(draftChoice);
  await settle();
  assert.equal(shell.get().view, "editor", "a new task can be started while the task runs");
  assert.equal(shell.get().active, null);

  click(rowOf("Completed", "Old feature"));
  await settle();
  await settle();
  assert.equal(shell.get().active, "completed/2-old-feature", "a completed task can be browsed while the task runs");
  assert.equal(shell.get().view, "tests");

  assert.deepEqual(runs, ["testing"], "nothing else started");
  assert.deepEqual(stops, [], "the running task was not stopped");
  assert.equal(statusOf("Ready", "Greet by name"), "running");
});

test("the loop keeps running through all its steps while the user is on a draft, then the task moves to Completed with a completed icon", async () => {
  await startTask("Sign in");
  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft");

  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [{ name: "Unit", passed: true }] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["testing", "testWriting"], "the failing tests are written next, in the background");

  const written = [{ suite: "Unit", file: "test/sign-in.test.js", name: "signs in", scenario: "Signs in.", change: "new", state: "red" }];
  testWritingApi.pending({ result: { ok: true, summary: "Wrote 1 test.", tests: written, otherFailures: [] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["testing", "testWriting", "implementation"], "the task is implemented next, in the background");
  assert.equal(statusOf("Ready", "Sign in"), "running");

  implementationApi.pending({ result: { ok: true, summary: "Built it.", failures: [] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["testing", "testWriting", "implementation", "uat"], "the task is UA tested next, in the background");
  assert.deepEqual(completeCalls, [], "the task does not move before UA Testing passes");

  uatApi.pending({ result: { ok: true, summary: "No bugs.", bugs: [], failures: [] } });
  await settle();
  await settle();
  assert.deepEqual(runs, ["testing", "testWriting", "implementation", "uat", "review"], "it is reviewed next, in the background");
  assert.deepEqual(completeCalls, [], "the task does not move before the review passes");

  reviewApi.pending({ result: { ok: true, summary: "Approved.", issues: [], testGaps: [], failures: [] } });
  await settle();
  await settle();
  await settle();

  assert.deepEqual(completeCalls, ["ready/6-sign-in"], "the task moves to completed right away");
  assert.ok(!namesOf("Ready").includes("Sign in"), "the task is no longer under Ready");
  assert.equal(statusOf("Completed", "Sign in"), "completed", "the task shows a completed icon under Completed");
  assert.equal(shell.get().active, "drafts/3-a-draft", "the draft the user is on stays open");
  assert.equal(shell.get().view, "editor");
});

test("the running task is listed at the top of Ready, above the tasks the order puts before it", async () => {
  assert.deepEqual(namesOf("Ready"), ["Greet by name", "Dark mode", "Sign in", "Export csv", "Search"], "the saved order before the run");

  await startTask("Sign in");
  assert.deepEqual(runs, ["testing"], "the loop started");
  assert.deepEqual(
    namesOf("Ready"),
    ["Sign in", "Greet by name", "Dark mode", "Export csv", "Search"],
    "the running task sticks to the top; the others keep their order",
  );

  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(namesOf("Ready")[0], "Sign in", "it stays at the top while the user is elsewhere");
});

test("another ready task cannot run while a task runs, neither task shows an Agent Chat, and going back shows the live run", async () => {
  await startTask("Export csv");
  testingApi.progress({ kind: "text", text: "Running the Unit suite." });
  await settle();
  assert.equal(hasChat(), false, "the running task shows no Agent Chat");

  click(rowOf("Ready", "Dark mode"));
  await settle();
  await settle();
  assert.equal(shell.get().active, "ready/4-dark-mode", "another ready task opens while a task runs");
  assert.equal(shell.get().view, "tests");
  const button = $(".loop-button");
  assert.ok(button, "the other task shows its play button");
  assert.equal(button.disabled, true, "its play button is disabled");
  assert.ok(contentText().includes("Another task is running"), "a note says another task is running");
  click(button);
  await settle();
  assert.deepEqual(runs, ["testing"], "the other task does not start");

  assert.equal(hasChat(), false, "the other ready task shows no Agent Chat");
  testingApi.progress({ kind: "text", text: "Unit passed." });
  await settle();
  assert.equal(hasChat(), false, "the running task's progress does not open an Agent Chat");

  click(rowOf("Ready", "Export csv"));
  await settle();
  await settle();
  assert.equal(shell.get().active, "ready/7-export-csv");
  assert.equal($("#test-step")?.getAttribute("data-state"), "running", "the running step is shown as running");
  const pause = $(".loop-button");
  assert.equal(pause.getAttribute("data-state"), "running", "the pause button is shown");
  assert.equal(pause.disabled, false);
  assert.equal(hasChat(), false, "the running task still shows no Agent Chat");
  assert.ok(!contentText().includes("Another task is running"));

  click(pause);
  await settle();
  assert.deepEqual(stops, ["testing"], "the task is paused from inside the task");
});

test("a task that fails while the user is elsewhere shows an X in the sidebar until it is opened", async () => {
  click(rowOf("Ready", "Search"));
  await settle();
  await settle();
  // The steps before Implement are done.
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();
  click($(".loop-button"));
  await settle();
  assert.deepEqual(runs, ["implementation"]);

  click(rowOf("Tasks", "A draft"));
  await settle();
  implementationApi.pending({ result: { ok: false, summary: "Still failing.", failures: ["Unit: searches"] } });
  await settle();
  await settle();

  assert.equal(statusOf("Ready", "Search"), "failed", "the failed task shows an X in the sidebar");
  assert.deepEqual(completeCalls, [], "a failed task does not move to Completed");

  click(rowOf("Completed", "Old feature"));
  await settle();
  await settle();
  assert.equal(statusOf("Ready", "Search"), "failed", "the X stays while the user looks at other tasks");

  click(rowOf("Ready", "Search"));
  await settle();
  await settle();
  assert.equal(shell.get().active, "ready/8-search");
  assert.equal(statusOf("Ready", "Search"), null, "the X goes away once the task is opened");
});

// --- The Agent Chat -----------------------------------------------------------------

test("the Agent Chat is shown only in the editor, not on the empty window, a ready task or a completed task", async () => {
  assert.equal(shell.get().view, "empty");
  assert.equal(hasChat(), false, "the empty window shows no Agent Chat");

  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().view, "editor");
  assert.ok(hasChat(), "the editor shows the Agent Chat");
  assert.ok($("#chat-input"), "the editor shows the chat input");

  click(rowOf("Ready", "Dark mode"));
  await settle();
  await settle();
  assert.equal(shell.get().view, "tests");
  assert.equal(hasChat(), false, "a ready task shows no Agent Chat");
  assert.equal(Boolean($("#chat-input")), false, "a ready task shows no chat input");
  const chatButton = $$("button, a, [role=button]").find((el) =>
    /chat/i.test(`${el.textContent} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`),
  );
  assert.equal(chatButton?.outerHTML, undefined, "there is no way to open the Agent Chat on a ready task");

  click(rowOf("Completed", "Old feature"));
  await settle();
  await settle();
  assert.equal(shell.get().view, "tests");
  assert.equal(hasChat(), false, "a completed task shows no Agent Chat");
  assert.equal(Boolean($("#chat-input")), false, "a completed task shows no chat input");

  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.ok(hasChat(), "the Agent Chat is back in the editor");
});

test("Save and close on a reopened ready task closes its chat, and keeps the messages and progress of the task running in the background", async () => {
  await startTask("Greet by name");
  testingApi.progress({ kind: "text", text: "Running the Unit suite." });
  await settle();

  await writing.open("ready/4-dark-mode");
  await settle();
  assert.ok(hasChat(), "the editor shows the Agent Chat");
  const save = $("#save-and-close");
  assert.ok(save, "the unchanged ready task can be saved and closed");
  click(save);
  await settle();

  assert.ok(contentText().includes("Draft a new task"), "the start screen is shown");
  assert.equal(hasChat(), false, "the Agent Chat is closed");
  assert.ok($(".main").classList.contains("no-chat"), "the start screen takes up the space of the chat");
  assert.deepEqual(stops, [], "the running task was not stopped");
  assert.equal(statusOf("Ready", "Greet by name"), "running");

  testingApi.progress({ kind: "text", text: "Unit passed." });
  await settle();
  assert.equal(hasChat(), false, "the running task's progress does not open the chat");
  assert.deepEqual(shell.get().messages, [], "nor is it added to the window's messages");

  click(rowOf("Ready", "Greet by name"));
  await settle();
  await settle();
  assert.equal($("#test-step")?.getAttribute("data-state"), "running", "the running step is still shown as running");
  const texts = shell.get().messages.map((m) => m.text || "");
  assert.ok(texts.includes("Running the Unit suite."), `the running task keeps its earlier messages, got: ${JSON.stringify(texts)}`);
  assert.ok(texts.includes("Unit passed."), "and those that came after Save and close");
});
