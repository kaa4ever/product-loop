// The open project and its task folders, shared by all modules.
// Tasks live in <project>/.product-loop/tasks/{drafts,ready,completed}/<N>-<short-name>/.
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

// Task folder names per status, newest number last.
function listTasks() {
  const list = {};
  for (const status of statuses) {
    list[status] = taskFolders(status).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b));
  }
  return list;
}

function ensureTaskFolders() {
  for (const status of statuses) fs.mkdirSync(path.join(tasksDir(), status), { recursive: true });
}

module.exports = { statuses, setProject, projectDir, dataDir, tasksDir, taskPath, taskExists, taskFolders, listTasks, ensureTaskFolders };
