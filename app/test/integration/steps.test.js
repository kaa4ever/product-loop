// Integration tests for the step cards of a ready task ("Run test suite", "Write failing tests", "Implement"):
// their titles stay the same while they work, and their progress is listed as items below the title.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work
// whose agent runs are answered by hand (deferred promises) and whose progress is sent by the test.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const task = "ready/1-greet-by-name";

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

// An agent API whose run() waits until the test answers it, and whose progress the test sends.
function agentApi(extra = {}) {
  const api = {
    progress: null,
    pending: null,
    onProgress: (fn) => (api.progress = fn),
    run: () => new Promise((resolve) => (api.pending = resolve)),
    stop: () => {},
    ...extra,
  };
  return api;
}

const testingApi = agentApi({
  openTask: async () => ({ result: "# Greet by name\n\nThe greeting says the user's name." }),
  suites: async () => ({ result: [{ name: "Unit" }, { name: "Integration" }] }),
  ask: async () => ({ result: "" }),
});
const testWritingApi = agentApi();
const implementationApi = agentApi();
const reviewApi = agentApi();
const uatApi = agentApi();

let shell;
let testing;
let testWriting;
let implementation;
let reviewing;
let uat;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  const document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: [] }),
    writing: anything(),
    // Wrapped, so a call the window makes that a test does not answer (e.g. for a step's log) gets {}.
    testing: anything(testingApi),
    testWriting: anything(testWritingApi),
    implementation: anything(implementationApi),
    review: anything(reviewApi),
    uat: anything(uatApi),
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
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  testWriting = await import("../../modules/test-writing/renderer.js");
  implementation = await import("../../modules/implementation/renderer.js");
  reviewing = await import("../../modules/review/renderer.js");
  uat = await import("../../modules/uat/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Opens the ready task afresh before each test, with every step idle.
beforeEach(async () => {
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
  await testing.open(task);
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// --- Reading a step card ----------------------------------------------------------

const step = (id) => {
  const el = $(`#${id}`);
  assert.ok(el, `the step #${id} is in the window`);
  return el;
};
const titleOf = (id) => step(id).querySelector(".step-head h2").textContent.trim();
const isExpanded = (id) => step(id).getAttribute("aria-expanded") === "true";

function hasLiBetween(el, top) {
  for (let p = el.parentNode; p && p !== top; p = p.parentNode) if (p.nodeName === "LI") return true;
  return false;
}

// The list items directly under the step's title (not the sub-items inside them).
const itemsOf = (id) => {
  const el = step(id);
  return [...el.querySelectorAll("li")].filter((li) => !hasLiBetween(li, el));
};

// An item's own text, without the text of its sub-items.
function labelOf(li) {
  const copy = li.cloneNode(true);
  for (const list of [...copy.querySelectorAll("ul, ol")]) list.parentNode.removeChild(list);
  return copy.textContent.replace(/\s+/g, " ").trim();
}

const labelsOf = (id) => itemsOf(id).map(labelOf);
const itemOf = (id, label) => itemsOf(id).find((li) => labelOf(li).startsWith(label));
const subItemsOf = (li) => [...li.querySelectorAll("li")];

// --- Run test suite ---------------------------------------------------------------------

test("Run test suite keeps its title while running and lists the suites under a running progress item", async () => {
  assert.equal(titleOf("test-step"), "Run test suite");
  const run = testing.runTests();
  await settle();

  assert.equal(titleOf("test-step"), "Run test suite", "the title does not change while the tests run");
  assert.ok(isExpanded("test-step"), "the active step is expanded");
  const progress = itemOf("test-step", "Running tests");
  assert.ok(progress, `a "Running tests" item is listed, got: ${JSON.stringify(labelsOf("test-step"))}`);
  assert.equal(progress.getAttribute("data-state"), "running", "the progress item shows a spinner");
  const suites = subItemsOf(progress).map((li) => li.textContent.trim());
  assert.deepEqual(suites, ["Unit", "Integration"], "the suites are sub-items of the progress item");

  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [{ name: "Unit", passed: true }, { name: "Integration", passed: true }] } });
  assert.equal(await run, "passed");
  await settle();

  assert.equal(titleOf("test-step"), "Run test suite", "the title stays the same when done");
  assert.equal(step("test-step").getAttribute("data-state"), "passed", "the step icon shows the result");
  assert.equal(isExpanded("test-step"), false, "a step that succeeded collapses");

  click(step("test-step"));
  await settle();
  const labels = labelsOf("test-step");
  assert.equal(labels.at(-1), "Test completed", `the result is the last item, got: ${JSON.stringify(labels)}`);
  assert.equal(itemOf("test-step", "Running tests").getAttribute("data-state"), "passed", "the progress item is checked when done");
});

