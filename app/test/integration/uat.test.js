// Integration tests for the "UA Testing" step (modules/uat/uat.js) against a fake
// `claude` CLI, in a temporary git project on the task's branch, with the task implemented, committed and reviewed.
// The fake answers each agent run in turn (fake.queue) and can change files like an agent would.
// The hunt is read-only. A test writer writes a failing test for each bug it finds (kept only when each fails
// because of its bug); the bugs are saved as pending rework, committed, and send the task back.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const project = require("../../shared/project");
const { runUat, running, stop } = require("../../modules/uat/uat");
const rework = require("../../shared/rework");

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
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();
const status = () => git("status", "--porcelain", "-uall").trim();
let base;
const taskFile = (name) => `.product-loop/tasks/${task}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-uat-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/page.js", "module.exports = (rows) => rows;\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  // The steps before, committed on the task branch: the failing tests and the implementation. The review's
  // report is not committed yet: it goes into the next commit.
  base = git("rev-parse", "HEAD").trim();
  git("checkout", "-q", "-b", "task/page");
  write(taskFile(".git-base"), base + "\n");
  write("test/page.test.js", "a new test\n");
  write(taskFile("2-failing-tests.md"), failingTests);
  git("add", "-A");
  git("commit", "-q", "-m", "Write failing tests");
  write("src/page.js", built);
  write(taskFile("3-implementation.md"), implementation);
  git("add", "-A");
  git("commit", "-q", "-m", "Implement");
  write(taskFile("5-review.md"), "# Review\n\n## Review 1: Approved\n");
  events = [];
});

afterEach(() => {
  stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

const run = () => runUat(task, (p) => events.push(p));

// --- Fake agent answers ---------------------------------------------------------

function streamed(structured, { text, session = "" } = {}) {
  const lines = [];
  if (text) lines.push({ type: "assistant", message: { content: [{ type: "text", text }] } });
  lines.push({ type: "result", is_error: false, structured_output: structured, session_id: session });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

const bugSpec = "**Problem**: each page shows 11 results.\n\n**Reproduce**: page 1 of 25 rows shows rows 1 to 11.\n\n**Expected**: 10 per page.\n\n**Acceptance criteria**:\n- every page has at most 10 results";
const bug = { title: "Each page has one result too many", kind: "off-by-one", file: "src/page.js", specification: bugSpec, specRule: "Show 10 results per page." };
const clean = (summary = "No bugs.", writes = {}) => ({ stdout: streamed({ summary, bugs: [] }, { session: "hunt" }), writes });
const buggy = (bugs = [bug], writes = {}) => ({ stdout: streamed({ summary: "Found bugs.", bugs }, { session: "hunt" }), writes });
const hang = (writes = {}) => ({ hang: true, writes });
// The test writer's answer, and the tester's verifying answer.
const pageTest = { bug: 1, suite: "Unit", file: "test/page.test.js", name: "a page has at most 10 results", scenario: "page 1 of 25 rows shows 10 rows", change: "new" };
const writesTests = (tests = [pageTest], { untested = [], writes = { "test/page.test.js": "a new test\nit('a page has at most 10 results')\n" } } = {}) =>
  ({ stdout: streamed({ summary: "Wrote tests for the bugs.", tests, untested }, { session: "writer" }), writes });
const verifies = (tests = [pageTest], { failed = true, rightReason = true, otherFailures = [] } = {}) =>
  ({ stdout: streamed({ summary: "Ran the suites.", tests: tests.map((t) => ({ suite: t.suite, file: t.file, name: t.name, failed, rightReason, reason: "expected 10, got 11" })), otherFailures }) });
// A hunt with bugs, followed by a failing test written and verified for the first one.
const buggyAndTested = (bugs = [bug], writes = {}) => [buggy(bugs, writes), writesTests(), verifies()];
const withTests = (b, tests = [pageTest]) => ({ ...b, tests: tests.map((t) => `${t.suite} | \`${t.file}\` | ${t.name}`) });

