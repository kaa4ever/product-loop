// Integration tests for the "Implement" step (modules/implementation/implement.js) against a fake
// `claude` CLI, in a temporary git project on the task's branch, with the failing tests written and committed.
// The fake answers each agent run in turn (fake.queue) and can change files like an agent would.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const project = require("../../shared/project");
const { implementTask, running, stop, maxFixRounds, maxTestChecks } = require("../../modules/implementation/implement");
const rework = require("../../shared/rework");

const task = "ready/1-greet";
const spec = "# Greet by name\n\nThe greeting says the user's name.\n";
const failingTests = "# Failing tests\n\n- Unit | `test/new.test.js` | greets by name: says hi and the name\n";
const original = {
  "src/greet.js": "module.exports = () => 'hi';\n",
  "test/greet.test.js": "an existing test\n",
  "test/new.test.js": "a new failing test\n", // written by the test writer, committed on the task branch
  "notes.txt": "the user's own committed work\n",
};

let dir;
let events;

const file = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(file(name), "utf8");
const exists = (name) => fs.existsSync(file(name));
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();
const subjects = () => git("log", "--format=%s", "main..HEAD").trim().split("\n").filter(Boolean).reverse();
const status = () => git("status", "--porcelain", "-uall").trim();
const taskFile = (name) => `.product-loop/tasks/${task}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-implement-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/greet.js", original["src/greet.js"]);
  write("test/greet.test.js", original["test/greet.test.js"]);
  write("notes.txt", original["notes.txt"]);
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  // The steps before: the task branch, then the failing tests, committed.
  const base = git("rev-parse", "HEAD").trim();
  git("checkout", "-q", "-b", "task/greet");
  write(taskFile(".git-base"), base + "\n");
  write("test/new.test.js", original["test/new.test.js"]);
  write(taskFile("2-failing-tests.md"), failingTests);
  git("add", "-A");
  git("commit", "-q", "-m", "Write failing tests");
  events = [];
});

afterEach(() => {
  stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

const run = () => implementTask(task, (p) => events.push(p));

// --- Fake agent answers ---------------------------------------------------------

function streamed(structured, { text, session = "" } = {}) {
  const lines = [];
  if (text) lines.push({ type: "assistant", message: { content: [{ type: "text", text }] } });
  // A tool call and its output, which must not reach the chat.
  lines.push({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } });
  lines.push({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "src test" }] } });
  lines.push({ type: "result", is_error: false, structured_output: structured, session_id: session });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

// The implementer: changes files and answers with a summary.
const implementer = (summary, writes = {}, opts = {}) => ({
  stdout: streamed({ summary }, { session: "impl-1", text: `Working on: ${summary}`, ...opts }),
  writes,
});
// The tester: answers whether all tests passed.
const tester = (failures = []) => ({
  stdout: streamed({ passed: !failures.length, summary: failures.length ? "Some tests fail." : "All tests pass.", failures }),
});
const hang = (writes = {}) => ({ hang: true, writes });
// The implementer in a fix round, saying which failing tests contradict the specification.
const claiming = (summary, contradictingTests, writes = {}) => ({
  stdout: streamed({ summary, contradictingTests }, { session: "impl-1" }),
  writes,
});
// The test writer, checking the tests the implementer named.
const testWriter = (verdicts, writes = {}) => ({ stdout: streamed({ summary: "Checked the tests.", verdicts }), writes });

// --- Reading what happened -----------------------------------------------------

const isImplementer = (call) => flag(call.args, "--system-prompt").startsWith("You are the implementer agent");
const isTester = (call) => flag(call.args, "--system-prompt").startsWith("You are the test agent");
const isTestWriter = (call) => flag(call.args, "--system-prompt").startsWith("You are the test writer agent");
const phases = () => events.filter((e) => e.kind === "phase").map((e) => e.phase);
const testRuns = () => events.filter((e) => e.kind === "tests").map((e) => e.passed);

async function waitFor(check, what) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// --- Happy path ------------------------------------------------------------------

test("the implementer writes the code, then a test agent runs all suites, and the step is done when they pass", async () => {
  fake.queue([implementer("Added the name to the greeting.", { "src/greet.js": "module.exports = (n) => `hi ${n}`;\n" }), tester()]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: true, summary: "Added the name to the greeting.", failures: [] } });
  assert.deepEqual(phases(), ["writing", "testing"]);
  assert.deepEqual(testRuns(), [true]);
  // The code stays.
  assert.equal(read("src/greet.js"), "module.exports = (n) => `hi ${n}`;\n");

  const [build, check] = fake.calls();
  assert.ok(isImplementer(build));
  assert.equal(flag(build.args, "--tools"), "Bash,Edit,Write,Read,Glob,Grep");
  const buildPrompt = flag(build.args, "-p");
  assert.ok(buildPrompt.includes(spec.trim()), "the implementer gets the spec");
  assert.ok(buildPrompt.includes(failingTests.trim()), "the implementer gets the failing tests");
  assert.ok(buildPrompt.includes("- Unit: npm test"), "the implementer gets the suites");
  assert.ok(!buildPrompt.includes("{{"), "every placeholder is filled in");

  assert.ok(isTester(check));
  assert.equal(flag(check.args, "--tools"), "Bash,Read,Glob,Grep", "the tester cannot change files");
  assert.ok(flag(check.args, "-p").includes(failingTests.trim()), "the tester checks the new tests too");
  assert.equal(running(), false);
});

test("when the tests pass, what was built and the source files changed are saved for the Code Review step", async () => {
  fake.queue([implementer("Added the name.", { "src/greet.js": "module.exports = (n) => `hi ${n}`;\n", "src/name.js": "x\n" }), tester()]);
  await run();
  const saved = read(`.product-loop/tasks/${task}/3-implementation.md`);
  assert.ok(saved.includes("Added the name."));
  assert.match(saved, /## Changed files\n\n- `src\/greet.js`\n- `src\/name.js`\n$/, "only the source files changed for the task, no test files");
});

test("a failed implementation saves no record for the Code Review step", async () => {
  const failure = "Unit: x: fails";
  fake.queue([implementer("Try."), tester([failure]), ...Array.from({ length: maxFixRounds }, () => [implementer("Fix."), tester([failure])]).flat()]);
  await run();
  assert.equal(exists(`.product-loop/tasks/${task}/3-implementation.md`), false);
});

test("only the implementer's own messages reach the chat, not tool calls or command output", async () => {
  fake.queue([implementer("Done."), tester()]);
  await run();
  assert.deepEqual(events.filter((e) => e.kind === "text").map((e) => e.text), ["Working on: Done."]);
  assert.deepEqual([...new Set(events.map((e) => e.kind))].sort(), ["commit", "phase", "tests", "text"]);
});

// --- Fixing failing tests --------------------------------------------------------

test("failing tests send the implementer back to fix them in the same conversation, then the tests run again", async () => {
  const failure = "Unit: greets by name: expected 'hi Ann', got 'hi'";
  fake.queue([implementer("First try."), tester([failure]), implementer("Fixed the greeting."), tester()]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.equal(answer.result.summary, "First try.\n\nFixed the greeting.");
  assert.deepEqual(phases(), ["writing", "testing", "fixing", "testing"]);
  assert.deepEqual(testRuns(), [false, true]);
  assert.deepEqual(events.find((e) => e.kind === "phase" && e.phase === "fixing").round, 1);

  const calls = fake.calls();
  assert.deepEqual(calls.map((c) => (isImplementer(c) ? "implementer" : isTester(c) ? "tester" : "?")), ["implementer", "tester", "implementer", "tester"]);
  const fix = calls[2];
  assert.equal(flag(fix.args, "--resume"), "impl-1", "the fix continues the implementer's conversation");
  const fixPrompt = flag(fix.args, "-p");
  assert.ok(fixPrompt.includes(`- ${failure}`), "the implementer is told what fails");
  assert.ok(fixPrompt.includes(`round 1 of ${maxFixRounds}`));
  assert.ok(!fixPrompt.includes("{{"), "every placeholder is filled in");
  assert.ok(!fixPrompt.includes("You changed these test files"));
});

test(`the step fails after ${maxFixRounds} rounds of fixing, and keeps the code`, async () => {
  assert.equal(maxFixRounds, 10);
  const failure = "Unit: greets by name: still wrong";
  const rounds = Array.from({ length: maxFixRounds }, (_, i) => [implementer(`Fix ${i + 1}.`), tester([failure])]).flat();
  fake.queue([implementer("First try.", { "src/greet.js": "changed\n" }), tester([failure]), ...rounds, implementer("Never asked for.")]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: false, summary: "Some tests fail.", failures: [failure] } });
  assert.equal(phases().filter((p) => p === "writing").length, 1);
  assert.equal(phases().filter((p) => p === "fixing").length, maxFixRounds);
  assert.equal(phases().filter((p) => p === "testing").length, maxFixRounds + 1);
  assert.equal(phases().at(-1), "testing");
  assert.equal(fake.calls().length, 2 + 2 * maxFixRounds);
  assert.equal(fake.queued(), 1, "no implementer runs after the last round");
  assert.ok(flag(fake.calls().at(-2).args, "-p").includes(`round ${maxFixRounds} of ${maxFixRounds}`));
  assert.equal(read("src/greet.js"), "changed\n", "a failed step is not rolled back");
});

test("a test run that is not passed counts as failing, even without failures listed", async () => {
  const notPassed = { stdout: streamed({ passed: false, summary: "The suite could not run.", failures: [] }) };
  fake.queue([implementer("First try."), notPassed, implementer("Fixed."), tester()]);
  await run();
  assert.deepEqual(testRuns(), [false, true]);
  assert.ok(flag(fake.calls()[2].args, "-p").includes("- The suite could not run."));
});

// --- Test files are off limits ---------------------------------------------------

test("test files the implementer changes are put back before the tests run, and it is told so", async () => {
  fake.queue([
    implementer("Changed too much.", {
      "src/greet.js": "module.exports = (n) => `hi ${n}`;\n",
      "test/greet.test.js": "weakened existing test\n",
      "test/new.test.js": "weakened new test\n",
      "src/greet.spec.js": "a test of its own\n",
    }),
    tester(["Unit: greets by name: fails"]),
    implementer("Fixed the source."),
    tester(),
  ]);
  const answer = await run();
  assert.equal(answer.result.ok, true);

  // Committed and uncommitted test files are as they were, new test files are gone, source changes stay.
  assert.equal(read("test/greet.test.js"), original["test/greet.test.js"]);
  assert.equal(read("test/new.test.js"), original["test/new.test.js"]);
  assert.equal(exists("src/greet.spec.js"), false);
  assert.equal(read("src/greet.js"), "module.exports = (n) => `hi ${n}`;\n");

  // Put back before the first test run, and reported in the chat.
  const noteAt = events.findIndex((e) => e.kind === "note");
  assert.ok(noteAt >= 0 && noteAt < events.findIndex((e) => e.kind === "phase" && e.phase === "testing"));
  for (const name of ["test/greet.test.js", "test/new.test.js", "src/greet.spec.js"]) assert.ok(events[noteAt].text.includes(name), name);
  assert.equal(events.filter((e) => e.kind === "note").length, 1, "only rounds that changed test files are reported");

  // The implementer is told in its next round.
  const fixPrompt = flag(fake.calls()[2].args, "-p");
  assert.ok(fixPrompt.includes("You changed these test files"));
  assert.ok(fixPrompt.includes("test/greet.test.js"));
});

test("a file in the failing tests list is protected even when it does not look like a test", async () => {
  write("checks/greeting.js", "a new failing test outside a test folder\n");
  write(`.product-loop/tasks/${task}/2-failing-tests.md`, "# Failing tests\n\n- Unit | `checks/greeting.js` | greets by name: says hi\n");
  fake.queue([implementer("Done.", { "checks/greeting.js": "changed\n" }), tester()]);
  await run();
  assert.equal(read("checks/greeting.js"), "a new failing test outside a test folder\n");
});

// --- Tests that contradict the specification -------------------------------------

const oldTest = "Unit: greets with hi: expected 'hi', got 'hi Ann'";
const claim = {
  file: "test/greet.test.js",
  name: "greets with hi",
  specification: "The greeting says the user's name.",
  reason: "It expects 'hi' alone, without the name.",
};
const verdict = (v, reason) => ({ suite: "Unit", file: "test/greet.test.js", name: "greets with hi", verdict: v, reason });

test("a failing test the implementer says contradicts the spec is checked by the test writer, and its update stays", async () => {
  fake.queue([
    implementer("Added the name.", { "src/greet.js": "named\n" }),
    tester([oldTest]),
    claiming("Nothing else to fix.", [claim], { "test/greet.test.js": "weakened by the implementer\n" }),
    testWriter([verdict("updated", "The greeting now says the name.")], {
      "test/greet.test.js": "updated by the test writer\n",
      "src/greet.js": "changed by the test writer\n",
    }),
    tester(),
  ]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.deepEqual(phases(), ["writing", "testing", "fixing", "checking-tests", "testing"]);
  assert.equal(read("test/greet.test.js"), "updated by the test writer\n", "the test writer's update is not put back");
  assert.equal(read("src/greet.js"), "named\n", "source code the test writer changed is put back");

  const check = fake.calls()[3];
  assert.ok(isTestWriter(check), "the test writer is asked");
  assert.equal(flag(check.args, "--resume"), undefined, "in a conversation of its own");
  const prompt = flag(check.args, "-p");
  for (const part of [spec.trim(), failingTests.trim(), `- ${oldTest}`, claim.specification, claim.reason, "`test/greet.test.js` | greets with hi"]) {
    assert.ok(prompt.includes(part), part);
  }
  assert.ok(!prompt.includes("{{"), "every placeholder is filled in");
  assert.ok(events.some((e) => e.kind === "note" && e.text.includes("test writer checks")), "the chat says the test writer checks the test");

  // The updated test is listed for the reviewers, traced, and committed.
  assert.match(read(taskFile("2-failing-tests.md")), /- Unit \| `test\/greet.test.js` \| greets with hi: \(updated during Implement\) The greeting now says the name\./);
  const log = read(taskFile("logs/loop.log"));
  assert.ok(log.includes(`checked by the test writer (1 of ${maxTestChecks})`));
  assert.ok(log.includes("- updated: `test/greet.test.js` | greets with hi: The greeting now says the name."));
  assert.equal(git("show", "HEAD:test/greet.test.js"), "updated by the test writer\n");
  assert.equal(status(), "");
});

test("a test the test writer keeps stays as it is, and the implementer is told why in its next fix round", async () => {
  const kept = verdict("kept", "The spec keeps 'hi' first: greet with 'hi Ann'.");
  fake.queue([
    implementer("First try."),
    tester([oldTest]),
    claiming("Nothing else to fix.", [claim]),
    testWriter([kept]),
    tester([oldTest]),
    implementer("Greets with hi first."),
    tester(),
  ]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.equal(read("test/greet.test.js"), original["test/greet.test.js"]);
  assert.ok(!read(taskFile("2-failing-tests.md")).includes("during Implement"), "a kept test is not added to the list");
  const nextFix = flag(fake.calls()[5].args, "-p");
  assert.ok(nextFix.includes("The test writer checked the tests you said contradict the specification"));
  assert.ok(nextFix.includes("- kept: `test/greet.test.js` | greets with hi: The spec keeps 'hi' first: greet with 'hi Ann'."));
  const firstFix = flag(fake.calls()[2].args, "-p");
  assert.ok(!firstFix.includes("The test writer checked"), "nothing to report before a check");
  assert.ok(firstFix.includes(`asked ${maxTestChecks} more time(s)`));
});

test(`the test writer is asked at most ${maxTestChecks} times in a run, then the implementer must make the tests pass`, async () => {
  assert.equal(maxTestChecks, 2);
  const kept = verdict("kept", "It is right.");
  fake.queue([
    implementer("First try."),
    tester([oldTest]),
    claiming("Claim 1.", [claim]),
    testWriter([kept]),
    tester([oldTest]),
    claiming("Claim 2.", [claim]),
    testWriter([kept]),
    tester([oldTest]),
    claiming("Claim 3.", [claim]),
    tester([oldTest]),
    implementer("Fixed it."),
    tester(),
  ]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.equal(fake.calls().filter(isTestWriter).length, maxTestChecks);
  assert.equal(phases().filter((p) => p === "checking-tests").length, maxTestChecks);
  const lastFix = flag(fake.calls().at(-2).args, "-p");
  assert.ok(lastFix.includes("is not asked again in this run"));
  assert.ok(lastFix.includes("asked 0 more time(s)"));
});

test("a fix round that names no contradicting tests does not ask the test writer", async () => {
  fake.queue([implementer("First try."), tester([oldTest]), claiming("Fixed.", []), tester()]);
  await run();
  assert.equal(fake.calls().filter(isTestWriter).length, 0);
  assert.deepEqual(phases(), ["writing", "testing", "fixing", "testing"]);
});

// --- Stopping --------------------------------------------------------------------

test("stopping while the implementer works rolls back the code it wrote and keeps earlier work and the task folder", async () => {
  fake.queue([hang({ "src/greet.js": "half done\n", "src/helper.js": "new file\n", "notes.txt": null }), tester()]);
  const pending = run();
  // notes.txt is removed last: once it is gone, every change the implementer makes is there.
  await waitFor(() => exists("src/helper.js") && !exists("notes.txt"), "the implementer to write code");

  assert.equal(running(), true);
  assert.deepEqual(await implementTask(task, () => {}), { error: "The task is already being implemented." });

  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.deepEqual(answer.rolledBack.sort(), ["notes.txt", "src/greet.js", "src/helper.js"]);
  assert.equal(read("src/greet.js"), original["src/greet.js"]);
  assert.equal(exists("src/helper.js"), false);
  // Work from before the step is kept: the failing tests, their list and the user's own work.
  assert.equal(read("notes.txt"), original["notes.txt"]);
  assert.equal(read("test/new.test.js"), original["test/new.test.js"]);
  assert.equal(read(taskFile("2-failing-tests.md")), failingTests);
  // The task folder is never rolled back: the implementer's log stays.
  assert.ok(read(taskFile("logs/implementer.log")).includes("=== run · implement · implementer"));
  assert.deepEqual(subjects(), ["Write failing tests"]);
  assert.equal(fake.queued(), 1, "no agent starts after stopping");
  assert.equal(running(), false);
});

test("stopping while the tests run also rolls back the implementer's code", async () => {
  fake.queue([implementer("Done.", { "src/greet.js": "implemented\n" }), hang(), implementer("Never asked for.")]);
  const pending = run();
  await waitFor(() => fake.calls().length === 2, "the test agent to start");
  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.equal(read("src/greet.js"), original["src/greet.js"]);
  assert.equal(fake.queued(), 1, "the implementer is not asked to fix anything");
});

test("the step can run again after it was stopped", async () => {
  fake.queue([hang({ "src/greet.js": "half done\n" })]);
  const pending = run();
  await waitFor(() => read("src/greet.js") === "half done\n", "the implementer to write code");
  stop();
  await pending;

  fake.queue([implementer("Done."), tester()]);
  assert.equal((await run()).result.ok, true);
});

// --- Agent logs ------------------------------------------------------------------
// Every agent's raw input and output is logged in the task's own folder, one log per agent type,
// shared across that agent's runs within the task. The file names and format are up to the app.

const taskDir = () => file(`.product-loop/tasks/${task}`);

// The text of every file in the task folder (and its sub-folders) the app wrote besides the spec
// and the failing tests list.
function taskFiles() {
  const found = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!["1-specification.md", "2-failing-tests.md"].includes(path.relative(taskDir(), full))) {
        found.push({ file: path.relative(taskDir(), full), text: fs.readFileSync(full, "utf8") });
      }
    }
  };
  walk(taskDir());
  return found;
}

// A log in the task folder that has all of `has` and none of `hasNot`.
function logWith(has, hasNot = []) {
  return taskFiles().find((f) => has.every((t) => f.text.includes(t)) && hasNot.every((t) => !f.text.includes(t)));
}

// A tester answer with its own summary, to find it in the logs.
const testerSaying = (summary, failures = []) => ({ stdout: streamed({ passed: !failures.length, summary, failures }) });

test("the implementer and the tester each have one log in the task folder with their raw input and output, shared across rounds", async () => {
  const failure = "Unit: greets by name: expected 'hi Ann', got 'hi'";
  fake.queue([
    implementer("Built marker-impl-1."),
    testerSaying("Tester marker-test-1.", [failure]),
    implementer("Fixed marker-impl-2."),
    testerSaying("Tester marker-test-2."),
  ]);
  assert.equal((await run()).result.ok, true);

  const files = taskFiles().map((f) => f.file);
  const implementerLog = logWith(
    ["The greeting says the user's name.", "Working on: Built marker-impl-1.", "Working on: Fixed marker-impl-2.", "src test"],
    ["Tester marker-test-1.", "Tester marker-test-2."],
  );
  assert.ok(implementerLog, `one log in the task folder has the implementer's prompt and both of its runs, and nothing from the tester; files: ${JSON.stringify(files)}`);
  const testerLog = logWith(["Tester marker-test-1.", "Tester marker-test-2."], ["Working on: Built marker-impl-1.", "Working on: Fixed marker-impl-2."]);
  assert.ok(testerLog, `one log in the task folder has both of the tester's runs, and nothing from the implementer; files: ${JSON.stringify(files)}`);
  assert.notEqual(implementerLog.file, testerLog.file, "each agent has its own log");
});