test("a failed Run test suite adds Test failed as the last item, stays open, and running again keeps the earlier run viewable", async () => {
  const first = testing.runTests();
  await settle();
  testingApi.pending({ result: { passed: false, summary: "Unit fails.", suites: [{ name: "Unit", passed: false }, { name: "Integration", passed: true }] } });
  assert.equal(await first, "failed");
  await settle();

  assert.equal(titleOf("test-step"), "Run test suite");
  assert.equal(step("test-step").getAttribute("data-state"), "failed");
  assert.ok(isExpanded("test-step"), "a failed step stays open");
  let labels = labelsOf("test-step");
  assert.equal(labels.at(-1), "Test failed", `the result is the last item, got: ${JSON.stringify(labels)}`);
  assert.equal(itemOf("test-step", "Running tests").getAttribute("data-state"), "failed", "the progress item shows a cross");

  const second = testing.runTests();
  await settle();
  labels = labelsOf("test-step");
  assert.equal(labels.at(-1), "Running tests", `the new run's progress item is the last item, got: ${JSON.stringify(labels)}`);
  assert.equal(itemsOf("test-step").at(-1).getAttribute("data-state"), "running");
  assert.ok(labels.includes("Test failed"), `the earlier run's items are kept and still shown, got: ${JSON.stringify(labels)}`);
  assert.equal(titleOf("test-step"), "Run test suite");

  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [] } });
  await second;
  await settle();
});

test("a step's icon is not a button: clicking it neither starts nor stops the step", async () => {
  for (const id of ["test-step", "write-tests-step", "implement-step"]) {
    assert.ok(step(id).querySelector(".step-icon"), `#${id} shows its icon`);
    assert.equal(step(id).querySelector("button"), null, `#${id} has no button`);
  }

  testingApi.pending = null;
  click(step("test-step").querySelector(".step-icon"));
  await settle();
  assert.equal(step("test-step").getAttribute("data-state"), "idle", "clicking the icon does not run the tests");
  assert.equal(testingApi.pending, null, "no test agent was started");

  let stopped = 0;
  const realStop = testingApi.stop;
  testingApi.stop = () => stopped++;
  const run = testing.runTests();
  await settle();
  click(step("test-step").querySelector(".step-icon"));
  await settle();
  assert.equal(stopped, 0, "clicking the icon of a running step does not stop it");
  assert.equal(step("test-step").getAttribute("data-state"), "running");

  testingApi.stop = realStop;
  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [] } });
  await run;
  await settle();
});

test("the active step stays expanded when the user clicks its card", async () => {
  const run = testing.runTests();
  await settle();
  assert.ok(isExpanded("test-step"));

  click(step("test-step"));
  await settle();
  assert.ok(isExpanded("test-step"), "clicking the active step does not collapse it");
  assert.ok(itemOf("test-step", "Running tests"), "its progress items are still shown");

  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [] } });
  await run;
  await settle();
});

// --- Write failing tests ----------------------------------------------------------

const newTests = [
  { suite: "Unit", file: "test/unit/greet.test.js", name: "greets by name", scenario: "Says hi and the name." },
  { suite: "Integration", file: "test/integration/greet.test.js", name: "shows the name", scenario: "Shows the greeting in the window." },
];

