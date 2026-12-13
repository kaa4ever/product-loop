// Integration tests for the handover agent (modules/handover/handover.js) against a fake `claude` CLI, in a
// temporary git project whose task was just squashed into product-loop and opened as a pull request (against a fake `gh`),
// with product-loop checked out.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");
const { installFakeGh } = require("./fake-gh");

const fake = installFakeClaude();
const gh = installFakeGh();
const project = require("../../shared/project");
const gitRepo = require("../../shared/git");
const { runHandover } = require("../../modules/handover/handover");

const task = "ready/1-greet";
const completed = "completed/1-greet";
const spec = "# Greet by name\n\nThe greeting says the user's name.\n";

let dir;
const file = (name) => path.join(dir, name);
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-handover-")));
  project.setProject(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/greet.js", "module.exports = () => 'hi';\n");
  write("src/other.js", "module.exports = 1;\n");
  write(`.product-loop/tasks/${task}/1-specification.md`, spec);
  git("add", ".");
  git("commit", "-q", "-m", "first");
  execFileSync("git", ["init", "-q", "--bare", dir + "-origin.git"]);
  git("remote", "add", "origin", dir + "-origin.git");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir + "-origin.git", { recursive: true, force: true });
  gh.reset();
});

after(() => {
  fake.cleanup();
  gh.cleanup();
});

const streamed = (structured) =>
  JSON.stringify({ type: "result", is_error: false, structured_output: structured, session_id: "" }) + "\n";

test("the handover prompt lists only the files the task branch changed, not later changes on product-loop", async () => {
  // The task branch, from base B, changes src/greet.js.
  const { base } = gitRepo.checkoutTaskBranch(task);
  write("src/greet.js", "module.exports = (n) => `hi ${n}`;\n");
  gitRepo.commit("Implement");
  // Meanwhile product-loop gets another task, changing src/other.js.
  git("checkout", "-q", "product-loop");
  write("src/other.js", "module.exports = 2;\n");
  git("add", "-A");
  git("commit", "-q", "-m", "Another task");
  git("checkout", "-q", "task/greet");
  // The task is squashed into product-loop, its pull request is opened, and product-loop is checked out.
  assert.deepEqual(gitRepo.completeAndOpenPullRequest(task), { task: completed, pullRequest: "https://github.com/acme/app/pull/1" });
  assert.equal(gitRepo.currentBranch(), "product-loop");
  write("scratch.txt", "an untracked file\n");

  fake.queue([{ stdout: streamed({ notes: ["Set GREETING before rolling out."] }) }]);
  const answer = await runHandover(completed);
  assert.deepEqual(answer, { result: { notes: ["Set GREETING before rolling out."], pullRequest: "https://github.com/acme/app/pull/1" } });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(file(`.product-loop/tasks/${completed}/6-handover.json`), "utf8")),
    { notes: ["Set GREETING before rolling out."], pullRequest: "https://github.com/acme/app/pull/1" },
    "the notes are saved with the pull request",
  );
  assert.equal(git("status", "--porcelain").trim(), "", "the handover is committed on product-loop");

  const [call] = fake.calls();
  const prompt = flag(call.args, "-p");
  assert.ok(prompt.includes(`git diff ${base}..task/greet`), "the agent diffs the task's base against its branch");
  assert.ok(prompt.includes("- `src/greet.js`"), "the file the task changed is listed");
  assert.ok(!prompt.includes("src/other.js"), "a file changed on product-loop after the task started is not listed");
  assert.ok(!prompt.includes("scratch.txt"), "an untracked file in the working tree is not listed");
  assert.ok(!prompt.includes(".product-loop/"), "the .product-loop folder is left out");
});