test("running the step again keeps the earlier run's log and adds to it", async () => {
  fake.queue([implementer("Built marker-run-1."), testerSaying("Tester marker-run-1.", ["Unit: greets by name"]), hang()]);
  const pending = run();
  await waitFor(() => fake.queued() === 0, "the implementer to start fixing");
  stop();
  await pending;

  fake.queue([implementer("Built marker-run-2."), testerSaying("Tester marker-run-2.")]);
  assert.equal((await run()).result.ok, true);

  const files = taskFiles().map((f) => f.file);
  assert.ok(logWith(["Working on: Built marker-run-1.", "Working on: Built marker-run-2."]), `the implementer's log has both runs; files: ${JSON.stringify(files)}`);
  assert.ok(logWith(["Tester marker-run-1.", "Tester marker-run-2."]), `the tester's log has both runs; files: ${JSON.stringify(files)}`);
});

// --- Errors ----------------------------------------------------------------------

test("an agent error fails the step with the error, and keeps the code", async () => {
  const broken = { stdout: JSON.stringify({ type: "result", is_error: true, result: "Rate limited." }) + "\n" };
  fake.queue([implementer("Done.", { "src/greet.js": "implemented\n" }), broken]);
  assert.deepEqual(await run(), { error: "Rate limited." });
  assert.equal(read("src/greet.js"), "implemented\n");
  assert.equal(running(), false);
});

