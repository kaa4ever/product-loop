// Project setup: the wizard shown when a project is opened for the first time, and again
// from the "Project setup" button in the task list. Its pages:
//   Test configuration: the "tester" agent scans the project for test suites
//   (prompts/2-0-find-tests.md); the user edits the list before it is saved.
// The result is saved in .product-loop/config.json (shared/project.js).
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, saveConfig } = require("../../shared/project");

const findTestsPromptFile = path.join(__dirname, "..", "..", "..", "prompts", "2-0-find-tests.md");
const tester = agent("tester");
// Scanning only reads files: no Bash.
const readTools = ["Read", "Glob", "Grep"];

const findSchema = {
  type: "object",
  properties: {
    suites: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, command: { type: "string" } },
        required: ["name", "command"],
      },
    },
  },
  required: ["suites"],
};

let scan = null; // the agent scanning for suites, if any: { run, done }

// Scans the project for test suites: [{ name, command }]. A second call while a scan
// runs gets the same answer.
function scanSuites() {
  if (scan) return scan.done;
  const run = tester.start(fs.readFileSync(findTestsPromptFile, "utf8"), { schema: findSchema, tools: readTools });
  const done = run.done.then((answer) => answer.result.suites || []).finally(() => (scan = null));
  scan = { run, done };
  return done;
}

function register() {
  // The saved configuration, or null when the wizard has not been saved yet.
  ipcMain.handle("setup:config", () => ({ result: readConfig() }));

  ipcMain.handle("setup:scan-tests", async () => {
    try {
      return { result: await scanSuites() };
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle("setup:save", (_event, config) => {
    try {
      return { result: saveConfig(config) };
    } catch (e) {
      return { error: e.message };
    }
  });
}

// Stops a running scan (when the app quits).
function stop() {
  if (scan) scan.run.stop();
}

module.exports = { register, stop };
