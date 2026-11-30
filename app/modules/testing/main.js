// Running tests: the first step of the product loop for a ready task.
// A new Claude agent, separate from the one that wrote the spec, finds every test
// suite in the project (unit, integration, E2E, ...) and runs it. Its progress is
// sent to the window as "testing:progress" events.
// The agent writes status lines (SUITES:, RUNNING:, RESULT:, see prompts/2-1-run-tests.md).
// They are taken out of its messages and sent as their own events:
//   { kind: "suites", names }        the suites it found, in order
//   { kind: "suite", name, state }   state: "running", "passed" or "failed"
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { askClaude, startAgent } = require("../../shared/claude");
const { chatPrompt } = require("../../shared/chat");
const { projectDir, dataDir, taskExists } = require("../../shared/project");
const { readSpec } = require("../../shared/spec");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const findTestsPromptFile = path.join(promptsDir, "2-0-find-tests.md");
const runTestsPromptFile = path.join(promptsDir, "2-1-run-tests.md");
// Reading and running commands only: no Edit or Write, so it cannot change project files by itself.
const agentTools = ["Bash", "Read", "Glob", "Grep"];
// Finding the suites only reads files.
const findTools = ["Read", "Glob", "Grep"];

const suiteSchema = {
  type: "object",
  properties: { name: { type: "string" }, command: { type: "string" } },
  required: ["name", "command"],
};

// Shape of the answer when the suites are found (without running them).
const findSchema = {
  type: "object",
  properties: { suites: { type: "array", items: suiteSchema } },
  required: ["suites"],
};

// Shape of the agent's final answer.
const testSchema = {
  type: "object",
  properties: {
    passed: { type: "boolean" },
    summary: { type: "string" },
    suites: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, command: { type: "string" }, passed: { type: "boolean" } },
        required: ["name", "command", "passed"],
      },
    },
  },
  required: ["passed", "summary", "suites"],
};

// Sends the status lines in an agent message as suite events, and the rest as text.
function sendText(text, send) {
  const rest = [];
  for (const line of text.split("\n")) {
    const m = line.replace(/[`*]/g, "").match(/^\s*(SUITES|RUNNING|RESULT):\s*(.*?)\s*$/i);
    if (!m) {
      rest.push(line);
      continue;
    }
    const kind = m[1].toUpperCase();
    const parts = m[2].split("|").map((p) => p.trim()).filter(Boolean);
    if (kind === "SUITES") send({ kind: "suites", names: parts });
    else if (kind === "RUNNING" && parts.length) send({ kind: "suite", name: parts.join(" | "), state: "running" });
    else if (kind === "RESULT" && parts.length > 1) {
      const result = parts.pop();
      send({ kind: "suite", name: parts.join(" | "), state: /^pass/i.test(result) ? "passed" : "failed" });
    }
  }
  const remaining = rest.join("\n").trim();
  if (remaining) send({ kind: "text", text: remaining });
}

let agent = null; // the running test agent, if any
let finder = null; // the agent finding the suites, if any: { run, done }
// Chat about the open ready task: it continues the last test run's conversation, if any.
let openTask = ""; // "ready/name"
let chatSession = "";
let chatHasSpec = false; // the spec was already given in chatSession
let chatBusy = false;

// --- Test suites ----------------------------------------------------------------
// The project's suites ([{ name, command }]) are found once, when the app starts, and
// kept in .product-loop/test-suites.json. Each test run saves the suites it ran there.
function suitesFile() {
  return path.join(dataDir(), "test-suites.json");
}

function readSuites() {
  try {
    const suites = JSON.parse(fs.readFileSync(suitesFile(), "utf8"));
    return Array.isArray(suites) ? suites : null;
  } catch {
    return null;
  }
}

function saveSuites(suites) {
  const list = (suites || [])
    .filter((s) => String(s.name || "").trim())
    .map((s) => ({ name: String(s.name).trim(), command: String(s.command || "").trim() }));
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(suitesFile(), JSON.stringify(list, null, 2) + "\n");
  return list;
}

// The saved suites, or a new agent's answer when none are saved yet.
function findSuites() {
  const saved = readSuites();
  if (saved) return Promise.resolve(saved);
  if (finder) return finder.done;
  const run = startAgent(fs.readFileSync(findTestsPromptFile, "utf8"), { cwd: projectDir(), schema: findSchema, tools: findTools });
  const done = run.done.then((answer) => saveSuites(answer.result.suites)).finally(() => (finder = null));
  finder = { run, done };
  return done;
}

function register() {
  // Opens a ready task ("ready/name") and returns its spec as Markdown.
  ipcMain.handle("testing:open-task", (_event, name) => {
    if (!String(name).startsWith("ready/") || !taskExists(name)) return { error: `No ready task named ${name}` };
    openTask = name;
    chatSession = "";
    chatHasSpec = false;
    return { result: readSpec(name), task: name };
  });

  // The project's test suites: [{ name, command }].
  ipcMain.handle("testing:suites", async () => {
    try {
      return { result: await findSuites() };
    } catch (e) {
      return { error: e.message };
    }
  });

  // Runs all of the project's tests. Resolves with { result: { passed, summary, suites } },
  // { stopped: true } when the user stopped it, or { error }.
  ipcMain.handle("testing:run", async (event) => {
    if (agent) return { error: "Tests are already running." };
    const send = (progress) => !event.sender.isDestroyed() && event.sender.send("testing:progress", progress);
    const known = readSuites() || [];
    const list = known.length ? known.map((s) => `- ${s.name}: ${s.command}`).join("\n") : "(none found yet)";
    const prompt = fs.readFileSync(runTestsPromptFile, "utf8").replace("{{suites}}", () => list);
    const run = startAgent(prompt, {
      cwd: projectDir(),
      schema: testSchema,
      tools: agentTools,
      onEvent: (progress) => (progress.kind === "text" ? sendText(progress.text, send) : send(progress)),
    });
    agent = run;
    try {
      const answer = await run.done;
      if (answer.sessionId) chatSession = answer.sessionId;
      if (answer.result.suites?.length) {
        try {
          saveSuites(answer.result.suites);
        } catch {
          // Not saving the list does not change the test result.
        }
      }
      return { result: answer.result };
    } catch (e) {
      return run.stopped ? { stopped: true } : { error: e.message };
    } finally {
      agent = null;
    }
  });

  // A question typed in the chat while no tests are running.
  ipcMain.handle("testing:ask", async (_event, message) => {
    const question = String(message || "").trim();
    if (!question) return { error: "Empty message." };
    if (agent) return { error: "Wait for the tests to finish, or stop them." };
    if (chatBusy) return { error: "Claude is still answering." };
    if (!openTask) return { error: "No task is open." };
    const context = chatHasSpec ? "" : `The task specification:\n\n${readSpec(openTask).trim() || "(none)"}`;
    chatBusy = true;
    try {
      const answer = await askClaude(chatPrompt(question, context), { cwd: projectDir(), sessionId: chatSession });
      chatSession = answer.sessionId;
      chatHasSpec = true;
      return { result: answer.result };
    } catch (e) {
      return { error: e.message };
    } finally {
      chatBusy = false;
    }
  });

  ipcMain.handle("testing:stop", () => {
    stop();
    return {};
  });
}

// Stops the running test agent and the commands it started, if any.
function stop() {
  if (!agent) return;
  agent.stopped = true;
  agent.stop();
}

// Stops every agent of this module (when the app quits).
function stopAll() {
  stop();
  if (finder) finder.run.stop();
}

module.exports = { register, stop: stopAll };