test("the step does not start without failing tests, a spec, test suites or a git repository", async () => {
  fake.queue([]);
  assert.deepEqual(await implementTask("drafts/1-greet"), { error: "No ready task named drafts/1-greet" });
  assert.deepEqual(await implementTask("ready/2-missing"), { error: "No ready task named ready/2-missing" });

  fs.rmSync(file(`.product-loop/tasks/${task}/2-failing-tests.md`));
  assert.deepEqual(await run(), { error: "The failing tests for this task have not been written yet." });
  write(`.product-loop/tasks/${task}/2-failing-tests.md`, failingTests);

  write(`.product-loop/tasks/${task}/1-specification.md`, "  \n");
  assert.deepEqual(await run(), { error: "This task has no specification." });
  write(`.product-loop/tasks/${task}/1-specification.md`, spec);

  write(".product-loop/config.json", JSON.stringify({ testSuites: [] }));
  assert.deepEqual(await run(), { error: "No test suites are configured. Add them in Project setup." });
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));

  fs.rmSync(file(".git"), { recursive: true, force: true });
  assert.match((await run()).error, /not a git repository/);

  assert.deepEqual(fake.calls(), [], "no agent ran");
});

// --- Git -------------------------------------------------------------------------
// The runner commits, never the agents: each fix round that changed files once its test run is done, and
// "Implement" when all tests pass. A reviewer's pending rework is built in a new conversation, and its
// commits are named after the reviewer.

