// Unit tests for shared/project.js, run against a temporary project folder.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const project = require("../../shared/project");

let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-unit-"));
  project.setProject(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function makeTask(task) {
  fs.mkdirSync(path.join(dir, ".product-loop", "tasks", task), { recursive: true });
}

test("paths are built from the project folder", () => {
  assert.equal(project.projectDir(), dir);
  assert.equal(project.dataDir(), path.join(dir, ".product-loop"));
  assert.equal(project.tasksDir(), path.join(dir, ".product-loop", "tasks"));
  assert.equal(project.taskPath("drafts/1-a"), path.join(dir, ".product-loop", "tasks", "drafts", "1-a"));
});

test("ensureTaskFolders creates one folder per status", () => {
  project.ensureTaskFolders();
  for (const status of ["drafts", "ready", "completed"]) {
    assert.ok(fs.statSync(path.join(dir, ".product-loop", "tasks", status)).isDirectory());
  }
  project.ensureTaskFolders(); // a second call does not fail
});

test("listTasks is empty for each status when there are no task folders", () => {
  assert.deepEqual(project.listTasks(), { drafts: [], ready: [], completed: [], bugs: [] });
});

test("listTasks sorts by task number, then by name, and skips files", () => {
  makeTask("drafts/10-ten");
  makeTask("drafts/2-two");
  makeTask("drafts/1-b");
  makeTask("drafts/1-a");
  makeTask("ready/3-three");
  fs.writeFileSync(path.join(dir, ".product-loop", "tasks", "drafts", "99-file.md"), "");

  assert.deepEqual(project.listTasks(), {
    drafts: ["1-a", "1-b", "2-two", "10-ten"],
    ready: ["3-three"],
    completed: [],
    bugs: [],
  });
});

test("taskFolders returns only folders", () => {
  makeTask("completed/4-done");
  fs.writeFileSync(path.join(dir, ".product-loop", "tasks", "completed", "note.txt"), "");
  assert.deepEqual(project.taskFolders("completed"), ["4-done"]);
  assert.deepEqual(project.taskFolders("ready"), []);
});

test("taskExists needs a known status and an existing folder", () => {
  makeTask("drafts/1-a");
  makeTask("other/1-a");
  assert.equal(project.taskExists("drafts/1-a"), true);
  assert.equal(project.taskExists("drafts/2-missing"), false);
  assert.equal(project.taskExists("other/1-a"), false);
});

test("readConfig is null without a config file", () => {
  assert.equal(project.readConfig(), null);
});

test("readConfig is null for invalid JSON or a non-object", () => {
  fs.mkdirSync(path.join(dir, ".product-loop"), { recursive: true });
  const file = path.join(dir, ".product-loop", "config.json");
  fs.writeFileSync(file, "{ not json");
  assert.equal(project.readConfig(), null);
  fs.writeFileSync(file, "null");
  assert.equal(project.readConfig(), null);
  fs.writeFileSync(file, "42");
  assert.equal(project.readConfig(), null);
});

test("readConfig keeps other keys and cleans the suites", () => {
  fs.mkdirSync(path.join(dir, ".product-loop"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".product-loop", "config.json"),
    JSON.stringify({ other: 1, testSuites: [{ name: " Unit ", command: " npm test " }, { name: "", command: "x" }] }),
  );
  assert.deepEqual(project.readConfig(), { other: 1, testSuites: [{ name: "Unit", command: "npm test" }], services: [] });
});

test("readConfig gives empty suite and service lists when they are missing", () => {
  fs.mkdirSync(path.join(dir, ".product-loop"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".product-loop", "config.json"), "{}");
  assert.deepEqual(project.readConfig(), { testSuites: [], services: [] });
});

test("readConfig cleans the services", () => {
  fs.mkdirSync(path.join(dir, ".product-loop"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".product-loop", "config.json"),
    JSON.stringify({ testSuites: [], services: [{ name: " API ", check: " docker ps ", start: " up " }, { name: "No check", start: "x" }] }),
  );
  assert.deepEqual(project.readConfig().services, [{ name: "API", check: "docker ps", start: "up" }]);
});

test("cleanSuites trims and drops suites without a name or a command", () => {
  assert.deepEqual(
    project.cleanSuites([
      { name: "  Unit ", command: " npm test  " },
      { name: "   ", command: "npm test" },
      { name: "E2E", command: "" },
      { name: "Extra", command: "x", other: true },
      null,
      "text",
      { name: 5, command: 6 },
    ]),
    [
      { name: "Unit", command: "npm test" },
      { name: "Extra", command: "x" },
      { name: "5", command: "6" },
    ],
  );
  assert.deepEqual(project.cleanSuites(undefined), []);
  assert.deepEqual(project.cleanSuites({ name: "a", command: "b" }), []);
});

test("saveConfig creates the folder, writes clean JSON and returns it", () => {
  const saved = project.saveConfig({
    other: "kept",
    testSuites: [{ name: " Unit ", command: "npm test" }, { name: "x" }],
    services: [{ name: "DB", check: "pg_isready" }],
  });
  const expected = { other: "kept", testSuites: [{ name: "Unit", command: "npm test" }], services: [{ name: "DB", check: "pg_isready", start: "" }] };
  assert.deepEqual(saved, expected);

  const text = fs.readFileSync(path.join(dir, ".product-loop", "config.json"), "utf8");
  assert.equal(text, JSON.stringify(expected, null, 2) + "\n");
  assert.deepEqual(project.readConfig(), expected);
});

// --- Completed tasks ---------------------------------------------------------------
// completeTask("ready/name") moves a task whose last step passed to tasks/completed/ and
// returns its new value ("completed/name").

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("completeTask moves a ready task with its files to the completed folder", () => {
  makeTask("ready/2-greet");
  fs.writeFileSync(path.join(dir, ".product-loop", "tasks", "ready", "2-greet", "1-specification.md"), "# Greet\n");

  assert.equal(project.completeTask("ready/2-greet"), "completed/2-greet");

  assert.equal(fs.existsSync(path.join(dir, ".product-loop", "tasks", "ready", "2-greet")), false, "the task is no longer in ready");
  const spec = path.join(dir, ".product-loop", "tasks", "completed", "2-greet", "1-specification.md");
  assert.equal(fs.readFileSync(spec, "utf8"), "# Greet\n", "the task's files move with it");
  assert.deepEqual(project.listTasks().ready, []);
  assert.deepEqual(project.listTasks().completed, ["2-greet"]);
});

// --- Ready task order -----------------------------------------------------------------
// The Ready list is a priority list, top to bottom, that the user sets by dragging tasks in the sidebar.
// saveReadyOrder(names) saves the order of the ready task folder names in the project files
// (somewhere in .product-loop/), so it survives restarts and the whole team sees it. listTasks().ready
// follows it. Task folders no longer need a number at the start of their name.

test("listTasks lists ready tasks in the order saved with saveReadyOrder, not by name or number", () => {
  makeTask("ready/search");
  makeTask("ready/dark-mode");
  makeTask("ready/greet-by-name");
  makeTask("ready/2-sign-in");

  project.saveReadyOrder(["greet-by-name", "search", "2-sign-in", "dark-mode"]);
  assert.deepEqual(project.listTasks().ready, ["greet-by-name", "search", "2-sign-in", "dark-mode"]);

  project.saveReadyOrder(["dark-mode", "2-sign-in", "greet-by-name", "search"]);
  assert.deepEqual(project.listTasks().ready, ["dark-mode", "2-sign-in", "greet-by-name", "search"], "a new order replaces the old one");
});

test("the ready order is saved in the project files, so another copy of the project lists the same order", () => {
  makeTask("ready/alpha");
  makeTask("ready/beta");
  makeTask("ready/gamma");
  project.saveReadyOrder(["gamma", "alpha", "beta"]);

  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-unit-copy-"));
  try {
    fs.cpSync(path.join(dir, ".product-loop"), path.join(copy, ".product-loop"), { recursive: true });
    project.setProject(copy);
    assert.deepEqual(project.listTasks().ready, ["gamma", "alpha", "beta"]);
  } finally {
    project.setProject(dir);
    fs.rmSync(copy, { recursive: true, force: true });
  }
});

test("a task that becomes ready is listed at the bottom of Ready, and tasks that left Ready drop out of the order", () => {
  makeTask("ready/zeta");
  makeTask("ready/mid");
  makeTask("ready/omega");
  project.saveReadyOrder(["zeta", "mid", "omega"]);

  makeTask("ready/0-aaa-new");
  assert.deepEqual(project.listTasks().ready, ["zeta", "mid", "omega", "0-aaa-new"], "the new ready task is at the bottom");

  project.completeTask("ready/mid");
  fs.rmSync(path.join(dir, ".product-loop", "tasks", "ready", "omega"), { recursive: true });
  assert.deepEqual(project.listTasks().ready, ["zeta", "0-aaa-new"], "completed and deleted tasks are no longer listed");
});

test("listTasks lists completed tasks with the newest completed first", async () => {
  makeTask("ready/1-first");
  makeTask("ready/2-second");
  makeTask("ready/3-third");

  project.completeTask("ready/1-first");
  await wait(20);
  project.completeTask("ready/3-third");
  await wait(20);
  project.completeTask("ready/2-second");

  assert.deepEqual(project.listTasks().completed, ["2-second", "3-third", "1-first"]);
});
