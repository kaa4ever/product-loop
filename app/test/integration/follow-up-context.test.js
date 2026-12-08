// Integration tests for the context a follow-up task gives the agent that builds it: the "Implement" step
// (modules/implementation/implement.js) against a fake `claude` CLI, in a temporary git project on the task's
// branch, with the failing tests written and committed.
// A follow-up task is created from a completed task, its parent (shared/follow-up.js: setFollowUpOf). The
// implementer must be able to fetch the parent's spec and logs, and those of every task up the chain: its prompt
// names each one's task folder. When a parent was deleted, the chain just breaks there, without errors.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const project = require("../../shared/project");
// Loaded when a test runs, so each test reports its own failure while the module does not exist yet.
const setFollowUpOf = (...args) => require("../../shared/follow-up").setFollowUpOf(...args);
const { implementTask, stop } = require("../../modules/implementation/implement");

const task = "ready/greet-formally";
const parent = "completed/greet-in-danish";
const grandparent = "completed/greet-by-name";
const spec = "# Greet formally\n\nThe Danish greeting uses the formal form.\n";
const failingTests = "# Failing tests\n\n- Unit | `test/new.test.js` | greets formally\n";

let dir;
const file = (name) => path.join(dir, name);
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();
const taskFile = (t, name) => `.product-loop/tasks/${t}/${name}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-follow-up-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/greet.js", "module.exports = () => 'hej';\n");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  // The completed chain: greet-by-name, then its follow-up greet-in-danish, each with its spec and logs.
  write(taskFile(grandparent, "1-specification.md"), "# Greet by name\n\nThe greeting says the user's name.\n");
  write(taskFile(grandparent, "logs/implementer.log"), "Built the greeting.\n");
  write(taskFile(parent, "1-specification.md"), "# Greet in Danish\n\nThe greeting is in Danish.\n");
  write(taskFile(parent, "logs/implementer.log"), "Translated the greeting.\n");
  write(taskFile(task, "1-specification.md"), spec);
  setFollowUpOf(parent, grandparent);
  setFollowUpOf(task, parent);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  const base = git("rev-parse", "HEAD").trim();
  git("checkout", "-q", "-b", "task/greet-formally");
  write(taskFile(task, ".git-base"), base + "\n");
  write("test/new.test.js", "a new failing test\n");
  write(taskFile(task, "2-failing-tests.md"), failingTests);
  git("add", "-A");
  git("commit", "-q", "-m", "Write failing tests");
});

afterEach(() => {
  stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

function streamed(structured) {
  return JSON.stringify({ type: "result", is_error: false, structured_output: structured, session_id: "s-1" }) + "\n";
}

const implementer = () => ({ stdout: streamed({ summary: "Made the greeting formal." }), writes: { "src/greet.js": "module.exports = () => 'goddag';\n" } });
const tester = () => ({ stdout: streamed({ passed: true, summary: "All tests pass.", failures: [] }) });
const isImplementer = (call) => flag(call.args, "--system-prompt").startsWith("You are the implementer agent");

// The prompt the implementer was given.
function implementerPrompt() {
  const call = fake.calls().find(isImplementer);
  assert.ok(call, "the implementer ran");
  return flag(call.args, "-p");
}

test("the implementer of a follow-up task is told where to find the parent task and every task up the chain", async () => {
  fake.queue([implementer(), tester()]);
  const answer = await implementTask(task, () => {});

  assert.equal(answer.result?.ok, true, `the step passes, got: ${JSON.stringify(answer)}`);
  const prompt = implementerPrompt();
  assert.ok(prompt.includes(spec.trim()), "the implementer still gets the task's own spec");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder, where its spec and logs are");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too: the whole chain");
});

test("when a task up the chain was deleted, the chain breaks there: the follow-up task is built with the rest, without an error", async () => {
  fs.rmSync(file(`.product-loop/tasks/${grandparent}`), { recursive: true, force: true });
  git("add", "-A");
  git("commit", "-q", "-m", "Delete the first task of the chain");
  fake.queue([implementer(), tester()]);
  const answer = await implementTask(task, () => {});

  assert.equal(answer.error, undefined, "no error");
  assert.equal(answer.result?.ok, true, `the step passes, got: ${JSON.stringify(answer)}`);
  const prompt = implementerPrompt();
  assert.ok(prompt.includes(spec.trim()), "the implementer gets the task's spec");
  assert.ok(prompt.includes(`tasks/${parent}`), "the parent, which still exists, is named");
  assert.ok(!prompt.includes(`tasks/${grandparent}`), "the deleted task is not referred to");
});

// Sends the follow-up task back to Implement with a reviewer's findings, as Code Review or UA Testing does.
function sendBack(from, findings) {
  require("../../shared/rework").sendBack(task, from, findings);
  git("add", "-A");
  git("commit", "-q", "-m", "Send back");
}

test("the implementer fixing a follow-up task after Code Review is told where to find the parent task and every task up the chain", async () => {
  sendBack("review", { issues: [{ kind: "bug", file: "src/greet.js", problem: "Says hej, not goddag." }], instructions: "Use the formal greeting." });
  fake.queue([implementer(), tester()]);
  const answer = await implementTask(task, () => {});

  assert.equal(answer.error, undefined, `no error, got: ${JSON.stringify(answer)}`);
  const prompt = implementerPrompt();
  assert.ok(prompt.includes("Says hej, not goddag."), "the implementer gets the review's issues");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too");
});

test("the implementer fixing a follow-up task after UA Testing is told where to find the parent task and every task up the chain", async () => {
  sendBack("uat", { bugs: [{ title: "Informal greeting", kind: "spec-mismatch", file: "src/greet.js", specification: "**Problem**: says hej." }] });
  fake.queue([implementer(), tester()]);
  const answer = await implementTask(task, () => {});

  assert.equal(answer.error, undefined, `no error, got: ${JSON.stringify(answer)}`);
  const prompt = implementerPrompt();
  assert.ok(prompt.includes("### Bug 1: Informal greeting"), "the implementer gets the bug specifications");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too");
});

test("when a task up the chain was deleted, the implementer fixing a follow-up task after a go-back gets the rest of the chain, without an error", async () => {
  fs.rmSync(file(`.product-loop/tasks/${grandparent}`), { recursive: true, force: true });
  sendBack("review", { issues: [{ kind: "bug", file: "src/greet.js", problem: "Says hej, not goddag." }], instructions: "Use the formal greeting." });
  fake.queue([implementer(), tester()]);
  const answer = await implementTask(task, () => {});

  assert.equal(answer.error, undefined, `no error, got: ${JSON.stringify(answer)}`);
  const prompt = implementerPrompt();
  assert.ok(prompt.includes(`tasks/${parent}`), "the parent, which still exists, is named");
  assert.ok(!prompt.includes(`tasks/${grandparent}`), "the deleted task is not referred to");
});
