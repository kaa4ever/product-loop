// Writing failing tests: the step after "Run test suite" for a ready task, the "red" step of
// test-driven development. It starts when all configured test suites have passed.
//   1. The "test-writer" agent reads the task's spec, updates (or deletes) the existing tests that check
//      behaviour the task changes, and writes new tests for what they do not cover, in the configured
//      suites (prompts/3-1-write-failing-tests.md). It changes test files only. The implementer may not
//      change tests, so an existing test that checks the old behaviour must be updated here.
//   2. A separate "tester" agent runs the suites and checks that each new and updated test fails, and fails
//      because the behaviour is missing, and that no other test fails (prompts/3-2-verify-failing-tests.md).
// The step succeeds when both hold. The tests are then listed in <task folder>/2-failing-tests.md,
// for the next step of the loop. A purely visual task (styling, layout, icons) needs no new tests: when the
// writer writes none and says the task is visual only, the step succeeds without step 2, with an empty list.
// Progress is sent to the window as "test-writing:progress" events: the agents' own events
// (text, tool, output), plus { kind: "phase", phase: "writing" | "verifying" } and
// { kind: "tests", tests } once the tests are written.
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath } = require("../../shared/project");
const { readSpec, failingTestsFileName } = require("../../shared/spec");
const { registerStepLogs } = require("../../shared/logs");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const writePromptFile = path.join(promptsDir, "3-1-write-failing-tests.md");
const verifyPromptFile = path.join(promptsDir, "3-2-verify-failing-tests.md");
const testsFileName = failingTestsFileName;
const writer = agent("test-writer");
const tester = agent("tester");

const testFields = { suite: { type: "string" }, file: { type: "string" }, name: { type: "string" } };

const writeSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    tests: {
      type: "array",
      items: {
        type: "object",
        properties: { ...testFields, scenario: { type: "string" }, change: { type: "string", enum: ["new", "updated"] } },
        required: ["suite", "file", "name", "scenario", "change"],
      },
    },
    removed: { type: "array", items: { type: "string" } },
    visualOnly: { type: "boolean" },
  },
  required: ["summary", "tests", "removed", "visualOnly"],
};

const verifySchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    tests: {
      type: "array",
      items: {
        type: "object",
        properties: { ...testFields, failed: { type: "boolean" }, rightReason: { type: "boolean" }, reason: { type: "string" } },
        required: ["suite", "file", "name", "failed", "rightReason", "reason"],
      },
    },
    otherFailures: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "tests", "otherFailures"],
};

let current = null; // the running agent, if any

// Runs one agent and resolves with its final answer. Throws { stopped: true } when stopped.
async function runAgent(who, prompt, opts) {
  const run = who.start(prompt, opts);
  current = run;
  try {
    return (await run.done).result;
  } catch (e) {
    if (run.stopped) throw { stopped: true };
    throw e;
  } finally {
    current = null;
  }
}

const key = (t) => `${t.file}\n${t.name}`.trim().toLowerCase();

// Joins what was written with how it ran. Each test gets a state:
// "red" (fails because the behaviour is missing: what we want), "passed" or "broken" (fails for another reason).
function combine(written, verified) {
  const found = new Map(verified.tests.map((t) => [key(t), t]));
  return written.map((t) => {
    const v = found.get(key(t));
    if (!v) return { ...t, state: "broken", reason: "Not found in the test output." };
    const state = !v.failed ? "passed" : v.rightReason ? "red" : "broken";
    return { ...t, state, reason: v.reason };
  });
}

function saveTests(task, tests, removed, summary) {
  const lines = [
    "# Failing tests",
    "",
    ...(tests.length
      ? [
          "Written or updated before the task was built. Each one fails now and must pass once the task is done.",
          "",
          ...tests.map((t) => `- ${t.suite} | \`${t.file}\` | ${t.name}: ${t.change === "updated" ? "(updated) " : ""}${t.scenario}`),
        ]
      : ["None. The task is purely visual, so no new tests were written. Every existing test must still pass once the task is done."]),
    "",
    ...(removed.length ? ["## Removed tests", "", "Existing tests deleted because the task removes the behaviour they checked.", "", ...removed.map((r) => `- ${r}`), ""] : []),
    "## Summary",
    "",
    summary.trim(),
    "",
  ];
  fs.writeFileSync(path.join(taskPath(task), testsFileName), lines.join("\n"));
}

function register() {
  // Writes failing tests for a ready task ("ready/name") and checks that they fail.
  // Resolves with { result: { ok, summary, tests: [{ suite, file, name, scenario, change, state, reason }], removed, otherFailures, visualOnly } },
  // { stopped: true } or { error }.
  ipcMain.handle("test-writing:run", async (event, task) => {
    if (current) return { error: "Failing tests are already being written." };
    if (!String(task).startsWith("ready/") || !taskExists(task)) return { error: `No ready task named ${task}` };
    const suites = readConfig()?.testSuites || [];
    if (!suites.length) return { error: "No test suites are configured. Add them in Project setup." };
    const spec = readSpec(task).trim();
    if (!spec) return { error: "This task has no specification." };

    const send = (progress) => !event.sender.isDestroyed() && event.sender.send("test-writing:progress", progress);
    const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
    const log = { task, step: "write-tests" }; // both agents' raw input and output, in their logs in the task folder
    try {
      send({ kind: "phase", phase: "writing" });
      const writePrompt = fs.readFileSync(writePromptFile, "utf8").replace("{{spec}}", () => spec).replace("{{suites}}", () => suiteList);
      const written = await runAgent(writer, writePrompt, { schema: writeSchema, onEvent: send, log });
      const tests = written.tests || [];
      const removed = written.removed || [];
      if (!tests.length) {
        // A purely visual task needs no failing tests; any other task without tests is not ready.
        const visualOnly = written.visualOnly === true;
        if (visualOnly) saveTests(task, [], removed, written.summary);
        return { result: { ok: visualOnly, visualOnly, summary: written.summary, tests: [], removed, otherFailures: [] } };
      }
      send({ kind: "tests", tests });

      send({ kind: "phase", phase: "verifying" });
      const testList = tests.map((t) => `- ${t.suite} | ${t.file} | ${t.name}`).join("\n");
      const verifyPrompt = fs.readFileSync(verifyPromptFile, "utf8").replace("{{suites}}", () => suiteList).replace("{{tests}}", () => testList);
      const verified = await runAgent(tester, verifyPrompt, { schema: verifySchema, onEvent: send, log });

      const result = combine(tests, verified);
      const otherFailures = verified.otherFailures || [];
      const ok = result.every((t) => t.state === "red") && !otherFailures.length;
      const summary = `${written.summary.trim()}\n\n${verified.summary.trim()}`;
      if (ok) saveTests(task, tests, removed, summary);
      return { result: { ok, summary, tests: result, removed, otherFailures } };
    } catch (e) {
      return e?.stopped ? { stopped: true } : { error: e.message };
    }
  });

  ipcMain.handle("test-writing:stop", () => {
    stop();
    return {};
  });

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "test-writing", "write-tests");
}

// Stops the running agent and the commands it started, if any.
function stop() {
  if (!current) return;
  current.stopped = true;
  current.stop();
}

module.exports = { register, stop, testsFileName };
