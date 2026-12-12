// Integration tests for the loop with git (modules/loop/, modules/git/): the git mini steps run between the
// steps in order, the reviewers send the task back to Implement, a halted task resumes on its branch, and
// the commit history sidebar lists the task's commits.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work. Every call
// the window makes to an agent or to git is recorded in `calls`, in order; agent runs are answered by hand.
const { test, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const task = "ready/1-greet-by-name";

const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

let calls; // ["verify", "testing", "checkout", "commit:Write failing tests", ...]
let gitAnswers; // name -> answer for the next git call of that name
let commitList; // what window.work.git.commits answers
let changed; // the window's git:changed listener
let serviceChecks; // for each services check, the agent and git calls made before it: calls.length
let serviceAnswers; // answers for the next services checks, in order; then { result: { checked: 1, started: [] } }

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
const apis = [testingApi, testWritingApi, implementationApi, reviewApi, uatApi];

const gitCall = (name, value) => async (arg) => {
  calls.push(name === "commit" ? `commit:${arg}` : name);
  const answer = gitAnswers[name];
  delete gitAnswers[name];
  return answer || value;
};
const gitApi = {
  verify: gitCall("verify", {}),
  checkout: gitCall("checkout", { branch: "task/greet-by-name" }),
  resume: async () => gitAnswers.resume || {},
  commit: gitCall("commit", { sha: "abc" }),
  commits: async () => ({ result: commitList }),
  onChanged: (fn) => (changed = fn),
};

const servicesApi = {
  ensure: async () => {
    serviceChecks.push(calls.length);
    return serviceAnswers.shift() || { result: { checked: 1, started: [] } };
  },
  stop: () => {},
  onProgress: () => {},
};

let shell, testing, loop, implementation;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: ["1-greet-by-name"], completed: [] }),
    revertTask: async (t) => {
      calls.push(`revert:${t}`);
      return gitAnswers.revert || { reverted: true, branch: "task/greet-by-name" };
    },
    completeTask: async (t) => {
      calls.push("merge");
      return gitAnswers.merge || { task: `completed/${t.split("/")[1]}` };
    },
    writing: anything(),
    testing: testingApi,
    testWriting: testWritingApi,
    implementation: implementationApi,
    review: reviewApi,
    uat: uatApi,
    git: gitApi,
    services: servicesApi,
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
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  loop = await import("../../modules/loop/renderer.js");
  implementation = await import("../../modules/implementation/renderer.js");
  const { html } = await import("../../ui/shell.js");
  calls = [];
  serviceChecks = [];
  serviceAnswers = [];
  gitAnswers = {};
  commitList = [];
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  calls = [];
  serviceChecks = [];
  serviceAnswers = [];
  gitAnswers = {};
  commitList = [];
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null, running: null });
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
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const stateOf = (id) => $(`#${id}`)?.getAttribute("data-state");
const labelsOf = (id) => [...$(`#${id}`).querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim());
const messages = () => shell.get().messages.map((m) => m.text || "").join("\n");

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
const issue = { kind: "test-gaming", file: "src/a.js", problem: "Only Ann." };
const sentBackByReview = { result: { ok: false, sentBack: true, summary: "Overfitted.", issues: [issue], testGaps: [] } };
const bug = { title: "Empty name", kind: "edge-case", file: "src/a.js", specification: "x" };
const sentBackByUat = { result: { ok: false, sentBack: true, summary: "A bug.", bugs: [bug] } };

// --- The steps in order ------------------------------------------------------------