test("Write failing tests keeps its title and lists the tests under both of its progress items", async () => {
  testing.store.set({ testState: "passed" });
  await settle();
  assert.equal(titleOf("write-tests-step"), "Write failing tests");

  const run = testWriting.writeTests(task);
  await settle();
  testWritingApi.progress({ kind: "tests", tests: newTests });
  await settle();

  assert.equal(titleOf("write-tests-step"), "Write failing tests", "the title does not change while writing");
  assert.ok(isExpanded("write-tests-step"));
  const writing = itemOf("write-tests-step", "Writing failing tests");
  assert.ok(writing, `a "Writing failing tests" item is listed, got: ${JSON.stringify(labelsOf("write-tests-step"))}`);
  assert.equal(writing.getAttribute("data-state"), "running");
  assert.equal(subItemsOf(writing).length, 2, "the written tests are sub-items of the writing item");
  assert.ok(writing.textContent.includes("Says hi and the name."));

  testWritingApi.progress({ kind: "phase", phase: "verifying" });
  await settle();

  assert.equal(titleOf("write-tests-step"), "Write failing tests", "the title does not change while checking");
  assert.equal(itemOf("write-tests-step", "Writing failing tests").getAttribute("data-state"), "passed", "writing is checked when done");
  assert.equal(subItemsOf(itemOf("write-tests-step", "Writing failing tests")).length, 2, "the tests stay under the writing item");
  const checking = itemOf("write-tests-step", "Checking that the new tests fail");
  assert.ok(checking, `a "Checking that the new tests fail" item is listed, got: ${JSON.stringify(labelsOf("write-tests-step"))}`);
  assert.equal(checking.getAttribute("data-state"), "running");
  assert.equal(subItemsOf(checking).length, 2, "the tests are sub-items of the checking item too");
  assert.ok(checking.textContent.includes("Shows the greeting in the window."));

  testWritingApi.pending({
    result: { ok: true, summary: "Wrote 2 tests.", tests: newTests.map((t) => ({ ...t, state: "red" })), otherFailures: [] },
  });
  assert.equal(await run, "done");
  await settle();

  assert.equal(titleOf("write-tests-step"), "Write failing tests", "the title stays the same when done");
  assert.equal(step("write-tests-step").getAttribute("data-state"), "done");
  assert.equal(isExpanded("write-tests-step"), false, "a step that succeeded collapses");

  click(step("write-tests-step"));
  await settle();
  const labels = labelsOf("write-tests-step");
  assert.equal(labels.at(-1), "Failing tests written", `the result is the last item, got: ${JSON.stringify(labels)}`);
});

test("Write failing tests succeeds without tests when the task is purely visual", async () => {
  testing.store.set({ testState: "passed" });
  await settle();

  const run = testWriting.writeTests(task);
  await settle();
  testWritingApi.pending({
    result: { ok: true, visualOnly: true, summary: "Only colours change.", tests: [], removed: [], otherFailures: [] },
  });
  assert.equal(await run, "done");
  await settle();

  assert.equal(step("write-tests-step").getAttribute("data-state"), "done");
  click(step("write-tests-step"));
  await settle();
  assert.ok(step("write-tests-step").textContent.includes("No tests needed: the task is purely visual."));
  const labels = labelsOf("write-tests-step");
  assert.equal(labels.at(-1), "Failing tests not needed", `the result is the last item, got: ${JSON.stringify(labels)}`);
});

test("Write failing tests succeeds without tests when the suites cannot test the task", async () => {
  testing.store.set({ testState: "passed" });
  await settle();

  const run = testWriting.writeTests(task);
  await settle();
  const untested = [{ behaviour: "The filter stays selected after going back.", reason: "The app's only suite is a linter." }];
  testWritingApi.pending({
    result: { ok: true, visualOnly: false, untested, summary: "Nothing can be tested.", tests: [], removed: [], otherFailures: [] },
  });
  assert.equal(await run, "done");
  await settle();

  assert.equal(step("write-tests-step").getAttribute("data-state"), "done");
  click(step("write-tests-step"));
  await settle();
  assert.ok(step("write-tests-step").textContent.includes("No tests possible: the test suites cannot test this task."));
  const labels = labelsOf("write-tests-step");
  assert.equal(labels.at(-1), "Failing tests not needed", `the result is the last item, got: ${JSON.stringify(labels)}`);
});

