// product-loop: the task app for Claude Code. Opened by the `product-loop` command.
// Usage: electron . --project /absolute/path/to/project [--dev]
// Without --project, a folder picker asks for the project.
//
// This file starts the app and wires up the modules. Each step of the product loop
// is a module in modules/<name>/: main.js (main process), renderer.js (window state and
// actions) and components/ (window components, one per file).
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const project = require("./shared/project");
const git = require("./shared/git");
const { specFileName } = require("./shared/spec");
const { linkFileName: followUpLinkFileName } = require("./shared/follow-up");
const { specificationCostsFile } = require("./shared/costs");
const { chatFileName } = require("./modules/writing/chat-history");
const { agent } = require("./shared/agents");
const writing = require("./modules/writing/main");
const testing = require("./modules/testing/main");
const testWriting = require("./modules/test-writing/main");
const implementation = require("./modules/implementation/main");
const review = require("./modules/review/main");
const uat = require("./modules/uat/main");
const handover = require("./modules/handover/main");
const setup = require("./modules/setup/main");
const gitSteps = require("./modules/git/main");
const services = require("./modules/services/main");
const costs = require("./modules/costs/main");

function argValue(name) {
  const args = process.argv.slice(1);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}`) return args[i + 1] || "";
    if (args[i].startsWith(`--${name}=`)) return args[i].slice(name.length + 3);
  }
  return "";
}

ipcMain.handle("project", () => ({ path: project.projectDir(), name: path.basename(project.projectDir()) }));
ipcMain.handle("list-tasks", () => project.listTasks());
// Saves the order of the ready tasks (their folder names, top to bottom), set by dragging them in the sidebar.
// Resolves with { result } or { error }.
ipcMain.handle("save-ready-order", (_event, names) => {
  try {
    return { result: project.saveReadyOrder(names) };
  } catch (e) {
    return { error: e.message };
  }
});

// Git: Opening pull request. Moves a ready task ("ready/name") whose steps all passed to the completed folder,
// without asking, commits that on the task branch, pushes it and opens a pull request into main, then commits
// the completed task folder on main (modules/git/main.js). Resolves with { task: "completed/name", pullRequest }
// or { error } (with task when the folder was moved).
ipcMain.handle("complete-task", (_event, task) => gitSteps.completeAndOpenPullRequest(task));

// Deletes a draft or ready task ("status/name") and its folder, after a warning dialog.
// Resolves with { deleted: true }, { cancelled: true } or { error }.
ipcMain.handle("delete-task", async (event, task) => {
  const value = String(task || "");
  const [status, name] = value.split("/");
  if (!["drafts", "ready"].includes(status) || !name || !project.taskExists(value)) return { error: `No task named ${value}` };
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: "warning",
    buttons: ["Delete", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: `Delete "${name.replace(/^\d+-/, "").replace(/-/g, " ")}"?`,
    detail: "The task folder, its spec and its images are permanently deleted. This cannot be undone.",
  });
  if (response !== 0) return { cancelled: true };
  try {
    fs.rmSync(project.taskPath(value), { recursive: true, force: true });
    return { deleted: true };
  } catch (e) {
    return { error: e.message };
  }
});

// Reverts a ready task ("ready/name") to before it was started, after a warning dialog: its task branch is
// deleted (main is checked out first when the branch is), and its task folder keeps only the files in
// filesKeptOnReset. Resolves with { reverted: true, branch }, { cancelled: true } or { error }.
ipcMain.handle("revert-task", async (event, task) => {
  const value = String(task || "");
  const [status, name] = value.split("/");
  if (status !== "ready" || !name || !project.taskExists(value)) return { error: `No ready task named ${value}` };
  if (!(await confirmReset(event, value, "Revert", `Revert "${taskTitle(name)}"?`))) return { cancelled: true };
  try {
    const { branch } = resetTask(value);
    return { reverted: true, branch };
  } catch (e) {
    return { error: e.message };
  }
});

// Puts a ready task ("ready/name") back in drafts, so its spec can be edited and reviewed again. A task with
// progress (reset: true) is first reverted like revert-task, after a warning dialog.
// Resolves with { task: "drafts/name" }, { cancelled: true } or { error }.
ipcMain.handle("edit-task", async (event, task, reset) => {
  const value = String(task || "");
  const [status, name] = value.split("/");
  if (status !== "ready" || !name || !project.taskExists(value)) return { error: `No ready task named ${value}` };
  if (reset && !(await confirmReset(event, value, "Edit", `Edit "${taskTitle(name)}"?`))) return { cancelled: true };
  try {
    if (reset) resetTask(value);
    return { task: project.moveToDrafts(value) };
  } catch (e) {
    return { error: e.message };
  }
});

// A task folder name ("<N>-short-name") as the user reads it.
function taskTitle(name) {
  return name.replace(/^\d+-/, "").replace(/-/g, " ");
}

// Warns that all of a ready task's progress is reset. True when the user confirms with `button`.
async function confirmReset(event, task, button, message) {
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: "warning",
    buttons: [button, "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message,
    detail: `All progress is reset: the test runs, tests, implementation, reviews and logs are deleted, and the branch ${git.branchName(task)} with all its commits and changes is deleted. The task specification is kept. This cannot be undone.`,
  });
  return response === 0;
}

// What a reset task's folder keeps: the spec, its images, what writing it cost, the writer's (or bug-hunter's)
// session, its follow-up link, and for a bug task its type and chat history, so it stays a bug task.
const filesKeptOnReset = [specFileName, "images", specificationCostsFile, ".session", followUpLinkFileName, project.typeFileName, chatFileName];

// Resets a ready task to before it was started: its branch is deleted, and its folder keeps only the files
// in filesKeptOnReset. Returns { branch }.
function resetTask(task) {
  return git.revertTask(task, filesKeptOnReset);
}

writing.register();
testing.register();
testWriting.register();
implementation.register();
review.register();
uat.register();
handover.register();
setup.register();
gitSteps.register();
services.register();
costs.register();

// Dev mode (--dev): reload the window when a renderer file (index.html, *.css,
// renderer.js, ui/**, components/**) changes, and restart the whole app when any other .js file changes.
// Whatever is in the editor is lost.
function watchForChanges(win) {
  let timer = null;
  fs.watch(__dirname, { recursive: true }, (_type, file) => {
    if (!file || file.startsWith("node_modules") || !/\.(html|css|js)$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const parts = file.split(path.sep);
      const renderer = /\.(html|css)$/.test(file) || path.basename(file) === "renderer.js" || parts[0] === "ui" || parts.includes("components");
      if (!renderer) {
        app.relaunch();
        app.exit(0);
      } else if (!win.isDestroyed()) {
        win.webContents.reloadIgnoringCache();
      }
    }, 150);
  });
}

app.whenReady().then(async () => {
  let dir = argValue("project");
  if (!dir) {
    const pick = await dialog.showOpenDialog({ title: "Choose a project", properties: ["openDirectory"] });
    if (pick.canceled || !pick.filePaths[0]) return app.quit();
    dir = pick.filePaths[0];
  }
  if (!path.isAbsolute(dir) || !fs.existsSync(dir)) {
    dialog.showErrorBox("product-loop", `Project folder does not exist or is not absolute:\n${dir}`);
    return app.exit(1);
  }
  project.setProject(dir);
  project.ensureTaskFolders();

  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 560,
    title: `product-loop – ${path.basename(dir)}`,
    backgroundColor: "#1f1f1f",
    titleBarStyle: "hiddenInset",
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  // Links opened from the window (e.g. the task's pull request in Handover) open in the browser, never in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadFile(path.join(__dirname, "index.html"));
  if (process.argv.includes("--dev")) watchForChanges(win);
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => {
  testing.stop();
  testWriting.stop();
  implementation.stopAndRollBack();
  review.stopAndRollBack();
  uat.stopAndRollBack();
  setup.stop();
  services.stop();
  costs.finishPhase(); // keeps the numbers of the agents that finished
});