test("the git mini steps are shown between the steps, in the order of the loop", () => {
  const ids = $$(".steps > .step").map((el) => el.id).filter(Boolean);
  assert.deepEqual(ids, [
    "git-verify-step", "services-step", "test-step", "git-checkout-step", "write-tests-step", "git-commit-tests-step",
    "implement-step", "git-commit-implement-step", "uat-step", "review-step", "git-merge-step", "handover-step",
  ]);
  for (const id of ids.filter((i) => i.startsWith("git-") || i === "services-step")) assert.ok($(`#${id}`).classList.contains("mini"), `${id} is a mini step`);
  assert.equal($("#git-verify-step h2").textContent, "Git: Verifying clean branch");
  assert.equal($("#git-checkout-step h2").textContent, "Git: Checking out task branch");
  assert.equal($("#git-commit-tests-step h2").textContent, "Git: Committing");
  assert.equal($("#git-merge-step h2").textContent, "Git: Opening pull request");
  assert.equal($("#services-step h2").textContent, "Starting services");
});

test("a clean run goes through every step and git step in order, and merges at the end", async () => {
  const run = loop.startLoop();
  await settle();
  assert.deepEqual(calls, ["verify", "testing"]);
  await answer(testingApi, passedTests);
  assert.deepEqual(calls.slice(2), ["checkout", "testWriting"]);
  await answer(testWritingApi, written);
  assert.deepEqual(calls.slice(4), ["commit:Write failing tests", "implementation"]);
  await answer(implementationApi, built);
  assert.deepEqual(calls.slice(6), ["commit:Implement", "uat"]);
  await answer(uatApi, noBugs);
  await answer(reviewApi, approved);
  await run;
  assert.deepEqual(calls.slice(8), ["review", "merge"]);
  assert.equal(shell.get().active, "completed/1-greet-by-name");
  assert.equal(stateOf("git-merge-step"), "done");
});

test("the task does not start, and nothing runs, when the project is not clean", async () => {
  gitAnswers.verify = { error: "The project has uncommitted changes. Commit or stash them first: a.js." };
  await loop.startLoop();
  await settle();
  assert.deepEqual(calls, ["verify"]);
  assert.equal(stateOf("git-verify-step"), "failed");
  assert.ok($("#git-verify-step").textContent.includes("uncommitted changes"), "the step shows the problem");
  assert.ok(messages().includes("uncommitted changes"));
  assert.equal($(".loop-button").disabled, false, "the user can try again after cleaning up");
});

test("no branch is checked out when the tests are not green", async () => {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, { result: { passed: false, summary: "Fails.", suites: [] } });
  await run;
  assert.deepEqual(calls, ["verify", "testing"]);
  assert.equal(stateOf("git-checkout-step"), "idle");
});

// --- Starting services --------------------------------------------------------------

test("the services are checked after the clean check, and again before each later step that runs the tests", async () => {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, passedTests);
  await answer(testWritingApi, written);
  await answer(implementationApi, built);
  await answer(uatApi, noBugs);
  await answer(reviewApi, approved);
  await run;
  // calls: verify, testing, checkout, testWriting, commit, implementation, commit, uat, review, merge
  assert.deepEqual(serviceChecks, [1, 3, 5, 7, 8], "after verify; before writing tests, Implement, UA Testing and Code Review");
});

test("a service that cannot be started stops the loop before the tests run, and the play button can try again", async () => {
  serviceAnswers.push({ error: "Could not start API (Docker): its start command exited with code 1:\nCannot connect to the Docker daemon" });
  await loop.startLoop();
  await settle();
  assert.deepEqual(calls, ["verify"], "the tests do not run");
  assert.equal(stateOf("services-step"), "failed");
  assert.ok($("#services-step").textContent.includes("Could not start API (Docker)"), "the step shows the problem");
  assert.ok(messages().includes("Cannot connect to the Docker daemon"), "the chat has the command's output");
  assert.equal(stateOf("test-step") === "failed", false, "the test suite is not marked failed");
  assert.equal($(".loop-button").disabled, false);

  const again = loop.startLoop();
  await settle();
  assert.equal(stateOf("services-step"), "done");
  assert.equal(calls.at(-1), "testing", "the next try goes on to the tests");
  await answer(testingApi, { result: { passed: false, summary: "Fails.", suites: [] } });
  await again;
});