test("a first pass that is green is committed as Implement, with the implementation record and the logs", async () => {
  fake.queue([implementer("Added the name.", { "src/greet.js": "module.exports = (n) => `hi ${n}`;\n" }), tester()]);
  assert.equal((await run()).result.ok, true);
  assert.deepEqual(subjects(), ["Write failing tests", "Implement"]);
  assert.equal(status(), "", "everything is committed");
  const files = git("show", "--name-only", "--format=", "HEAD");
  assert.ok(files.includes("src/greet.js") && files.includes("3-implementation.md") && files.includes("logs/implementer.log"));
  assert.deepEqual(events.filter((e) => e.kind === "commit").map((e) => e.message), ["Implement"]);
});

test("each fix round that changes files is committed as Implement - Fix tests once its tests ran, passed or not", async () => {
  fake.queue([
    implementer("First try.", { "src/greet.js": "one\n" }),
    tester(["Unit: x: fails"]),
    implementer("Second try.", { "src/greet.js": "two\n" }),
    tester(["Unit: x: fails"]),
    implementer("Changed nothing."),
    tester(["Unit: x: fails"]),
    implementer("Fixed.", { "src/greet.js": "three\n" }),
    tester(),
  ]);
  assert.equal((await run()).result.ok, true);
  assert.deepEqual(subjects(), ["Write failing tests", "Implement - Fix tests", "Implement - Fix tests", "Implement"]);
  assert.equal(git("show", "HEAD~1:src/greet.js"), "three\n", "the last round's code is in its own commit");
  assert.match(git("log", "-1", "--format=%b", "HEAD~1"), /Fix round 3/, "the body has the round");
  assert.equal(status(), "");
});