test("Write failing tests fails when no tests were written and the writer says neither visual nor untestable", async () => {
  testing.store.set({ testState: "passed" });
  await settle();

  const run = testWriting.writeTests(task);
  await settle();
  testWritingApi.pending({
    result: { ok: false, visualOnly: false, untested: [], summary: "No tests.", tests: [], removed: [], otherFailures: [] },
  });
  assert.equal(await run, "failed");
  await settle();

  assert.equal(step("write-tests-step").getAttribute("data-state"), "failed");
  assert.ok(step("write-tests-step").textContent.includes("No tests were written."));
});

// --- Implement --------------------------------------------------------------------

test("Implement keeps its title, keeps one item per round, and adds Implementation failed as the last item", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();
  assert.equal(titleOf("implement-step"), "Implement");

  const run = implementation.implement(task);
  await settle();
  implementationApi.progress({ kind: "phase", phase: "writing" });
  implementationApi.progress({ kind: "phase", phase: "testing" });
  implementationApi.progress({ kind: "tests", passed: false, failures: 1 });
  implementationApi.progress({ kind: "phase", phase: "fixing", round: 1 });
  await settle();

  assert.equal(titleOf("implement-step"), "Implement", "the title does not change while implementing");
  assert.ok(isExpanded("implement-step"));
  assert.deepEqual(labelsOf("implement-step"), ["Writing source code", "Running tests", "Fixing failing tests"]);

  implementationApi.pending({ result: { ok: false, summary: "Still failing.", failures: ["Unit: greets by name"] } });
  assert.equal(await run, "failed");
  await settle();

  assert.equal(titleOf("implement-step"), "Implement", "the title stays the same when it failed");
  assert.equal(step("implement-step").getAttribute("data-state"), "failed");
  assert.ok(isExpanded("implement-step"), "a failed step stays open");
  assert.deepEqual(labelsOf("implement-step"), ["Writing source code", "Running tests", "Fixing failing tests", "Implementation failed"]);
});

test("Implement lists the test writer checking tests the implementer says contradict the spec as an item", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();
  const run = implementation.implement(task);
  await settle();
  implementationApi.progress({ kind: "phase", phase: "writing" });
  implementationApi.progress({ kind: "phase", phase: "testing" });
  implementationApi.progress({ kind: "tests", passed: false, failures: 1 });
  implementationApi.progress({ kind: "phase", phase: "fixing", round: 1 });
  implementationApi.progress({ kind: "phase", phase: "checking-tests" });
  implementationApi.progress({ kind: "phase", phase: "testing" });
  await settle();
  assert.deepEqual(labelsOf("implement-step"), ["Writing source code", "Running tests", "Fixing failing tests", "Test writer checking tests", "Running tests"]);
  implementationApi.pending({ result: { ok: true, summary: "Built.", failures: [] } });
  assert.equal(await run, "done");
});

// --- Review -----------------------------------------------------------------------

