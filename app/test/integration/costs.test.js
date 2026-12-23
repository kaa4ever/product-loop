// Integration tests for the time, tokens and estimated cost of each phase: one line per phase above its
// "+ Log details" link (or where that link would have been), and the Summary below Commits in the right sidebar.
// The real window (ui/components/App.js) is rendered into a domino DOM and talks through the real preload.js to the
// real main process (main.js), in a temporary git project with fake `claude` and `gh` CLIs. `electron` is replaced by
// a stand-in that connects the two. So the tests check what the user sees, not how the numbers are measured or saved.
// The clock stands still, except when a command ends: each agent takes the seconds the test gives it, and each
// service command takes serviceSeconds.
const { test, before, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");
const { installFakeClaude } = require("./fake-claude");
const { installFakeGh } = require("./fake-gh");
const { startApp } = require("./electron-app");

const fake = installFakeClaude();
const gh = installFakeGh();

const task = "ready/greet-by-name";
const spec = "# Greet by name\n\nThe greeting says the user's name.\n";

// --- The clock ----------------------------------------------------------------------
const RealDate = Date;
let now = RealDate.parse("2026-12-08T12:00:00.000Z");
let agentSeconds = []; // how long each of the next agent runs takes
let serviceSeconds = 0; // how long each service command takes

globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [now]));
  }
  static now() {
    return now;
  }
};
const clockStart = now;
performance.now = () => now - clockStart;

const realSpawn = childProcess.spawn;
childProcess.spawn = (command, ...rest) => {
  const child = realSpawn(command, ...rest);
  const seconds = command === "claude" ? agentSeconds.shift() || 0 : command === "/bin/sh" ? serviceSeconds : 0;
  // Added before the app's own listeners, so the time has passed when the app hears that the command ended.
  child.once("close", () => (now += seconds * 1000));
  return child;
};

// --- The main process ---------------------------------------------------------------
const handlers = {};
const windowListeners = {}; // channel -> what the window calls for each event of the main process
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-costs-user-data-"));

const webContents = {
  isDestroyed: () => false,
  send: (channel, ...args) => (windowListeners[channel] || []).forEach((fn) => fn({}, ...structuredClone(args))),
};

// Calls a handler the way the window does: what goes in and comes out is copied.
async function invoke(channel, ...args) {
  if (!handlers[channel]) throw new Error(`No handler registered for '${channel}'`);
  return structuredClone(await handlers[channel]({ sender: webContents }, ...structuredClone(args)));
}

let work; // what preload.js gives the window
const electronPath = require.resolve("electron");
const electronStandIn = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    app: { whenReady: () => new Promise(() => {}), on() {}, getPath: () => userData, quit() {}, exit() {} },
    ipcMain: { handle: (channel, fn) => (handlers[channel] = fn), on() {}, removeHandler: (channel) => delete handlers[channel] },
    dialog: {},
    shell: {},
    safeStorage: { isEncryptionAvailable: () => false },
    nativeImage: {},
    BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [{ isDestroyed: () => false, webContents }] },
    contextBridge: { exposeInMainWorld: (_name, api) => (work = api) },
    ipcRenderer: { invoke, on: (channel, fn) => (windowListeners[channel] ||= []).push(fn) },
    webUtils: { getPathForFile: () => "" },
  },
};
require.cache[electronPath] = electronStandIn;
const project = require("../../shared/project");
require("../../main");
require("../../preload");

// --- The project --------------------------------------------------------------------
let dir;
const file = (name) => path.join(dir, name);
const taskFile = (name, t = task) => `.product-loop/tasks/${t}/${name}`;
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => childProcess.execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();
const commitAll = (message) => {
  git("add", "-A");
  git("commit", "-q", "-m", message);
};

