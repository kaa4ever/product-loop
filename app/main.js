// ksf: the task app for Claude Code. Opened by the `ksf` command.
// Usage: electron . --project /absolute/path/to/project [--dev]
// Tasks live in <project>/.ksf/tasks/{drafts,ready,completed}/<N>-<short-name>/.
// Without --project, a folder picker asks for the project.
const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

const promptsDir = path.join(__dirname, "..", "prompts");
// "Something new" opens this template in the editor (copied from the Confluence page "Deliverable Template").
const newTaskTemplate = path.join(__dirname, "..", "templates", "deliverable.md");
const reviewPromptFile = path.join(promptsDir, "1-2-specification-review.md");

// Shape of Claude's answer when it reviews a submitted specification.
const reviewSchema = {
  type: "object",
  properties: {
    needs_more_info: { type: "boolean" },
    template: { type: "string" },
    message: { type: "string" },
    short_name: { type: "string" },
  },
  required: ["needs_more_info", "template", "message", "short_name"],
};
const statuses = ["drafts", "ready", "completed"];
const specFileName = "1-specification.md";
let project = "";
let task = ""; // "status/name", empty until the first Submit of something new
let sessionId = "";
let busy = false;

function argValue(name) {
  const args = process.argv.slice(1);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}`) return args[i + 1] || "";
    if (args[i].startsWith(`--${name}=`)) return args[i].slice(name.length + 3);
  }
  return "";
}

// Resolves with Claude's text answer, or with the parsed object when a JSON schema is given.
function askClaude(prompt, schema) {
  return new Promise((resolve, reject) => {
    const cliArgs = ["-p", prompt, "--output-format", "json"];
    if (sessionId) cliArgs.push("--resume", sessionId);
    if (schema) cliArgs.push("--json-schema", JSON.stringify(schema));
    const child = spawn("claude", cliArgs, { cwd: project, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      try {
        const data = JSON.parse(out);
        if (data.is_error) return reject(new Error(data.result || "Claude returned an error."));
        sessionId = data.session_id || sessionId;
        if (schema && !data.structured_output) return reject(new Error("Claude did not return the expected answer."));
        resolve(schema ? data.structured_output : data.result || "");
      } catch {
        reject(new Error(err.trim() || `claude exited with code ${code}`));
      }
    });
  });
}

async function run(prompt, schema) {
  if (busy) return { error: "Claude is still answering." };
  busy = true;
  try {
    return { result: await askClaude(prompt, schema) };
  } catch (e) {
    return { error: e.message };
  } finally {
    busy = false;
  }
}

// Lists the task folders per status, newest number last.
ipcMain.handle("list-tasks", () => {
  const list = {};
  for (const status of statuses) {
    const dir = path.join(tasksDir(), status);
    list[status] = fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b))
      : [];
  }
  return list;
});

// Opens a task ("status/name") in the editor and continues its Claude conversation.
ipcMain.handle("open-task", (_event, name) => {
  if (busy) return { error: "Claude is still answering." };
  if (!statuses.includes(String(name).split("/")[0]) || !fs.existsSync(path.join(tasksDir(), name))) {
    return { error: `No task named ${name}` };
  }
  task = name;
  const sessionFile = path.join(taskDir(), ".session");
  sessionId = fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, "utf8").trim() : "";
  const file = path.join(taskDir(), specFileName);
  return { result: fs.existsSync(file) ? toAbsoluteImages(fs.readFileSync(file, "utf8"), taskDir()) : "", task };
});

// Starts something new from the Deliverable template; Claude first sees it on Submit.
ipcMain.handle("new-task", () => {
  if (busy) return { error: "Claude is still answering." };
  task = "";
  sessionId = "";
  return { result: fs.readFileSync(newTaskTemplate, "utf8") };
});

ipcMain.handle("ask", async (_event, message) => {
  const prompt = String(message || "").trim();
  if (!prompt) return { error: "Empty message." };
  return run(prompt);
});

// Images inserted in the editor are saved under <project>/.ksf/images,
// so Claude can open them later by path.
const imageTypes = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

function imagesDir() {
  const dir = path.join(project, ".ksf", "images");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function storeImage(data, ext) {
  const file = path.join(imagesDir(), `${crypto.randomUUID()}${ext}`);
  fs.writeFileSync(file, data);
  return { path: file, url: pathToFileURL(file).href };
}

ipcMain.handle("save-image", (_event, bytes, type) => {
  const ext = imageTypes[type];
  if (!ext) return { error: `Unsupported image type: ${type || "unknown"}` };
  return storeImage(Buffer.from(bytes), ext);
});

ipcMain.handle("pick-images", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const pick = await dialog.showOpenDialog(win, {
    title: "Insert image",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
  });
  if (pick.canceled) return [];
  return pick.filePaths.map((f) => {
    const ext = path.extname(f).toLowerCase() === ".jpeg" ? ".jpg" : path.extname(f).toLowerCase();
    return storeImage(fs.readFileSync(f), ext);
  });
});

// --- Task folders ------------------------------------------------------------
function tasksDir() {
  return path.join(project, ".ksf", "tasks");
}

function taskDir() {
  return path.join(tasksDir(), task);
}

// Picks "<N>-<short-name>" for a new task. N is the number of task folders across
// all statuses plus one, moved up if that name is already taken.
function newTaskName(shortName) {
  const slug = String(shortName || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "feature";
  const dirs = (status) => {
    const dir = path.join(tasksDir(), status);
    return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()) : [];
  };
  let n = statuses.reduce((sum, status) => sum + dirs(status).length, 0) + 1;
  while (statuses.some((status) => fs.existsSync(path.join(tasksDir(), status, `${n}-${slug}`)))) n++;
  return `${n}-${slug}`;
}

// Rewrites image links for saving: images still in .ksf/images are moved into the
// task's images/ folder, and every image in that folder is linked as images/<file>.
function toRelativeImages(markdown, dir) {
  const shared = path.join(project, ".ksf", "images");
  const own = path.join(dir, "images");
  return markdown.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, src) => {
    if (path.dirname(src) === shared && fs.existsSync(src)) {
      fs.mkdirSync(own, { recursive: true });
      fs.renameSync(src, path.join(own, path.basename(src)));
    } else if (path.dirname(src) !== own) {
      return match;
    }
    return `![${alt}](images/${path.basename(src)})`;
  });
}

// The opposite, for the editor and Claude: images/<file> becomes an absolute path.
function toAbsoluteImages(markdown, dir) {
  return markdown.replace(/!\[([^\]]*)\]\((images\/[^)\s]+)\)/g, (_match, alt, src) => `![${alt}](${path.join(dir, src)})`);
}

// Saves the spec and the Claude session id in the current task folder.
function saveTask(markdown) {
  const dir = taskDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, specFileName), toRelativeImages(markdown, dir).trim() + "\n");
  if (sessionId) fs.writeFileSync(path.join(dir, ".session"), sessionId + "\n");
}

// Sends the filled-out spec to Claude. Every round is saved as a draft in
// tasks/drafts/<N>-<name>/; when Claude has no more questions it moves to tasks/ready/.
// Editing a ready task works the same way: more questions move it back to drafts.
ipcMain.handle("submit-spec", async (_event, markdown) => {
  const spec = String(markdown || "").trim();
  if (!spec) return { error: "The specification is empty." };
  const answer = await run(fs.readFileSync(reviewPromptFile, "utf8") + spec, reviewSchema);
  if (answer.error) return answer;
  const review = answer.result;
  const moreQuestions = review.needs_more_info && review.template.trim();
  try {
    if (!task) task = `drafts/${newTaskName(review.short_name)}`;
    saveTask(moreQuestions ? review.template : spec);
    // New questions put the task in drafts (also a ready task you edited); a finished spec goes to ready.
    const target = `${moreQuestions ? "drafts" : "ready"}/${path.basename(task)}`;
    if (target !== task) {
      fs.mkdirSync(path.dirname(path.join(tasksDir(), target)), { recursive: true });
      fs.renameSync(taskDir(), path.join(tasksDir(), target));
      task = target;
    }
  } catch (e) {
    return { error: `Could not save the specification: ${e.message}` };
  }
  if (moreQuestions) review.template = toAbsoluteImages(fs.readFileSync(path.join(taskDir(), specFileName), "utf8"), taskDir());
  return { ...answer, task, file: path.join(".ksf", "tasks", task, specFileName) };
});

ipcMain.handle("project", () => ({ path: project, name: path.basename(project) }));

// Dev mode (--dev): reload the window when index.html changes, and restart the
// whole app when main.js or preload.js changes. Whatever is in the editor is lost.
function watchForChanges(win) {
  const restartOn = new Set(["main.js", "preload.js"]);
  let timer = null;
  fs.watch(__dirname, (_type, file) => {
    if (!file || !/\.(html|css|js)$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (restartOn.has(file)) {
        app.relaunch();
        app.exit(0);
      } else if (!win.isDestroyed()) {
        win.webContents.reloadIgnoringCache();
      }
    }, 150);
  });
}

app.whenReady().then(async () => {
  project = argValue("project");
  if (!project) {
    const pick = await dialog.showOpenDialog({ title: "Choose a project", properties: ["openDirectory"] });
    if (pick.canceled || !pick.filePaths[0]) return app.quit();
    project = pick.filePaths[0];
  }
  if (!path.isAbsolute(project) || !fs.existsSync(project)) {
    dialog.showErrorBox("ksf", `Project folder does not exist or is not absolute:\n${project}`);
    return app.exit(1);
  }

  for (const status of statuses) fs.mkdirSync(path.join(tasksDir(), status), { recursive: true });

  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 560,
    title: `ksf – ${path.basename(project)}`,
    backgroundColor: "#1f1f1f",
    titleBarStyle: "hiddenInset",
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  win.loadFile(path.join(__dirname, "index.html"));
  if (process.argv.includes("--dev")) watchForChanges(win);
});

app.on("window-all-closed", () => app.quit());
