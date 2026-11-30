// The open project and its task folders, shared by all modules.
// Tasks live in <project>/.product-loop/tasks/{drafts,ready,completed}/<N>-<short-name>/;
// the project's configuration in <project>/.product-loop/config.json.
const fs = require("node:fs");
const path = require("node:path");

const statuses = ["drafts", "ready", "completed"];
let projectPath = "";

function setProject(dir) {
  projectPath = dir;
}

function projectDir() {
  return projectPath;
}

function dataDir() {
  return path.join(projectPath, ".product-loop");
}

function tasksDir() {
  return path.join(dataDir(), "tasks");
}

// Absolute folder of a task ("status/name").
function taskPath(task) {
  return path.join(tasksDir(), task);
}

// True when "status/name" is an existing task folder.
function taskExists(task) {
  return statuses.includes(String(task).split("/")[0]) && fs.existsSync(taskPath(task));
}

// Folder names of the tasks in one status, unsorted.
function taskFolders(status) {
  const dir = path.join(tasksDir(), status);
  return fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
}

// Task folder names per status, newest number last. Completed tasks: newest completed first.
function listTasks() {
  const list = {};
  for (const status of statuses) {
    list[status] = taskFolders(status).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b));
  }
  list.completed = list.completed
    .map((name) => ({ name, at: completedAt(name) }))
    .sort((a, b) => b.at - a.at)
    .map((t) => t.name);
  return list;
}

// --- Completed tasks ---------------------------------------------------------------
// A task whose last step passed moves to tasks/completed/. The time it was completed is kept in
// a file in its folder, so the list can show the newest completed first.
const completedFile = ".completed";

// When a completed task ("name") was completed, in ms. Falls back to the folder's modification time.
function completedAt(name) {
  const dir = taskPath(`completed/${name}`);
  try {
    const at = Date.parse(fs.readFileSync(path.join(dir, completedFile), "utf8").trim());
    if (!Number.isNaN(at)) return at;
  } catch {}
  try {
    return fs.statSync(dir).mtimeMs;
  } catch {
    return 0;
  }
}

// Moves a ready task ("ready/name") and its files to tasks/completed/. Returns "completed/name".
function completeTask(task) {
  const value = String(task || "");
  const [status, name] = value.split("/");
  if (status !== "ready" || !name || !taskExists(value)) throw new Error(`No ready task named ${value}`);
  const target = `completed/${name}`;
  if (fs.existsSync(taskPath(target))) throw new Error(`A completed task named ${name} already exists`);
  fs.mkdirSync(path.join(tasksDir(), "completed"), { recursive: true });
  fs.renameSync(taskPath(value), taskPath(target));
  fs.writeFileSync(path.join(taskPath(target), completedFile), new Date().toISOString() + "\n");
  return target;
}

function ensureTaskFolders() {
  for (const status of statuses) fs.mkdirSync(path.join(tasksDir(), status), { recursive: true });
}

// --- Project configuration -------------------------------------------------------
// Set by the project setup wizard (modules/setup/) and kept in .product-loop/config.json:
//   { testSuites: [{ name, command }] }
// null until the wizard has been saved once.
function configFile() {
  return path.join(dataDir(), "config.json");
}

function readConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(configFile(), "utf8"));
    if (!config || typeof config !== "object") return null;
    return { ...config, testSuites: cleanSuites(config.testSuites) };
  } catch {
    return null;
  }
}

// Keeps suites with a name and a command, both trimmed.
function cleanSuites(suites) {
  return (Array.isArray(suites) ? suites : [])
    .map((s) => ({ name: String(s?.name || "").trim(), command: String(s?.command || "").trim() }))
    .filter((s) => s.name && s.command);
}

function saveConfig(config) {
  const clean = { ...config, testSuites: cleanSuites(config?.testSuites) };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(clean, null, 2) + "\n");
  return clean;
}

module.exports = {
  statuses, setProject, projectDir, dataDir, tasksDir, taskPath, taskExists, taskFolders, listTasks, ensureTaskFolders,
  completeTask,
  readConfig, saveConfig, cleanSuites,
};