test("test files the implementer changed are never committed", async () => {
  fake.queue([implementer("Weakened the test.", { "test/new.test.js": "weakened\n", "src/greet.js": "x\n" }), tester()]);
  await run();
  assert.equal(git("show", "HEAD:test/new.test.js"), original["test/new.test.js"]);
});

test("stopping undoes the commits the step already made and resets the branch to where it started", async () => {
  const start = git("rev-parse", "HEAD").trim();
  fake.queue([implementer("First try.", { "src/greet.js": "one\n" }), tester(["Unit: x: fails"]), implementer("Fix.", { "src/b.js": "b\n" }), tester(["Unit: x: fails"]), hang({ "src/c.js": "c\n" })]);
  const pending = run();
  await waitFor(() => exists("src/c.js"), "the third round to start");
  assert.deepEqual(subjects(), ["Write failing tests", "Implement - Fix tests"]);
  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.equal(git("rev-parse", "HEAD").trim(), start);
  assert.equal(read("src/greet.js"), original["src/greet.js"]);
  assert.equal(exists("src/b.js"), false);
  assert.equal(exists("src/c.js"), false);
  assert.ok(exists(taskFile("logs/implementer.log")), "the task folder keeps its current files");
});

test("pending rework from Code Review is built in a new conversation, committed as Code Review: Implement, and cleared", async () => {
  git("commit", "-q", "--allow-empty", "-m", "Implement");
  write(taskFile("3-implementation.md"), "# Implementation\n\nAdded the name.\n\n## Changed files\n\n- `src/greet.js`\n");
  const issue = { kind: "test-gaming", file: "src/greet.js", problem: "Only greets Ann." };
  rework.sendBack(task, "review", { issues: [issue], instructions: "Greet every name." });
  git("add", "-A");
  git("commit", "-q", "-m", "earlier");
  fake.queue([
    implementer("Greets every name.", { "src/greet.js": "fixed\n" }),
    tester(["Unit: x: broke"]),
    implementer("Fixed the break.", { "src/greet.js": "fixed again\n" }),
    tester(),
  ]);
  const answer = await run();
  assert.equal(answer.result.ok, true);
  assert.equal(answer.from, "review");
  assert.deepEqual(events[0], { kind: "rework", from: "review" });

  const [first] = fake.calls();
  const prompt = flag(first.args, "-p");
  assert.equal(flag(first.args, "--resume"), undefined, "a new implementer conversation");
  assert.ok(prompt.includes("Greet every name.") && prompt.includes(issue.problem), "it gets the reviewer's instructions and issues");
  assert.ok(prompt.includes(`go-back 1 of at most ${rework.maxGoBacks}`));
  assert.ok(prompt.includes(git("rev-parse", "main").trim()), "it gets the base commit");
  assert.ok(!prompt.includes("{{"));

  assert.deepEqual(subjects().slice(-2), ["Code Review: Implement - Fix tests", "Code Review: Implement"]);
  assert.equal(rework.pendingRework(task), null, "the pending rework is cleared");
  assert.equal(rework.goBacks(task), 1, "the go-back is still counted");
  const record = read(taskFile("3-implementation.md"));
  assert.ok(record.includes("## After review") && record.includes("Greets every name."));
  assert.equal(status(), "");
});

