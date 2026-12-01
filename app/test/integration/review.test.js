// Integration tests for the "Review" step (modules/review/review.js) against a fake `claude` CLI, in a
// temporary git project with a ready task that is implemented (its 3-implementation.md is written).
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
const { reviewTask, running, stop, maxReviewRounds } = require("../../modules/review/review");
const { maxFixRounds } = require("../../modules/implementation/implement");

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
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
const taskFile = (name) => `.product-loop/tasks/${task}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-review-")));
  project.setProject(dir);
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/greet.js", "module.exports = () => 'hi';\n");
  write("test/greet.test.js", "an existing test\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write(taskFile("1-specification.md"), spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  // Uncommitted work from the steps before: the failing tests and the implementation.
  write("test/new.test.js", "a new test\n");
  write(taskFile("2-failing-tests.md"), failingTests);
  write("src/greet.js", built);
  write(taskFile("3-implementation.md"), implementation);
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
const implementer = (summary, writes = {}) => ({ stdout: streamed({ summary }, { session: "impl-r", text: `Working on: ${summary}` }), writes });
const tester = (failures = []) => ({
  stdout: streamed({ passed: !failures.length, summary: failures.length ? "Some tests fail." : "All tests pass.", failures }),
});
const hang = (writes = {}) => ({ hang: true, writes });

const systemPrompt = (call) => flag(call.args, "--system-prompt");
const who = (call) =>
  systemPrompt(call).startsWith("You are the reviewer agent") ? "reviewer"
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

// --- Approved --------------------------------------------------------------------

test("a fresh reviewer reads the plan, then the code changes, then the tests, and an approval finishes the step", async () => {
  fake.queue([approve("Checked the greeting.", ["The test only uses one name."])]);
  const answer = await run();

  assert.deepEqual(answer, { result: { ok: true, summary: "Checked the greeting.", issues: [], testGaps: ["The test only uses one name."], failures: [] } });
  assert.deepEqual(phases(), ["reviewing"]);
  assert.deepEqual(events.find((e) => e.kind === "review"), { kind: "review", approved: true, issues: 0 });

  const [call] = fake.calls();
  assert.equal(who(call), "reviewer");
  assert.equal(flag(call.args, "--tools"), "Bash,Read,Glob,Grep", "the reviewer cannot edit files with Edit or Write");
  assert.equal(flag(call.args, "--resume"), undefined, "the reviewer starts a new conversation");
  const prompt = flag(call.args, "-p");
  const at = (text) => prompt.indexOf(text);
  assert.ok(at(spec.trim()) >= 0, "the reviewer gets the spec");
  assert.ok(at("`src/greet.js`") >= 0, "the reviewer gets the changed files");
  assert.ok(at(failingTests.trim()) >= 0, "the reviewer gets the tests");
  assert.ok(at(spec.trim()) < at("`src/greet.js`") && at("`src/greet.js`") < at(failingTests.trim()), "plan, then code, then tests");
  for (const topic of ["test gaming", "tampering", "mutation", "property-based"]) assert.ok(prompt.toLowerCase().includes(topic), topic);
  assert.ok(!prompt.includes("{{"), "every placeholder is filled in");

  const report = read(taskFile("4-review.md"));
  assert.match(report, /Approved after 1 review/);
  assert.ok(report.includes("The test only uses one name."), "test gaps are in the report");
  assert.equal(running(), false);
});

test("changes the reviewer leaves behind while trying mutations are put back", async () => {
  fake.queue([approve("Mutations are caught.", [], { "src/greet.js": "mutated\n", "src/tmp.js": "probe\n" })]);
  assert.equal((await run()).result.ok, true);
  assert.equal(read("src/greet.js"), built);
  assert.equal(exists("src/tmp.js"), false);
  const note = events.find((e) => e.kind === "note");
  assert.ok(note?.text.includes("src/greet.js") && note.text.includes("src/tmp.js"));
});

// --- Issues go back to the implementer ---------------------------------------------

test("issues go to a new implementer conversation as instructions, the tests run, and a new reviewer reviews again", async () => {
  const fixed = "module.exports = (n) => `hi ${n}`;\n";
  fake.queue([
    reject(),
    implementer("Greets every name.", { "src/greet.js": fixed, "src/names.js": "helper\n" }),
    tester(),
    approve("Fixed."),
  ]);
  const answer = await run();

  assert.equal(answer.result.ok, true);
  assert.deepEqual(phases(), ["reviewing", "addressing", "testing", "reviewing"]);
  assert.deepEqual(events.filter((e) => e.kind === "review").map((e) => e.approved), [false, true]);
  assert.equal(read("src/greet.js"), fixed, "the fix stays");

  const calls = fake.calls();
  assert.deepEqual(calls.map(who), ["reviewer", "implementer", "tester", "reviewer"]);
  const address = flag(calls[1].args, "-p");
  assert.equal(flag(calls[1].args, "--resume"), undefined, "the implementer starts a new conversation");
  assert.ok(address.includes("Use the name that is passed in for every name."), "the implementer gets the instructions");
  assert.ok(address.includes(issue.problem), "and the issues");
  assert.ok(address.includes(spec.trim()) && address.includes(failingTests.trim()));
  assert.ok(address.includes(`round 1 of ${maxReviewRounds}`));
  assert.ok(!address.includes("{{"));

  const second = flag(calls[3].args, "-p");
  assert.equal(flag(calls[3].args, "--resume"), undefined, "every review is a fresh reviewer");
  assert.ok(second.includes("An earlier review found these issues") && second.includes(issue.problem), "the next reviewer checks the earlier issues");
  assert.ok(second.includes("`src/names.js`"), "files changed during the review are listed for the next reviewer");

  assert.ok(read(taskFile("3-implementation.md")).includes("`src/names.js`"), "the implementation record lists the new file");
  assert.ok(read(taskFile("3-implementation.md")).includes("Greets every name."));
});

test("failing tests after addressing the review are fixed in the implementer's conversation first", async () => {
  fake.queue([reject(), implementer("Changed it."), tester(["Unit: greets by name: broke"]), implementer("Fixed the break."), tester(), approve()]);
  const answer = await run();
  assert.equal(answer.result.ok, true);
  assert.deepEqual(phases(), ["reviewing", "addressing", "testing", "fixing", "testing", "reviewing"]);
  const fix = fake.calls()[3];
  assert.equal(who(fix), "implementer");
  assert.equal(flag(fix.args, "--resume"), "impl-r", "the fix continues the conversation that addressed the review");
  assert.ok(flag(fix.args, "-p").includes("- Unit: greets by name: broke"));
});

test("test files the implementer changes while addressing the review are put back before the tests run", async () => {
  fake.queue([reject(), implementer("Weakened the test.", { "test/new.test.js": "weakened\n", "src/greet.js": "x\n" }), tester(), approve()]);
  await run();
  assert.equal(read("test/new.test.js"), "a new test\n");
  assert.equal(read("src/greet.js"), "x\n");
  assert.ok(events.some((e) => e.kind === "note" && e.text.includes("test/new.test.js")));
});

test(`the step fails when the review still finds issues after ${maxReviewRounds} rounds, and keeps the code`, async () => {
  assert.equal(maxReviewRounds, 3);
  const rounds = Array.from({ length: maxReviewRounds }, (_, i) => [reject(), implementer(`Try ${i + 1}.`, { "src/greet.js": `try ${i + 1}\n` }), tester()]).flat();
  fake.queue([...rounds, reject(), implementer("Never asked for.")]);
  const answer = await run();

  assert.equal(answer.result.ok, false);
  assert.deepEqual(answer.result.issues, [issue]);
  assert.equal(phases().filter((p) => p === "reviewing").length, maxReviewRounds + 1);
  assert.equal(phases().filter((p) => p === "addressing").length, maxReviewRounds);
  assert.equal(fake.queued(), 1, "the implementer is not asked after the last review");
  assert.equal(read("src/greet.js"), `try ${maxReviewRounds}\n`, "a failed step is not rolled back");
  assert.match(read(taskFile("4-review.md")), /Not approved after 4 reviews[\s\S]*Only greets Ann/);
});

test("the step fails when the tests still fail after addressing the review", async () => {
  const failing = Array.from({ length: maxFixRounds }, () => [implementer("Fix."), tester(["Unit: x: fails"])]).flat();
  fake.queue([reject(), implementer("Changed it."), tester(["Unit: x: fails"]), ...failing, approve()]);
  const answer = await run();
  assert.equal(answer.result.ok, false);
  assert.deepEqual(answer.result.failures, ["Unit: x: fails"]);
  assert.equal(fake.queued(), 1, "no review after tests that still fail");
});

test("an approval with issues listed is not an approval", async () => {
  const mixed = { stdout: streamed({ approved: true, summary: "Hm.", issues: [issue], testGaps: [], instructions: "Fix it." }) };
  fake.queue([mixed, implementer("Fixed."), tester(), approve()]);
  await run();
  assert.deepEqual(events.filter((e) => e.kind === "review").map((e) => e.approved), [false, true]);
});

// --- Stopping --------------------------------------------------------------------

test("stopping rolls back every change made during the review and keeps the implementation", async () => {
  fake.queue([reject(), hang({ "src/greet.js": "half done\n", "src/new.js": "new\n" })]);
  const pending = run();
  await waitFor(() => exists("src/new.js"), "the implementer to change code");
  assert.equal(running(), true);
  assert.deepEqual(await reviewTask(task), { error: "The task is already being reviewed." });

  stop();
  const answer = await pending;
  assert.equal(answer.stopped, true);
  assert.deepEqual(answer.rolledBack.sort(), ["src/greet.js", "src/new.js"]);
  assert.equal(read("src/greet.js"), built, "the Implement step's code is kept");
  assert.equal(exists("src/new.js"), false);
  assert.equal(running(), false);
});

test("stopping the reviewer puts back what it changed", async () => {
  fake.queue([hang({ "src/greet.js": "mutated\n" })]);
  const pending = run();
  await waitFor(() => read("src/greet.js") === "mutated\n", "the reviewer to try a mutation");
  stop();
  assert.equal((await pending).stopped, true);
  assert.equal(read("src/greet.js"), built);
});

// --- Logs and errors -------------------------------------------------------------

test("the reviewer has its own log in the task folder", async () => {
  fake.queue([approve("Marker-review-1.")]);
  await run();
  const log = read(taskFile("logs/reviewer.log"));
  assert.ok(log.includes("Marker-review-1.") && log.includes("=== run · review · reviewer"));
});

test("the step does not start before the task is implemented, or without a spec, tests, suites or git", async () => {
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

  fs.rmSync(file(".git"), { recursive: true, force: true });
  assert.match((await run()).error, /not a git repository/);
  assert.deepEqual(fake.calls(), [], "no agent ran");
});

test("an agent error fails the step with the error", async () => {
  fake.queue([{ stdout: JSON.stringify({ type: "result", is_error: true, result: "Rate limited." }) + "\n" }]);
  assert.deepEqual(await run(), { error: "Rate limited." });
  assert.equal(running(), false);
});
