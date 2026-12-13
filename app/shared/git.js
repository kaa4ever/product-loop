// Git in the task cycle. Each ready task runs on its own branch, task/<short-name>, made from main.
// The runner commits after the steps that change code (agents never commit), and opens a pull request for
// the branch into main when the task is done (the user merges it). The commit on main the branch started from (the base)
// is kept in the task folder (baseFileName), so the reviewers can diff the task's whole change set.
// Rollbacks never touch the task folder: its logs, reports and pending rework are kept.
// Everything is synchronous, so it also works while the app quits. No Electron here.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { projectDir, dataDir, taskPath, taskExists, completeTask, readyOrderFile } = require("./project");

const mainBranch = "main";
const baseFileName = ".git-base";
const commitListeners = new Set();

function git(args, { cwd = projectDir(), input } = {}) {
  return execFileSync("git", args, { cwd, input, maxBuffer: 512 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] }).toString();
}

// The first line of git's error output, for messages.
const gitError = (e) => String(e?.stderr || e?.message || e).trim().split("\n")[0];

// The root of the git repository the project folder is in, or null. Git looks in the parent folders too.
const repoRoot = () => {
  try {
    return fs.realpathSync(git(["rev-parse", "--show-toplevel"]).trim());
  } catch {
    return null;
  }
};

// True when the project folder itself is a git repository. A repository further up (e.g. one in the home
// folder) does not count: its branch and changes have nothing to do with the project.
const isRepo = () => {
  const top = repoRoot();
  try {
    return Boolean(top) && top === fs.realpathSync(projectDir());
  } catch {
    return false;
  }
};

const root = () => git(["rev-parse", "--show-toplevel"]).trim();

// The task folder relative to the repository root, with a trailing slash ("sub/.product-loop/tasks/ready/1-x/").
function taskFolder(task) {
  return path.relative(root(), taskPath(task)).split(path.sep).join("/") + "/";
}

// "ready/11-git-task-branches" -> "task/git-task-branches"
function branchName(task) {
  const name = String(task).split("/").pop();
  return `task/${name.replace(/^\d+-/, "")}`;
}

const currentBranch = () => {
  try {
    return git(["symbolic-ref", "--quiet", "--short", "HEAD"]).trim();
  } catch {
    return ""; // detached HEAD, or no commit yet
  }
};

const head = () => git(["rev-parse", "HEAD"]).trim();

const branchExists = (name) => {
  try {
    git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    return true;
  } catch {
    return false;
  }
};

// Paths that differ from HEAD (changed, added, deleted, untracked; not ignored), relative to the repository root.
function dirtyPaths() {
  const parts = git(["status", "--porcelain=v1", "-z", "-uall"], { cwd: root() }).split("\0");
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    paths.push({ status: entry.slice(0, 2), path: entry.slice(3) });
    // A rename or copy is followed by the path it came from.
    if (/[RC]/.test(entry.slice(0, 2)) && parts[i + 1]) paths.push({ status: "D ", path: parts[++i] });
  }
  return paths;
}

// --- Git: Verifying clean branch --------------------------------------------------------
// Resolves with null when the project is a git repository on main without uncommitted changes, or with
// the reason it is not. The .product-loop folder is not ignored: main must really be clean.
function checkClean() {
  if (!isRepo()) {
    const outer = repoRoot();
    return outer
      ? `The project folder is not a git repository of its own: it is inside the git repository at ${outer}. Product Loop needs git in the project folder: run \`git init\` there and commit your work first.`
      : "The project is not a git repository. Product Loop needs git: run `git init` and commit your work first.";
  }
  const branch = currentBranch();
  if (branch !== mainBranch) return `The project is not on the ${mainBranch} branch${branch ? ` (it is on ${branch})` : ""}. Check out ${mainBranch} first.`;
  const dirty = dirtyPaths();
  if (dirty.length) return `The project has uncommitted changes. Commit or stash them first: ${dirty.slice(0, 5).map((d) => d.path).join(", ")}${dirty.length > 5 ? ` and ${dirty.length - 5} more` : ""}.`;
  return null;
}

