// Integration tests for the "Code Review" step (modules/review/review.js) against a fake `claude` CLI, in a
// temporary git project on the task's branch, with the task implemented and committed.
// The fake answers each agent run in turn (fake.queue) and can change files like an agent would.
// The review is read-only. A test writer proves each logic issue with a failing test (kept only when each fails
// because of its issue); the issues are saved as pending rework and send the task back.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const project = require("../../shared/project");
const { reviewTask, running, stop } = require("../../modules/review/review");
const rework = require("../../shared/rework");

const task = "ready/1-greet";
const spec = "# Greet by name\n\nThe greeting says the user's name.\n";
const failingTests = "# Failing tests\n\n- Unit | `test/new.test.js` | greets by name: says hi and the name\n";
const implementation = "# Implementation\n\nAdded the name.\n\n## Changed files\n\n- `src/greet.js`\n";
const built = "module.exports = (n) => n === 'Ann' ? 'hi Ann' : 'hi';\n"; // overfitted to the test's input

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
const status = () => git("status", "--porcelain", "-uall").trim();
let base;
const taskFile = (name) => `.product-loop/tasks/${task}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-review-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/greet.js", "module.exports = () => 'hi';\n");
  write("test/greet.test.js", "an existing test\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  // The steps before, committed on the task branch: the failing tests and the implementation.
  base = git("rev-parse", "HEAD").trim();
  git("checkout", "-q", "-b", "task/greet");
  write(taskFile(".git-base"), base + "\n");
  write("test/new.test.js", "a new test\n");
  write(taskFile("2-failing-tests.md"), failingTests);
  git("add", "-A");
  git("commit", "-q", "-m", "Write failing tests");
  write("src/greet.js", built);
  write(taskFile("3-implementation.md"), implementation);
  git("add", "-A");
  git("commit", "-q", "-m", "Implement");
  events = [];
});

afterEach(() => {
  stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

const run = () => reviewTask(task, (p) => events.push(p));

// --- Fake agent answers ---------------------------------------------------------

function streamed(structured, { text, session = "" } = {}) {
  const lines = [];
  if (text) lines.push({ type: "assistant", message: { content: [{ type: "text", text }] } });
  lines.push({ type: "result", is_error: false, structured_output: structured, session_id: session });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

const issue = { kind: "test-gaming", file: "src/greet.js", problem: "Only greets Ann by name; the test uses only Ann." };
const approve = (summary = "Looks right.", testGaps = [], writes = {}) => ({
  stdout: streamed({ approved: true, summary, issues: [], testGaps, instructions: "" }, { session: "rev" }),
  writes,
});
const reject = (issues = [issue], instructions = "Use the name that is passed in for every name.", writes = {}) => ({
  stdout: streamed({ approved: false, summary: "The code is overfitted.", issues, testGaps: [], instructions }, { session: "rev" }),
  writes,
});
const hang = (writes = {}) => ({ hang: true, writes });
// The test writer's answer, and the tester's verifying answer.
const greetTest = { issue: 1, suite: "Unit", file: "test/new.test.js", name: "greets Bob by name", scenario: "Bob is greeted as hi Bob", change: "new" };
const writesTests = (tests = [greetTest], { untested = [], writes = { "test/new.test.js": "a new test\nit('greets Bob by name')\n" } } = {}) =>
  ({ stdout: streamed({ summary: "Proved the issues.", tests, untested }, { session: "writer" }), writes });
const verifies = (tests = [greetTest], { failed = true, rightReason = true, otherFailures = [] } = {}) =>
  ({ stdout: streamed({ summary: "Ran the suites.", tests: tests.map((t) => ({ suite: t.suite, file: t.file, name: t.name, failed, rightReason, reason: "expected hi Bob, got hi" })), otherFailures }) });
// A review with issues, followed by a failing test written and verified for the first one.
const rejectAndProve = (...args) => [reject(...args), writesTests(), verifies()];
const withTests = (i, tests = [greetTest]) => ({ ...i, tests: tests.map((t) => `${t.suite} | \`${t.file}\` | ${t.name}`) });

const systemPrompt = (call) => flag(call.args, "--system-prompt");
const who = (call) =>
  systemPrompt(call).startsWith("You are the code reviewer agent") ? "reviewer"
  : systemPrompt(call).startsWith("You are the implementer agent") ? "implementer"
  : systemPrompt(call).startsWith("You are the test agent") ? "tester"
  : systemPrompt(call).startsWith("You are the test writer agent") ? "test-writer"
  : "?";
const phases = () => events.filter((e) => e.kind === "phase").map((e) => e.phase);

async function waitFor(check, what) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// --- Approved --------------------------------------------------------------------