test("the step says which services it started", async () => {
  serviceAnswers.push({ result: { checked: 2, started: ["Docker", "API"] } });
  const run = loop.startLoop();
  await settle();
  assert.ok($("#services-step").textContent.includes("Started Docker, API"), "the step's line stays after Run test suite clears the chat");
  await answer(testingApi, { result: { passed: false, summary: "Fails.", suites: [] } });
  await run;
});

test("a service that went down and cannot be started again stops the loop before Implement", async () => {
  serviceAnswers.push({ result: { checked: 1, started: [] } }, { result: { checked: 1, started: [] } }, { error: "API did not come up" });
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, passedTests);
  await answer(testWritingApi, written);
  await run;
  assert.ok(!calls.includes("implementation"), "Implement does not run");
  assert.equal(stateOf("services-step"), "failed");
  assert.equal(stateOf("implement-step") === "working", false);
});

// --- Going back to Implement -------------------------------------------------------

async function toUat() {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, passedTests);
  await answer(testWritingApi, written);
  await answer(implementationApi, built);
  return { run };
}

test("a review that sends the task back runs Implement, its commit, UA Testing and Code Review again, visibly", async () => {
  const { run } = await toUat();
  await answer(uatApi, noBugs);
  await answer(reviewApi, sentBackByReview);
  assert.equal(calls.at(-1), "implementation", "the loop is back at Implement");
  assert.equal(stateOf("implement-step"), "working", "Implement shows as running again");
  assert.ok($("#implement-step").textContent.includes("Sent back by Code Review"), "it says which reviewer sent it back");
  assert.equal($("#implement-step h2").textContent, "Implement");
  assert.ok(labelsOf("implement-step").includes("Implemented"), "the earlier pass stays readable");
  assert.ok(labelsOf("review-step").includes("Sent back to Implement"), "the review that sent it back stays readable");
  assert.equal(stateOf("uat-step"), "locked", "UA Testing waits for Implement again");
  assert.equal(stateOf("review-step"), "locked", "Code Review waits for UA Testing again");
  assert.ok(messages().includes("Code Review sent the task back to Implement"));

  implementationApi.progress({ kind: "rework", from: "review" });
  await answer(implementationApi, { ...built, from: "review" });
  assert.deepEqual(calls.slice(-2), ["commit:Code Review: Implement", "uat"]);
  await answer(uatApi, noBugs);
  assert.equal(calls.at(-1), "review");
  await answer(reviewApi, approved);
  await run;
  assert.equal(calls.at(-1), "merge");
});

test("UA Testing that sends the task back runs Implement, its commit and UA Testing again before Review", async () => {
  const { run } = await toUat();
  await answer(uatApi, sentBackByUat);
  assert.equal(calls.at(-1), "implementation");
  assert.ok(!calls.includes("review"), "Review does not run before UA Testing passes");
  assert.ok($("#implement-step").textContent.includes("Sent back by UA Testing"));
  assert.ok(labelsOf("uat-step").includes("Sent back to Implement"));
  assert.ok(messages().includes("UA Testing sent the task back to Implement"));
  await answer(implementationApi, { ...built, from: "uat" });
  assert.deepEqual(calls.slice(-2), ["commit:UA Testing: Implement", "uat"]);
  await answer(uatApi, noBugs);
  assert.equal(calls.at(-1), "review");
  await answer(reviewApi, approved);
  await run;
  assert.equal(calls.at(-1), "merge");
});

test("a reviewer that fails (go-back limit reached) stops the loop there", async () => {
  const { run } = await toUat();
  await answer(uatApi, noBugs);
  await answer(reviewApi, { result: { ok: false, sentBack: false, summary: "Still wrong.", issues: [issue], testGaps: [] } });
  await run;
  assert.equal(calls.at(-1), "review");
  assert.equal(stateOf("review-step"), "failed");
  assert.equal(implementation.store.get().state, "done", "nothing goes back to Implement");
});

