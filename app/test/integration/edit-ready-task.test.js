// Integration tests for editing a ready task: the Edit button in the expanded "Task specification" card
// (modules/testing/components/SpecStep.js), left of the Copy button. Clicking it puts the task back in drafts and
// opens it in the editor with its current specification, which then goes through the usual review to become ready
// again. A task with progress is reset first, like the revert button does, after a warning the user can cancel.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work in place of the
// main process. The warning may be asked in the window (window.confirm) or by the main process (revertTask, or a
// new call for editing the task): every such call is recorded in `calls`, and `answers` says what the user picks.
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const task = "ready/1-greet-by-name";
const draft = "drafts/1-greet-by-name";
const spec = "# Greet by name\n\nThe greeting says the user's name.";
const template = "# Something new\n\nFill this out.";
const specFile = (t) => `.product-loop/tasks/${t}/1-specification.md`;

let calls; // ["confirm", "revert:ready/1-greet-by-name", "work.editTask", "writing.openTask:drafts/1-greet-by-name", ...]
let answers; // { warning: "cancel" } cancels any warning; { edit: "cancel" } cancels a new call for editing the task
let savedRuns; // the Run test suite runs saved in the task folder, as testing.items answers them
let commitList; // what window.work.git.commits answers

// Every call the window makes to the main process that this file does not know is recorded. Such a call is how the
// window may put the task back in drafts: it answers with the task moved there, or cancelled when the user cancels.
const editAnswer = () =>
  answers.edit === "cancel"
    ? { cancelled: true }
    : { task: draft, result: spec, specification: spec, file: specFile(draft), moved: true, edited: true, reverted: true };

const recording = (prefix, known) =>
  new Proxy(known, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async (...args) => {
        calls.push(`${prefix}.${name}`);
        return editAnswer();
      };
    },
  });

const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

function agentApi(name) {
  const api = {
    pending: null,
    onProgress: () => {},
    run: () => {
      calls.push(name);
      return new Promise((resolve) => (api.pending = resolve));
    },
    stop: () => {},
  };
  return api;
}

const testingApi = Object.assign(agentApi("testing"), {
  openTask: async (name) => ({ result: spec, task: name }),
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
  items: async (t) => ({ result: t === task && savedRuns.length ? { runs: savedRuns } : null }),
  saveItems: async () => ({}),
  log: async () => ({ result: [] }),
});
const testWritingApi = agentApi("testWriting");
const implementationApi = agentApi("implementation");
const reviewApi = agentApi("review");
const uatApi = agentApi("uat");
const apis = [testingApi, testWritingApi, implementationApi, reviewApi, uatApi];

const gitApi = {
  verify: async () => ({}),
  checkout: async () => ({ branch: "task/greet-by-name" }),
  resume: async () => ({}),
  commit: async () => ({ sha: "abc" }),
  commits: async () => ({ result: commitList }),
  onChanged: () => {},
};

// The writing module's main process side: a task opened in the editor has the current spec, something new the template.
const writingApi = recording("writing", {
  openTask: async (name) => {
    calls.push(`writing.openTask:${name}`);
    return { result: spec, task: name };
  },
  newTask: async () => {
    calls.push("writing.newTask");
    return { result: template };
  },
  ask: async () => ({ result: "An answer." }),
  submitSpec: async (markdown) => {
    calls.push(`writing.submitSpec:${markdown}`);
    return { result: { needs_more_info: true, questions: [{ section: "Edge Cases", question: "What if the name is empty?" }], message: "A question first.", short_name: "greet-by-name" }, task: draft, file: specFile(draft) };
  },
  saveImage: async () => ({ error: "not in tests" }),
  pickImages: async () => [],
});

let window, document, shell, testing, loop, writing;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.confirm = () => {
    calls.push("confirm");
    return answers.warning !== "cancel";
  };
  window.work = recording("work", {
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: ["1-greet-by-name"], completed: [] }),
    saveReadyOrder: async (names) => ({ result: names }),
    revertTask: async (t) => {
      calls.push(`revert:${t}`);
      return answers.warning === "cancel" ? { cancelled: true } : { reverted: true, branch: "task/greet-by-name" };
    },
    completeTask: async (t) => ({ task: `completed/${t.split("/")[1]}` }),
    writing: writingApi,
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    uat: uatApi,
    handover: anything(),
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

  calls = [];
  answers = {};
  savedRuns = [];
  commitList = [];
  const preact = await import("preact");
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  loop = await import("../../modules/loop/renderer.js");
  writing = await import("../../modules/writing/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Opens the ready task afresh before each test, with its spec card collapsed and nothing run yet.
beforeEach(async () => {
  calls = [];
  answers = {};
  savedRuns = [];
  commitList = [];
  writing.endQA();
  writing.store.set({ current: null });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null, running: null });
  await settle();
  await testing.open(task, { reload: true });
  await settle();
  calls = [];
});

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

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// Answers the agent step that is waiting, then lets the loop go on.
async function answer(api, data) {
  assert.ok(api.pending, "the step is running");
  const resolve = api.pending;
  api.pending = null;
  resolve(data);
  await settle();
  await settle();
}

