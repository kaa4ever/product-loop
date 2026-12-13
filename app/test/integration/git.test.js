// Integration tests for git in the task cycle (shared/git.js), in a temporary git repository:
// the clean check, the product-loop branch and the task branch, the runner's commits, the rollbacks that keep
// the task folder, the commit list for the sidebar, and the pull request for product-loop into main (against a fake `gh`).
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeGh } = require("./fake-gh");

const gh = installFakeGh();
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
  fs.rmSync(dir + "-origin.git", { recursive: true, force: true });
  gh.reset();
});

after(() => gh.cleanup());

// --- Git: Verifying clean branch ----------------------------------------------------

test("the clean check passes on a clean main or product-loop and names each problem otherwise", () => {
  assert.equal(git.checkClean(), null);
  sh("checkout", "-q", "-b", "product-loop");
  assert.equal(git.checkClean(), null);
  sh("checkout", "-q", "main");

  write(taskFile("logs/tester.log"), "x\n");
  assert.match(git.checkClean(), /uncommitted changes[\s\S]*logs\/tester.log/, "the .product-loop folder is not ignored");
  fs.rmSync(file(taskFile("logs")), { recursive: true });

  sh("checkout", "-q", "-b", "other");
  assert.match(git.checkClean(), /not on the main or product-loop branch \(it is on other\)/);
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

// A bare repository as the project's origin, so branches can be pushed and pulled.
const originDir = () => path.join(dir, "..", path.basename(dir) + "-origin.git");
function addOrigin() {
  const origin = originDir();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  sh("remote", "add", "origin", origin);
  sh("push", "-q", "origin", "main");
  return origin;
}
const onOrigin = (branch) => execFileSync("git", ["--git-dir", originDir(), "rev-parse", branch]).toString().trim();

// Another clone of origin, to push commits the project does not have yet.
function pushFromElsewhere(branch, name, text) {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-git-other-")));
  const o = (...args) => execFileSync("git", args, { cwd: other, stdio: "pipe" }).toString();
  o("clone", "-q", originDir(), ".");
  o("config", "user.email", "other@example.com");
  o("config", "user.name", "Other");
  o("checkout", "-q", branch);
  fs.mkdirSync(path.dirname(path.join(other, name)), { recursive: true });
  fs.writeFileSync(path.join(other, name), text);
  o("add", "-A");
  o("commit", "-q", "-m", `${name} elsewhere`);
  o("push", "-q", "origin", branch);
  fs.rmSync(other, { recursive: true, force: true });
}

// --- Git: Checking out task branch ----------------------------------------------------

test("the task branch is named after the task's short name, made from a new product-loop branch, and its base commit is recorded in the task folder", () => {
  assert.equal(git.branchName(task), "task/git-task-branches");
  const main = sh("rev-parse", "main").trim();
  write(taskFile("logs/tester.log"), "run\n"); // the Run test suite log, still uncommitted
  assert.deepEqual(git.checkoutTaskBranch(task), { branch: "task/git-task-branches", base: main });
  assert.equal(sh("rev-parse", "product-loop").trim(), main, "product-loop is made from main");
  assert.equal(git.currentBranch(), "task/git-task-branches");
  assert.equal(git.readBase(task), main);
  assert.equal(read(taskFile("logs/tester.log")), "run\n", "uncommitted logs come along");
});

test("an existing product-loop is brought up to date with main, and the task branch is made from it", () => {
  sh("checkout", "-q", "-b", "product-loop");
  write("src/earlier.js", "earlier task\n");
  sh("add", "-A");
  sh("commit", "-q", "-m", "Complete task/earlier");
  sh("checkout", "-q", "main");
  write("src/main.js", "on main\n");
  sh("add", "-A");
  sh("commit", "-q", "-m", "main moved on");

  const { base } = git.checkoutTaskBranch(task);
  assert.equal(base, sh("rev-parse", "product-loop").trim());
  assert.equal(sh("merge-base", "--is-ancestor", "main", "product-loop"), "", "product-loop has main's commits");
  assert.equal(read("src/earlier.js"), "earlier task\n", "and keeps the earlier task");
  assert.equal(read("src/main.js"), "on main\n");
  assert.equal(git.currentBranch(), "task/git-task-branches");
});

test("with origin, main is pulled before product-loop is made from it", () => {
  addOrigin();
  pushFromElsewhere("main", "src/pulled.js", "pulled\n");
  git.checkoutTaskBranch(task);
  assert.equal(sh("rev-parse", "main").trim(), onOrigin("main"), "main is pulled");
  assert.equal(sh("rev-parse", "product-loop").trim(), onOrigin("main"));
  assert.equal(read("src/pulled.js"), "pulled\n");
});

test("with origin, product-loop takes the commits pushed to origin/product-loop and the latest main", () => {
  addOrigin();
  sh("push", "-q", "origin", "main:product-loop");
  pushFromElsewhere("product-loop", "src/pushed.js", "pushed\n");
  pushFromElsewhere("main", "src/pulled.js", "pulled\n");

  git.checkoutTaskBranch(task); // no local product-loop yet: it tracks origin's
  assert.equal(read("src/pushed.js"), "pushed\n");
  assert.equal(read("src/pulled.js"), "pulled\n");

  // A later task, once origin's product-loop moved on again.
  sh("checkout", "-q", "product-loop");
  sh("branch", "-q", "-D", "task/git-task-branches");
  pushFromElsewhere("product-loop", "src/pushed-later.js", "later\n");
  git.checkoutTaskBranch(task);
  assert.equal(read("src/pushed-later.js"), "later\n");
});

test("when main cannot be merged into product-loop, the checkout stops and product-loop is left as it was", () => {
  sh("checkout", "-q", "-b", "product-loop");
  write("src/a.js", "product-loop\n");
  sh("commit", "-q", "-am", "on product-loop");
  const before = git.head();
  sh("checkout", "-q", "main");
  write("src/a.js", "main\n");
  sh("commit", "-q", "-am", "on main");

  assert.throws(() => git.checkoutTaskBranch(task), /Could not bring product-loop up to date with main/);
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(git.head(), before);
  assert.equal(status(), "");
  assert.equal(sh("branch", "--list", "task/git-task-branches").trim(), "");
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
  sh("checkout", "-q", "product-loop");
  assert.equal(git.readBase(task), null, "product-loop has no base file");
  assert.deepEqual(git.resumeTaskBranch(task), { branch: "task/git-task-branches" }, "the task's branch is found from product-loop too");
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

// --- Opening the pull request and the commit list ----------------------------------------

const ghCalls = (command) => gh.calls().filter((args) => args[0] === "pr" && args[1] === command);
const completed = "completed/11-git-task-branches";

// Runs the task up to the last git step: a test and the code on its branch, a log and a report uncommitted.
function buildTask() {
  write(taskFile("1-specification.md"), "# Git task branches\n\nBranches.\n");
  sh("commit", "-q", "-am", "spec");
  git.checkoutTaskBranch(task);
  write("test/a.test.js", "t\n");
  git.commit("Write failing tests");
  write("src/a.js", "built\n");
  git.commit("Implement");
  write(taskFile("logs/reviewer.log"), "review\n");
  write(taskFile("5-review.md"), "# Review\n");
}

test("completing a task squashes its branch into product-loop, pushes product-loop and opens a pull request for it into main", () => {
  addOrigin();
  buildTask();
  const before = sh("rev-parse", "product-loop").trim();

  const answer = git.completeAndOpenPullRequest(task);
  assert.deepEqual(answer, { task: completed, pullRequest: "https://github.com/acme/app/pull/1" });

  // The task branch: "Complete task" with the moved folder, kept.
  assert.equal(sh("log", "-1", "--format=%s", "task/git-task-branches").trim(), "Complete task");
  const tip = sh("rev-parse", "task/git-task-branches").trim();

  // product-loop: checked out and clean, one squash commit for the task and one with the pull request, pushed.
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(status(), "", "product-loop is clean, so the next task passes the clean check");
  assert.equal(git.checkClean(), null);
  assert.deepEqual(subjects(`${before}..product-loop`), ["Complete task/git-task-branches", "Pull request for task/git-task-branches"]);
  const squash = sh("log", "-1", "--format=%B", "product-loop~1");
  assert.match(squash, /Git task branches/, "the squash commit names the task");
  assert.match(squash, /- Write failing tests\n- Implement\n- Complete task/, "and lists its commits");
  assert.match(squash, new RegExp(`Task-Branch-Tip: ${tip}`));
  assert.equal(onOrigin("product-loop"), sh("rev-parse", "product-loop").trim(), "product-loop is pushed");
  assert.equal(read("src/a.js"), "built\n");
  assert.equal(read("test/a.test.js"), "t\n");
  assert.equal(exists(taskFile("1-specification.md")), false, "the ready folder is gone");
  assert.ok(exists(taskFile("logs/reviewer.log", completed)));
  assert.ok(exists(taskFile(".completed", completed)));
  assert.equal(git.readPullRequest(completed), "https://github.com/acme/app/pull/1");
  assert.equal(sh("rev-parse", "main").trim(), before, "main is not touched");

  const [create] = ghCalls("create");
  const flag = (name) => create[create.indexOf(name) + 1];
  assert.equal(flag("--base"), "main");
  assert.equal(flag("--head"), "product-loop");
  assert.match(flag("--body"), /- Git task branches \(`task\/git-task-branches`\)/, "the body lists the tasks");

  assert.deepEqual(git.taskCommits(completed).map((c) => c.subject), ["Write failing tests", "Implement", "Complete task", "Complete task/git-task-branches"]);
});

test("a second task is added to product-loop, which is pushed again, and the pull request already open is reused", () => {
  addOrigin();
  buildTask();
  git.completeAndOpenPullRequest(task);

  const next = "ready/12-second-task";
  write(taskFile("1-specification.md", next), "# Second task\n");
  sh("add", "-A");
  sh("commit", "-q", "-m", "second spec");
  git.checkoutTaskBranch(next);
  write("src/b.js", "b\n");
  git.commit("Implement");

  assert.deepEqual(git.completeAndOpenPullRequest(next), { task: "completed/12-second-task", pullRequest: "https://github.com/acme/app/pull/1" });
  assert.equal(ghCalls("create").length, 1, "no second pull request");
  assert.equal(onOrigin("product-loop"), sh("rev-parse", "product-loop").trim(), "the branch on origin is updated");
  assert.equal(read("src/a.js"), "built\n", "product-loop has both tasks");
  assert.equal(read("src/b.js"), "b\n");
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(status(), "");
});

test("when the pull request cannot be opened, the step fails on product-loop, and running it again reuses what was done", () => {
  addOrigin();
  buildTask();
  gh.fail("HTTP 401: Bad credentials");

  const failed = git.completeAndOpenPullRequest(task);
  assert.equal(failed.task, completed);
  assert.match(failed.error, /gh pr list failed: HTTP 401: Bad credentials/);
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(sh("log", "-1", "--format=%s").trim(), "Complete task/git-task-branches");

  gh.reset();
  const again = git.completeAndOpenPullRequest(task);
  assert.deepEqual(again, { task: completed, pullRequest: "https://github.com/acme/app/pull/1" });
  assert.deepEqual(subjects("main..product-loop"), ["Complete task/git-task-branches", "Pull request for task/git-task-branches"], "the task is squashed once");
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(status(), "");
});

test("a pull request already open for product-loop is reused", () => {
  addOrigin();
  buildTask();
  fs.writeFileSync(path.join(gh.dir, "prs.json"), JSON.stringify({ "product-loop": "https://github.com/acme/app/pull/7" }));

  assert.deepEqual(git.completeAndOpenPullRequest(task), { task: completed, pullRequest: "https://github.com/acme/app/pull/7" });
  assert.equal(ghCalls("create").length, 0, "no second pull request");
});

test("when the task branch cannot be merged into product-loop, the step fails, and product-loop and the task branch are left as they were", () => {
  addOrigin();
  buildTask();
  sh("checkout", "-q", "product-loop");
  write("src/a.js", "another task\n");
  sh("commit", "-q", "-am", "Complete task/another");
  const before = git.head();
  sh("checkout", "-q", "task/git-task-branches");

  const failed = git.completeAndOpenPullRequest(task);
  assert.match(failed.error, /Could not merge task\/git-task-branches into product-loop/);
  assert.equal(git.currentBranch(), "task/git-task-branches");
  assert.equal(sh("rev-parse", "product-loop").trim(), before);
  assert.equal(status(), "");
  assert.equal(gh.calls().length, 0);
});

test("in a project that ignores the .product-loop folder, the pull request is opened and the completed task folder stays", () => {
  write(".gitignore", "build/\n.product-loop\n");
  sh("rm", "-r", "-q", "--cached", ".product-loop");
  sh("commit", "-q", "-am", "ignore .product-loop");
  addOrigin();
  git.checkoutTaskBranch(task);
  write("src/a.js", "built\n");
  git.commit("Implement");
  write(taskFile("5-review.md"), "# Review\n");
  write(taskFile("logs/reviewer.log"), "review\n");

  const answer = git.completeAndOpenPullRequest(task);
  assert.deepEqual(answer, { task: completed, pullRequest: "https://github.com/acme/app/pull/1" });
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(status(), "");
  assert.equal(read("src/a.js"), "built\n");
  assert.equal(exists(taskFile("1-specification.md")), false, "the ready folder is gone");
  assert.ok(exists(taskFile("logs/reviewer.log", completed)));
  assert.equal(git.readPullRequest(completed), "https://github.com/acme/app/pull/1");
});

test("without a remote named origin, the step fails before a pull request is opened, and can run again once there is one", () => {
  buildTask();
  const answer = git.completeAndOpenPullRequest(task);
  assert.equal(answer.task, completed);
  assert.match(answer.error, /Could not push product-loop to origin/);
  assert.equal(gh.calls().length, 0);
  assert.equal(git.currentBranch(), "product-loop");

  addOrigin();
  assert.deepEqual(git.completeAndOpenPullRequest(task), { task: completed, pullRequest: "https://github.com/acme/app/pull/1" });
  assert.deepEqual(subjects("main..product-loop"), ["Complete task/git-task-branches", "Pull request for task/git-task-branches"]);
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

// --- Reverting a task ----------------------------------------------------------------

test("reverting a task on its branch checks out product-loop, deletes the branch and keeps only the spec", () => {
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
  assert.equal(git.currentBranch(), "product-loop");
  assert.equal(sh("branch", "--list", branch).trim(), "", "the branch is deleted");
  assert.equal(read("src/a.js"), "a\n");
  assert.equal(exists("src/new.js"), false);
  assert.equal(exists("build/out.js"), true, "ignored files are kept");
  assert.deepEqual(fs.readdirSync(file(`.product-loop/tasks/${task}`)).sort(), [".session", "1-specification.md", "images"]);
  assert.equal(read(taskFile("images/a.png")), "png");
  assert.equal(status(), "", "product-loop is clean");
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
  assert.equal(git.currentBranch(), "product-loop");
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