// --- Git: Checking out task branch --------------------------------------------------------
// Creates task/<short-name> from main, checks it out and records the base commit in the task folder.
function checkoutTaskBranch(task) {
  const branch = branchName(task);
  if (branchExists(branch)) throw new Error(`The branch ${branch} already exists. Rename or delete it, then start the task again.`);
  const base = git(["rev-parse", mainBranch]).trim();
  try {
    git(["checkout", "-q", "-b", branch, mainBranch]);
  } catch (e) {
    throw new Error(`Could not check out ${branch}: ${gitError(e)}`);
  }
  fs.writeFileSync(path.join(taskPath(task), baseFileName), base + "\n");
  return { branch, base };
}

// The base commit recorded for a task, or null before its branch was made.
function readBase(task) {
  try {
    return fs.readFileSync(path.join(taskPath(task), baseFileName), "utf8").trim() || null;
  } catch {
    return null;
  }
}

// True when `branch` has the task's base file committed: the branch Product Loop made for this task
// (e.g. found while another branch, like main, is checked out).
function baseOnBranch(task, branch) {
  try {
    git(["cat-file", "-e", `${branch}:${taskFolder(task)}${baseFileName}`], { cwd: root() });
    return true;
  } catch {
    return false;
  }
}

// Resuming a halted task: checks out its branch if another one is checked out. Uncommitted changes stay.
// Resolves with { branch } when the task has a branch, or null when it has not started on one yet.
function resumeTaskBranch(task) {
  const branch = branchName(task);
  if (!readBase(task) && !(branchExists(branch) && baseOnBranch(task, branch))) return null;
  if (currentBranch() === branch) return { branch };
  if (!branchExists(branch)) throw new Error(`The task's branch ${branch} no longer exists.`);
  try {
    git(["checkout", "-q", branch]);
  } catch (e) {
    throw new Error(`Could not check out ${branch}: ${gitError(e)}`);
  }
  return { branch };
}

// --- Committing --------------------------------------------------------------------------
// Logs written while agents run: committed with whichever commit comes next, but never a reason for a commit.
const isRuntimeFile = (p) => /(^|\/)\.product-loop\/tasks\/[^/]+\/[^/]+\/(logs\/|\.session$)/.test(p);

// Commits every change (git add -A) with `message` (and an optional body). Skips the commit when nothing
// changed but logs. Resolves with the new commit's hash, or null when it was skipped.
function commit(message, body = "") {
  if (!dirtyPaths().some((d) => !isRuntimeFile(d.path))) return null;
  git(["add", "-A"], { cwd: root() });
  const args = ["commit", "-q", "--no-verify", "-m", message];
  if (body) args.push("-m", body);
  try {
    git(args, { cwd: root() });
  } catch (e) {
    throw new Error(`Could not commit "${message}": ${gitError(e)}`);
  }
  const sha = head();
  for (const fn of commitListeners) fn(sha);
  return sha;
}

// Calls fn(sha) after each commit the runner makes (e.g. to refresh the commit list in the window).
const onCommit = (fn) => commitListeners.add(fn);

// --- Rolling back ------------------------------------------------------------------------
// Reads every file in a folder (relative paths -> content), to put it back after a reset.
function readFolder(dir) {
  const files = new Map();
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile()) files.set(path.relative(dir, abs), fs.readFileSync(abs));
    }
  };
  walk(dir);
  return files;
}

