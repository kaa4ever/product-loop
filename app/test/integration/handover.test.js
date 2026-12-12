// Integration tests for the Handover step (modules/loop/): once "Git: Opening pull request" finishes, the task runner
// runs a handover agent on its own. It reads the task's code diff and leaves the user a short list of notes about
// the new feature (e.g. env vars to set before rolling out), under a link to the task's pull request. The step is
// the last one, below the pull request, looks like
// the task specification step, is expanded by default, and clicking it collapses it. With no notes, or when the
// agent fails, it says "Nothing to hand over". It cannot be run again. Tasks completed before the feature existed
// have no Handover step.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work. Every call the
// window makes to an agent or to git is recorded in `calls`, in order; agent runs are answered by hand.
// The fake handover API, as the main process has it:
//   handover.run(task)    runs the handover agent for the completed task ("completed/name"). Resolves with
//                         { result: { notes: [string], pullRequest } } or { error, pullRequest }. The main process
//                         saves the notes in the task folder ({ notes: [] } when the agent failed).
//   handover.items(task)  the handover saved for a task: { result: { notes, pullRequest } }, or { result: null } when the task
//                         has none (it was completed before this feature existed).
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const task = "ready/1-greet-by-name";
const completedTask = "completed/1-greet-by-name";
const notes = [
  "Set the GREETING_LOCALE env var before rolling out.",
  "An empty name falls back to \"there\" in the greeting.",
];

const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

let calls; // ["verify", "testing", "checkout", "commit:Write failing tests", ..., "merge", "handover:completed/name"]
let gitAnswers; // name -> answer for the next git call of that name
let tasks; // the task folders per status, as the fake main process has them
let saved; // task -> the handover the fake main process saved for it ({ notes })

function agentApi(name) {
  const api = {
    progress: null,
    pending: null,
    onProgress: (fn) => (api.progress = fn),
    run: () => {
      calls.push(name);
      return new Promise((resolve) => (api.pending = resolve));
    },
    stop: () => {},
  };
  return api;
}

const testingApi = Object.assign(agentApi("testing"), {
  openTask: async () => ({ result: "# Greet by name\n\nSays the name." }),
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
});
const testWritingApi = agentApi("testWriting");
const implementationApi = agentApi("implementation");
const reviewApi = agentApi("review");
const uatApi = agentApi("uat");

// The handover agent: like the main process, saves what it answered for the task it ran for.
const handoverApi = {
  pending: null,
  onProgress: () => {},
  run: (t) => {
    calls.push(`handover:${t}`);
    return new Promise((resolve) => {
      handoverApi.pending = (data) => {
        saved[t] = { notes: data?.result?.notes || [], pullRequest: data?.result?.pullRequest || data?.pullRequest || null };
        resolve(data);
      };
    });
  },
  stop: () => {},
  items: async (t) => ({ result: saved[t] || null }),
  saveItems: async () => ({}),
};
const apis = [testingApi, testWritingApi, implementationApi, reviewApi, uatApi, handoverApi];

const gitCall = (name, value) => async (arg) => {
  calls.push(name === "commit" ? `commit:${arg}` : name);
  const answer = gitAnswers[name];
  delete gitAnswers[name];
  return answer || value;
};

let shell, testing, loop, dropParked;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => JSON.parse(JSON.stringify(tasks)),
    completeTask: async (t) => {
      calls.push("merge");
      const answer = gitAnswers.merge;
      delete gitAnswers.merge;
      if (answer) return answer;
      const name = String(t).split("/")[1];
      tasks.ready = tasks.ready.filter((n) => n !== name);
      tasks.completed = [name, ...tasks.completed];
      return { task: `completed/${name}` };
    },
    writing: anything(),
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    uat: uatApi,
    handover: handoverApi,
    git: {
      verify: gitCall("verify", {}),
      checkout: gitCall("checkout", { branch: "task/greet-by-name" }),
      resume: async () => ({}),
      commit: gitCall("commit", { sha: "abc" }),
      commits: async () => ({ result: [] }),
      onChanged: () => {},
    },
    setup: anything({ config: async () => ({ testSuites: [{ name: "Unit", command: "npm test" }] }) }),
  });
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.marked = marked;
  globalThis.DOMPurify = { sanitize: (s) => s };
  globalThis.TurndownService = TurndownService;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const preact = await import("preact");
  ({ shell, dropParked } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  loop = await import("../../modules/loop/renderer.js");
  const { html } = await import("../../ui/shell.js");
  calls = [];
  gitAnswers = {};
  saved = {};
  tasks = { drafts: [], ready: [], completed: [] };
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  calls = [];
  gitAnswers = {};
  saved = {};
  tasks = { drafts: [], ready: ["1-greet-by-name", "4-dark-mode"], completed: ["2-old-feature", "5-older-feature"] };
  dropParked();
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null, running: null, statuses: {} });
  await settle();
  await testing.open(task);
  await settle();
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
  calls = [];
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const handoverStep = () => $("#handover-step");
const textOf = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
const itemsOf = (el) => (el ? [...el.querySelectorAll("li")].map(textOf) : []);
const isExpanded = () => handoverStep().getAttribute("aria-expanded") === "true";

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
const written = { result: { ok: true, summary: "Wrote 1 test.", tests: [{ suite: "Unit", file: "t.js", name: "n", scenario: "s", state: "red" }], otherFailures: [] } };
const built = { result: { ok: true, summary: "Built it.", failures: [] } };
const approved = { result: { ok: true, sentBack: false, summary: "Approved.", issues: [], testGaps: [] } };
const noBugs = { result: { ok: true, sentBack: false, summary: "No bugs.", bugs: [] } };

