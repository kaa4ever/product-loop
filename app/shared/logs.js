// A task's logs, kept in <task folder>/logs/:
//   <agent>.log          every run of one agent type within the task (e.g. implementer.log, tester.log):
//                        the raw input (prompt) and the raw output it streamed. Runs are added, never replaced.
//                        Each run starts with a header line: "=== run · <step> · <agent> · <ISO time> ===".
//   <step>.items.json    the items a step showed, per run ({ runs: [...] }), so they can be shown again later.
// No Electron here, so it can be tested on its own.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath, taskExists } = require("./project");

const logsFolder = "logs";
// The steps of the loop and the agents each of them runs.
const stepAgents = {
  test: ["tester"],
  "write-tests": ["test-writer", "tester"],
  implement: ["implementer", "tester"],
  review: ["reviewer", "implementer", "tester"], // implementer and tester: older tasks, from before Review was read-only
  correctness: ["bug-hunter", "implementer", "tester"],
};

const logsDir = (task) => path.join(taskPath(task), logsFolder);
const agentLogFile = (task, agentName) => path.join(logsDir(task), `${agentName}.log`);
const itemsFile = (task, step) => path.join(logsDir(task), `${step}.items.json`);

const validTask = (task) => /^(ready|completed)\//.test(String(task || "")) && taskExists(task);
const validStep = (step) => Object.hasOwn(stepAgents, String(step));

// Starts a new run in an agent's log. Returns append(text), which adds raw text to that run.
// Writing never throws: a log that cannot be written must not stop the agent.
function startAgentLog(task, step, agentName, input) {
  if (!validTask(task)) return () => {};
  const file = agentLogFile(task, agentName);
  const append = (text) => {
    try {
      fs.appendFileSync(file, text);
    } catch {
      // The log could not be written: go on without it.
    }
  };
  try {
    fs.mkdirSync(logsDir(task), { recursive: true });
  } catch {
    return () => {};
  }
  append(`=== run · ${step} · ${agentName} · ${new Date().toISOString()} ===\n--- Input ---\n${input}\n--- Output ---\n`);
  return append;
}

// The runs a step's agents logged, oldest first, as one text. "" when there are none.
function readStepLog(task, step) {
  if (!validTask(task) || !validStep(step)) return "";
  const runs = [];
  for (const agentName of stepAgents[step]) {
    let text;
    try {
      text = fs.readFileSync(agentLogFile(task, agentName), "utf8");
    } catch {
      continue;
    }
    for (const run of text.split(/^(?==== run · )/m)) {
      const head = run.match(/^=== run · (.+?) · (.+?) · (\S+) ===/);
      if (head && head[1] === step) runs.push({ at: head[3], text: run.trimEnd() });
    }
  }
  return runs
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((r) => r.text)
    .join("\n\n");
}

// Saves the items a step shows, per run: { runs: [...] }.
function saveStepItems(task, step, data) {
  if (!validTask(task) || !validStep(step)) return;
  fs.mkdirSync(logsDir(task), { recursive: true });
  fs.writeFileSync(itemsFile(task, step), JSON.stringify(data, null, 2) + "\n");
}

// The items a step showed, as saved by saveStepItems, or null when there are none (e.g. older tasks).
function readStepItems(task, step) {
  if (!validTask(task) || !validStep(step)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(itemsFile(task, step), "utf8"));
    return Array.isArray(data?.runs) ? data : null;
  } catch {
    return null;
  }
}

// Lets the window read a step's log and save and read its items, as "<prefix>:log", "<prefix>:items"
// and "<prefix>:save-items" (see preload.js). ipcMain is passed in, so this file needs no Electron.
function registerStepLogs(ipcMain, prefix, step) {
  ipcMain.handle(`${prefix}:log`, (_event, task) => ({ result: readStepLog(task, step) }));
  ipcMain.handle(`${prefix}:items`, (_event, task) => ({ result: readStepItems(task, step) }));
  ipcMain.handle(`${prefix}:save-items`, (_event, task, data) => {
    try {
      saveStepItems(task, step, data);
      return {};
    } catch (e) {
      return { error: e.message };
    }
  });
}

module.exports = { startAgentLog, readStepLog, saveStepItems, readStepItems, registerStepLogs, stepAgents };
