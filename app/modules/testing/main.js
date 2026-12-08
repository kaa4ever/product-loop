// Running tests: the first step of the product loop for a ready task.
// The "tester" agent (shared/agents.js), separate from the writer agent that wrote the
// spec, runs the test suites configured in the project setup wizard, one at a time.
// Its progress is sent to the window as "testing:progress" events.
// The agent writes status lines (SUITES:, RUNNING:, RESULT:, FAILED:, see prompts/2-1-run-tests.md).
// They are taken out of its messages and sent as their own events:
//   { kind: "suites", names }        the suites it will run, in order
//   { kind: "suite", name, state }   state: "running", "passed" or "failed"
//   { kind: "failure", suite, test, error }   a failing test in a failed suite
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { agent, webTools } = require("../../shared/agents");
const { chatPrompt } = require("../../shared/chat");
const { readConfig, taskExists } = require("../../shared/project");
const { readSpec } = require("../../shared/spec");
const { registerStepLogs } = require("../../shared/logs");
const { followUpOf, followUpChain, withFollowUpContext } = require("../../shared/follow-up");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const runTestsPromptFile = path.join(promptsDir, "2-1-run-tests.md");
const tester = agent("tester");
// Answering chat questions only reads files: no Bash.
const readTools = ["Read", "Glob", "Grep"];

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
    const m = line.replace(/[`*]/g, "").match(/^\s*(SUITES|RUNNING|RESULT|FAILED):\s*(.*?)\s*$/i);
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
    } else if (kind === "FAILED" && parts.length) {
      // The error may itself contain "|": everything after the test name is the error.
      const [suite, test = "", ...error] = parts;
      send({ kind: "failure", suite, test, error: error.join(" | ") });
    }
  }
  const remaining = rest.join("\n").trim();
  if (remaining) send({ kind: "text", text: remaining });
}

let testRun = null; // the running test agent, if any
// Chat about the open ready task: it continues the tester's last test run conversation, if any.
let openTask = ""; // "ready/name" or "completed/name"
let chatSession = "";
let chatHasSpec = false; // the spec was already given in chatSession
let chatBusy = false;

// The project's test suites ([{ name, command }]) are set in the project setup wizard
// (modules/setup/) and saved in .product-loop/config.json. A test run runs exactly these.
function configuredSuites() {
  return readConfig()?.testSuites || [];
}

function register() {
  // Opens a ready or completed task ("ready/name", "completed/name") and returns its spec as Markdown, and the
  // completed task it follows up (followUpOf), if any.
  ipcMain.handle("testing:open-task", (_event, name) => {
    if (!/^(ready|completed)\//.test(String(name)) || !taskExists(name)) return { error: `No ready or completed task named ${name}` };
    openTask = name;
    chatSession = "";
    chatHasSpec = false;
    const parent = followUpOf(name);
    return { result: readSpec(name), task: name, ...(parent && { followUpOf: parent }) };
  });

  // The project's configured test suites: [{ name, command }].
  ipcMain.handle("testing:suites", () => ({ result: configuredSuites() }));

  // Runs the project's configured test suites for a task ("ready/name"; its raw input and output are added
  // to the tester's log in the task folder). Resolves with { result: { passed, summary, suites } },
  // { stopped: true } when the user stopped it, or { error }.
  ipcMain.handle("testing:run", async (event, task) => {
    if (testRun) return { error: "Tests are already running." };
    const suites = configuredSuites();
    if (!suites.length) return { error: "No test suites are configured. Add them in Project setup." };
    const send = (progress) => !event.sender.isDestroyed() && event.sender.send("testing:progress", progress);
    const list = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
    // The tester of a follow-up task is told where to find the tasks it follows up.
    const prompt = withFollowUpContext(fs.readFileSync(runTestsPromptFile, "utf8").replace("{{suites}}", () => list), followUpChain(task));
    const run = tester.start(prompt, {
      schema: testSchema,
      onEvent: (progress) => (progress.kind === "text" ? sendText(progress.text, send) : send(progress)),
      ...(task && { log: { task, step: "test" } }),
    });
    testRun = run;
    try {
      const answer = await run.done;
      if (answer.sessionId) chatSession = answer.sessionId;
      return { result: answer.result };
    } catch (e) {
      return run.stopped ? { stopped: true } : { error: e.message };
    } finally {
      testRun = null;
    }
  });

  // A question typed in the chat while no tests are running.
  ipcMain.handle("testing:ask", async (_event, message) => {
    const question = String(message || "").trim();
    if (!question) return { error: "Empty message." };
    if (testRun) return { error: "Wait for the tests to finish, or stop them." };
    if (chatBusy) return { error: "Claude is still answering." };
    if (!openTask) return { error: "No task is open." };
    const context = chatHasSpec ? "" : `The task specification:\n\n${readSpec(openTask).trim() || "(none)"}`;
    chatBusy = true;
    try {
      const answer = await tester.ask(chatPrompt(question, context), { sessionId: chatSession, tools: [...readTools, ...webTools] });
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

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "testing", "test");
}

// Stops the running test agent and the commands it started, if any.
function stop() {
  if (!testRun) return;
  testRun.stopped = true;
  testRun.stop();
}

module.exports = { register, stop };
