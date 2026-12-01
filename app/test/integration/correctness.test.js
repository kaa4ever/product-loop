// Integration tests for the "Review correctness" step (modules/correctness/correctness.js) against a fake
// `claude` CLI, in a temporary git project with a ready task that is implemented and reviewed.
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
const { reviewCorrectness, running, stop, maxBugRounds } = require("../../modules/correctness/correctness");
const { maxFixRounds } = require("../../modules/implementation/implement");

const task = "ready/1-page";
const spec = "# Page through results\n\nShow 10 results per page. Page numbers start at 1.\n";
const failingTests = "# Failing tests\n\n- Unit | `test/page.test.js` | first page: shows results 1 to 10\n";
const implementation = "# Implementation\n\nAdded paging.\n\n## Changed files\n\n- `src/page.js`\n";
const built = "module.exports = (rows, n) => rows.slice((n - 1) * 10, n * 10 + 1);\n"; // one row too many

let dir;
let events;

const file = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(file(name), "utf8");
const exists = (name) => fs.existsSync(file(name));
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
const taskFile = (name) => `.product-loop/tasks/${task}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-correctness-")));
  project.setProject(dir);
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/page.js", "module.exports = (rows) => rows;\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  // Uncommitted work from the steps before: the failing tests, the implementation and the review.
  write("test/page.test.js", "a new test\n");
  write(taskFile("2-failing-tests.md"), failingTests);
  write("src/page.js", built);
  write(taskFile("3-implementation.md"), implementation);
  write(taskFile("4-review.md"), "# Review\n\nApproved after 1 review.\n");
  events = [];
});

afterEach(() => {
  stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

const run = () => reviewCorrectness(task, (p) => events.push(p));

// --- Fake agent answers ---------------------------------------------------------

function streamed(structured, { text, session = "" } = {}) {
  const lines = [];
  if (text) lines.push({ type: "assistant", message: { content: [{ type: "text", text }] } });
  lines.push({ type: "result", is_error: false, structured_output: structured, session_id: session });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

const bugSpec = "**Problem**: each page shows 11 results.\n\n**Reproduce**: page 1 of 25 rows shows rows 1 to 11.\n\n**Expected**: 10 per page.\n\n**Acceptance criteria**:\n- every page has at most 10 results";
const bug = { title: "Each page has one result too many", kind: "off-by-one", file: "src/page.js", specification: bugSpec };
const clean = (summary = "No bugs.", writes = {}) => ({ stdout: streamed({ summary, bugs: [] }, { session: "hunt" }), writes });
const buggy = (bugs = [bug], writes = {}) => ({ stdout: streamed({ summary: "Found bugs.", bugs }, { session: "hunt" }), writes });
const implementer = (summary, writes = {}) => ({ stdout: streamed({ summary }, { session: "impl-c", text: `Working on: ${summary}` }), writes });
const tester = (failures = []) => ({
  stdout: streamed({ passed: !failures.length, summary: failures.length ? "Some tests fail." : "All tests pass.", failures }),
});
const hang = (writes = {}) => ({ hang: true, writes });

const systemPrompt = (call) => flag(call.args, "--system-prompt");
const who = (call) =>
  systemPrompt(call).startsWith("You are the bug hunter agent") ? "bug-hunter"
  : systemPrompt(call).startsWith("You are the implementer agent") ? "implementer"
  : systemPrompt(call).startsWith("You are the test agent") ? "tester"
  : "?";
const phases = () => events.filter((e) => e.kind === "phase").map((e) => e.phase);

async function waitFor(check, what) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// --- No bugs ---------------------------------------------------------------------

test("a fresh bug hunter starts from the spec, then the code changes, and finding no bugs finishes the step", async () => {
  fake.queue([clean("Checked paging at the boundaries.")]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: true, summary: "Checked paging at the boundaries.", bugs: [], failures: [] } });
  assert.deepEqual(phases(), ["hunting"]);
  assert.deepEqual(events.find((e) => e.kind === "hunt"), { kind: "hunt", bugs: 0 });

  const [call] = fake.calls();
  assert.equal(who(call), "bug-hunter");
  assert.equal(flag(call.args, "--tools"), "Bash,Read,Glob,Grep", "the bug hunter cannot edit files with Edit or Write");
  assert.equal(flag(call.args, "--resume"), undefined, "the bug hunter starts a new conversation");
  const prompt = flag(call.args, "-p");
  const at = (text) => prompt.indexOf(text);
  assert.ok(at(spec.trim()) >= 0, "it gets the spec");
  assert.ok(at("`src/page.js`") >= 0, "it gets the changed files");
  assert.ok(at(failingTests.trim()) >= 0, "it gets the tests");
  assert.ok(at(spec.trim()) < at("`src/page.js`") && at("`src/page.js`") < at(failingTests.trim()), "spec first, then code, tests last");
  for (const topic of ["off-by-one", "edge case", "error paths that leak", "input"]) assert.ok(prompt.toLowerCase().includes(topic), topic);
  assert.ok(!prompt.includes("{{"), "every placeholder is filled in");

  assert.match(read(taskFile("5-correctness.md")), /No bugs found after 1 hunt\./);
  assert.equal(read(taskFile("3-implementation.md")), implementation, "the implementation record is unchanged");
  assert.equal(running(), false);
});

test("changes the bug hunter leaves behind while reproducing bugs are put back", async () => {
  fake.queue([clean("Could not break it.", { "src/page.js": "probe\n", "repro.js": "script\n" })]);
  assert.equal((await run()).result.ok, true);
  assert.equal(read("src/page.js"), built);
  assert.equal(exists("repro.js"), false);
  const note = events.find((e) => e.kind === "note");
  assert.ok(note?.text.includes("src/page.js") && note.text.includes("repro.js"));
});

// --- Bugs go back to the implementer as specifications ---------------------------------

test("each bug becomes a specification for a new implementer conversation, the tests run, and a new hunter checks the fixes", async () => {
  const fixed = "module.exports = (rows, n) => rows.slice((n - 1) * 10, n * 10);\n";
  fake.queue([buggy(), implementer("Fixed the page size.", { "src/page.js": fixed, "src/limits.js": "x\n" }), tester(), clean("Fixed.")]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.deepEqual(phases(), ["hunting", "fixing-bugs", "testing", "hunting"]);
  assert.deepEqual(events.filter((e) => e.kind === "hunt").map((e) => e.bugs), [1, 0]);
  assert.equal(read("src/page.js"), fixed, "the fix stays");

  const calls = fake.calls();
  assert.deepEqual(calls.map(who), ["bug-hunter", "implementer", "tester", "bug-hunter"]);
  const fix = flag(calls[1].args, "-p");
  assert.equal(flag(calls[1].args, "--resume"), undefined, "the implementer starts a new conversation");
  assert.ok(fix.includes("### Bug 1: Each page has one result too many"), "the implementer gets each bug under its title");
  assert.ok(fix.includes(bugSpec), "and its full specification");
  assert.ok(fix.includes(spec.trim()) && fix.includes(failingTests.trim()));
  assert.ok(fix.includes(`round 1 of ${maxBugRounds}`));
  assert.ok(!fix.includes("{{"));

  const second = flag(calls[3].args, "-p");
  assert.equal(flag(calls[3].args, "--resume"), undefined, "every hunt is a fresh bug hunter");
  assert.ok(second.includes("An earlier hunt found these bugs") && second.includes(bug.title), "the next hunter checks the earlier bugs");
  assert.ok(second.includes("`src/limits.js`"), "files changed during the step are listed for the next hunter");

  const report = read(taskFile("5-correctness.md"));
  assert.match(report, /No bugs found after 2 hunts/);
  assert.ok(report.includes("## Hunt 1: 1 bug, sent to the implementer") && report.includes(bugSpec), "the bug specifications are kept in the report");
  const record = read(taskFile("3-implementation.md"));
  assert.ok(record.includes("## After correctness review") && record.includes("Fixed the page size."));
  assert.ok(record.includes("Added paging."), "what the Implement step built stays in the record");
  assert.ok(record.includes("`src/limits.js`"), "the implementation record lists the new file");
});

test("failing tests after fixing the bugs are fixed in the implementer's conversation first", async () => {
  fake.queue([buggy(), implementer("Changed it."), tester(["Unit: first page: broke"]), implementer("Fixed the break."), tester(), clean()]);
  const answer = await run();
  assert.equal(answer.result.ok, true);
  assert.deepEqual(phases(), ["hunting", "fixing-bugs", "testing", "fixing", "testing", "hunting"]);
  const fix = fake.calls()[3];
  assert.equal(who(fix), "implementer");
  assert.equal(flag(fix.args, "--resume"), "impl-c", "the fix continues the conversation that fixed the bugs");
  assert.ok(flag(fix.args, "-p").includes("- Unit: first page: broke"));
});

test("test files the implementer changes while fixing bugs are put back before the tests run", async () => {
  fake.queue([buggy(), implementer("Changed the test too.", { "test/page.test.js": "weakened\n", "src/page.js": "x\n" }), tester(), clean()]);
  await run();
  assert.equal(read("test/page.test.js"), "a new test\n");
  assert.equal(read("src/page.js"), "x\n");
  assert.ok(events.some((e) => e.kind === "note" && e.text.includes("test/page.test.js")));
});

test(`the step fails when the bug hunter still finds bugs after ${maxBugRounds} rounds, and keeps the code`, async () => {
  assert.equal(maxBugRounds, 3);
  const rounds = Array.from({ length: maxBugRounds }, (_, i) => [buggy(), implementer(`Try ${i + 1}.`, { "src/page.js": `try ${i + 1}\n` }), tester()]).flat();
  fake.queue([...rounds, buggy(), implementer("Never asked for.")]);
  const answer = await run();

  assert.equal(answer.result.ok, false);
  assert.deepEqual(answer.result.bugs, [bug]);
  assert.equal(phases().filter((p) => p === "hunting").length, maxBugRounds + 1);
  assert.equal(phases().filter((p) => p === "fixing-bugs").length, maxBugRounds);
  assert.equal(fake.queued(), 1, "the implementer is not asked after the last hunt");
  assert.equal(read("src/page.js"), `try ${maxBugRounds}\n`, "a failed step is not rolled back");
  const report = read(taskFile("5-correctness.md"));
  assert.match(report, /Bugs remain after 4 hunts/);
  assert.ok(report.includes("## Hunt 4: 1 bug, not fixed"));
});

test("the step fails when the tests still fail after fixing the bugs", async () => {
  const failing = Array.from({ length: maxFixRounds }, () => [implementer("Fix."), tester(["Unit: x: fails"])]).flat();
  fake.queue([buggy(), implementer("Changed it."), tester(["Unit: x: fails"]), ...failing, clean()]);
  const answer = await run();
  assert.equal(answer.result.ok, false);
  assert.deepEqual(answer.result.failures, ["Unit: x: fails"]);
  assert.equal(fake.queued(), 1, "no hunt after tests that still fail");
});

test("bugs without a title or specification are dropped, and an unknown kind becomes other", async () => {
  const odd = [{ title: "", kind: "edge-case", file: "a.js", specification: "x" }, { title: "Empty list", kind: "weird", file: "src/page.js", specification: "Crashes on []." }];
  fake.queue([buggy(odd), implementer("Fixed."), tester(), clean()]);
  await run();
  const fix = flag(fake.calls()[1].args, "-p");
  assert.ok(fix.includes("### Bug 1: Empty list") && fix.includes("other · `src/page.js`"));
  assert.ok(!fix.includes("### Bug 2"));
});

// --- Stopping --------------------------------------------------------------------

test("stopping rolls back every change made during the step and keeps the implementation", async () => {
  fake.queue([buggy(), hang({ "src/page.js": "half done\n", "src/new.js": "new\n" })]);
  const pending = run();
  await waitFor(() => exists("src/new.js"), "the implementer to change code");
  assert.equal(running(), true);
  assert.deepEqual(await reviewCorrectness(task), { error: "The task's correctness is already being reviewed." });

  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.deepEqual(answer.rolledBack.sort(), ["src/new.js", "src/page.js"]);
  assert.equal(read("src/page.js"), built, "the earlier steps' code is kept");
  assert.equal(exists("src/new.js"), false);
  assert.equal(running(), false);
});

test("stopping the bug hunter puts back what it changed", async () => {
  fake.queue([hang({ "src/page.js": "probe\n" })]);
  const pending = run();
  await waitFor(() => read("src/page.js") === "probe\n", "the bug hunter to try something");
  stop();
  assert.equal((await pending).stopped, true);
  assert.equal(read("src/page.js"), built);
});

// --- Logs and errors -------------------------------------------------------------

test("the bug hunter has its own log in the task folder", async () => {
  fake.queue([clean("Marker-hunt-1.")]);
  await run();
  const log = read(taskFile("logs/bug-hunter.log"));
  assert.ok(log.includes("Marker-hunt-1.") && log.includes("=== run · correctness · bug-hunter"));
});

test("the step does not start before the task is implemented, or without a spec, tests, suites or git", async () => {
  fake.queue([]);
  assert.deepEqual(await reviewCorrectness("drafts/1-page"), { error: "No ready task named drafts/1-page" });

  fs.rmSync(file(taskFile("3-implementation.md")));
  assert.deepEqual(await run(), { error: "This task has not been implemented yet." });
  write(taskFile("3-implementation.md"), implementation);

  fs.rmSync(file(taskFile("2-failing-tests.md")));
  assert.deepEqual(await run(), { error: "The failing tests for this task have not been written yet." });
  write(taskFile("2-failing-tests.md"), failingTests);

  write(taskFile("1-specification.md"), " \n");
  assert.deepEqual(await run(), { error: "This task has no specification." });
  write(taskFile("1-specification.md"), spec);

  write(".product-loop/config.json", JSON.stringify({ testSuites: [] }));
  assert.deepEqual(await run(), { error: "No test suites are configured. Add them in Project setup." });
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));

  fs.rmSync(file(".git"), { recursive: true, force: true });
  assert.match((await run()).error, /not a git repository/);
  assert.deepEqual(fake.calls(), [], "no agent ran");
});

test("an agent error fails the step with the error", async () => {
  fake.queue([{ stdout: JSON.stringify({ type: "result", is_error: true, result: "Rate limited." }) + "\n" }]);
  assert.deepEqual(await run(), { error: "Rate limited." });
  assert.equal(running(), false);
});