// --- Resuming ------------------------------------------------------------------------

test("a halted task resumes on its branch without checking for a clean main or making the branch again", async () => {
  gitAnswers.resume = { branch: "task/greet-by-name" };
  const run = loop.startLoop();
  await settle();
  assert.deepEqual(calls, ["testing"], "Git: Verifying clean branch does not run again");
  assert.equal(stateOf("git-verify-step"), "done");
  await answer(testingApi, passedTests);
  assert.deepEqual(calls, ["testing", "testWriting"], "nor Git: Checking out task branch");
  await answer(testWritingApi, { stopped: true });
  await run;
});

test("a task whose branch cannot be checked out does not start", async () => {
  gitAnswers.resume = { error: "The task's branch task/greet-by-name no longer exists." };
  await loop.startLoop();
  assert.deepEqual(calls, []);
  assert.ok(messages().includes("no longer exists"));
});

// --- The commit history sidebar -----------------------------------------------------------

test("the commit history sidebar is always shown next to a task's steps, empty before the first commit", async () => {
  const side = $(".commits");
  assert.ok(side, "the sidebar is shown");
  assert.equal(side.querySelector(".col-head").textContent.trim(), "Commits");
  assert.equal(side.querySelectorAll(".commit").length, 0);
  assert.ok(side.textContent.includes("No commits yet"));
});

test("the sidebar lists the task's commits by their short message, and refreshes after each commit", async () => {
  commitList = [{ sha: "a".repeat(40), subject: "Write failing tests" }];
  changed();
  await settle();
  assert.deepEqual($$(".commits .commit-subject").map((el) => el.textContent), ["Write failing tests"]);
  commitList = [...commitList, { sha: "b".repeat(40), subject: "Implement" }, { sha: "c".repeat(40), subject: "Review: Implement" }];
  changed();
  await settle();
  assert.deepEqual($$(".commits .commit-subject").map((el) => el.textContent), ["Write failing tests", "Implement", "Review: Implement"]);
});

// --- Reverting a started task -------------------------------------------------------------

test("the revert button shows only once the task has been started, left of the play button", async () => {
  assert.equal($(".revert-button"), null, "a task that never ran has nothing to revert");
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, { error: "Unit failed." });
  await run;
  const head = $$(".test-view .content-head > *").map((el) => el.className);
  assert.deepEqual(head.slice(0, 3), ["", "revert-button", "loop-button"], "title, revert, play");
  assert.equal($(".revert-button").disabled, false);
});

test("the revert button is disabled while the loop runs", async () => {
  const run = loop.startLoop();
  await settle();
  assert.equal($(".revert-button").disabled, true);
  await answer(testingApi, { stopped: true });
  await run;
  assert.equal($(".revert-button").disabled, false);
});

test("reverting resets every step of the task, and says the branch was deleted", async () => {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, passedTests);
  await answer(testWritingApi, { error: "Could not write tests." });
  await run;
  assert.equal(stateOf("git-checkout-step"), "done");
  calls = [];
  await loop.revertTask();
  await settle();
  assert.deepEqual(calls, ["revert:ready/1-greet-by-name"]);
  assert.equal(shell.get().active, task);
  assert.equal(stateOf("git-verify-step"), "idle");
  assert.equal(stateOf("git-checkout-step"), "idle");
  assert.equal(testing.store.get().testState, "idle");
  assert.equal(loop.started(), false);
  assert.equal($(".revert-button"), null, "nothing is left to revert");
  assert.match(messages(), /reverted and its branch task\/greet-by-name deleted/);
});

test("a cancelled revert changes nothing", async () => {
  const run = loop.startLoop();
  await settle();
  await answer(testingApi, { error: "Unit failed." });
  await run;
  gitAnswers.revert = { cancelled: true };
  await loop.revertTask();
  await settle();
  assert.equal(testing.store.get().testState, "failed");
  assert.ok($(".revert-button"));
});