test("a fresh reviewer reads the plan, then the code changes against the base commit, then the tests, and an approval finishes the step", async () => {
  fake.queue([approve("Checked the greeting.", ["The test only uses one name."])]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: true, sentBack: false, summary: "Checked the greeting.", issues: [], testGaps: ["The test only uses one name."] } });
  assert.deepEqual(phases(), ["reviewing"]);
  assert.deepEqual(events.find((e) => e.kind === "review"), { kind: "review", approved: true, issues: 0 });

  const [call] = fake.calls();
  assert.equal(fake.calls().length, 1, "only the reviewer runs");
  assert.equal(who(call), "reviewer");
  assert.equal(flag(call.args, "--tools"), "Bash,Read,Glob,Grep", "the reviewer cannot edit files with Edit or Write");
  assert.equal(flag(call.args, "--resume"), undefined, "the reviewer starts a new conversation");
  const prompt = flag(call.args, "-p");
  const at = (text) => prompt.indexOf(text);
  assert.ok(at(spec.trim()) >= 0, "the reviewer gets the spec");
  assert.ok(at("`src/greet.js`") >= 0, "the reviewer gets the files changed since the base commit");
  assert.ok(!prompt.includes("- `test/new.test.js`"), "test files are not listed as code changes");
  assert.ok(at(`git diff ${base}..HEAD -- <file>`) >= 0, "the reviewer diffs against the base commit");
  assert.ok(at(failingTests.trim()) >= 0, "the reviewer gets the tests");
  assert.ok(at(spec.trim()) < at("`src/greet.js`") && at("`src/greet.js`") < at(failingTests.trim()), "plan, then code, then tests");
  for (const topic of ["bugs", "refactoring", "best practices", "satisfy the tests", "tampering", "mutation", "property-based"]) assert.ok(prompt.toLowerCase().includes(topic), topic);
  assert.ok(!prompt.includes("{{"), "every placeholder is filled in");

  const report = read(taskFile("5-review.md"));
  assert.match(report, /## Code Review 1: Approved/);
  assert.ok(report.includes("The test only uses one name."), "test gaps are in the report");
  assert.equal(rework.pendingRework(task), null);
  assert.equal(running(), false);
});

test("everything the reviewer changes outside the task folder is thrown away, and the task folder is kept", async () => {
  fake.queue([approve("Mutations are caught.", [], { "src/greet.js": "mutated\n", "src/tmp.js": "probe\n", "test/greet.test.js": null })]);
  assert.equal((await run()).result.ok, true);
  assert.equal(read("src/greet.js"), built);
  assert.equal(exists("src/tmp.js"), false);
  assert.equal(read("test/greet.test.js"), "an existing test\n");
  const note = events.find((e) => e.kind === "note");
  assert.ok(note?.text.includes("src/greet.js") && note.text.includes("src/tmp.js"));
  // Only the task folder changed: the reviewer's log and the report.
  assert.ok(status().split("\n").every((line) => line.includes(".product-loop/tasks/ready/1-greet/")), status());
  assert.ok(exists(taskFile("logs/reviewer.log")));
});

test("ignored files are never deleted", async () => {
  write(".gitignore", "build/\n");
  git("add", ".gitignore");
  git("commit", "-q", "-m", "ignore");
  write("build/out.js", "built\n");
  fake.queue([approve("Fine.", [], { "build/more.js": "more\n" })]);
  await run();
  assert.ok(exists("build/out.js") && exists("build/more.js"));
});

// --- Issues send the task back to Implement ------------------------------------------

test("issues are saved as pending rework and the step ends sent back, without running the implementer", async () => {
  fake.queue(rejectAndProve([issue], "Use the name that is passed in for every name.", { "src/greet.js": "mutated\n" }));
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: false, sentBack: true, summary: "The code is overfitted.", issues: [withTests(issue)], testGaps: [] } });
  assert.deepEqual(fake.calls().map(who), ["reviewer", "test-writer", "tester"], "the reviewer only reviews");
  assert.equal(read("src/greet.js"), built, "the reviewer's changes are gone");
  assert.deepEqual(rework.pendingRework(task), { from: "review", issues: [withTests(issue)], instructions: "Use the name that is passed in for every name." });
  assert.equal(rework.goBacks(task), 1);
  assert.match(read(taskFile("5-review.md")), /## Code Review 1: Sent back to Implement[\s\S]*Only greets Ann/);
});

test("an approval with issues listed is not an approval", async () => {
  const mixed = { stdout: streamed({ approved: true, summary: "Hm.", issues: [issue], testGaps: [], instructions: "" }) };
  fake.queue([mixed, writesTests(), verifies()]);
  const answer = await run();
  assert.equal(answer.result.sentBack, true);
  assert.deepEqual(events.filter((e) => e.kind === "review").map((e) => e.approved), [false]);
  assert.ok(rework.pendingRework(task).instructions.includes(issue.problem), "without instructions, the issues are the instructions");
});

