// Integration tests for running the Ready queue: the play button right of the "Ready" title in the sidebar
// builds every ready task, one at a time, top-down in the order of Ready, in the background. While the
// queue runs, the button is a pause button. A task that fails (also for a git reason) stops the queue.
// While a single task runs, the queue cannot start; while the queue runs, single tasks cannot start.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work whose
// task folders are kept in `tasks`. Agent runs are answered by hand (deferred promises).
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
let runs; // the agent runs the window started, as "agent task": e.g. "testing ready/1-greet-by-name"
let stops; // the agent runs the window stopped
let gitAnswers; // git call name ("verify", "checkout", "commit", "merge") -> the answer for its next call
let gitCalls; // the git calls the window made: "verify", "checkout", "commit", "resume"

// An agent API whose run() waits until the test answers it.
function agentApi(name, extra = {}) {
  const api = {
    pending: null,
    onProgress: () => {},
    run: (task) => {
      runs.push(`${name} ${task}`);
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

const gitCall = (name, value) => async () => {
  gitCalls.push(name);
  const answer = gitAnswers[name];
  delete gitAnswers[name];
  return answer || value;
};
const gitApi = {
  verify: gitCall("verify", {}),
  checkout: gitCall("checkout", {}),
  resume: async () => {
    gitCalls.push("resume");
    return {};
  },
  commit: gitCall("commit", { sha: "abc" }),
  commits: async () => ({ result: [] }),
  onChanged: () => {},
};

let shell;
let refreshTasks;
let dropParked;
let writing;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  const document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => JSON.parse(JSON.stringify(tasks)),
    completeTask: async (task) => {
      completeCalls.push(task);
      const answer = gitAnswers.merge;
      delete gitAnswers.merge;
      if (answer) return answer;
      const name = String(task).split("/")[1];
      tasks.ready = tasks.ready.filter((n) => n !== name);
      tasks.completed = [name, ...tasks.completed];
      return { task: `completed/${name}` };
    },
    deleteTask: async () => ({ cancelled: true }),
    saveReadyOrder: async (names) => {
      tasks.ready = [...names];
      return {};
    },
    writing: anything({ openTask, newTask: async () => ({ result: "# New task\n", task: "" }) }),
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    uat: uatApi,
    git: gitApi,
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
  ({ shell, refreshTasks, dropParked } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  await import("../../modules/testing/renderer.js");
  writing = await import("../../modules/writing/renderer.js");
  await import("../../modules/loop/renderer.js");
  const { html } = await import("../../ui/shell.js");
  tasks = { drafts: [], ready: [], completed: [] };
  runs = [];
  stops = [];
  completeCalls = [];
  gitAnswers = {};
  gitCalls = [];
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  tasks = {
    drafts: ["3-a-draft"],
    ready: ["1-greet-by-name", "4-dark-mode", "6-sign-in"],
    completed: ["2-old-feature"],
  };
  completeCalls = [];
  runs = [];
  stops = [];
  gitAnswers = {};
  gitCalls = [];
  writing.store.set({ current: null, qa: null, accepted: false });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  dropParked(); // a task an earlier test ran in the background is not kept
  await refreshTasks();
  await settle();
});

// Ends any agent run a test left waiting (also the ones a still running queue starts next), so the
// next test starts with nothing running.
afterEach(async () => {
  for (let i = 0; i < 20; i++) {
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
const settleMany = async (n = 5) => {
  for (let i = 0; i < n; i++) await settle();
};

// Waits until fn() is true, failing with `message` after a while.
async function waitFor(fn, message) {
  for (let i = 0; i < 60; i++) {
    if (fn()) return;
    await settle();
  }
  assert.fail(message);
}

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// --- Reading the sidebar ----------------------------------------------------------------

const heads = () => $$(".sidebar .col-head");
const headText = (head) => head.querySelector("span")?.textContent.trim() ?? head.textContent.trim();

// The play (or pause) button right of the "Ready" title.
function queueButton() {
  const head = heads().find((h) => headText(h) === "Ready");
  assert.ok(head, "a Ready section is in the sidebar");
  const button = head.querySelector("button");
  assert.ok(button, "the Ready title has a button right of it");
  return button;
}
const labelOf = (button) => `${button.getAttribute("aria-label") || ""} ${button.getAttribute("title") || ""}`;
const isPause = (button) => /pause/i.test(labelOf(button));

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
const statusOf = (title, name) => rowOf(title, name).querySelector(".task-status")?.getAttribute("data-state") ?? null;

// --- Answering the agents -----------------------------------------------------------------

// Answers the next run of `api` with `answer`, once it has started.
async function answer(api, answerValue, name) {
  await waitFor(() => api.pending, `the ${name} agent runs`);
  const resolve = api.pending;
  api.pending = null;
  resolve(answerValue);
  await settle();
}

const passed = {
  testing: { result: { passed: true, summary: "All pass.", suites: [{ name: "Unit", passed: true }] } },
  testWriting: {
    result: {
      ok: true,
      summary: "Wrote 1 test.",
      tests: [{ suite: "Unit", file: "test/a.test.js", name: "works", scenario: "Works.", change: "new", state: "red" }],
      otherFailures: [],
    },
  },
  implementation: { result: { ok: true, summary: "Built it.", failures: [] } },
  uat: { result: { ok: true, summary: "No bugs.", bugs: [], failures: [] } },
  review: { result: { ok: true, summary: "Approved.", issues: [], testGaps: [], failures: [] } },
};

// Answers every step of the running task so that it passes and moves to Completed.
async function passTask() {
  await answer(testingApi, passed.testing, "testing");
  await answer(testWritingApi, passed.testWriting, "test writer");
  await answer(implementationApi, passed.implementation, "implementation");
  await answer(uatApi, passed.uat, "UA testing");
  await answer(reviewApi, passed.review, "review");
  await settleMany(3);
}

const ranTasks = () => [...new Set(runs.map((r) => r.split(" ")[1]))];

// --- The happy path --------------------------------------------------------------------------

test("the play button next to Ready builds every ready task top-down in the background, then goes back to play with Ready empty", async () => {
  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft");
  assert.equal(isPause(queueButton()), false, "the queue button is a play button before the queue runs");

  click(queueButton());
  await settle();
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  assert.deepEqual(runs, ["testing ready/1-greet-by-name"], "the top task in Ready runs first");
  assert.equal(shell.get().active, "drafts/3-a-draft", "the user stays on the draft");
  assert.equal(shell.get().view, "editor", "the screen does not switch");
  assert.equal(statusOf("Ready", "Greet by name"), "running", "the running task shows its running icon");
  assert.equal(isPause(queueButton()), true, "the queue button is a pause button while the queue runs");

  await passTask();
  assert.deepEqual(completeCalls, ["ready/1-greet-by-name"], "the first task is completed");
  await waitFor(() => ranTasks().length === 2, "the queue picks the next task");
  assert.deepEqual(ranTasks(), ["ready/1-greet-by-name", "ready/4-dark-mode"], "the second task in Ready runs next");
  assert.equal(statusOf("Ready", "Dark mode"), "running");
  assert.equal(isPause(queueButton()), true, "the queue button stays a pause button between tasks");

  await passTask();
  await waitFor(() => ranTasks().length === 3, "the queue picks the last task");
  assert.equal(ranTasks()[2], "ready/6-sign-in");
  await passTask();
  await settleMany();

  assert.deepEqual(completeCalls, ["ready/1-greet-by-name", "ready/4-dark-mode", "ready/6-sign-in"], "every task was built, in order");
  assert.deepEqual(namesOf("Ready"), [], "the Ready queue is empty");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
  assert.equal(queueButton().disabled, false, "the queue button can be clicked again");
  assert.equal(shell.get().running, null, "nothing runs anymore");
  assert.equal(shell.get().active, "drafts/3-a-draft", "the user is still on the draft");
});

// --- Changes to Ready while the queue runs ----------------------------------------------------

test("the queue follows Ready as it is now: a reordered queue and a draft moved into Ready while it runs", async () => {
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  assert.deepEqual(ranTasks(), ["ready/1-greet-by-name"]);

  // While the first task runs, Sign in is moved above Dark mode, and the draft is moved into Ready between them.
  tasks.drafts = [];
  tasks.ready = ["1-greet-by-name", "6-sign-in", "3-a-draft", "4-dark-mode"];
  await refreshTasks();
  await settle();

  await passTask();
  await waitFor(() => ranTasks().length === 2, "the queue picks the next task");
  assert.equal(ranTasks()[1], "ready/6-sign-in", "the queue follows the new order");

  await passTask();
  await waitFor(() => ranTasks().length === 3, "the queue picks the next task");
  assert.equal(ranTasks()[2], "ready/3-a-draft", "the task moved from Drafts is picked up at its place");

  await passTask();
  await waitFor(() => ranTasks().length === 4, "the queue picks the last task");
  assert.equal(ranTasks()[3], "ready/4-dark-mode");
  await passTask();
  await settleMany();
  assert.deepEqual(completeCalls, ["ready/1-greet-by-name", "ready/6-sign-in", "ready/3-a-draft", "ready/4-dark-mode"]);
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
});

// --- Failures stop the queue ----------------------------------------------------------------

test("a task that fails stops the whole queue: the next task does not start and the button goes back to play", async () => {
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  await answer(testingApi, passed.testing, "testing");
  await answer(testWritingApi, passed.testWriting, "test writer");
  await answer(implementationApi, { result: { ok: false, summary: "Still failing.", failures: ["Unit: works"] } }, "implementation");
  await settleMany(8);

  assert.deepEqual(ranTasks(), ["ready/1-greet-by-name"], "no other task starts after the failure");
  assert.deepEqual(completeCalls, [], "the failed task is not completed");
  assert.deepEqual(namesOf("Ready"), ["Greet by name", "Dark mode", "Sign in"], "the failed task stays at the top of Ready");
  assert.equal(shell.get().running, null, "nothing runs anymore");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
});

test("uncommitted changes on main stop the queue before any task is built", async () => {
  gitAnswers.verify = { error: "There are uncommitted changes on main." };
  click(queueButton());
  await settleMany(8);

  assert.ok(gitCalls.includes("verify"), "the queue tried to start the top task");
  assert.deepEqual(runs, [], "no agent runs: the task could not start, and the queue does not go on to the next task");
  assert.deepEqual(completeCalls, []);
  assert.equal(shell.get().running, null, "nothing runs");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
  assert.equal(queueButton().disabled, false, "the queue can be started again");
});

test("a merge conflict when merging a task into main stops the queue", async () => {
  gitAnswers.merge = { error: "Merge conflict in app/main.js." };
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  await passTask();
  await settleMany(8);

  assert.deepEqual(completeCalls, ["ready/1-greet-by-name"], "the merge was tried");
  assert.deepEqual(ranTasks(), ["ready/1-greet-by-name"], "the next task does not start after the merge failed");
  assert.equal(shell.get().running, null, "nothing runs anymore");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
});

// --- Pausing the queue ------------------------------------------------------------------------

test("the pause button next to Ready stops the running task and the queue", async () => {
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  await answer(testingApi, passed.testing, "testing");
  await waitFor(() => testWritingApi.pending, "the test writer runs");
  assert.equal(isPause(queueButton()), true);

  click(queueButton());
  await settle();
  assert.deepEqual(stops, ["testWriting"], "the running step is stopped");
  await answer(testWritingApi, { stopped: true }, "test writer");
  await settleMany(8);

  assert.deepEqual(ranTasks(), ["ready/1-greet-by-name"], "no other task starts after the pause");
  assert.deepEqual(completeCalls, []);
  assert.equal(shell.get().running, null, "nothing runs anymore");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
});

// --- Single tasks and the queue ---------------------------------------------------------------

test("while a single task runs the queue cannot start, and while the queue runs a single task cannot start", async () => {
  // A single task runs from its own play button.
  click(rowOf("Ready", "Dark mode"));
  await settleMany(2);
  click($(".loop-button"));
  await waitFor(() => runs.length > 0, "the single task runs");
  assert.deepEqual(runs, ["testing ready/4-dark-mode"]);
  assert.equal(queueButton().disabled, true, "the queue button is disabled while a single task runs");
  click(queueButton());
  await settleMany(2);
  assert.deepEqual(runs, ["testing ready/4-dark-mode"], "the queue does not start");

  // The single task is paused; the queue can start now.
  click($(".loop-button"));
  await answer(testingApi, { stopped: true }, "testing");
  await settleMany(3);
  assert.equal(queueButton().disabled, false, "the queue button is enabled once the single task is done");

  runs = [];
  click(rowOf("Tasks", "A draft"));
  await settle();
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  assert.deepEqual(runs, ["testing ready/1-greet-by-name"]);

  // Another ready task cannot be started while the queue runs.
  click(rowOf("Ready", "Sign in"));
  await settleMany(2);
  assert.equal(shell.get().active, "ready/6-sign-in");
  const play = $(".loop-button");
  assert.equal(play.disabled, true, "a single task's play button is disabled while the queue runs");
  click(play);
  await settleMany(2);
  assert.deepEqual(runs, ["testing ready/1-greet-by-name"], "the single task does not start");
});

// --- Resuming a task that was started earlier --------------------------------------------------

test("the queue resumes a task that was paused earlier from where it stopped", async () => {
  click(rowOf("Ready", "Greet by name"));
  await settleMany(2);
  click($(".loop-button"));
  await answer(testingApi, passed.testing, "testing");
  await waitFor(() => testWritingApi.pending, "the test writer runs");
  click($(".loop-button"));
  await answer(testWritingApi, { stopped: true }, "test writer");
  await settleMany(3);
  assert.equal(shell.get().running, null, "the task is paused");

  runs = [];
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue resumes the top task");
  assert.deepEqual(runs, ["testWriting ready/1-greet-by-name"], "the passed test suite does not run again: the paused step runs");
  assert.equal(isPause(queueButton()), true, "the queue runs");
});

test("the queue resumes a task it paused in the background from where it stopped, without the task being opened", async () => {
  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft");

  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  assert.deepEqual(runs, ["testing ready/1-greet-by-name"]);
  await answer(testingApi, passed.testing, "testing");
  await waitFor(() => testWritingApi.pending, "the test writer runs");

  click(queueButton());
  await answer(testWritingApi, { stopped: true }, "test writer");
  await settleMany(3);
  assert.equal(shell.get().running, null, "the queue is paused");
  assert.equal(shell.get().active, "drafts/3-a-draft", "the user is still on the draft");

  runs = [];
  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue resumes the top task");
  assert.equal(runs[0], "testWriting ready/1-greet-by-name", "the paused step runs first, not the test suite");
  assert.ok(!runs.some((r) => r.startsWith("testing ")), "the passed test suite does not run again");
  assert.equal(isPause(queueButton()), true, "the queue button is a pause button while the resumed task runs");
});

// --- Starting the queue again after a task failed in the background ---------------------------

test("starting the queue again after a merge conflict in the background retries the merge without rerunning the task's steps", async () => {
  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft");
  gitAnswers.merge = { error: "Merge conflict in app/main.js." };

  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  await passTask();
  await settleMany(8);
  assert.deepEqual(completeCalls, ["ready/1-greet-by-name"], "the merge was tried");
  assert.equal(shell.get().statuses["ready/1-greet-by-name"], "failed", "the task failed in the background");
  assert.equal(isPause(queueButton()), false, "the queue stopped");

  runs = [];
  completeCalls = [];
  click(queueButton());
  await waitFor(() => completeCalls.length > 0 || runs.length > 0, "the queue carries on the failed task");
  assert.deepEqual(runs, [], "the task's completed steps do not run again");
  assert.deepEqual(completeCalls, ["ready/1-greet-by-name"], "the merge is tried again");
  await waitFor(() => runs.length > 0, "the queue goes on to the next ready task");
  assert.deepEqual(ranTasks(), ["ready/4-dark-mode"], "only the next ready task runs");
  assert.ok(!namesOf("Ready").includes("Greet by name"), "the merged task left Ready");
});

test("starting the queue again after Implement failed in the background does not rerun the task's steps and stops again", async () => {
  click(rowOf("Tasks", "A draft"));
  await settle();
  assert.equal(shell.get().active, "drafts/3-a-draft");

  click(queueButton());
  await waitFor(() => runs.length > 0, "the queue starts the top task");
  await answer(testingApi, passed.testing, "testing");
  await answer(testWritingApi, passed.testWriting, "test writer");
  await answer(implementationApi, { result: { ok: false, summary: "x", failures: ["a"] } }, "implementation");
  await settleMany(8);
  assert.equal(shell.get().running, null, "the queue stopped");
  assert.equal(isPause(queueButton()), false);

  runs = [];
  click(queueButton());
  await settleMany(10);
  assert.deepEqual(runs, [], "no step runs again: the failed Implement blocks the loop");
  assert.deepEqual(completeCalls, []);
  assert.equal(shell.get().running, null, "nothing runs");
  assert.equal(isPause(queueButton()), false, "the queue button is back to play");
  assert.equal(shell.get().active, "drafts/3-a-draft", "the user is still on the draft");
});

// --- Tasks with runs saved in their folder from earlier ------------------------------------------

test("the queue keeps a task's earlier saved runs when it runs the task in the background", async () => {
  const earlier = { testState: "failed", suites: [{ key: "unit", name: "Unit", state: "failed" }] };
  const saves = [];
  testingApi.items = async (task) => ({ result: { runs: task === "ready/1-greet-by-name" ? [earlier] : [] } });
  testingApi.saveItems = async (task, items) => {
    saves.push({ task, runs: JSON.parse(JSON.stringify(items.runs)) });
    return {};
  };
  try {
    click(rowOf("Tasks", "A draft"));
    await settle();
    assert.equal(shell.get().active, "drafts/3-a-draft");

    click(queueButton());
    await waitFor(() => runs.length > 0, "the queue starts the top task");
    assert.deepEqual(runs, ["testing ready/1-greet-by-name"]);
    await waitFor(() => saves.length > 0, "the test suite step's runs are saved");

    const first = saves[0];
    assert.equal(first.task, "ready/1-greet-by-name");
    assert.equal(first.runs.length, 2, "the earlier saved run is saved again with the new run, not erased");
    assert.deepEqual(first.runs[0], earlier, "the earlier run comes first, as it was saved");
    assert.equal(first.runs[1].testState, "running", "the new run follows it");
  } finally {
    delete testingApi.items;
    delete testingApi.saveItems;
  }
});

test("the queue stops, without running any agent, on a task whose Implement step was cut off in an earlier session", async () => {
  // The app was closed while Implement ran for the top task: its last saved run is still working.
  const cutOff = { state: "working", items: [{ key: "writing", phase: "writing", state: "running" }], sentBackBy: null };
  implementationApi.items = async (task) => ({ result: { runs: task === "ready/1-greet-by-name" ? [cutOff] : [] } });
  try {
    click(rowOf("Tasks", "A draft"));
    await settle();
    assert.equal(shell.get().active, "drafts/3-a-draft");

    click(queueButton());
    await settleMany(10);

    assert.deepEqual(runs, [], "no agent runs: the failed Implement step blocks the task, as when it is opened");
    assert.deepEqual(completeCalls, []);
    assert.deepEqual(namesOf("Ready"), ["Greet by name", "Dark mode", "Sign in"], "the task stays at the top of Ready");
    assert.equal(shell.get().running, null, "nothing runs");
    assert.equal(isPause(queueButton()), false, "the queue button is back to play");
    assert.equal(shell.get().active, "drafts/3-a-draft", "the user is still on the draft");
  } finally {
    delete implementationApi.items;
  }
});

// --- Opening the task the queue is getting ready ---------------------------------------------------

// Opens the task at window.work.testing.openTask call number `slow` (1 is the first) only after `ms`.
function slowOpenTask(slow, ms) {
  let calls = 0;
  testingApi.openTask = async (name) => {
    calls++;
    if (calls === slow) await new Promise((resolve) => setTimeout(resolve, ms));
    return openTask(name);
  };
}

test("opening the top ready task while the queue is still reading it shows it running", async () => {
  slowOpenTask(1, 60); // the queue's read of the task
  try {
    click(rowOf("Tasks", "A draft"));
    await settle();
    assert.equal(shell.get().active, "drafts/3-a-draft");

    click(queueButton());
    await new Promise((resolve) => setTimeout(resolve, 5));
    click(rowOf("Ready", "Greet by name"));
    await waitFor(() => runs.includes("testing ready/1-greet-by-name"), "the queue starts the top task");
    await settle();

    assert.equal(shell.get().active, "ready/1-greet-by-name", "the task is open");
    assert.equal($(".loop-button")?.getAttribute("data-state"), "running", "the open task shows its loop running");
  } finally {
    testingApi.openTask = openTask;
  }
});

test("a task the queue starts while the user is still opening it opens running", async () => {
  slowOpenTask(1, 150); // the user's read of the task: the queue reads it and starts it meanwhile
  try {
    click(rowOf("Tasks", "A draft"));
    await settle();
    assert.equal(shell.get().active, "drafts/3-a-draft");

    click(rowOf("Ready", "Greet by name"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    click(queueButton());
    await waitFor(() => runs.includes("testing ready/1-greet-by-name"), "the queue starts the top task");
    assert.equal(shell.get().active, "drafts/3-a-draft", "the user's read of the task is still going");
    await waitFor(() => shell.get().active === "ready/1-greet-by-name", "the task opens");
    await settle();

    assert.equal($(".loop-button")?.getAttribute("data-state"), "running", "the open task shows its loop running");
  } finally {
    testingApi.openTask = openTask;
  }
});
