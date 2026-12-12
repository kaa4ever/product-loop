// Git in the task cycle: connects the git mini steps (shared/git.js) to the window.
const { ipcMain, BrowserWindow } = require("electron");
const project = require("../../shared/project");
const git = require("../../shared/git");

// Runs fn and answers { ...its result } or { error }.
const answer = (fn) => {
  try {
    return fn() || {};
  } catch (e) {
    return { error: e.message };
  }
};

function register() {
  // Git: Verifying clean branch. { } or { error } naming the problem.
  ipcMain.handle("git:verify", () => {
    const problem = git.checkClean();
    return problem ? { error: problem } : {};
  });
  // Git: Checking out task branch. { branch, base } or { error }.
  ipcMain.handle("git:checkout", (_event, task) => answer(() => git.checkoutTaskBranch(task)));
  // Resuming a halted task: checks out its branch if needed. { branch } when it has one, { } when it has
  // not started on one yet, or { error }.
  ipcMain.handle("git:resume", (_event, task) => answer(() => git.resumeTaskBranch(task)));
  // Git: Committing. { sha } (null: nothing to commit, skipped) or { error }.
  ipcMain.handle("git:commit", (_event, message) => answer(() => ({ sha: git.commit(String(message || "").trim() || "Commit") })));
  // The task's commits for the sidebar: { result: [{ sha, subject }] }.
  ipcMain.handle("git:commits", (_event, task) => answer(() => ({ result: project.taskExists(task) ? git.taskCommits(task) : [] })));

  // Every window refreshes its commit list after a commit.
  git.onCommit(() => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("git:changed");
  });
}

module.exports = { register, completeAndOpenPullRequest: git.completeAndOpenPullRequest };