test("a later review gets the findings of every earlier go-back, and its report is added to the earlier ones", async () => {
  fake.queue(rejectAndProve());
  await run();
  rework.clearRework(task); // Implement built it
  const bug = { title: "Empty name", kind: "edge-case", file: "src/greet.js", specification: "x" };
  rework.sendBack(task, "uat", { bugs: [bug] });
  rework.clearRework(task);

  events = [];
  fake.queue([approve("Fixed.")]);
  assert.equal((await run()).result.ok, true);
  assert.deepEqual(events.find((e) => e.kind === "phase"), { kind: "phase", phase: "reviewing", round: 3 });
  const prompt = flag(fake.calls()[0].args, "-p");
  assert.ok(prompt.includes(issue.problem), "the earlier review's issue");
  assert.ok(prompt.includes("Empty name"), "and the UAT agent's bug");
  assert.ok(prompt.includes(`review 3 of at most ${rework.maxGoBacks + 1}`));
  const report = read(taskFile("5-review.md"));
  assert.match(report, /## Code Review 1: Sent back to Implement[\s\S]*## Code Review 2: Approved/);
});

test(`after ${rework.maxGoBacks} go-backs, counting both reviewers, a review that still finds issues fails the step`, async () => {
  assert.equal(rework.maxGoBacks, 3);
  rework.sendBack(task, "review", { issues: [issue], instructions: "1" });
  rework.sendBack(task, "uat", { bugs: [] });
  rework.sendBack(task, "review", { issues: [issue], instructions: "3" });
  rework.clearRework(task);
  fake.queue([reject()]);
  const answer = await run();
  assert.deepEqual(answer.result, { ok: false, sentBack: false, summary: "The code is overfitted.", issues: [issue], testGaps: [] });
  assert.equal(rework.pendingRework(task), null, "nothing is sent back");
  assert.equal(rework.goBacks(task), 3);
  assert.match(read(taskFile("5-review.md")), /Not approved after 3 go-backs/);
});

// --- Stopping --------------------------------------------------------------------

test("stopping the reviewer puts every file back to HEAD and sends nothing back", async () => {
  fake.queue([hang({ "src/greet.js": "mutated\n", "src/new.js": "new\n" })]);
  const pending = run();
  await waitFor(() => exists("src/new.js"), "the reviewer to try a mutation");
  assert.equal(running(), true);
  assert.deepEqual(await reviewTask(task), { error: "The task is already being reviewed." });
  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.deepEqual(answer.rolledBack.sort(), ["src/greet.js", "src/new.js"]);
  assert.equal(read("src/greet.js"), built);
  assert.equal(exists("src/new.js"), false);
  assert.equal(rework.pendingRework(task), null);
  assert.equal(running(), false);
});

// --- Logs and errors -------------------------------------------------------------

test("the reviewer has its own log in the task folder", async () => {
  fake.queue([approve("Marker-review-1.")]);
  await run();
  const log = read(taskFile("logs/reviewer.log"));
  assert.ok(log.includes("Marker-review-1.") && log.includes("=== run · review · reviewer"));
});

test("the step does not start before the task is implemented, or without a spec, tests, suites, base commit or git", async () => {
  fake.queue([]);
  assert.deepEqual(await reviewTask("drafts/1-greet"), { error: "No ready task named drafts/1-greet" });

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

  fs.rmSync(file(taskFile(".git-base")));
  assert.match((await run()).error, /base commit is not recorded/);

  fs.rmSync(file(".git"), { recursive: true, force: true });
  assert.match((await run()).error, /not a git repository/);
  assert.deepEqual(fake.calls(), [], "no agent ran");
});

test("an agent error fails the step with the error", async () => {
  fake.queue([{ stdout: JSON.stringify({ type: "result", is_error: true, result: "Rate limited." }) + "\n" }]);
  assert.deepEqual(await run(), { error: "Rate limited." });
  assert.equal(running(), false);
});

// --- Failing tests for the logic issues ------------------------------------------------

test("a logic issue is proven by a failing test, checked to fail, added to the failing tests list and committed with the report", async () => {
  fake.queue(rejectAndProve());
  await run();
  const [, writer, verifier] = fake.calls();
  const writePrompt = flag(writer.args, "-p");
  for (const part of [spec.trim(), "### Issue 1: test-gaming · `src/greet.js`", issue.problem, "Use the name that is passed in for every name.", failingTests.trim(), "Unit: npm test", "purely visual"]) {
    assert.ok(writePrompt.includes(part), part);
  }
  assert.ok(!writePrompt.includes("{{"), "every placeholder is filled in");
  const verifyPrompt = flag(verifier.args, "-p");
  assert.ok(verifyPrompt.includes("- Unit | test/new.test.js | greets Bob by name") && !verifyPrompt.includes("{{"));

  assert.match(read("test/new.test.js"), /greets Bob by name/, "the test is kept");
  assert.equal(read("src/greet.js"), built, "the issue is not fixed");
  const list = read(taskFile("2-failing-tests.md"));
  assert.ok(list.startsWith(failingTests.trim()));
  assert.ok(list.includes("## Added by Code Review, review 1") && list.includes("- Unit | `test/new.test.js` | greets Bob by name: Bob is greeted as hi Bob"));
  const report = read(taskFile("5-review.md"));
  assert.ok(report.includes("  - Failing test: Unit | `test/new.test.js` | greets Bob by name") && report.includes("### Failing tests"));

  assert.equal(status(), "", "everything is committed");
  assert.equal(git("log", "-1", "--format=%s%n%b").trim(), "Code Review: Write failing tests\nCode Review 1");
  assert.deepEqual(events.filter((e) => e.kind === "commit"), [{ kind: "commit", message: "Code Review: Write failing tests" }]);
  assert.deepEqual(phases(), ["reviewing", "writing-tests", "verifying-tests"]);
  const log = read(taskFile("logs/loop.log"));
  assert.ok(log.includes("Code Review 1: 1 issue(s), sent back") && log.includes("failing tests: 1 test kept, for 1 issue"));
});

test("code-quality and test-tampering issues get no test; only the logic issues go to the test writer, numbered on their own", async () => {
  const quality = { kind: "code-quality", file: "src/greet.js", problem: "A nested ternary." };
  const tampering = { kind: "test-tampering", file: "package.json", problem: "The test command skips a file." };
  fake.queue([reject([quality, issue, tampering]), writesTests(), verifies()]);
  const answer = await run();
  const writePrompt = flag(fake.calls()[1].args, "-p");
  assert.ok(writePrompt.includes("### Issue 1: test-gaming") && !writePrompt.includes("### Issue 2") && !writePrompt.includes("A nested ternary."));
  const [q, logic, t] = answer.result.issues;
  assert.match(q.untested, /^Code quality/);
  assert.deepEqual(logic, withTests(issue));
  assert.match(t.untested, /^Test tampering/);
});

test("with only code-quality issues no test writer runs, and nothing is committed", async () => {
  const quality = { kind: "code-quality", file: "src/greet.js", problem: "A nested ternary." };
  const head = git("rev-parse", "HEAD").trim();
  fake.queue([reject([quality])]);
  const answer = await run();
  assert.equal(answer.result.sentBack, true);
  assert.deepEqual(fake.calls().map(who), ["reviewer"]);
  assert.equal(git("rev-parse", "HEAD").trim(), head);
  assert.deepEqual(phases(), ["reviewing"]);
});

test("tests that do not fail because of their issue are not kept: the issues go back without them", async () => {
  fake.queue([reject(), writesTests(), verifies([greetTest], { failed: false })]);
  const answer = await run();
  assert.equal(answer.result.sentBack, true);
  const [sent] = rework.pendingRework(task).issues;
  assert.equal(sent.tests, undefined);
  assert.match(sent.untested, /not kept/);
  assert.equal(read("test/new.test.js"), "a new test\n", "the test file is put back");
  assert.ok(!read(taskFile("2-failing-tests.md")).includes("Added by Code Review"));
  assert.ok(read(taskFile("5-review.md")).includes("passes, so it does not catch the issue"));
});

test("the test writer changes test files only: any other file it changes is put back", async () => {
  fake.queue([reject(), writesTests([greetTest], { writes: { "test/new.test.js": "a new test\n", "src/greet.js": "fixed\n" } }), verifies()]);
  await run();
  assert.equal(read("src/greet.js"), built);
});

test("no tests are written when the go-backs are used up", async () => {
  for (let i = 0; i < rework.maxGoBacks; i++) rework.sendBack(task, "review", { issues: [issue], instructions: "x" });
  rework.clearRework(task);
  fake.queue([reject()]);
  await run();
  assert.deepEqual(fake.calls().map(who), ["reviewer"]);
});

test("stopping while the tests are written puts every file back, and nothing is committed", async () => {
  fake.queue([reject(), hang({ "test/new.test.js": "half a test\n" })]);
  const head = git("rev-parse", "HEAD").trim();
  const pending = run();
  await waitFor(() => read("test/new.test.js") === "half a test\n", "the test writer to start");
  stop();
  assert.equal((await pending).stopped, true);
  assert.equal(read("test/new.test.js"), "a new test\n");
  assert.equal(git("rev-parse", "HEAD").trim(), head);
});

test("the report of a task reviewed before the rename is numbered on", async () => {
  write(taskFile("5-review.md"), "# Review\n\n## Review 1: Sent back to Implement\n");
  fake.queue([approve()]);
  await run();
  assert.match(read(taskFile("5-review.md")), /## Review 1: Sent back[\s\S]*## Code Review 2: Approved/);
});