test("pending rework from UA Testing uses the bug specifications and is committed as UA Testing: Implement", async () => {
  write(taskFile("3-implementation.md"), "# Implementation\n\nAdded the name.\n\n## Changed files\n\n- `src/greet.js`\n");
  const bug = { title: "Empty name", kind: "edge-case", file: "src/greet.js", specification: "**Problem**: says 'hi undefined'." };
  rework.sendBack(task, "uat", { bugs: [bug] });
  git("add", "-A");
  git("commit", "-q", "-m", "earlier");
  fake.queue([implementer("Handles empty names.", { "src/greet.js": "fixed\n" }), tester()]);
  assert.equal((await run()).result.ok, true);
  const prompt = flag(fake.calls()[0].args, "-p");
  assert.ok(prompt.includes("### Bug 1: Empty name") && prompt.includes("says 'hi undefined'"));
  assert.deepEqual(subjects().slice(-1), ["UA Testing: Implement"]);
  assert.ok(read(taskFile("3-implementation.md")).includes("## After UA Testing"));
});

test("each issue from Code Review lists the failing tests that prove it, or why it has none", async () => {
  const proven = { kind: "bug", file: "src/greet.js", problem: "Bob is greeted as hi.", tests: ["Unit | `test/greet.test.js` | greets Bob"] };
  const quality = { kind: "code-quality", file: "src/greet.js", problem: "A nested ternary.", untested: "Code quality: nothing to prove." };
  rework.sendBack(task, "review", { issues: [proven, quality], instructions: "Greet every name." });
  git("add", "-A");
  git("commit", "-q", "-m", "earlier");
  fake.queue([implementer("Fixed both.", { "src/greet.js": "fixed\n" }), tester()]);
  await run();
  const prompt = flag(fake.calls()[0].args, "-p");
  assert.ok(prompt.includes("### Issue 1: bug · `src/greet.js`\n\nBob is greeted as hi.\n\n**Failing tests**: they fail now, and must pass once this is fixed.\n- Unit | `test/greet.test.js` | greets Bob"));
  assert.ok(prompt.includes("### Issue 2: code-quality · `src/greet.js`\n\nA nested ternary.\n\n**Failing tests**: none. Code quality: nothing to prove."));
  assert.ok(!prompt.includes("{{"));
});