// Makes a folder hold exactly `files` again (as read by readFolder).
function writeFolder(dir, files) {
  for (const rel of readFolder(dir).keys()) if (!files.has(rel)) fs.rmSync(path.join(dir, rel), { force: true });
  for (const [rel, content] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
}

// Files outside the task folder that differ from `commit` (or HEAD), relative to the project folder.
function changedOutside(task, commit = "HEAD") {
  const keep = taskFolder(task);
  const prefix = git(["rev-parse", "--show-prefix"]).trim();
  const diff = git(["diff", "--name-only", "-z", commit], { cwd: root() }).split("\0").filter(Boolean);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], { cwd: root() }).split("\0").filter(Boolean);
  return [...new Set([...diff, ...untracked])]
    .filter((p) => !p.startsWith(keep) && p.startsWith(prefix))
    .map((p) => p.slice(prefix.length))
    .sort();
}

// Files the user changes in the app while a task runs (the Ready order): the rollbacks keep them as they are.
const userFiles = () => [readyOrderFile()];

// True when `p` (relative to `base`, with forward slashes) is one of the user's files.
// Real paths are compared, as git gives paths relative to the real repository root.
function isUserFile(p, base) {
  const realProject = fs.realpathSync(projectDir());
  const realBase = fs.realpathSync(base);
  return userFiles().some((file) => {
    const realFile = path.join(realProject, path.relative(projectDir(), file));
    return path.relative(realBase, realFile).split(path.sep).join("/") === p;
  });
}