const systemPrompt = (call) => flag(call.args, "--system-prompt");
const who = (call) =>
  systemPrompt(call).startsWith("You are the UAT agent") ? "uat"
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

// --- No bugs ---------------------------------------------------------------------

test("a fresh UAT agent starts from the spec, then the code changes against the base commit, and finding no bugs finishes the step", async () => {
  fake.queue([clean("Checked paging at the boundaries.")]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: true, sentBack: false, summary: "Checked paging at the boundaries.", bugs: [] } });
  assert.deepEqual(phases(), ["hunting"]);
  assert.deepEqual(events.find((e) => e.kind === "hunt"), { kind: "hunt", bugs: 0 });

  const [call] = fake.calls();
  assert.equal(fake.calls().length, 1, "only the UAT agent runs");
  assert.equal(who(call), "uat");
  assert.equal(flag(call.args, "--tools"), "Bash,Read,Glob,Grep", "the UAT agent cannot edit files with Edit or Write");
  assert.equal(flag(call.args, "--resume"), undefined, "the UAT agent starts a new conversation");
  const prompt = flag(call.args, "-p");
  const at = (text) => prompt.indexOf(text);
  assert.ok(at(spec.trim()) >= 0, "it gets the spec");
  assert.ok(at("`src/page.js`") >= 0, "it gets the files changed since the base commit");
  assert.ok(at(`git diff ${base}..HEAD -- <file>`) >= 0, "it diffs against the base commit");
  assert.ok(at(failingTests.trim()) >= 0, "it gets the tests");
  assert.ok(at(spec.trim()) < at("`src/page.js`") && at("`src/page.js`") < at(failingTests.trim()), "spec first, then code, tests last");
  for (const topic of ["test plan", "out of scope", "word for word", "realistically"]) assert.ok(prompt.toLowerCase().includes(topic), topic);
  assert.ok(!prompt.includes("{{"), "every placeholder is filled in");

  assert.match(read(taskFile("4-uat.md")), /## Hunt 1: No bugs found/);
  assert.equal(read(taskFile("3-implementation.md")), implementation, "the implementation record is unchanged");
  assert.equal(running(), false);
});

test("everything the UAT agent changes outside the task folder is thrown away", async () => {
  fake.queue([clean("Could not break it.", { "src/page.js": "probe\n", "repro.js": "script\n" })]);
  assert.equal((await run()).result.ok, true);
  assert.equal(read("src/page.js"), built);
  assert.equal(exists("repro.js"), false);
  const note = events.find((e) => e.kind === "note");
  assert.ok(note?.text.includes("src/page.js") && note.text.includes("repro.js"));
  assert.ok(status().split("\n").every((line) => line.includes(".product-loop/tasks/ready/1-page/")), status());
  assert.ok(read(taskFile("5-review.md")).includes("Review 1"), "the task folder is kept");
});

// --- Bugs send the task back to Implement ---------------------------------------------

test("the bug specifications are saved as pending rework and the step ends sent back, without running the implementer", async () => {
  fake.queue(buggyAndTested([bug], { "repro.js": "script\n" }));
  const answer = await run();
  assert.deepEqual(answer, { result: { ok: false, sentBack: true, summary: "Found bugs.", bugs: [withTests(bug)] } });
  assert.deepEqual(fake.calls().map(who), ["uat", "test-writer", "tester"]);
  assert.equal(exists("repro.js"), false);
  assert.deepEqual(rework.pendingRework(task), { from: "uat", bugs: [withTests(bug)] });
  const report = read(taskFile("4-uat.md"));
  assert.ok(report.includes("## Hunt 1: 1 bug, sent back to Implement") && report.includes(bugSpec), "the bug specifications are kept in the report");
});

