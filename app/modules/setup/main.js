// Project setup: the wizard shown when a project is opened for the first time, and again
// from the "Project setup" button in the task list. Its pages:
//   Test configuration: the "tester" agent scans the project for test suites
//   (prompts/2-0-find-tests.md); the user edits the list before it is saved.
//   When the project has no tests, "Create test suite" lets the "test-builder" agent suggest
//   suites (prompts/2-0-1-suggest-test-suites.md) and, once the user accepts, create them in
//   the project code (prompts/2-0-2-create-test-suites.md), continuing the same conversation.
//   Services: what the suites need to be running (a Docker container, a database, ...), with a check and a start
//   command each; the "tester" agent suggests them from the suites (prompts/2-0-3-find-services.md). The loop
//   starts them before the tests run (modules/services/).
//   Sentry: an optional sentry.io token, so Sentry issues can be debugged from a draft's chat.
// The result is saved in .product-loop/config.json (shared/project.js); the Sentry token is not, it is
// kept encrypted on this computer (shared/secrets.js).
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, saveConfig, cleanSuites } = require("../../shared/project");
const { cleanServices } = require("../../shared/services");
const { testSentryToken } = require("../../shared/sentry");
const secrets = require("../../shared/secrets");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const findTestsPromptFile = path.join(promptsDir, "2-0-find-tests.md");
const suggestPromptFile = path.join(promptsDir, "2-0-1-suggest-test-suites.md");
const createPromptFile = path.join(promptsDir, "2-0-2-create-test-suites.md");
const findServicesPromptFile = path.join(promptsDir, "2-0-3-find-services.md");
const tester = agent("tester");
const builder = agent("test-builder");
// Scanning and suggesting only read files: no Bash, no edits.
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

const findServicesSchema = {
  type: "object",
  properties: {
    services: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, check: { type: "string" }, start: { type: "string" } },
        required: ["name", "check", "start"],
      },
    },
  },
  required: ["services"],
};

const suggestSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    suites: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, framework: { type: "string" }, command: { type: "string" }, covers: { type: "string" } },
        required: ["name", "framework", "command", "covers"],
      },
    },
  },
  required: ["summary", "suites"],
};

const createSchema = {
  type: "object",
  properties: {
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
  required: ["summary", "suites"],
};

let scan = null; // the agent scanning for suites, if any: { run, done }
let serviceScan = null; // the agent looking for services, if any
let builderRun = null; // the running test-builder agent, if any
let builderSession = ""; // the conversation in which the suites were suggested

// Scans the project for test suites: [{ name, command }]. A second call while a scan
// runs gets the same answer.
function scanSuites() {
  if (scan) return scan.done;
  const run = tester.start(fs.readFileSync(findTestsPromptFile, "utf8"), { schema: findSchema, tools: readTools });
  const done = run.done.then((answer) => answer.result.suites || []).finally(() => (scan = null));
  scan = { run, done };
  return done;
}

// Runs the test-builder agent and sends its progress to the window.
// Resolves with { result }, { stopped: true } or { error }.
async function runBuilder(event, prompt, opts) {
  if (builderRun) return { error: "The test builder is already working." };
  const send = (progress) => !event.sender.isDestroyed() && event.sender.send("setup:builder-progress", progress);
  const run = builder.start(prompt, { ...opts, onEvent: send });
  builderRun = run;
  try {
    const answer = await run.done;
    builderSession = answer.sessionId;
    return { result: answer.result };
  } catch (e) {
    return run.stopped ? { stopped: true } : { error: e.message };
  } finally {
    builderRun = null;
  }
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

  // Looks for the services the suites ([{ name, command }]) need: { result: [{ name, check, start }] } or { error }.
  ipcMain.handle("setup:scan-services", async (_event, suites) => {
    const list = cleanSuites(suites).map((s) => `- ${s.name}: ${s.command}`).join("\n");
    if (!list) return { result: [] };
    if (serviceScan) return { error: "Already looking for services." };
    const prompt = fs.readFileSync(findServicesPromptFile, "utf8").replace("{{suites}}", () => list);
    serviceScan = tester.start(prompt, { schema: findServicesSchema, tools: readTools });
    try {
      const answer = await serviceScan.done;
      return { result: cleanServices(answer.result.services) };
    } catch (e) {
      return { error: e.message };
    } finally {
      serviceScan = null;
    }
  });

  // Reads the project and suggests test suites to create. Starts a new conversation.
  ipcMain.handle("setup:suggest-suites", (event) => {
    builderSession = "";
    return runBuilder(event, fs.readFileSync(suggestPromptFile, "utf8"), { schema: suggestSchema, tools: readTools });
  });

  // Creates the accepted suites ([{ name, framework, command, covers }]) in the project code,
  // continuing the conversation in which they were suggested.
  ipcMain.handle("setup:create-suites", async (event, suites) => {
    const list = (Array.isArray(suites) ? suites : [])
      .map((s) => `- ${s.name} (${s.framework}), run with \`${s.command}\`: ${s.covers}`)
      .join("\n");
    if (!list) return { error: "No test suites were accepted." };
    const prompt = fs.readFileSync(createPromptFile, "utf8").replace("{{suites}}", () => list);
    const data = await runBuilder(event, prompt, { schema: createSchema, sessionId: builderSession });
    if (!data.result) return data;
    // The suites now exist in the project code, so they are saved right away, after any
    // suite already saved: closing the wizard must not lose them.
    try {
      const config = readConfig() || {};
      const saved = config.testSuites || [];
      const names = new Set(saved.map((s) => s.name.toLowerCase()));
      const added = cleanSuites(data.result.suites).filter((s) => !names.has(s.name.toLowerCase()));
      return { result: data.result, config: saveConfig({ ...config, testSuites: [...saved, ...added] }) };
    } catch (e) {
      return { error: `The suites were created, but could not be saved: ${e.message}` };
    }
  });

  ipcMain.handle("setup:stop-builder", () => {
    stopBuilder();
    return {};
  });

  ipcMain.handle("setup:save", (_event, config) => {
    try {
      return { result: saveConfig(config) };
    } catch (e) {
      return { error: e.message };
    }
  });

  // --- Sentry token ---
  // Whether a token is saved for the project on this computer: { result: true | false }. The token itself
  // never goes back to the window.
  ipcMain.handle("setup:sentry-token-saved", () => ({ result: Boolean(secrets.readSentryToken()) }));

  // Checks a token with Sentry: { result: { organization } } or { error, kind }.
  ipcMain.handle("setup:test-sentry-token", (_event, token) => {
    const value = String(token || "").trim();
    if (!value) return { error: "Paste a token first.", kind: "auth" };
    return testSentryToken(value);
  });

  ipcMain.handle("setup:save-sentry-token", (_event, token) => {
    try {
      secrets.saveSentryToken(token);
      return {};
    } catch (e) {
      return { error: e.message };
    }
  });

  ipcMain.handle("setup:remove-sentry-token", () => {
    try {
      secrets.removeSentryToken();
      return {};
    } catch (e) {
      return { error: e.message };
    }
  });
}

function stopBuilder() {
  if (!builderRun) return;
  builderRun.stopped = true;
  builderRun.stop();
}

// Stops a running scan and the test builder (when the app quits).
function stop() {
  if (scan) scan.run.stop();
  serviceScan?.stop();
  stopBuilder();
}

module.exports = { register, stop };