const passedTests = { result: { passed: true, summary: "All pass.", suites: [{ name: "Unit", passed: true }] } };

// The "Task specification" card.
function specCard() {
  const card = [...document.querySelectorAll(".step")].find((el) => el.querySelector(".step-head h2")?.textContent.trim() === "Task specification");
  assert.ok(card, "the Task specification card is in the window");
  return card;
}

const isExpanded = () => specCard().getAttribute("aria-expanded") === "true";

async function expand() {
  if (!isExpanded()) click(specCard());
  await settle();
  assert.ok(isExpanded(), "the Task specification card is expanded");
}

// The buttons in the card (not the card itself) whose label or tooltip matches.
const cardButtons = (pattern) =>
  [...specCard().querySelectorAll("button, [role=button]")].filter((el) => {
    if (el === specCard()) return false;
    return pattern.test(`${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`);
  });
const editButton = () => cardButtons(/edit/i)[0] || null;
const copyButton = () => cardButtons(/cop(y|ied)/i)[0] || null;

// Clicks the Edit button in the expanded card and waits for the window to follow.
async function clickEdit() {
  await expand();
  const button = editButton();
  assert.ok(button, "the expanded card has an Edit button");
  assert.equal(button.disabled, false, "the Edit button is enabled");
  click(button);
  for (let i = 0; i < 4; i++) await settle();
}

// The calls that warn the user about losing the progress, or reset it.
const warnings = () => calls.filter((c) => c === "confirm" || c.startsWith("revert:"));
// The new calls the window made to put the task back in drafts (or reset it there).
const editCalls = () => calls.filter((c) => /^(work|writing)\./.test(c) && !/^writing\.(openTask|newTask|submitSpec)/.test(c));

// The task is open in the editor as a draft, with its current specification, not the template.
function assertOpenAsDraft() {
  assert.equal(shell.get().view, "editor", "the editor is shown");
  assert.ok(String(shell.get().active).startsWith("drafts/"), `the task is now a draft, got ${shell.get().active}`);
  assert.ok(String(writing.store.get().current).startsWith("drafts/"), "the editor has the draft open");
  const editor = $("#editor");
  assert.ok(editor, "the editor is in the window");
  assert.ok(editor.textContent.includes("The greeting says the user's name."), `the editor has the current spec, got: ${editor.textContent}`);
  assert.ok(!editor.textContent.includes("Fill this out."), "the editor does not start from the template");
  assert.ok(!calls.includes("writing.newTask"), "no new task is started from the template");
}

// The task is still open as a ready task, and nothing was moved or opened in the editor.
function assertStillReady() {
  assert.equal(shell.get().view, "tests", "the ready task is still shown");
  assert.equal(shell.get().active, task, "the task is still in Ready");
  assert.equal($("#editor"), null, "the editor is not opened");
  assert.ok(!calls.some((c) => c.startsWith("writing.openTask:drafts/")), "no draft is opened");
}

// --- The Edit button ---------------------------------------------------------------------

test("the Edit button shows in the expanded Task specification body, left of the Copy button, not when collapsed", async () => {
  assert.equal(isExpanded(), false, "the card starts collapsed");
  assert.equal(editButton(), null, "a collapsed card has no Edit button");

  await expand();
  const edit = editButton();
  const copy = copyButton();
  assert.ok(edit, "the expanded card has an Edit button");
  assert.ok(copy, "the expanded card has a Copy button");
  assert.equal(specCard().querySelector(".step-head").contains(edit), false, "the Edit button is not in the card header");
  const buttons = [...specCard().querySelectorAll("button, [role=button]")];
  assert.ok(buttons.indexOf(edit) < buttons.indexOf(copy), "the Edit button comes before (left of) the Copy button");
});

test("a ready task has an Edit button, a completed task has none", async () => {
  await expand();
  assert.ok(editButton(), "the ready task has an Edit button");

  await testing.open("completed/1-greet-by-name");
  await settle();
  await expand();
  assert.ok(copyButton(), "the completed task's spec can still be copied");
  assert.equal(editButton(), null, "a completed task cannot be edited");
});

