// product-loop: the task app for Claude Code. Opened by the `product-loop` command.
// Usage: electron . --project /absolute/path/to/project [--dev]
// Without --project, a folder picker asks for the project.
//
// This file starts the app and wires up the modules. Each step of the product loop
// is a module in modules/<name>/: main.js (main process), renderer.js (window state and
// actions) and components/ (window components, one per file).
const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const project = require("./shared/project");
const { agent } = require("./shared/agents");
const { chatPrompt } = require("./shared/chat");
const writing = require("./modules/writing/main");
const testing = require("./modules/testing/main");
const testWriting = require("./modules/test-writing/main");
const implementation = require("./modules/implementation/main");
const review = require("./modules/review/main");
const correctness = require("./modules/correctness/main");
const setup = require("./modules/setup/main");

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

// Moves a ready task ("ready/name") whose last step passed to the completed folder, without asking.
// Resolves with { task: "completed/name" } or { error }.
ipcMain.handle("complete-task", (_event, task) => {
  try {
    return { task: project.completeTask(task) };
  } catch (e) {
    return { error: e.message };
  }
});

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

// A question typed in the chat while no task is open: the "chat" agent, one conversation for the whole app.
const chat = agent("chat");
let chatSession = "";
let chatBusy = false;
ipcMain.handle("ask", async (_event, message) => {
  const question = String(message || "").trim();
  if (!question) return { error: "Empty message." };
  if (chatBusy) return { error: "Claude is still answering." };
  chatBusy = true;
  try {
    const answer = await chat.ask(chatPrompt(question), { sessionId: chatSession });
    chatSession = answer.sessionId;
    return { result: answer.result };
  } catch (e) {
    return { error: e.message };
  } finally {
    chatBusy = false;
  }
});
writing.register();
testing.register();
testWriting.register();
implementation.register();
review.register();
correctness.register();
setup.register();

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
  win.loadFile(path.join(__dirname, "index.html"));
  if (process.argv.includes("--dev")) watchForChanges(win);
});

app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => {
  testing.stop();
  testWriting.stop();
  implementation.stopAndRollBack();
  review.stopAndRollBack();
  correctness.stopAndRollBack();
  setup.stop();
});