// Runs the open task's loop up to Code Review, which is waiting for its answer. Resolves with { run }: the loop.
async function runToReview() {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, passedTests);
  await answer(testWritingApi, written);
  await answer(implementationApi, built);
  await answer(uatApi, noBugs);
  assert.ok(reviewApi.pending, "Code Review is running");
  return { run };
}

// Runs the open task's loop through the merge; the handover agent is then running. Resolves with { run }.
async function runToHandover() {
  const { run } = await runToReview();
  await answer(reviewApi, approved);
  await settle();
  return { run };
}

// --- After the merge -----------------------------------------------------------------

test("once the merge to main finishes, the handover agent runs for the completed task, and its notes show in an expanded Handover step", async () => {
  const { run } = await runToHandover();
  assert.deepEqual(calls.slice(-2), ["merge", `handover:${completedTask}`], "the handover runs right after the merge, for the completed task");

  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();

  assert.equal(calls.filter((c) => c.startsWith("handover")).length, 1, "the handover agent runs once");
  assert.equal(shell.get().active, completedTask);
  const ids = $$(".steps > .step").map((el) => el.id).filter(Boolean);
  assert.equal(ids.at(-1), "handover-step", "Handover is the last step, below Git: Opening pull request");
  assert.equal(textOf(handoverStep().querySelector(".step-head h2")), "Handover");
  assert.equal(isExpanded(), true, "the step is expanded by default");
  assert.deepEqual(itemsOf(handoverStep()), notes, "the notes are shown as a list");
  assert.ok(!textOf(handoverStep()).includes("Nothing to hand over"));
});

test("while the handover agent runs, the Handover step shows nothing and the loop has not ended", async () => {
  const { run } = await runToHandover();
  let ended = false;
  run.then(() => (ended = true));
  await settle();

  assert.ok(handoverApi.pending, "the handover agent is running");
  assert.equal(ended, false, "the loop waits for the handover");
  assert.notEqual(handoverStep()?.getAttribute("data-state"), "done", "the step does not show as done yet");
  assert.deepEqual(itemsOf(handoverStep()), [], "no notes are shown");
  assert.ok(!textOf(handoverStep()).includes("Nothing to hand over"), "it does not say there is nothing to hand over yet");

  await answer(handoverApi, { result: { notes } });
  await run;
  assert.equal(ended, true);
});

test("the Handover step links to the task's pull request above the notes, also after the task is opened again", async () => {
  const pullRequest = "https://github.com/acme/app/pull/12";
  const { run } = await runToHandover();
  await answer(handoverApi, { result: { notes, pullRequest } });
  await run;
  await settle();

  const items = itemsOf(handoverStep());
  assert.equal(items[0], `Review and merge the pull request: ${pullRequest}`, "the pull request comes first");
  assert.deepEqual(items.slice(1), notes);
  const link = handoverStep().querySelector("li a");
  assert.equal(link.getAttribute("href"), pullRequest);
  assert.equal(link.getAttribute("target"), "_blank", "it opens in the browser");
  click(link);
  await settle();
  assert.equal(isExpanded(), true, "clicking the link does not collapse the step");

  await testing.open("ready/4-dark-mode");
  await settle();
  await testing.open(completedTask);
  await settle();
  assert.equal(itemsOf(handoverStep())[0], `Review and merge the pull request: ${pullRequest}`, "the saved pull request is shown");
});