test("the Edit button is disabled while the task's loop runs, and enabled again once it stops", async () => {
  await expand();
  assert.equal(editButton()?.disabled, false, "the Edit button is enabled before the task runs");

  const run = loop.startLoop();
  await settle();
  assert.ok(testingApi.pending, "the tests are running");
  await expand();
  assert.ok(editButton(), "the Edit button is still shown");
  assert.equal(editButton().disabled, true, "the Edit button is disabled while the tests run");

  click(editButton());
  await settle();
  assert.equal(shell.get().view, "tests", "clicking the disabled button does nothing");
  assert.equal(shell.get().active, task);

  await answer(testingApi, { error: "Unit failed." });
  await run;
  await expand();
  assert.equal(editButton().disabled, false, "the Edit button is enabled again once the run is over");
});

// --- A task that has never run -----------------------------------------------------------

test("editing a task that has never run moves it to drafts and opens the editor with its current spec, without a warning", async () => {
  // Any warning would be cancelled: the task must still move.
  answers.warning = "cancel";
  await clickEdit();

  assert.deepEqual(warnings(), [], "no warning is shown and nothing is reverted");
  assertOpenAsDraft();
});

test("an edited task goes back through the usual review: the editor shows Submit, not Save and close", async () => {
  await clickEdit();
  assertOpenAsDraft();

  const foot = $(".editor-foot button");
  assert.equal(foot?.textContent.trim(), "Submit", "there is no shorter way back to Ready");
  assert.ok($(".chat #chat-input"), "the chat input is shown for the specification writer");

  click(foot);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(calls.some((c) => c.startsWith("writing.submitSpec:") && c.includes("The greeting says the user's name.")), "Submit sends the spec to the specification writer");
  assert.ok(shell.get().messages.some((m) => (m.text || "").includes("What if the name is empty?")), "the writer's questions are asked");
});

// --- A task with progress: warned first, like the revert button --------------------------
// Each way a task can have progress to lose (see hasProgress in modules/loop/renderer.js).

const progressCases = [
  {
    name: "a failed test run",
    async make() {
      const run = loop.startLoop();
      await settle();
      await answer(testingApi, { error: "Unit failed." });
      await run;
      assert.equal(testing.store.get().testState, "failed");
    },
    kept: () => assert.equal(testing.store.get().testState, "failed", "the failed run is kept"),
  },
  {
    name: "a partly passed run (tests passed, Write failing tests paused)",
    async make() {
      const run = loop.startLoop();
      await settle();
      await answer(testingApi, passedTests);
      assert.ok(testWritingApi.pending, "Write failing tests is running");
      loop.pauseLoop();
      await answer(testWritingApi, { stopped: true });
      await run;
      assert.equal(testing.store.get().testState, "passed");
    },
    kept: () => assert.equal(testing.store.get().testState, "passed", "the passed test run is kept"),
  },
  {
    name: "a first run paused during Run test suite",
    async make() {
      const run = loop.startLoop();
      await settle();
      loop.pauseLoop();
      await answer(testingApi, { stopped: true });
      await run;
      assert.equal(loop.started(), true, "the git check already ran");
    },
    kept: () => assert.equal(loop.started(), true, "the paused run's progress is kept"),
  },
  {
    name: "runs saved by an earlier session",
    async make() {
      savedRuns = [{ testState: "failed", suites: [{ key: "unit", name: "Unit", state: "failed" }] }];
      await testing.open(task, { reload: true });
      await settle();
      assert.equal(testing.store.get().history.length, 1);
    },
    kept: () => assert.equal(testing.store.get().history.length, 1, "the saved run is kept"),
  },
  {
    name: "a run cut off by an app restart",
    async make() {
      savedRuns = [{ testState: "running", suites: [{ key: "unit", name: "Unit", state: "running" }] }];
      await testing.open(task, { reload: true });
      await settle();
      assert.equal(testing.store.get().testState, "failed");
    },
    kept: () => assert.equal(testing.store.get().testState, "failed", "the cut-off run is kept"),
  },
  {
    name: "commits on the task branch only",
    async make() {
      commitList = [{ sha: "a".repeat(40), subject: "Write failing tests" }];
      await testing.open(task, { reload: true });
      await settle();
      assert.ok(loop.hasProgress(), "the commits count as progress");
    },
    kept: () => assert.ok(loop.hasProgress(), "the commits are kept"),
  },
];

for (const c of progressCases) {
  test(`with ${c.name}, cancelling the warning keeps the task in Ready with its progress`, async () => {
    await c.make();
    calls = [];
    answers.warning = "cancel";
    answers.edit = "cancel";
    await clickEdit();

    assert.ok(warnings().length + editCalls().length > 0, "the user is warned before the progress is lost");
    assertStillReady();
    c.kept();
    assert.ok(loop.hasProgress(), "the task still has its progress");
  });

  test(`with ${c.name}, confirming the warning resets the progress and opens the task as a draft`, async () => {
    await c.make();
    calls = [];
    await clickEdit();

    assert.ok(warnings().length + editCalls().length > 0, "the user is warned and the progress is reset");
    assertOpenAsDraft();
  });
}