test("Code Review is locked until the task passed UA Testing, lists each review and fix, and adds Approved as the last item", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  implementation.store.set({ state: "done" });
  await settle();
  assert.equal(titleOf("review-step"), "Code Review");
  assert.equal(step("review-step").getAttribute("data-state"), "locked", "locked until the task passed UA Testing");
  assert.equal(await reviewing.review(task), "idle", "it does not start before the task passed UA Testing");

  uat.store.set({ state: "done" });
  await settle();
  assert.equal(step("review-step").getAttribute("data-state"), "idle");

  const run = reviewing.review(task);
  await settle();
  reviewApi.progress({ kind: "phase", phase: "reviewing", round: 1 });
  reviewApi.progress({ kind: "review", approved: false, issues: 2 });
  reviewApi.progress({ kind: "phase", phase: "addressing", round: 1 });
  reviewApi.progress({ kind: "phase", phase: "testing" });
  reviewApi.progress({ kind: "tests", passed: true, failures: 0 });
  reviewApi.progress({ kind: "phase", phase: "reviewing", round: 2 });
  await settle();
  assert.ok(isExpanded("review-step"));
  assert.deepEqual(labelsOf("review-step"), ["Reviewing", "Addressing the review", "Running tests", "Reviewing"]);

  reviewApi.pending({ result: { ok: true, summary: "Approved.", issues: [], testGaps: [], failures: [] } });
  assert.equal(await run, "done");
  await settle();
  assert.equal(step("review-step").getAttribute("data-state"), "done");
  click(step("review-step"));
  await settle();
  assert.deepEqual(labelsOf("review-step"), ["Reviewing", "Addressing the review", "Running tests", "Reviewing", "Approved"]);
});

test("a failed Code Review adds Code Review failed as the last item", async () => {
  uat.store.set({ state: "done" });
  await settle();
  const run = reviewing.review(task);
  await settle();
  reviewApi.progress({ kind: "phase", phase: "reviewing", round: 1 });
  reviewApi.pending({ result: { ok: false, summary: "Overfitted.", issues: [{ kind: "test-gaming", file: "src/a.js", problem: "x" }], testGaps: [], failures: [] } });
  assert.equal(await run, "failed");
  await settle();
  assert.equal(step("review-step").getAttribute("data-state"), "failed");
  assert.deepEqual(labelsOf("review-step"), ["Reviewing", "Code Review failed"]);
});

// --- UA Testing -------------------------------------------------------------------

test("UA Testing is locked until the task is implemented, lists each hunt and fix, and adds No bugs found as the last item", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();
  assert.equal(titleOf("uat-step"), "UA Testing");
  assert.equal(step("uat-step").getAttribute("data-state"), "locked", "locked until the task is implemented");
  assert.equal(await uat.runUat(task), "idle", "it does not start before the task is implemented");

  implementation.store.set({ state: "done" });
  await settle();
  assert.equal(step("uat-step").getAttribute("data-state"), "idle");

  const run = uat.runUat(task);
  await settle();
  uatApi.progress({ kind: "phase", phase: "hunting", round: 1 });
  uatApi.progress({ kind: "hunt", bugs: 2 });
  uatApi.progress({ kind: "phase", phase: "fixing-bugs", round: 1 });
  uatApi.progress({ kind: "phase", phase: "testing" });
  uatApi.progress({ kind: "tests", passed: true, failures: 0 });
  uatApi.progress({ kind: "phase", phase: "hunting", round: 2 });
  await settle();
  assert.ok(isExpanded("uat-step"));
  assert.deepEqual(labelsOf("uat-step"), ["Hunting for bugs", "Fixing bugs", "Running tests", "Hunting for bugs"]);

  uatApi.pending({ result: { ok: true, summary: "No bugs.", bugs: [], failures: [] } });
  assert.equal(await run, "done");
  await settle();
  assert.equal(step("uat-step").getAttribute("data-state"), "done");
  click(step("uat-step"));
  await settle();
  assert.deepEqual(labelsOf("uat-step"), ["Hunting for bugs", "Fixing bugs", "Running tests", "Hunting for bugs", "No bugs found"]);
});

test("a failed UA Testing adds UA Testing failed as the last item", async () => {
  implementation.store.set({ state: "done" });
  await settle();
  const run = uat.runUat(task);
  await settle();
  uatApi.progress({ kind: "phase", phase: "hunting", round: 1 });
  uatApi.pending({ result: { ok: false, summary: "Off by one.", bugs: [{ title: "One too many", kind: "off-by-one", file: "src/a.js", specification: "x" }], failures: [] } });
  assert.equal(await run, "failed");
  await settle();
  assert.equal(step("uat-step").getAttribute("data-state"), "failed");
  assert.deepEqual(labelsOf("uat-step"), ["Hunting for bugs", "UA Testing failed"]);
});

