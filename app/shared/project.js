// The open project and its task folders, shared by all modules.
// Tasks live in <project>/.product-loop/tasks/{drafts,ready,completed}/<short-name>/ (older tasks have a
// number in front: <N>-<short-name>); the project's configuration in <project>/.product-loop/config.json,
// and the order of the ready tasks in <project>/.product-loop/ready-order.json. A bug task has a .type file in its folder.
const fs = require("node:fs");
const path = require("node:path");
const { cleanServices } = require("./services");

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

// Task folder names per status, sorted by number, then by name. Ready tasks: in the saved ready order.
// Completed tasks: newest completed first. bugs: the bug tasks of every status ("status/name").
function listTasks() {
  const list = {};
  for (const status of statuses) {
    list[status] = taskFolders(status).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b));
  }
  list.ready = inReadyOrder(list.ready);
  list.completed = list.completed
    .map((name) => ({ name, at: completedAt(name) }))
    .sort((a, b) => b.at - a.at)
    .map((t) => t.name);
  list.bugs = statuses
    .flatMap((status) => list[status].map((name) => `${status}/${name}`))
    .filter((task) => taskType(task) === "bug");
  return list;
}

// --- Task types ---------------------------------------------------------------------
// A task is a "feature" (written from the task template) or a "bug" (a bug report written by the bug-hunter
// agent, from "Fix a bug"). A bug task has a file in its folder holding its type, so the type moves with the task.
const typeFileName = ".type";

// The type of a task ("status/name"): "bug" or "feature".
function taskType(task) {
  try {
    return fs.readFileSync(path.join(taskPath(task), typeFileName), "utf8").trim() === "bug" ? "bug" : "feature";
  } catch {
    return "feature";
  }
}

// Marks an existing task folder ("status/name") as a bug task.
function markAsBug(task) {
  fs.writeFileSync(path.join(taskPath(task), typeFileName), "bug\n");
}

// --- Ready task order ---------------------------------------------------------------
// The ready tasks are a priority list, top to bottom, that the user sets by dragging them in the sidebar.
// The order is kept in .product-loop/ready-order.json, a list of ready task folder names, so it survives
// restarts and the whole team sees it. Ready tasks missing from it (e.g. just ready) are listed at the bottom.
function readyOrderFile() {
  return path.join(dataDir(), "ready-order.json");
}

function readReadyOrder() {
  try {
    const order = JSON.parse(fs.readFileSync(readyOrderFile(), "utf8"));
    return Array.isArray(order) ? order.map(String) : [];
  } catch {
    return [];
  }
}

function saveReadyOrder(names) {
  const order = [...new Set((Array.isArray(names) ? names : []).map(String))];
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(readyOrderFile(), JSON.stringify(order, null, 2) + "\n");
  return order;
}

// The ready task folder names in the saved order; the ones not in it keep their order, at the bottom.
function inReadyOrder(names) {
  const ordered = readReadyOrder().filter((name) => names.includes(name));
  const unordered = names.filter((name) => !ordered.includes(name));
  return [...ordered, ...unordered];
}

// Puts a task that just became ready ("name") at the bottom of the ready order.
function moveToBottomOfReady(name) {
  const others = listTasks().ready.filter((readyName) => readyName !== name);
  saveReadyOrder([...others, name]);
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

// --- Editing a ready task ---------------------------------------------------------
// Moves a ready task ("ready/name") and its files back to tasks/drafts/, so its spec can be edited and reviewed
// again. Returns "drafts/name".
function moveToDrafts(task) {
  const value = String(task || "");
  const [status, name] = value.split("/");
  if (status !== "ready" || !name || !taskExists(value)) throw new Error(`No ready task named ${value}`);
  const target = `drafts/${name}`;
  if (fs.existsSync(taskPath(target))) throw new Error(`A draft named ${name} already exists`);
  fs.mkdirSync(path.join(tasksDir(), "drafts"), { recursive: true });
  fs.renameSync(taskPath(value), taskPath(target));
  return target;
}

function ensureTaskFolders() {
  for (const status of statuses) fs.mkdirSync(path.join(tasksDir(), status), { recursive: true });
}

// --- Project configuration -------------------------------------------------------
// Set by the project setup wizard (modules/setup/) and kept in .product-loop/config.json:
//   { testSuites: [{ name, command }], services: [{ name, check, start }] }  (services: see shared/services.js)
// null until the wizard has been saved once.
function configFile() {
  return path.join(dataDir(), "config.json");
}

function readConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(configFile(), "utf8"));
    if (!config || typeof config !== "object") return null;
    return { ...config, testSuites: cleanSuites(config.testSuites), services: cleanServices(config.services) };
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
  const clean = { ...config, testSuites: cleanSuites(config?.testSuites), services: cleanServices(config?.services) };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(clean, null, 2) + "\n");
  return clean;
}

module.exports = {
  statuses, setProject, projectDir, dataDir, tasksDir, taskPath, taskExists, taskFolders, listTasks, ensureTaskFolders,
  typeFileName, taskType, markAsBug,
  readyOrderFile, saveReadyOrder, moveToBottomOfReady,
  completeTask, moveToDrafts,
  readConfig, saveConfig, cleanSuites,
};
