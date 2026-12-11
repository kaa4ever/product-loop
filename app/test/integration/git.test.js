// Integration tests for git in the task cycle (shared/git.js), in a temporary git repository:
// the clean check, the task branch, the runner's commits, the rollbacks that keep the task folder,
// the commit list for the sidebar, and the merge into main.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const project = require("../../shared/project");
const git = require("../../shared/git");

const task = "ready/11-git-task-branches";
const taskFile = (name, t = task) => `.product-loop/tasks/${t}/${name}`;

let dir;
const file = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(file(name), "utf8");
const exists = (name) => fs.existsSync(file(name));
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const sh = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();
const status = () => sh("status", "--porcelain", "-uall").trim();
const subjects = (range) => sh("log", "--format=%s", range).trim().split("\n").filter(Boolean).reverse();

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-git-")));
  project.setProject(dir);
  sh("init", "-q", "-b", "main");
  sh("config", "user.email", "test@example.com");
  sh("config", "user.name", "Test");
  write("src/a.js", "a\n");
  write(".gitignore", "build/\n");
  write(taskFile("1-specification.md"), "# Spec\n");
  sh("add", ".");
  sh("commit", "-q", "-m", "first");
});

afterEach(() => {
  try {
    fs.chmodSync(file("src/locked"), 0o755);
  } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Git: Verifying clean branch ----------------------------------------------------

test("the clean check passes on a clean main and names each problem otherwise", () => {
  assert.equal(git.checkClean(), null);

  write(taskFile("logs/tester.log"), "x\n");
  assert.match(git.checkClean(), /uncommitted changes[\s\S]*logs\/tester.log/, "the .product-loop folder is not ignored");
  fs.rmSync(file(taskFile("logs")), { recursive: true });

  sh("checkout", "-q", "-b", "other");
  assert.match(git.checkClean(), /not on the main branch \(it is on other\)/);
  sh("checkout", "-q", "main");

  fs.rmSync(file(".git"), { recursive: true, force: true });
  assert.match(git.checkClean(), /not a git repository/);
});

test("a project folder inside another git repository, without its own, is not a git repository", () => {
  write("inner/package.json", "{}\n");
  project.setProject(file("inner"));
  assert.equal(git.isRepo(), false);
  const problem = git.checkClean();
  assert.match(problem, /not a git repository of its own/);
  assert.ok(problem.includes(dir), "it names the repository further up");
  assert.ok(!/main branch/.test(problem), "it does not complain about the outer repository's branch");
  project.setProject(dir);
});

test("ignored files do not make the project unclean", () => {
  write("build/out.js", "x\n");
  assert.equal(git.checkClean(), null);
});

// --- Git: Checking out task branch ----------------------------------------------------

test("the task branch is named after the task's short name and its base commit is recorded in the task folder", () => {
  assert.equal(git.branchName(task), "task/git-task-branches");
  const main = sh("rev-parse", "main").trim();
  write(taskFile("logs/tester.log"), "run\n"); // the Run test suite log, still uncommitted
  assert.deepEqual(git.checkoutTaskBranch(task), { branch: "task/git-task-branches", base: main });
  assert.equal(git.currentBranch(), "task/git-task-branches");
  assert.equal(git.readBase(task), main);
  assert.equal(read(taskFile("logs/tester.log")), "run\n", "uncommitted logs come along");
});

test("a branch of the same name that Product Loop did not make is not resumed, and stops the checkout", () => {
  sh("branch", "task/git-task-branches");
  assert.equal(git.resumeTaskBranch(task), null);
  assert.throws(() => git.checkoutTaskBranch(task), /task\/git-task-branches already exists/);
  assert.equal(git.currentBranch(), "main");
  assert.equal(git.readBase(task), null);
});

test("resuming checks out the task's branch, keeps uncommitted changes, and does nothing before the branch exists", () => {
  assert.equal(git.resumeTaskBranch(task), null);
  git.checkoutTaskBranch(task);
  git.commit("Write failing tests");
  sh("checkout", "-q", "main");
  assert.equal(git.readBase(task), null, "main has no base file");
  assert.deepEqual(git.resumeTaskBranch(task), { branch: "task/git-task-branches" }, "the task's branch is found from main too");
  assert.equal(git.currentBranch(), "task/git-task-branches");
  write("src/a.js", "work in progress\n");
  assert.deepEqual(git.resumeTaskBranch(task), { branch: "task/git-task-branches" });
  assert.equal(read("src/a.js"), "work in progress\n");
});

// --- Committing ---------------------------------------------------------------------

test("a commit takes every change, also new files and the task folder, and is skipped when nothing changed", () => {
  git.checkoutTaskBranch(task);
  write("src/b.js", "b\n");
  write("src/a.js", "changed\n");
  fs.rmSync(file(".gitignore"));
  const sha = git.commit("Write failing tests", "Round 1");
  assert.match(sha, /^[0-9a-f]{40}$/);
  assert.equal(status(), "");
  assert.deepEqual(subjects("main..HEAD"), ["Write failing tests"]);
  assert.ok(sh("show", "--name-only", "--format=", "HEAD").includes(taskFile(".git-base")));
  assert.match(sh("log", "-1", "--format=%b"), /Round 1/);

  assert.equal(git.commit("Implement"), null, "no empty commits");
  assert.deepEqual(subjects("main..HEAD"), ["Write failing tests"]);
});

test("log files alone are no reason for a commit, but go into the next one", () => {
  git.checkoutTaskBranch(task);
  git.commit("Write failing tests");
  write(taskFile("logs/implementer.log"), "log\n");
  write(taskFile("logs/implement.items.json"), "{}\n");
  assert.equal(git.commit("Implement"), null);
  write("src/a.js", "built\n");
  git.commit("Implement");
  assert.ok(sh("show", "--name-only", "--format=", "HEAD").includes("logs/implementer.log"));
});

test("listeners hear about each commit", () => {
  const heard = [];
  git.onCommit((sha) => heard.push(sha));
  write("src/a.js", "x\n");
  const sha = git.commit("One");
  assert.ok(heard.includes(sha));
});

// --- Rolling back -------------------------------------------------------------------

test("resetting to a commit undoes later commits and changes outside the task folder, keeps the task folder and ignored files", () => {
  git.checkoutTaskBranch(task);
  git.commit("Write failing tests");
  const start = git.head();
  write("src/a.js", "round 1\n");
  write(taskFile("logs/implementer.log"), "round 1\n");
  git.commit("Implement - Fix tests");
  write("src/a.js", "round 2\n");
  write("src/new.js", "new\n");
  write("build/out.js", "built\n");
  write(taskFile("logs/implementer.log"), "round 1\nround 2\n");
  write(taskFile("rework.json"), "{}\n");

  const files = git.resetTo(task, start);
  assert.deepEqual(files, ["src/a.js", "src/new.js"]);
  assert.equal(git.head(), start);
  assert.equal(read("src/a.js"), "a\n");
  assert.equal(exists("src/new.js"), false);
  assert.equal(read("build/out.js"), "built\n", "ignored files are never deleted");
  assert.equal(read(taskFile("logs/implementer.log")), "round 1\nround 2\n", "the task folder keeps its current files");
  assert.equal(read(taskFile("rework.json")), "{}\n");
});

test("restoring to HEAD puts back changed, deleted and added files outside the task folder only", () => {
  git.checkoutTaskBranch(task);
  git.commit("Write failing tests");
  write("src/a.js", "mutated\n");
  write("src/deep/probe.js", "probe\n");
  sh("add", "src/deep/probe.js"); // even a staged new file
  fs.rmSync(file(".gitignore"));
  write("build/out.js", "built\n");
  write(taskFile("5-review.md"), "# Review\n");

  assert.deepEqual(git.restoreToHead(task).sort(), [".gitignore", "src/a.js", "src/deep/probe.js"]);
  assert.equal(read("src/a.js"), "a\n");
  assert.equal(exists("src/deep"), false, "empty folders the agent made are gone");
  assert.equal(read(".gitignore"), "build/\n");
  assert.equal(read("build/out.js"), "built\n");
  assert.equal(read(taskFile("5-review.md")), "# Review\n");
  assert.equal(status(), `?? ${taskFile("5-review.md")}`);
});

test("restoring fails with the files it could not put back", { skip: process.getuid?.() === 0 }, () => {
  git.checkoutTaskBranch(task);
  git.commit("Write failing tests");
  write("src/locked/probe.js", "probe\n");
  fs.chmodSync(file("src/locked"), 0o555);
  assert.throws(() => git.restoreToHead(task), /could not be put back: src\/locked\/probe.js/);
});

test("the files changed since the base commit leave out the .product-loop folder", () => {
  git.checkoutTaskBranch(task);
  write("src/b.js", "b\n");
  git.commit("Implement");
  write("src/c.js", "c\n");
  assert.deepEqual(git.changedSinceBase(task), ["src/b.js", "src/c.js"]);
});

// --- Merging and the commit list ------------------------------------------------------

test("completing a task commits the move to completed, squashes the branch into one commit on main, keeps the branch and leaves main clean", () => {
  git.checkoutTaskBranch(task);
  write("test/a.test.js", "t\n");
  git.commit("Write failing tests");
  write("src/a.js", "built\n");
  git.commit("Implement");
  write(taskFile("logs/reviewer.log"), "review\n");
  write(taskFile("5-review.md"), "# Review\n");

  const answer = git.completeAndMerge(task);
  assert.deepEqual(answer, { task: "completed/11-git-task-branches" });
  assert.equal(git.currentBranch(), "main");
  assert.equal(status(), "", "main is clean, so the next task passes the clean check");
  assert.equal(git.checkClean(), null);
  const before = sh("rev-parse", "task/git-task-branches~3").trim();
  assert.equal(sh("rev-parse", "main~1").trim(), before, "one commit on main for the whole task");
  assert.equal(sh("log", "-1", "--format=%P").trim().split(" ").length, 1, "a squash commit, with one parent");
  assert.equal(sh("log", "-1", "--format=%s").trim(), "Merge task/git-task-branches");
  assert.match(sh("log", "-1", "--format=%b"), /- Write failing tests\n- Implement\n- Complete task/, "the body lists the task's commits");
  assert.equal(read("src/a.js"), "built\n");
  assert.ok(exists(taskFile("logs/reviewer.log", "completed/11-git-task-branches")));
  assert.ok(exists(taskFile(".completed", "completed/11-git-task-branches")));
  assert.equal(exists(taskFile("1-specification.md")), false, "the ready folder is gone");
  sh("rev-parse", "--verify", "task/git-task-branches"); // the branch is kept

  const list = git.taskCommits("completed/11-git-task-branches").map((c) => c.subject);
  assert.deepEqual(list, ["Write failing tests", "Implement", "Complete task", "Merge task/git-task-branches"]);
});

test("the commit list is empty before the branch exists, and lists only the task's commits", () => {
  assert.deepEqual(git.taskCommits(task), []);
  git.checkoutTaskBranch(task);
  assert.deepEqual(git.taskCommits(task), [], "an empty list before the first commit");
  git.commit("Write failing tests");
  write("src/a.js", "x\n");
  git.commit("Implement");
  assert.deepEqual(git.taskCommits(task).map((c) => c.subject), ["Write failing tests", "Implement"]);
});

test("a merge with conflicts stops with an error and leaves main mid-merge and the branch in place", () => {
  git.checkoutTaskBranch(task);
  write("src/a.js", "from the task\n");
  git.commit("Implement");
  sh("checkout", "-q", "main");
  write("src/a.js", "changed on main\n");
  sh("commit", "-q", "-am", "meanwhile");
  sh("checkout", "-q", "task/git-task-branches");

  const answer = git.completeAndMerge(task);
  assert.equal(answer.task, "completed/11-git-task-branches");
  assert.match(answer.error, /conflicts[\s\S]*src\/a.js/);
  assert.equal(git.currentBranch(), "main");
  assert.ok(exists(".git/SQUASH_MSG"), "main is left mid-merge");
  assert.match(read(".git/SQUASH_MSG"), /^Merge task\/git-task-branches\n[\s\S]*Task-Branch-Tip: /, "the commit message is ready for the user's commit");
  assert.match(read("src/a.js"), /<<<<<<<.*\n/);
});

// --- Reverting a task ----------------------------------------------------------------

test("reverting a task on its branch checks out main, deletes the branch and keeps only the spec", () => {
  write(taskFile("images/a.png"), "png");
  write(taskFile(".session"), "abc\n");
  sh("add", ".");
  sh("commit", "-q", "-m", "spec images");
  git.checkoutTaskBranch(task);
  write("src/a.js", "changed\n");
  write(taskFile("2-failing-tests.md"), "tests\n");
  git.commit("Write failing tests");
  write("src/new.js", "uncommitted\n");
  write(taskFile("logs/tester.log"), "log\n");
  write("build/out.js", "ignored\n");

  const { branch } = git.revertTask(task, ["1-specification.md", "images", ".session"]);
  assert.equal(branch, "task/git-task-branches");
  assert.equal(git.currentBranch(), "main");
  assert.equal(sh("branch", "--list", branch).trim(), "", "the branch is deleted");
  assert.equal(read("src/a.js"), "a\n");
  assert.equal(exists("src/new.js"), false);
  assert.equal(exists("build/out.js"), true, "ignored files are kept");
  assert.deepEqual(fs.readdirSync(file(`.product-loop/tasks/${task}`)).sort(), [".session", "1-specification.md", "images"]);
  assert.equal(read(taskFile("images/a.png")), "png");
  assert.equal(status(), "", "main is clean");
});

test("reverting a task that is not on its branch deletes the branch and leaves the checked out branch alone", () => {
  git.checkoutTaskBranch(task);
  write("src/a.js", "changed\n");
  git.commit("Implement");
  sh("checkout", "-q", "main");
  write(taskFile("logs/tester.log"), "log\n");
  const { branch } = git.revertTask(task, ["1-specification.md"]);
  assert.equal(branch, "task/git-task-branches");
  assert.equal(sh("branch", "--list", branch).trim(), "");
  assert.equal(git.currentBranch(), "main");
  assert.equal(read(taskFile("1-specification.md")), "# Spec\n");
  assert.equal(status(), "");
});

test("reverting keeps other tasks written while the task ran, also ones committed on its branch", () => {
  git.checkoutTaskBranch(task);
  write(".product-loop/tasks/drafts/12-next/1-specification.md", "# Next\n");
  git.commit("Write failing tests");
  write(".product-loop/tasks/drafts/13-later/1-specification.md", "# Later\n");
  git.revertTask(task, ["1-specification.md"]);
  assert.equal(git.currentBranch(), "main");
  assert.equal(read(".product-loop/tasks/drafts/12-next/1-specification.md"), "# Next\n");
  assert.equal(read(".product-loop/tasks/drafts/13-later/1-specification.md"), "# Later\n");
});

test("reverting a task that never got a branch only cleans its folder", () => {
  write(taskFile("logs/tester.log"), "log\n");
  const { branch } = git.revertTask(task, ["1-specification.md"]);
  assert.equal(branch, null);
  assert.equal(exists(taskFile("logs/tester.log")), false);
  assert.equal(read(taskFile("1-specification.md")), "# Spec\n");
});
