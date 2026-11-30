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
  readConfig, saveConfig, cleanSuites,
};