// --- Log details ------------------------------------------------------------------
// A completed (passed or failed) step has a small "+ Log details" link at its bottom. It expands the
// step further to show the agent log for that step, and collapses it again.

// The "Log details" link in a step, or undefined.
const logLinkOf = (id) =>
  [...step(id).querySelectorAll("a, button, [role=button]")].find((el) => /^[+−] Log details/.test(el.textContent.trim()));
const sizeOf = (id) => step(id).querySelectorAll("*").length;

test("a passed step has a + Log details link at its bottom that expands and collapses the step's agent log", async () => {
  assert.equal(Boolean(logLinkOf("test-step")), false, "an idle step has no Log details link");
  const run = testing.runTests();
  await settle();
  assert.equal(Boolean(logLinkOf("test-step")), false, "a running step has no Log details link");
  testingApi.pending({ result: { passed: true, summary: "All pass.", suites: [{ name: "Unit", passed: true }] } });
  await run;
  await settle();

  click(step("test-step"));
  await settle();
  assert.ok(isExpanded("test-step"));
  const link = logLinkOf("test-step");
  assert.ok(link, "the completed step shows a Log details link");
  assert.equal(link.textContent.replace(/\s+/g, " ").trim(), "+ Log details");
  const all = [...step("test-step").querySelectorAll("*")];
  const items = itemsOf("test-step");
  assert.ok(all.indexOf(link) > all.indexOf(items.at(-1)), "the link is below the step's items");

  const collapsed = sizeOf("test-step");
  click(link);
  await settle();
  await settle();
  assert.ok(isExpanded("test-step"), "clicking the link does not collapse the step");
  assert.ok(sizeOf("test-step") > collapsed, "the step expands further to show the log");
  assert.ok(logLinkOf("test-step"), "the link is still there to collapse the log");

  click(logLinkOf("test-step"));
  await settle();
  assert.ok(isExpanded("test-step"), "collapsing the log does not collapse the step");
  assert.equal(sizeOf("test-step"), collapsed, "the log is collapsed again");
  assert.equal(logLinkOf("test-step").textContent.replace(/\s+/g, " ").trim(), "+ Log details");
});

test("a failed step has a + Log details link too", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  await settle();
  const run = implementation.implement(task);
  await settle();
  implementationApi.progress({ kind: "phase", phase: "writing" });
  await settle();
  assert.equal(Boolean(logLinkOf("implement-step")), false, "a running step has no Log details link");
  implementationApi.pending({ result: { ok: false, summary: "Still failing.", failures: ["Unit: greets by name"] } });
  assert.equal(await run, "failed");
  await settle();

  assert.ok(isExpanded("implement-step"), "a failed step stays open");
  const link = logLinkOf("implement-step");
  assert.ok(link, "the failed step shows a Log details link");
  const collapsed = sizeOf("implement-step");
  click(link);
  await settle();
  await settle();
  assert.ok(isExpanded("implement-step"));
  assert.ok(sizeOf("implement-step") > collapsed, "the step expands further to show the log");
});

test("a step whose last run was sent back to Implement, or that only has saved runs, still has a + Log details link", async () => {
  testing.store.set({ testState: "passed" });
  testWriting.store.set({ state: "done" });
  implementation.store.set({ state: "done" });
  reviewing.store.set({ state: "idle", open: true, history: [{ state: "done", items: [] }] });
  uat.store.set({ state: "idle", open: true, history: [{ state: "sent-back", items: [{ key: "1", phase: "hunting", state: "failed" }] }] });
  await settle();

  for (const id of ["review-step", "uat-step"]) {
    assert.ok(isExpanded(id));
    const link = logLinkOf(id);
    assert.ok(link, `${id} shows a Log details link`);
    assert.equal(link.textContent.replace(/\s+/g, " ").trim(), "+ Log details");
  }

  uat.store.set({ state: "working" });
  await settle();
  assert.equal(Boolean(logLinkOf("uat-step")), false, "a running step has no Log details link");
});