test("a later hunt gets the earlier findings, and its report is added to the earlier ones", async () => {
  fake.queue(buggyAndTested());
  await run();
  rework.clearRework(task);
  events = [];
  fake.queue([clean("Fixed.")]);
  assert.equal((await run()).result.ok, true);
  const prompt = flag(fake.calls()[0].args, "-p");
  assert.ok(prompt.includes(bug.title), "the next hunter checks the earlier bug");
  assert.ok(prompt.includes(`hunt 2 of at most ${rework.maxGoBacks + 1}`));
  assert.match(read(taskFile("4-uat.md")), /## Hunt 1: 1 bug, sent back[\s\S]*## Hunt 2: No bugs found/);
});

test(`after ${rework.maxGoBacks} go-backs, counting both reviewers, a hunt that still finds bugs fails the step`, async () => {
  for (let i = 0; i < rework.maxGoBacks; i++) rework.sendBack(task, i % 2 ? "uat" : "review", { issues: [], bugs: [] });
  rework.clearRework(task);
  fake.queue([buggy()]);
  const answer = await run();
  assert.deepEqual(answer.result, { ok: false, sentBack: false, summary: "Found bugs.", bugs: [bug] });
  assert.equal(rework.pendingRework(task), null);
  assert.ok(read(taskFile("4-uat.md")).includes("not fixed after 3 go-backs"));
});

test("bugs without a title or specification are dropped, and an unknown kind becomes other", async () => {
  const rule = "Page numbers start at 1.";
  const odd = [{ title: "", kind: "edge-case", file: "a.js", specification: "x", specRule: rule }, { title: "Empty list", kind: "weird", file: "src/page.js", specification: "Crashes on [].", specRule: rule }];
  fake.queue([buggy(odd), writesTests([], { untested: [{ bug: 1, reason: "visual: it is how the list looks" }], writes: {} })]);
  const answer = await run();
  assert.deepEqual(answer.result.bugs, [{ title: "Empty list", kind: "other", file: "src/page.js", specification: "Crashes on [].", specRule: rule, untested: "visual: it is how the list looks" }]);
});

// --- Stopping --------------------------------------------------------------------

test("stopping the UAT agent puts every file back to HEAD", async () => {
  fake.queue([hang({ "src/page.js": "probe\n", "src/new.js": "new\n" })]);
  const pending = run();
  await waitFor(() => exists("src/new.js"), "the UAT agent to try something");
  assert.equal(running(), true);
  assert.deepEqual(await runUat(task), { error: "The task is already being UA tested." });
  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.deepEqual(answer.rolledBack.sort(), ["src/new.js", "src/page.js"]);
  assert.equal(read("src/page.js"), built);
  assert.equal(exists("src/new.js"), false);
  assert.equal(running(), false);
});

// --- Logs and errors -------------------------------------------------------------

test("the UAT agent has its own log in the task folder", async () => {
  fake.queue([clean("Marker-hunt-1.")]);
  await run();
  const log = read(taskFile("logs/uat.log"));
  assert.ok(log.includes("Marker-hunt-1.") && log.includes("=== run · uat · uat"));
});

test("the step does not start before the task is implemented, or without a spec, tests, suites or git", async () => {
  fake.queue([]);
  assert.deepEqual(await runUat("drafts/1-page"), { error: "No ready task named drafts/1-page" });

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

test("each hunt is added to the loop trace: how it ended, which bugs were found before, and which spec sentence each breaks", async () => {
  const again = { ...bug, earlier: "not fixed: go-back 1" };
  const other = { ...bug, title: "Page 1 is shown as page 0", earlier: "new", specRule: "Page numbers start at 1." };
  fake.queue([...buggyAndTested([again, other])]);
  await run();
  const log = read(taskFile("logs/loop.log"));
  assert.match(log, /UA Testing, hunt 1: 2 bugs, sent back to Implement \(go-back 1 of 3\)/);
  assert.ok(log.includes("1 found before, 1 new"));
  assert.ok(log.includes("- Each page has one result too many [off-by-one, src/page.js] [not fixed: go-back 1]\n      spec: Show 10 results per page."));
  assert.ok(log.includes("- Page 1 is shown as page 0 [off-by-one, src/page.js] [new]\n      spec: Page numbers start at 1."));
});

test("a bug that does not quote the specification is rejected: it is reported, but does not send the task back", async () => {
  const unquoted = { ...bug, title: "Unicode names sort wrong", specRule: undefined };
  const invented = { ...bug, title: "Tables lose their rows", specRule: "Tables are copied one row per line." };
  fake.queue([buggy([unquoted, invented])]);
  const answer = await run();
  assert.deepEqual(answer.result, { ok: true, sentBack: false, summary: "Found bugs.", bugs: [] }, "only rejected bugs: the step passes");
  assert.equal(rework.goBacks(task), 0, "no go-back is counted");
  assert.ok(events.some((e) => e.kind === "note" && e.text.includes("Rejected 2 bugs") && e.text.includes("Tables lose their rows")));
  const report = read(taskFile("4-uat.md"));
  assert.ok(report.includes("### Rejected: not in the specification") && report.includes('- Tables lose their rows (quoted: "Tables are copied one row per line.")'));
  const log = read(taskFile("logs/loop.log"));
  assert.ok(log.includes("2 bugs rejected") && log.includes('- REJECTED Tables lose their rows [off-by-one, src/page.js] quoted: "Tables are copied one row per line."'));
  assert.ok(log.includes("- REJECTED Unicode names sort wrong [off-by-one, src/page.js] quoted: (nothing)"));
});

test("a quoted bug is sent back and a rejected one is not, in the same hunt", async () => {
  fake.queue(buggyAndTested([bug, { ...bug, title: "Tables lose their rows", specRule: "" }]));
  const answer = await run();
  assert.deepEqual(answer.result.bugs, [withTests(bug)]);
  assert.deepEqual(rework.pendingRework(task), { from: "uat", bugs: [withTests(bug)] });
});

// --- Failing tests for the bugs ----------------------------------------------------------

test("a failing test is written for each bug, checked to fail, added to the failing tests list and committed with the report", async () => {
  fake.queue(buggyAndTested([bug], { "repro.js": "script\n" }));
  await run();
  const [, writer, verifier] = fake.calls();
  assert.equal(flag(writer.args, "--resume"), undefined, "the test writer starts a new conversation");
  const writePrompt = flag(writer.args, "-p");
  for (const part of [spec.trim(), bugSpec, failingTests.trim(), "Unit: npm test", "### Bug 1: Each page has one result too many", "purely visual"]) assert.ok(writePrompt.includes(part), part);
  assert.ok(!writePrompt.includes("{{"), "every placeholder is filled in");
  const verifyPrompt = flag(verifier.args, "-p");
  assert.ok(verifyPrompt.includes("- Unit | test/page.test.js | a page has at most 10 results") && !verifyPrompt.includes("{{"));

  assert.match(read("test/page.test.js"), /a page has at most 10 results/, "the test is kept");
  assert.equal(read("src/page.js"), built, "the bug is not fixed");
  const list = read(taskFile("2-failing-tests.md"));
  assert.ok(list.startsWith(failingTests.trim()), "the task's own tests stay listed first");
  assert.ok(list.includes("## Added by UA Testing, hunt 1") && list.includes("- Unit | `test/page.test.js` | a page has at most 10 results: page 1 of 25 rows shows 10 rows"));
  const report = read(taskFile("4-uat.md"));
  assert.ok(report.includes("**Failing tests**") && report.includes("Unit | `test/page.test.js` | a page has at most 10 results") && report.includes("### Failing tests"));

  assert.equal(status(), "", "everything is committed");
  assert.equal(git("log", "-1", "--format=%s%n%b").trim(), "UA Testing: Write failing tests\nHunt 1");
  assert.deepEqual(events.filter((e) => e.kind === "commit"), [{ kind: "commit", message: "UA Testing: Write failing tests" }]);
  assert.deepEqual(phases(), ["hunting", "writing-tests", "verifying-tests"]);
  assert.deepEqual(events.find((e) => e.kind === "failing-tests"), { kind: "failing-tests", tests: 1, kept: true });
  assert.ok(read(taskFile("logs/loop.log")).includes("failing tests: 1 test kept, for 1 bug"));
});

test("the test writer changes test files only: any other file it changes is put back", async () => {
  fake.queue([buggy(), writesTests([pageTest], { writes: { "test/page.test.js": "a new test\n", "src/page.js": "fixed\n", "src/helper.js": "x\n" } }), verifies()]);
  await run();
  assert.equal(read("src/page.js"), built);
  assert.equal(exists("src/helper.js"), false);
  assert.ok(events.some((e) => e.kind === "note" && e.text.includes("not tests") && e.text.includes("src/helper.js")));
});

test("tests that do not fail because of their bug are not kept: the bugs go back without them", async () => {
  fake.queue([buggy(), writesTests(), verifies([pageTest], { failed: false })]);
  const answer = await run();
  assert.equal(answer.result.sentBack, true);
  const [sent] = rework.pendingRework(task).bugs;
  assert.equal(sent.tests, undefined);
  assert.match(sent.untested, /not kept/);
  assert.equal(read("test/page.test.js"), "a new test\n", "the test file is put back");
  assert.ok(!read(taskFile("2-failing-tests.md")).includes("Added by UA Testing"));
  assert.ok(read(taskFile("4-uat.md")).includes("passes, so it does not catch the bug"));
  assert.equal(status(), "", "the report is still committed");
  assert.deepEqual(events.find((e) => e.kind === "failing-tests"), { kind: "failing-tests", tests: 1, kept: false });
});

test("another test failing after the tests are written means none is kept", async () => {
  fake.queue([buggy(), writesTests(), verifies([pageTest], { otherFailures: ["Unit: old test: broke"] })]);
  await run();
  assert.equal(read("test/page.test.js"), "a new test\n");
  assert.ok(read(taskFile("4-uat.md")).includes("other test fails: Unit: old test: broke"));
});

test("a purely visual bug gets no test, and no tester runs", async () => {
  const visual = { ...bug, title: "Page numbers are not bold", kind: "spec-mismatch" };
  fake.queue([buggy([visual]), writesTests([], { untested: [{ bug: 1, reason: "visual: it is styling" }], writes: {} })]);
  const answer = await run();
  assert.deepEqual(fake.calls().map(who), ["uat", "test-writer"]);
  assert.deepEqual(answer.result.bugs, [{ ...visual, untested: "visual: it is styling" }]);
  assert.ok(!read(taskFile("2-failing-tests.md")).includes("Added by UA Testing"));
  assert.ok(read(taskFile("4-uat.md")).includes("**Failing tests**: none. visual: it is styling"));
});

test("no tests are written when the go-backs are used up", async () => {
  for (let i = 0; i < rework.maxGoBacks; i++) rework.sendBack(task, "uat", { bugs: [] });
  rework.clearRework(task);
  fake.queue([buggy()]);
  await run();
  assert.deepEqual(fake.calls().map(who), ["uat"]);
});

test("stopping while the tests are written puts every file back, and nothing is committed", async () => {
  fake.queue([buggy(), hang({ "test/page.test.js": "half a test\n" })]);
  const head = git("rev-parse", "HEAD").trim();
  const pending = run();
  await waitFor(() => read("test/page.test.js") === "half a test\n", "the test writer to start");
  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.equal(read("test/page.test.js"), "a new test\n");
  assert.equal(git("rev-parse", "HEAD").trim(), head);
});

test("an error while the tests are written puts the test files back", async () => {
  fake.queue([buggy(), { stdout: JSON.stringify({ type: "result", is_error: true, result: "Rate limited." }) + "\n", writes: { "test/page.test.js": "half a test\n" } }]);
  assert.deepEqual(await run(), { error: "Rate limited." });
  assert.equal(read("test/page.test.js"), "a new test\n");
});
