// A task's logs, kept in <task folder>/logs/:
//   <agent>.log          every run of one agent type within the task (e.g. implementer.log, tester.log):
//                        the raw input (prompt) and the raw output it streamed. Runs are added, never replaced.
//                        Each run starts with a header line: "=== run · <step> · <agent> · <ISO time> ===".
//   <step>.items.json    the items a step showed, per run ({ runs: [...] }), so they can be shown again later.
// No Electron here, so it can be tested on its own.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath, taskExists, projectDir } = require("./project");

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

// The runs a step's agents logged, oldest first, each as { agent, at, text } with its raw text.
function readRawRuns(task, step) {
  if (!validTask(task) || !validStep(step)) return [];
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
      if (head && head[1] === step) runs.push({ agent: head[2], at: head[3], text: run.trimEnd() });
    }
  }
  return runs.sort((a, b) => a.at.localeCompare(b.at));
}

// The runs a step's agents logged, oldest first, as one text. "" when there are none.
function readStepLog(task, step) {
  return readRawRuns(task, step)
    .map((r) => r.text)
    .join("\n\n");
}

// The runs a step's agents logged, oldest first, made readable (see parseRun).
function readStepRuns(task, step) {
  return readRawRuns(task, step).map((r) => parseRun(r.text));
}

const maxDetail = 20000;
const clip = (text) => (text.length > maxDetail ? text.slice(0, maxDetail) + "\n… (cut, see the raw log)" : text);
// A path relative to the project folder, when it is inside it.
function short(file = "") {
  const dir = projectDir();
  return dir && file.startsWith(dir + path.sep) ? file.slice(dir.length + 1) : file;
}
const firstLine = (text = "") => text.trim().split("\n")[0];
// A command's first line, without a leading "cd <folder> &&" and with the project folder left out.
function shortCommand(command = "") {
  const dir = projectDir();
  let line = firstLine(command).replace(/^cd\s+\S+\s*(&&|;)\s*/, "");
  if (dir) line = line.split(dir + "/").join("").split(dir).join(".");
  return line;
}

// A tool call as one line for a person (label) and its full input (detail).
function describeTool(name, input = {}) {
  switch (name) {
    case "Bash":
      return { label: `Ran ${shortCommand(input.command)}`, detail: input.command || "" };
    case "Read":
      return { label: `Read ${short(input.file_path)}`, detail: short(input.file_path) };
    case "Edit": {
      const lines = (prefix, text = "") => text.split("\n").map((l) => prefix + l).join("\n");
      return {
        label: `Edited ${short(input.file_path)}`,
        detail: `${short(input.file_path)}\n${lines("- ", input.old_string)}\n${lines("+ ", input.new_string)}`,
        changes: input.file_path,
      };
    }
    case "Write":
      return { label: `Wrote ${short(input.file_path)}`, detail: `${short(input.file_path)}\n${input.content || ""}`, changes: input.file_path };
    case "Grep":
      return { label: `Searched for ${input.pattern}${input.path ? ` in ${short(input.path)}` : ""}`, detail: JSON.stringify(input, null, 2) };
    case "Glob":
      return { label: `Listed ${input.pattern}${input.path ? ` in ${short(input.path)}` : ""}`, detail: JSON.stringify(input, null, 2) };
    case "StructuredOutput": {
      // The agent's final answer, e.g. why a review sent the task back. Opening it shows all of it.
      const summary = firstLine(input.summary || input.result || "");
      return { label: summary ? `Answered: ${summary}` : "Answered", detail: JSON.stringify(input, null, 2) };
    }
    default:
      return { label: name, detail: JSON.stringify(input, null, 2) };
  }
}

const resultText = (content) =>
  Array.isArray(content) ? content.map((c) => c.text || "").join("\n") : String(content ?? "");

// One run of an agent's log (as startAgentLog wrote it), made readable for a person:
//   { agent, step, at, prompt, events, status: "passed" | "failed" | "stopped", durationMs, turns, filesChanged }
// events, in order: { kind: "text", text } for what the agent said, and
// { kind: "tool", name, label, detail, output, error } for each thing it did, ending with its final
// structured answer ("Answered: …"). System noise (rate limits, thinking) is left out.
function parseRun(text) {
  const head = text.match(/^=== run · (.+?) · (.+?) · (\S+) ===\n/) || [];
  const run = { step: head[1] || "", agent: head[2] || "", at: head[3] || "", prompt: "", events: [], status: "stopped", durationMs: 0, turns: 0, filesChanged: 0 };
  const body = text.slice(head[0]?.length || 0);
  const split = body.indexOf("\n--- Output ---\n");
  run.prompt = (split < 0 ? body : body.slice(0, split)).replace(/^--- Input ---\n/, "");
  const output = split < 0 ? "" : body.slice(split + "\n--- Output ---\n".length);

  const tools = new Map();
  const changed = new Set();
  let stderr = "";
  let started = false;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      stderr += line + "\n";
      continue;
    }
    started = true;
    if (data.type === "result") {
      run.status = data.is_error || (data.subtype && data.subtype !== "success") ? "failed" : "passed";
      run.durationMs = data.duration_ms || 0;
      run.turns = data.num_turns || 0;
      continue;
    }
    for (const part of data.message?.content || []) {
      if (data.type === "assistant" && part.type === "text" && part.text.trim()) {
        run.events.push({ kind: "text", text: part.text.trim() });
      } else if (data.type === "assistant" && part.type === "tool_use") {
        const { changes, ...tool } = describeTool(part.name, part.input);
        if (changes) changed.add(changes);
        const event = { kind: "tool", name: part.name, ...tool, detail: clip(tool.detail), output: "", error: false };
        tools.set(part.id, event);
        run.events.push(event);
      } else if (data.type === "user" && part.type === "tool_result" && tools.has(part.tool_use_id)) {
        const event = tools.get(part.tool_use_id);
        event.output = clip(resultText(part.content));
        event.error = !!part.is_error;
      }
    }
  }
  if (stderr.trim()) run.events.push({ kind: "tool", name: "Error", label: firstLine(stderr), detail: "", output: clip(stderr.trim()), error: true });
  if (stderr.trim() && run.status === "stopped" && !started) run.status = "failed";
  run.filesChanged = changed.size;
  return run;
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

// Lets the window read a step's log (its readable runs) and save and read its items, as "<prefix>:log",
// "<prefix>:items" and "<prefix>:save-items", and open one agent's raw log file as "<prefix>:open-log"
// (see preload.js). ipcMain is passed in, so this file needs no Electron; openFile defaults to Electron's.
function registerStepLogs(ipcMain, prefix, step, openFile = (file) => require("electron").shell.openPath(file)) {
  ipcMain.handle(`${prefix}:log`, (_event, task) => ({ result: readStepRuns(task, step) }));
  ipcMain.handle(`${prefix}:open-log`, async (_event, task, agentName) => {
    if (!validTask(task) || !validStep(step) || !stepAgents[step].includes(agentName)) return { error: "There is no such log." };
    const file = agentLogFile(task, agentName);
    if (!fs.existsSync(file)) return { error: "There is no such log." };
    const error = await openFile(file);
    return error ? { error } : {};
  });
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

module.exports = { startAgentLog, readStepLog, readStepRuns, parseRun, saveStepItems, readStepItems, registerStepLogs, stepAgents };