test("each bug from UA Testing lists the failing tests written for it, or why it has none", async () => {
  const tested = { title: "Empty name", kind: "edge-case", file: "src/greet.js", specification: "**Problem**: says 'hi undefined'.", tests: ["Unit | `test/greet.test.js` | greets an empty name"] };
  const visual = { title: "Name not bold", kind: "spec-mismatch", file: "src/greet.js", specification: "**Problem**: plain text.", untested: "visual: it is styling" };
  rework.sendBack(task, "uat", { bugs: [tested, visual] });
  git("add", "-A");
  git("commit", "-q", "-m", "earlier");
  fake.queue([implementer("Fixed both.", { "src/greet.js": "fixed\n" }), tester()]);
  await run();
  const prompt = flag(fake.calls()[0].args, "-p");
  assert.ok(prompt.includes("**Failing tests**: they fail now, and must pass once this is fixed.\n- Unit | `test/greet.test.js` | greets an empty name"));
  assert.ok(prompt.includes("**Failing tests**: none. visual: it is styling"));
});

test("stopping a rework run keeps the pending rework for the next run", async () => {
  rework.sendBack(task, "review", { issues: [], instructions: "Do it." });
  fake.queue([hang({ "src/greet.js": "half\n" })]);
  const pending = run();
  await waitFor(() => read("src/greet.js") === "half\n", "the implementer to start");
  stop();
  await pending;
  assert.equal(rework.pendingRework(task)?.instructions, "Do it.");
});

test("rework is added to the loop trace: what the implementer was given, what it says it did about each, and what changed", async () => {
  const issue = { kind: "test-gaming", file: "src/greet.js", problem: "Only greets Ann." };
  rework.sendBack(task, "review", { issues: [issue], instructions: "Greet every name." });
  git("add", "-A");
  git("commit", "-q", "-m", "earlier");
  const fixes = [{ finding: "Only greets Ann", outcome: "not fixed", reason: "The specification only names Ann." }];
  fake.queue([
    { stdout: streamed({ summary: "Left it.", fixes }, { session: "impl" }), writes: { "src/greet.js": "changed\n", "src/new.js": "new\n" } },
    tester(),
  ]);
  const answer = await run();
  assert.equal(answer.result.ok, true);
  const log = read(taskFile("logs/loop.log"));
  assert.match(log, /Implement, rework from Code Review \(go-back 1 of 3\): done, all tests pass/);
  assert.ok(log.includes("given:\n    - Only greets Ann."));
  assert.ok(log.includes("- not fixed: Only greets Ann — The specification only names Ann."));
  assert.ok(log.includes("src/greet.js") && log.includes("src/new.js (new, not committed yet)"), "the code changed in the run");
  assert.equal(status(), "", "the trace is committed with the step");
});