// The user's files as they are now (absolute path -> content, or null when missing), to put them back after a reset.
function readUserFiles() {
  return new Map(userFiles().map((file) => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
}

function writeUserFiles(files) {
  for (const [file, content] of files) {
    if (content === null) {
      fs.rmSync(file, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

// Stopping Implement: the branch goes back to the commit it was on when the step started, with the
// step's commits and uncommitted changes undone. The task folder and the user's files keep their current
// content. Ignored files are never deleted. Returns the files (outside the task folder) it put back.
function resetTo(task, commit) {
  const files = changedOutside(task, commit).filter((p) => !isUserFile(p, projectDir()));
  const dir = taskPath(task);
  const kept = readFolder(dir);
  const keptUserFiles = readUserFiles();
  const keep = taskFolder(task);
  git(["reset", "-q", "--hard", commit], { cwd: root() });
  git(["clean", "-q", "-f", "-d", "--", ".", `:(exclude)${keep}`], { cwd: root() });
  writeFolder(dir, kept);
  writeUserFiles(keptUserFiles);
  return files;
}

// The reviewers' cleanup: puts every file outside the task folder, but the user's files, back to HEAD. Changed files are restored,
// files added since are deleted, and the index is reset for them. Ignored files are never deleted.
// Returns the files it put back (relative to the project folder); throws, listing the files, when some
// could not be put back.
function restoreToHead(task) {
  const keep = taskFolder(task);
  const top = root();
  const prefix = git(["rev-parse", "--show-prefix"]).trim();
  const outside = () => [...new Set(dirtyPaths().map((d) => d.path).filter((p) => !p.startsWith(keep) && !isUserFile(p, top)))];
  const inHead = (p) => {
    try {
      git(["cat-file", "-e", `HEAD:${p}`], { cwd: top });
      return true;
    } catch {
      return false;
    }
  };
  const failed = new Set();
  const restored = new Set();
  // First the files in HEAD (also .gitignore files, so what is ignored is as committed), then the files added since.
  for (const p of outside().filter(inHead)) {
    try {
      git(["checkout", "-q", "HEAD", "--", p], { cwd: top });
      restored.add(p);
    } catch {
      failed.add(p);
    }
  }
  for (const p of outside().filter((p) => !inHead(p))) {
    try {
      git(["rm", "-q", "--cached", "--ignore-unmatch", "--", p], { cwd: top });
      fs.rmSync(path.join(top, p), { recursive: true, force: true });
      removeEmptyFolders(path.dirname(path.join(top, p)), top);
      if (fs.existsSync(path.join(top, p))) throw new Error("still there");
      restored.add(p);
    } catch {
      failed.add(p);
    }
  }
  const notRestored = [...new Set([...failed, ...outside()])];
  if (notRestored.length) throw new Error(`These files could not be put back: ${notRestored.join(", ")}`);
  return [...restored].filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
}

// Removes dir and its parents while they are empty, up to (not including) top.
function removeEmptyFolders(dir, top) {
  while (dir.startsWith(top + path.sep)) {
    try {
      if (fs.readdirSync(dir).length) return;
      fs.rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

// The source files changed for the task since its base commit (committed or not), relative to the project
// folder, outside the .product-loop folder.
function changedSinceBase(task) {
  const base = readBase(task);
  if (!base) return [];
  return changedOutside(task, base).filter((f) => !f.startsWith(".product-loop/"));
}

// The source files the task branch changed since its base commit (committed only, whatever is checked out),
// relative to the project folder, outside the .product-loop folder. Used once the pull request is open, with main checked out.
function changedOnBranch(task) {
  const base = readBase(task);
  if (!base) return [];
  const prefix = git(["rev-parse", "--show-prefix"]).trim();
  return git(["diff", "--name-only", "-z", `${base}..${branchName(task)}`], { cwd: root() })
    .split("\0")
    .filter((p) => p && p.startsWith(prefix))
    .map((p) => p.slice(prefix.length))
    .filter((f) => !f.startsWith(".product-loop/"))
    .sort();
}

// --- Git: Opening pull request ----------------------------------------------------------
// The task's code reaches main through a pull request on GitHub, which the user reviews and merges: the app
// never merges into main. While the pull request is open, main already holds the task folder in completed/
// (the same files as on the branch), so the task list and the Ready queue see the task as done, and merging
// the pull request later changes those files the same way on both sides (no conflicts).

// The trailer of the squash commit on main of a task merged by an earlier version of the app, naming the tip
// of the task branch it was made from, so the commit list can find it (a squash commit has no link to the branch).
const tipTrailer = "Task-Branch-Tip";

// The file in a completed task's folder with the URL of its pull request.
const pullRequestFileName = ".pull-request";

// The URL of the pull request opened for a completed task, or null.
function readPullRequest(task) {
  try {
    return fs.readFileSync(path.join(taskPath(task), pullRequestFileName), "utf8").trim() || null;
  } catch {
    return null;
  }
}

// Runs the GitHub CLI in the project folder.
function gh(args) {
  try {
    return execFileSync("gh", args, { cwd: projectDir(), maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] }).toString();
  } catch (e) {
    if (e.code === "ENOENT") throw new Error("The GitHub CLI (gh) is needed to open the pull request: install it and run `gh auth login`.");
    throw new Error(`gh ${args[0]} ${args[1]} failed: ${gitError(e)}`);
  }
}

// The pull request's title: the first heading of the task's spec, or the branch name.
function pullRequestTitle(task) {
  try {
    const heading = fs.readFileSync(path.join(taskPath(task), "1-specification.md"), "utf8").match(/^#\s+(.+)$/m);
    if (heading) return heading[1].trim();
  } catch {}
  return branchName(task);
}

// Pushes the task branch to origin and opens a pull request into main, or finds the one already open for it
// (when the step runs again). Returns its URL.
function openPullRequest(task) {
  const branch = branchName(task);
  try {
    git(["push", "-q", "-u", "origin", `${branch}:${branch}`]);
  } catch (e) {
    throw new Error(`Could not push ${branch} to origin: ${gitError(e)}`);
  }
  const open = gh(["pr", "list", "--head", branch, "--base", mainBranch, "--state", "open", "--json", "url", "--jq", ".[0].url"]).trim();
  if (open) return open;
  const base = readBase(task);
  const subjects = base ? git(["log", "--reverse", "--format=- %s", `${base}..${branch}`]).trim() : "";
  const body = [`The Product Loop task \`${path.basename(taskPath(task))}\`.`, subjects && `Commits:\n\n${subjects}`].filter(Boolean).join("\n\n") + "\n";
  const out = gh(["pr", "create", "--base", mainBranch, "--head", branch, "--title", pullRequestTitle(task), "--body", body]);
  const url = out.trim().split("\n").reverse().find((line) => /^https?:\/\//.test(line.trim()));
  if (!url) throw new Error(`gh pr create gave no pull request URL: ${out.trim().split("\n")[0]}`);
  return url.trim();
}

// With the task branch checked out: checks out main and gives it the completed task folder as it is on the
// branch, with the ready folder removed.
function moveTaskFolderToMain(task) {
  const branch = branchName(task);
  const name = path.basename(taskPath(task));
  try {
    git(["checkout", "-q", mainBranch]);
  } catch (e) {
    throw new Error(`Could not check out ${mainBranch}: ${gitError(e)}`);
  }
  const top = root();
  git(["rm", "-r", "-q", "--ignore-unmatch", "--", taskFolder(`ready/${name}`)], { cwd: top });
  removeEmptyFolders(taskPath(`ready/${name}`), path.dirname(taskPath(`ready/${name}`)));
  // When the project ignores the .product-loop folder, the branch has no task folder: the folder (ignored)
  // stayed as it was when main was checked out, and there is nothing to take from the branch.
  const folder = taskFolder(task);
  try {
    git(["cat-file", "-e", `${branch}:${folder}`], { cwd: top });
  } catch {
    return;
  }
  git(["checkout", "-q", branch, "--", folder], { cwd: top });
}

// The ready task ("ready/name") whose steps all passed: moves its folder to completed/ and commits that on the
// task branch ("Complete task"), with every log and runtime file still uncommitted. Then pushes the branch,
// opens a pull request into main, checks out main and commits the completed task folder there, with the pull
// request's URL in it ("Complete task/<short-name>"). main is then checked out and clean, and the branch is kept.
// It can run again after a failure: what was done already is skipped, and an open pull request is reused.
// Returns { task: "completed/name", pullRequest: url }, or { error } (with task when the folder was already moved).
function completeAndOpenPullRequest(task) {
  const name = String(task).split("/").pop();
  const ready = `ready/${name}`;
  const completed = `completed/${name}`;
  const branch = branchName(task);
  let target;
  try {
    // A retry after main was checked out (with the task folder moved there) goes on from main.
    if (currentBranch() !== branch && !taskExists(completed)) resumeTaskBranch(ready);
    target = taskExists(ready) ? completeTask(ready) : completed;
    if (!taskExists(target)) throw new Error(`No ready task named ${ready}`);
  } catch (e) {
    return { error: e.message };
  }
  try {
    const onBranch = currentBranch() === branch;
    if (onBranch) commit("Complete task");
    const url = openPullRequest(target);
    if (onBranch) moveTaskFolderToMain(target);
    fs.writeFileSync(path.join(taskPath(target), pullRequestFileName), url + "\n");
    commit(`Complete ${branch}`, `Pull request: ${url}`);
    return { task: target, pullRequest: url };
  } catch (e) {
    return { task: target, error: e.message };
  }
}

// --- Reverting a task -----------------------------------------------------------------------
// Puts a ready task back to before it was started: its branch is deleted (after main is checked out, when
// the branch is checked out: the branch's commits and uncommitted changes are thrown away), and its task
// folder keeps only the files in `keep` (relative names, e.g. the spec, its images and the writer's
// .session). Returns { branch } (the deleted branch, or null when there was none).
// The rest of the .product-loop folder (other tasks, e.g. drafts written while the task ran and committed on
// its branch, and the project configuration) is left exactly as it was before the revert.
function revertTask(task, keep) {
  const dir = taskPath(task);
  const kept = new Map([...readFolder(dir)].filter(([rel]) => keep.some((k) => rel === k || rel.startsWith(k + path.sep))));
  const data = dataDir();
  const own = path.relative(data, dir) + path.sep;
  const others = () => new Map([...readFolder(data)].filter(([rel]) => !rel.startsWith(own)));
  const before = others();
  const branch = branchName(task);
  let deleted = null;
  if (isRepo()) {
    if (currentBranch() === branch) {
      // Everything else changed since the branch left main belongs to the task: throw it away, ignored files
      // and the .product-loop folder excepted.
      try {
        git(["reset", "-q", "--hard"], { cwd: root() });
        git(["clean", "-q", "-f", "-d", "--", ".", `:(exclude)${path.relative(root(), data).split(path.sep).join("/")}`], { cwd: root() });
        git(["checkout", "-q", mainBranch]);
      } catch (e) {
        throw new Error(`Could not check out ${mainBranch}: ${gitError(e)}`);
      }
    }
    if (branchExists(branch)) {
      try {
        git(["branch", "-q", "-D", branch]);
      } catch (e) {
        throw new Error(`Could not delete the branch ${branch}: ${gitError(e)}`);
      }
      deleted = branch;
    }
    // The rest of the .product-loop folder as it was.
    for (const rel of others().keys()) {
      if (before.has(rel)) continue;
      fs.rmSync(path.join(data, rel), { force: true });
      removeEmptyFolders(path.dirname(path.join(data, rel)), data);
    }
    for (const [rel, content] of before) {
      const abs = path.join(data, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFolder(dir, kept);
  return { branch: deleted };
}

// --- The task's commits -------------------------------------------------------------------
// The task's commits, oldest first: the commits on its branch since it left main, then the commit on main
// of a task merged by an earlier version of the app (its squash commit, or its merge commit). [{ sha, subject }]. [] before the branch exists (or outside a git repository).
function taskCommits(task) {
  const base = readBase(task);
  const branch = branchName(task);
  if (!base || !isRepo() || !branchExists(branch)) return [];
  const parse = (out) => out.split("\0").filter((l) => l.trim()).map((l) => {
    const [sha, subject] = l.replace(/^\n/, "").split("\x01");
    return { sha, subject };
  });
  const commits = parse(git(["log", "--reverse", "-z", "--format=%H%x01%s", `${base}..${branch}`]));
  const tip = git(["rev-parse", branch]).trim();
  try {
    for (const line of git(["log", "-z", "--first-parent", "-n", "200", `--format=%H %P%x01%s%x01%(trailers:key=${tipTrailer},valueonly)`, mainBranch]).split("\0")) {
      const [ids, subject, trailer] = line.replace(/^\n/, "").split("\x01");
      const [sha, ...parents] = (ids || "").trim().split(" ");
      if ((trailer || "").trim() === tip || parents.slice(1).includes(tip)) {
        commits.push({ sha, subject });
        break;
      }
    }
  } catch {
    // No main branch: no commit on main.
  }
  return commits;
}

// What changed in the project since a commit, committed or not, outside the task folders: `git diff --stat`
// (one line per file and a total), then each new file git does not track yet. "" when nothing changed or
// git fails. For the loop trace (shared/trace.js).
function diffStat(from) {
  try {
    const paths = ["--", ".", ":(exclude).product-loop"];
    const stat = git(["diff", "--stat=100", from, ...paths]).trim();
    const added = git(["ls-files", "--others", "--exclude-standard", ...paths]).trim().split("\n").filter(Boolean);
    return [stat, ...added.map((f) => ` ${f} (new, not committed yet)`)].filter(Boolean).join("\n");
  } catch {
    return "";
  }
}

module.exports = {
  diffStat,
  mainBranch, baseFileName, branchName, currentBranch, head, isRepo,
  checkClean, checkoutTaskBranch, readBase, resumeTaskBranch,
  commit, onCommit, isRuntimeFile,
  resetTo, restoreToHead, changedOutside, changedSinceBase, changedOnBranch,
  completeAndOpenPullRequest, readPullRequest, pullRequestFileName, taskCommits, revertTask,
};