test("with a pull request and no notes, the Handover step shows only the link", async () => {
  const pullRequest = "https://github.com/acme/app/pull/3";
  const { run } = await runToHandover();
  await answer(handoverApi, { error: "The handover agent crashed.", pullRequest });
  await run;
  await settle();

  assert.deepEqual(itemsOf(handoverStep()), [`Review and merge the pull request: ${pullRequest}`]);
  assert.ok(!textOf(handoverStep()).includes("Nothing to hand over"));
});

test("clicking the Handover step collapses it, and clicking it again expands it", async () => {
  const { run } = await runToHandover();
  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();
  assert.equal(isExpanded(), true);

  click(handoverStep().querySelector(".step-head"));
  await settle();
  assert.equal(isExpanded(), false, "the step is collapsed");
  assert.ok(!textOf(handoverStep()).includes(notes[0]), "the notes are hidden");

  click(handoverStep().querySelector(".step-head"));
  await settle();
  assert.equal(isExpanded(), true, "the step is expanded again");
  assert.deepEqual(itemsOf(handoverStep()), notes);
});

test("when the handover agent has nothing for the user, the step says \"Nothing to hand over\"", async () => {
  const { run } = await runToHandover();
  await answer(handoverApi, { result: { notes: [] } });
  await run;
  await settle();

  assert.equal(isExpanded(), true);
  assert.ok(textOf(handoverStep()).includes("Nothing to hand over"));
  assert.deepEqual(itemsOf(handoverStep()), []);
});

test("when the handover agent fails, the step says \"Nothing to hand over\" and the task stays completed", async () => {
  const { run } = await runToHandover();
  await answer(handoverApi, { error: "The handover agent crashed." });
  await run;
  await settle();

  assert.equal(shell.get().active, completedTask, "the task is still completed");
  assert.ok(tasks.completed.includes("1-greet-by-name"));
  assert.ok(handoverStep(), "the Handover step is shown");
  assert.ok(textOf(handoverStep()).includes("Nothing to hand over"));
  assert.deepEqual(itemsOf(handoverStep()), []);
});

// --- When the loop stops before the merge ------------------------------------------------

test("when the merge to main does not finish, the handover agent does not run, and it runs once a retried merge finishes", async () => {
  gitAnswers.merge = { error: "Merge conflict in src/a.js." };
  const { run } = await runToReview();
  await answer(reviewApi, approved);
  await run;
  await settle();

  assert.equal(calls.at(-1), "merge");
  assert.ok(!calls.some((c) => c.startsWith("handover")), "the handover agent did not run");
  assert.equal(handoverApi.pending, null);
  assert.ok(handoverStep(), "the Handover step is shown, waiting");
  assert.deepEqual(itemsOf(handoverStep()), []);
  assert.ok(!textOf(handoverStep()).includes("Nothing to hand over"), "the step was skipped, not run");

  // The user resolved the conflict and runs the loop again: the merge is retried, then the handover runs.
  const retry = loop.startLoop();
  await settle();
  await settle();
  assert.deepEqual(calls.slice(-2), ["merge", `handover:${completedTask}`], "the handover runs after the retried merge");
  await answer(handoverApi, { result: { notes } });
  await retry;
  await settle();
  assert.deepEqual(itemsOf(handoverStep()), notes);
});

test("when an earlier step fails, neither the merge nor the handover runs", async () => {
  const { run } = await runToReview();
  const issue = { kind: "test-gaming", file: "src/a.js", problem: "Only Ann." };
  await answer(reviewApi, { result: { ok: false, sentBack: false, summary: "Still wrong.", issues: [issue], testGaps: [] } });
  await run;
  await settle();

  assert.equal(calls.at(-1), "review");
  assert.ok(!calls.some((c) => c.startsWith("handover")), "the handover agent did not run");
  assert.ok(handoverStep(), "the Handover step is shown, waiting");
  assert.ok(!textOf(handoverStep()).includes("Nothing to hand over"), "the step was skipped, not run");
});

// --- Opening a completed task ---------------------------------------------------------

test("a completed task opens with its saved handover notes in an expanded Handover step, and the handover does not run again", async () => {
  saved["completed/2-old-feature"] = { notes };
  await testing.open("completed/2-old-feature");
  await settle();
  await settle();

  assert.ok(handoverStep(), "the Handover step is shown");
  assert.equal(isExpanded(), true, "it is expanded");
  assert.deepEqual(itemsOf(handoverStep()), notes);

  const icon = handoverStep().querySelector(".step-icon");
  if (icon && !icon.disabled) click(icon);
  click(handoverStep().querySelector(".step-head"));
  click(handoverStep().querySelector(".step-head"));
  const loopButton = $(".loop-button");
  if (loopButton && !loopButton.disabled) click(loopButton);
  await settle();
  assert.deepEqual(calls.filter((c) => c.startsWith("handover")), [], "the handover agent does not run again");
});