function makeProject() {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-costs-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write(".gitignore", "db-up\n");
  write("src/greet.js", "module.exports = () => 'hi';\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  write(taskFile("1-specification.md", "ready/dark-mode"), "# Dark mode\n\nThe window can be dark.\n");
  commitAll("first");
  git("init", "-q", "--bare", "-b", "main", dir + "-origin.git");
  git("remote", "add", "origin", dir + "-origin.git");
  git("push", "-q", "origin", "main");
}

function removeProject() {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(dir + "-origin.git", { recursive: true, force: true });
}

// --- The window ---------------------------------------------------------------------
let shellModule;
let writing;
let app = null; // the real app, in the test that restarts it

before(async () => {
  makeProject();
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = work;
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.marked = marked;
  globalThis.DOMPurify = { sanitize: (s) => s };
  globalThis.TurndownService = TurndownService;
  // Preact runs effects on the next frame (or only after 100 ms without one).
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const preact = await import("preact");
  shellModule = await import("../../ui/shell.js");
  const { App } = await import("../../ui/components/App.js");
  writing = await import("../../modules/writing/renderer.js");
  preact.render(shellModule.html`<${App} />`, document.getElementById("app"));
  await settle();
  removeProject();
});

beforeEach(async () => {
  makeProject();
  agentSeconds = [];
  serviceSeconds = 0;
  shellModule.dropParked();
  writing.endQA();
  writing.store.set({ current: null });
  shell().set({ view: "empty", active: null, messages: [], busy: false, inputMode: null, running: null, statuses: {} });
  await shellModule.refreshTasks();
  await settle();
});

afterEach(async () => {
  await app?.close();
  app = null;
  if (shell().get().running) await pause();
  await settle();
  gh.reset();
  removeProject();
});

after(() => {
  fake.cleanup();
  gh.cleanup();
  fs.rmSync(userData, { recursive: true, force: true });
});

const shell = () => shellModule.shell;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function until(condition, what) {
  for (const end = RealDate.now() + 20000; RealDate.now() < end; await settle()) if (await condition()) return;
  assert.fail(`timed out waiting until ${what}`);
}

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const textOf = (el) => el.textContent.replace(/\s+/g, " ").trim();

async function click(el, what) {
  assert.ok(el, `${what} is in the window`);
  assert.ok(!el.disabled, `${what} is enabled`);
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
  await settle();
}

// Opens a ready or completed task from the task list.
async function open(title) {
  await click($$(".sidebar .task-list li").find((li) => li.querySelector(".task-name")?.textContent.trim() === title), `the task "${title}"`);
  await until(() => $(".test-view h1")?.textContent.trim() === title, `"${title}" is open`);
  await settle();
}

const loopEnded = async () => {
  await until(() => !shell().get().running, "the loop has ended");
  await settle();
};
const play = () => click($(".loop-button"), "the play button");
async function pause() {
  await click($(".loop-button"), "the pause button");
  await loopEnded();
}

// Runs the open task's loop until it ends.
async function runLoop(agents) {
  queue(agents);
  await play();
  await loopEnded();
}

// --- The numbers in the window --------------------------------------------------------
const card = (title) => $$(".step.expandable").find((el) => el.querySelector("h2").textContent.trim() === title);
const costLine = /^(?:(?:\d+h )?(?:\d+m )?\d+s · )?\S+ input · \S+ output · \S+ cached · ~\$\d+\.\d\d$/;
const asLine = (text) => text.replace(/\s+/g, " ").replace(/ ?· ?/g, " · ").trim();

async function expanded(title) {
  assert.ok(card(title), `the step "${title}" is in the window`);
  if (card(title).getAttribute("aria-expanded") !== "true") await click(card(title), title);
  return card(title);
}

// The line with a step's time, tokens and cost, or null. The step is expanded first.
async function lineOf(title) {
  const el = [...(await expanded(title)).querySelectorAll("*")].find((e) => costLine.test(asLine(e.textContent)));
  return el ? asLine(el.textContent) : null;
}

const logLinkOf = (title) => [...card(title).querySelectorAll("a, button, [role=button]")].find((el) => /^\+ Log details/.test(textOf(el)));

// The Summary below the commits: { time, input, output, cached, cost }.
function summary() {
  const all = $$("*");
  const heading = all.find((el) => !el.children.length && el.textContent.trim() === "Summary");
  assert.ok(heading, "the window has a Summary section");
  assert.ok(all.indexOf(heading) > all.indexOf($(".commit-list")), "the Summary is below Commits");
  const text = textOf($(".main"));
  const found = text
    .slice(text.lastIndexOf("Summary"))
    .match(/Total time:\s*(.*?)\s*Tokens Input:\s*(.*?)\s*Tokens Output:\s*(.*?)\s*Tokens Cached:\s*(.*?)\s*Estimated cost:\s*(~\$\d+(?:\.\d+)?)/);
  assert.ok(found, `the Summary lists the time, the tokens and the cost, got: ${text.slice(text.lastIndexOf("Summary"))}`);
  const [, time, input, output, cached, cost] = found;
  return { time, input, output, cached, cost };
}
const tokensAndCost = () => {
  const { time, ...rest } = summary();
  return rest;
};

function assertZeroSummary(message) {
  const { time, input, output, cached, cost } = summary();
  assert.match(time, /^0[hms](?: 0[hms])*$/, message);
  assert.deepEqual([input, output, cached], ["0", "0", "0"], message);
  assert.equal(Number(cost.replace("~$", "")), 0, message);
}

// --- The agents -----------------------------------------------------------------------
// What Claude Code reports at the end of a run. duration_ms is not what the phase took: the app measures that itself.
// input, output and cached are in thousands of tokens. more: { written, helperCost }: thousands of tokens written to the
// cache, and the cost of a small helper model (used for the web), whose tokens are not in the run's usage.
// The fake CLI adds the total cost and modelUsage of the whole conversation.
const usedByModel = ([input, output, cached, cost, { written = 0, helperCost = 0 } = {}]) => ({
  "claude-opus": { inputTokens: input * 1000, outputTokens: output * 1000, cacheReadInputTokens: cached * 1000, cacheCreationInputTokens: written * 1000, webSearchRequests: 0, costUSD: cost },
  ...(helperCost && { "claude-haiku": { inputTokens: 40000, outputTokens: 2000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: helperCost } }),
});
const reported = (numbers) => {
  const [input, output, cached, , { written = 0 } = {}] = numbers;
  return {
    duration_ms: 5000,
    duration_api_ms: 4000,
    num_turns: 3,
    usage: { input_tokens: input * 1000, cache_creation_input_tokens: written * 1000, cache_read_input_tokens: cached * 1000, output_tokens: output * 1000 },
    model_usage_since_last_result: usedByModel(numbers),
  };
};
const resultLine = (fields, numbers) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", session_id: "{{session}}", ...reported(numbers), ...fields }) + "\n";

// An agent that answers and reports its numbers, after `seconds`.
const agent = (answer, numbers, seconds, writes = {}) => ({ seconds, response: { stdout: resultLine({ structured_output: answer }, numbers), writes } });
// What an agent has said before it is cut off, with the tokens of that one message: not its final numbers.
const halfway = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Working." }], usage: { input_tokens: 77000, cache_read_input_tokens: 77000, output_tokens: 7000 } } }) + "\n";
const hangs = (seconds) => ({ seconds, response: { stdout: halfway, hang: true } });
const crashes = (seconds) => ({ seconds, response: { stdout: halfway, stderr: "claude crashed", code: 1 } });
// An agent the app lost before its result, while Claude Code finished the run: its cost is in the conversation's total.
const isLost = (numbers, seconds) => ({ seconds, response: { stdout: halfway, stderr: "claude crashed", code: 1, unreported: usedByModel(numbers) } });

function queue(agents) {
  agentSeconds = agents.map((a) => a.seconds);
  fake.queue(agents.map((a) => a.response));
}

const greetTest = { suite: "Unit", file: "test/greet.test.js", name: "greets by name" };
const runsSuites = (passed) => ({ passed, summary: "Ran the suites.", suites: [{ name: "Unit", command: "npm test", passed }] });
const writesTests = { summary: "Wrote 1 test.", tests: [{ ...greetTest, scenario: "Says the name.", change: "new" }], removed: [], visualOnly: false, untested: [] };
const verifiesTests = (otherFailures = []) => ({ summary: "It fails.", tests: [{ ...greetTest, failed: true, rightReason: true, reason: "no name" }], otherFailures });
const allPass = { passed: true, summary: "All pass.", failures: [] };
const newTest = { "test/greet.test.js": "a failing test\n" };

// "Run test suite" that passes, and one that fails, which ends the loop. Both take 1m 12s.
const suitePasses = () => agent(runsSuites(true), [10, 1, 20, 0.05], 72);
const suiteFails = () => agent(runsSuites(false), [10, 1, 20, 0.05], 72);
const suiteLine = "1m 12s · 10k input · 1k output · 20k cached · ~$0.05";

// --- The phases -----------------------------------------------------------------------

test("every phase shows its time, tokens and cost, summed over its runs when the task was sent back, and the Summary adds them up", async () => {
  await open("Greet by name");
  await runLoop([
    suitePasses(),
    agent(writesTests, [40, 3, 100, 0.3], 600, newTest),
    agent(verifiesTests(), [10, 1, 20, 0.05], 90),
    agent({ summary: "Built it." }, [60, 5, 150, 0.4], 1760, { "src/greet.js": "first build\n" }),
    agent(allPass, [10, 1, 20, 0.05], 100),
    agent({ summary: "No bugs.", bugs: [] }, [20, 2, 60, 0.2], 410),
    agent({ approved: false, summary: "Hard to read.", issues: [{ kind: "code-quality", file: "src/greet.js", problem: "Convoluted." }], testGaps: [], instructions: "Simplify it." }, [30, 2, 80, 0.25], 500),
    agent({ summary: "Simplified it.", fixes: [] }, [20, 2, 50, 0.15], 300, { "src/greet.js": "second build\n" }),
    agent(allPass, [10, 1, 20, 0.05], 51),
    agent({ summary: "No bugs.", bugs: [] }, [10, 1, 40, 0.1], 215),
    agent({ approved: true, summary: "Good.", issues: [], testGaps: [], instructions: "" }, [20, 1, 60, 0.15], 214),
    agent({ notes: ["Set GREETING_LOCALE."] }, [10, 1, 30, 0.1], 47),
  ]);
  assert.equal(shell().get().active, "completed/greet-by-name", `the task is completed, the chat says: ${shell().get().messages.map((m) => m.text).join("\n")}`);

  const expected = {
    "Run test suite": suiteLine,
    "Write failing tests": "11m 30s · 50k input · 4k output · 120k cached · ~$0.35",
    Implement: "36m 51s · 100k input · 9k output · 240k cached · ~$0.65",
    "UA Testing": "10m 25s · 30k input · 3k output · 100k cached · ~$0.30",
    "Code Review": "11m 54s · 50k input · 3k output · 140k cached · ~$0.40",
    Handover: "47s · 10k input · 1k output · 30k cached · ~$0.10",
  };
  const total = { time: "1h 12m 39s", input: "250k", output: "21k", cached: "650k", cost: "~$1.85" };
  const lines = async () => {
    const shown = {};
    for (const title of Object.keys(expected)) shown[title] = await lineOf(title);
    return shown;
  };
  assert.deepEqual(await lines(), expected);
  assert.deepEqual(summary(), total);

  for (const title of Object.keys(expected).filter((t) => t !== "Handover")) {
    const text = asLine(card(title).textContent);
    assert.ok(logLinkOf(title), `${title} has a Log details link`);
    assert.ok(text.indexOf(expected[title]) < text.indexOf("+ Log details"), `the line of ${title} is above + Log details`);
  }

  await open("Dark mode");
  assertZeroSummary("another task has its own Summary");
  await open("Greet by name");
  assert.deepEqual(await lines(), expected, "the completed task still shows its lines when it is opened again");
  assert.deepEqual(summary(), total);

  assert.equal(git("status", "--porcelain", "-uall").trim(), "", "the project is clean, so the next task can start");
});

test("the time of a phase includes the services the app starts for it", async () => {
  write(".product-loop/config.json", JSON.stringify({
    testSuites: [{ name: "Unit", command: "npm test" }],
    services: [{ name: "Database", check: "true", start: "true" }],
  }));
  commitAll("services");
  serviceSeconds = 40;
  await open("Greet by name");
  await runLoop([
    suitePasses(),
    agent(writesTests, [40, 3, 100, 0.3], 600, newTest),
    agent(verifiesTests(["Unit: another test"]), [10, 1, 20, 0.05], 90),
  ]);
  assert.equal(await lineOf("Write failing tests"), "12m 10s · 50k input · 4k output · 120k cached · ~$0.35");
});

// --- Writing the specification ----------------------------------------------------------

test("writing the specification shows the tokens and cost of its agents without a time, and only those count in the Summary", async () => {
  queue([
    agent({ needs_more_info: true, questions: [{ section: "5. Edge Cases", question: "What if the name is empty?" }], message: "One question.", short_name: "say-goodbye" }, [30, 2, 100, 0.2], 300),
    agent({ specification: "# Say goodbye\n\nSays goodbye, also without a name.", message: "Merged." }, [20, 3, 150, 0.25], 300),
    agent({ has_issues: false, questions: [], message: "Clear." }, [10, 1, 50, 0.1], 300),
  ]);
  await click($$(".start-choice").find((el) => /Draft a new task/.test(el.textContent)), "Draft a new task");
  await until(() => $("#editor"), "the editor is open");
  $("#editor").innerHTML = "<h1>Say goodbye</h1><p>Says goodbye.</p>";
  $("#editor").dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  await click($("#submit"), "Submit");
  await until(() => /What if the name is empty/.test($("#messages").textContent) && !shell().get().busy, "the question is asked");
  await sendInChat("Leave it out.");
  await until(() => $("#save-and-close") && !$("#save-and-close").disabled, "the specification is accepted");
  await click($("#save-and-close"), "Save and close");
  await until(() => shell().get().tasks.ready.includes("say-goodbye"), "the task is ready");

  await open("Say goodbye");
  const specLine = "60k input · 6k output · 300k cached · ~$0.55";
  assert.equal(await lineOf("Task specification"), specLine);
  assert.match(summary().time, /^0/, "the time of writing the specification is not measured");
  assert.deepEqual(tokensAndCost(), { input: "60k", output: "6k", cached: "300k", cost: "~$0.55" });

  commitAll("the new task");
  await runLoop([suiteFails()]);
  assert.equal(await lineOf("Task specification"), specLine);
  assert.deepEqual(summary(), { time: "1m 12s", input: "70k", output: "7k", cached: "320k", cost: "~$0.60" });
});

test("the specification of a bug task shows the tokens and cost of every answer of the bug-hunter", async () => {
  queue([
    agent({ message: "Which screen?", specification: "" }, [30, 2, 100, 0.2], 300),
    agent({ message: "Found it.", specification: "# Wrong greeting\n\nThe greeting is wrong." }, [20, 3, 150, 0.25], 300),
  ]);
  await click($$(".start-choice").find((el) => /Fix a bug/.test(el.textContent)), "Fix a bug");
  await until(() => $("#chat-input"), "the chat is open");
  await sendInChat("Wrong greeting");
  await until(() => /Which screen/.test($("#messages").textContent) && !shell().get().busy, "the bug-hunter asks a question");
  await sendInChat("The first one.");
  await until(() => $("#save-and-close") && !$("#save-and-close").disabled, "the bug report is written");
  await click($("#save-and-close"), "Save and close");
  await until(() => shell().get().tasks.ready.includes("wrong-greeting"), "the bug task is ready");

  await open("Wrong greeting");
  assert.equal(await lineOf("Task specification"), "50k input · 5k output · 250k cached · ~$0.45");
});

// Writes a bug report in one conversation with the bug-hunter, which gives these answers, and resolves with the line of
// its specification. The last answer has the report; an agent without an answer shows its error in the chat.
async function specLineOfBugChat(agents) {
  queue(agents);
  await click($$(".start-choice").find((el) => /Fix a bug/.test(el.textContent)), "Fix a bug");
  await until(() => $("#chat-input"), "the chat is open");
  for (let i = 0; i < agents.length; i++) {
    await sendInChat(i ? "Here is more." : "Wrong greeting"); // the first message names the task
    await until(() => fake.queued() === agents.length - i - 1 && !shell().get().busy, `answer ${i + 1} is in`);
  }
  const resumed = fake.calls().map(({ args }) => args.includes("--resume"));
  assert.deepEqual(resumed, agents.map((_, i) => i > 0), "it is one conversation");
  await until(() => $("#save-and-close") && !$("#save-and-close").disabled, "the bug report is written");
  await click($("#save-and-close"), "Save and close");
  await until(() => shell().get().tasks.ready.includes("wrong-greeting"), "the bug task is ready");
  await open("Wrong greeting");
  return lineOf("Task specification");
}
const asks = { message: "Which screen?", specification: "" };
const reports = { message: "Found it.", specification: "# Wrong greeting\n\nThe greeting is wrong." };

test("a continued conversation adds only the cost of each new answer", async () => {
  assert.equal(await specLineOfBugChat([agent(asks, [10, 1, 50, 0.1], 60), agent(reports, [10, 1, 50, 0.1], 60)]), "20k input · 2k output · 100k cached · ~$0.20");
});

test("the cost of an answer that used the web includes the helper model", async () => {
  assert.equal(await specLineOfBugChat([agent(asks, [10, 1, 50, 0.1], 60), agent(reports, [10, 1, 50, 0.1, { helperCost: 0.05 }], 60)]), "20k input · 2k output · 100k cached · ~$0.25");
});

test("the cost of an agent that was lost is left out when its conversation goes on", async () => {
  const line = await specLineOfBugChat([agent(asks, [10, 1, 50, 0.1], 60), isLost([30, 3, 150, 0.3], 60), agent(reports, [10, 1, 50, 0.1], 60)]);
  assert.equal(line, "20k input · 2k output · 100k cached · ~$0.20");
});

test("tokens written to the cache count as input", async () => {
  assert.equal(await specLineOfBugChat([agent(reports, [10, 1, 50, 0.1, { written: 5 }], 60)]), "15k input · 1k output · 50k cached · ~$0.10");
});

async function sendInChat(text) {
  $("#chat-input").value = text;
  $("#chat-input").dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  $(".chat-foot").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

// --- Runs that do not finish --------------------------------------------------------------

test("a running phase shows no numbers, and once paused only the agent that did not finish is left out, also after the phase runs again", async () => {
  await open("Greet by name");
  queue([
    suitePasses(),
    agent(writesTests, [40, 3, 100, 0.3], 600, newTest),
    agent(verifiesTests(), [10, 1, 20, 0.05], 90),
    agent({ summary: "Built it." }, [60, 5, 150, 0.4], 900, { "src/greet.js": "first build\n" }),
    hangs(100),
  ]);
  await play();
  await until(() => fake.calls().length === 5, "the tester checks the implementation");
  await settle();
  assert.equal(await lineOf("Implement"), null, "no numbers are shown for a run that is still going");
  assert.deepEqual(summary(), { time: "12m 42s", input: "60k", output: "5k", cached: "140k", cost: "~$0.40" }, "the Summary has the finished phases only");

  await pause();
  assert.deepEqual(tokensAndCost(), { input: "120k", output: "10k", cached: "290k", cost: "~$0.80" }, "the implementer finished before the pause");

  await runLoop([
    agent({ summary: "Built it." }, [20, 2, 50, 0.15], 300, { "src/greet.js": "second build\n" }),
    agent(allPass, [10, 1, 20, 0.05], 51),
    crashes(10), // UA Testing fails, which ends the loop
  ]);
  assert.match((await lineOf("Implement")) || "no line", / · 90k input · 8k output · 220k cached · ~\$0\.60$/, "the line sums the paused run and the new one");
  assert.deepEqual(tokensAndCost(), { input: "150k", output: "13k", cached: "360k", cost: "~$1.00" });
});

test("a phase whose agent crashes shows the numbers of the agents that finished, and running it again after reopening the task adds to them", async () => {
  await open("Greet by name");
  await runLoop([suitePasses(), agent(writesTests, [40, 3, 100, 0.3], 600, newTest), crashes(90)]);
  assert.equal(card("Write failing tests").getAttribute("data-state"), "failed");
  assert.equal(await lineOf("Write failing tests"), "11m 30s · 40k input · 3k output · 100k cached · ~$0.30");
  assert.deepEqual(summary(), { time: "12m 42s", input: "50k", output: "4k", cached: "120k", cost: "~$0.35" });

  await open("Dark mode");
  await open("Greet by name");
  // Opened again, the task's loop starts with its test suite.
  await runLoop([suitePasses(), agent(writesTests, [20, 2, 50, 0.15], 200, newTest), crashes(41)]);
  assert.equal(await lineOf("Run test suite"), "2m 24s · 20k input · 2k output · 40k cached · ~$0.10");
  assert.equal(await lineOf("Write failing tests"), "15m 31s · 60k input · 5k output · 150k cached · ~$0.45");
  assert.deepEqual(summary(), { time: "17m 55s", input: "80k", output: "7k", cached: "190k", cost: "~$0.55" });
});

test("an agent that ends with an error but reports its numbers counts", async () => {
  await open("Greet by name");
  await runLoop([{ seconds: 72, response: { stdout: resultLine({ subtype: "error_during_execution", is_error: true, result: "API Error" }, [10, 1, 20, 0.05]), code: 1 } }]);
  assert.equal(card("Run test suite").getAttribute("data-state"), "failed");
  assert.equal(await lineOf("Run test suite"), suiteLine);
  assert.deepEqual(summary(), { time: "1m 12s", input: "10k", output: "1k", cached: "20k", cost: "~$0.05" });
});

// --- Older tasks, other tasks and restarts ---------------------------------------------------

test("runs from before this feature show no line and count as zero, even when their logs have the data, and a new run shows only its own numbers", async () => {
  write(taskFile("logs/tester.log"), `=== run · test · tester · 2026-12-01T10:00:00.000Z ===\n--- Input ---\nRun the tests.\n--- Output ---\n${resultLine({ structured_output: runsSuites(true) }, [500, 50, 700, 9])}`);
  write(taskFile("logs/test.items.json"), JSON.stringify({ runs: [{ testState: "passed", suites: [{ key: "unit", name: "Unit", state: "passed" }] }] }));
  commitAll("an older run");
  await open("Greet by name");
  assert.equal(await lineOf("Run test suite"), null);
  assert.ok(logLinkOf("Run test suite"), "the older run still has its Log details");
  assertZeroSummary("the older run is not in the Summary");

  await runLoop([suiteFails()]);
  assert.equal(await lineOf("Run test suite"), suiteLine);
  assert.deepEqual(summary(), { time: "1m 12s", input: "10k", output: "1k", cached: "20k", cost: "~$0.05" });
});

test("the numbers of a task that runs in the background are shown on that task only", async () => {
  await open("Greet by name");
  queue([suitePasses(), crashes(30)]);
  await play();
  await open("Dark mode");
  await loopEnded();
  assert.equal(await lineOf("Run test suite"), null, "the open task did not run");
  assertZeroSummary("the open task has no numbers");

  await open("Greet by name");
  assert.equal(await lineOf("Run test suite"), suiteLine);
  assert.deepEqual(tokensAndCost(), { input: "10k", output: "1k", cached: "20k", cost: "~$0.05" });
});

// Starts the app in the real Electron, without the stand-in.
function startRealApp() {
  delete require.cache[electronPath];
  const starting = startApp(dir); // looks up Electron before it waits for anything
  require.cache[electronPath] = electronStandIn;
  return starting;
}

test("the numbers are still shown after the app was restarted", async () => {
  await open("Greet by name");
  await runLoop([suiteFails()]);

  app = await startRealApp();
  const clickOn = (selector, text) => app.run((s, t) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t));
    el?.click();
    return Boolean(el);
  }, selector, text);
  await until(() => clickOn(".task-list .task-name", "Greet by name"), "the task can be opened");
  await until(() => app.run(() => Boolean(document.querySelector("#test-step"))), "the task is open");
  await clickOn("#test-step h2", "Run test suite");
  await new Promise((resolve) => setTimeout(resolve, 500));

  const step = asLine(await app.run(() => document.querySelector("#test-step").textContent));
  assert.ok(step.includes(suiteLine), `the step shows its line, got: ${step}`);
  const main = await app.run(() => document.querySelector(".main").textContent);
  assert.match(main, /Total time:\s*1m 12s\s*Tokens Input:\s*10k\s*Tokens Output:\s*1k\s*Tokens Cached:\s*20k\s*Estimated cost:\s*~\$0\.05/);
});