test("a completed task whose saved handover has no notes says \"Nothing to hand over\"", async () => {
  saved["completed/2-old-feature"] = { notes: [] };
  await testing.open("completed/2-old-feature");
  await settle();
  await settle();

  assert.ok(handoverStep(), "the Handover step is shown");
  assert.ok(textOf(handoverStep()).includes("Nothing to hand over"));
});

test("a task completed before the Handover step existed has no Handover step, also right after a task that has one", async () => {
  saved["completed/2-old-feature"] = { notes };
  await testing.open("completed/2-old-feature");
  await settle();
  await settle();
  assert.deepEqual(itemsOf(handoverStep()), notes, "the task completed with a handover shows it");

  await testing.open("completed/5-older-feature");
  await settle();
  await settle();

  assert.equal(shell.get().active, "completed/5-older-feature");
  assert.ok($("#git-merge-step"), "its other steps are shown");
  assert.equal(handoverStep(), null, "it has no Handover step");
});

// --- In the background ------------------------------------------------------------------

test("a handover that finishes while the user is on another ready task stays with the completed task", async () => {
  const { run } = await runToReview();
  await testing.open("ready/4-dark-mode");
  await settle();
  assert.equal(shell.get().active, "ready/4-dark-mode");

  await answer(reviewApi, approved);
  assert.deepEqual(calls.slice(-2), ["merge", `handover:${completedTask}`], "the handover runs in the background after the merge");
  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();

  assert.equal(shell.get().active, "ready/4-dark-mode", "the user stays on the other task");
  assert.ok(!textOf($(".steps")).includes(notes[0]), "the other task does not show the notes");
  assert.notEqual(handoverStep()?.getAttribute("data-state"), "done", "the other task's Handover step has not run");

  await testing.open(completedTask);
  await settle();
  await settle();
  assert.equal(isExpanded(), true);
  assert.deepEqual(itemsOf(handoverStep()), notes, "the completed task shows its notes");
});

test("a handover that finishes after the user left the just-merged task stays with the completed task", async () => {
  const { run } = await runToHandover();
  assert.ok(handoverApi.pending, "the handover agent is running");
  await testing.open("ready/4-dark-mode");
  await settle();
  assert.equal(shell.get().active, "ready/4-dark-mode");

  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();

  assert.ok(!textOf($(".steps")).includes(notes[0]), "the other task does not show the notes");
  assert.notEqual(handoverStep()?.getAttribute("data-state"), "done", "the other task's Handover step has not run");

  await testing.open(completedTask);
  await settle();
  await settle();
  assert.equal(isExpanded(), true);
  assert.deepEqual(itemsOf(handoverStep()), notes, "the completed task shows its notes");
});

test("a handover runs after the merge even while the user is on a completed task that has saved notes", async () => {
  saved["completed/2-old-feature"] = { notes: ["old"] };
  const { run } = await runToReview();
  await testing.open("completed/2-old-feature");
  await settle();
  await settle();
  assert.equal(shell.get().active, "completed/2-old-feature");

  await answer(reviewApi, approved);
  await settle();
  assert.deepEqual(calls.slice(-2), ["merge", `handover:${completedTask}`], "the handover runs in the background right after the merge");
  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();

  assert.equal(shell.get().active, "completed/2-old-feature", "the user stays on the other completed task");
  assert.deepEqual(itemsOf(handoverStep()), ["old"], "the other completed task still shows its own notes");

  await testing.open(completedTask);
  await settle();
  await settle();
  assert.ok(handoverStep(), "the just-merged task has a Handover step");
  assert.equal(isExpanded(), true);
  assert.deepEqual(itemsOf(handoverStep()), notes, "the just-merged task shows its notes");
});

test("a handover runs after the merge even while the user is on a task completed before the Handover step existed", async () => {
  const { run } = await runToReview();
  await testing.open("completed/5-older-feature");
  await settle();
  await settle();
  assert.equal(shell.get().active, "completed/5-older-feature");

  await answer(reviewApi, approved);
  await settle();
  assert.deepEqual(calls.slice(-2), ["merge", `handover:${completedTask}`], "the handover runs in the background right after the merge");
  await answer(handoverApi, { result: { notes } });
  await run;
  await settle();

  assert.equal(shell.get().active, "completed/5-older-feature", "the user stays on the older task");
  assert.equal(handoverStep(), null, "the older task still has no Handover step");

  await testing.open(completedTask);
  await settle();
  await settle();
  assert.ok(handoverStep(), "the just-merged task has a Handover step");
  assert.deepEqual(itemsOf(handoverStep()), notes, "the just-merged task shows its notes");
});
