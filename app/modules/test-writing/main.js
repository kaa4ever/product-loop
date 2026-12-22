// Writing failing tests: the step after "Run test suite" for a ready task, the "red" step of
// test-driven development. It starts when all configured test suites have passed.
//   1. The "test-writer" agent reads the task's spec, updates (or deletes) the existing tests that check
//      behaviour the task changes, and writes new tests for what they do not cover, in the configured
//      suites (prompts/3-1-write-failing-tests.md). It changes test files only. The implementer may not
//      change tests, so an existing test that checks the old behaviour must be updated here.
//   2. A separate "tester" agent runs the suites and checks that each new and updated test fails, and fails
//      because the behaviour is missing, and that no other test fails (prompts/3-2-verify-failing-tests.md).
// The step succeeds when both hold. The tests are then listed in <task folder>/2-failing-tests.md,
// for the next step of the loop. A purely visual task (styling, layout, icons, or showing/hiding UI that no suite renders) needs no new
// tests: when the writer writes none and says the task is visual only, the step succeeds without step 2, with an empty list.
// The same holds when the writer writes none and lists the behaviour the configured suites cannot test, with the reason
// (for example, a mobile app whose only suite is a linter). Untested behaviour is listed in 2-failing-tests.md under
// "Not tested", so the Implement, UA Testing and Code Review steps know that no test covers it.
// Progress is sent to the window as "test-writing:progress" events: the agents' own events
// (text, tool, output), plus { kind: "phase", phase: "writing" | "verifying" } and
// { kind: "tests", tests } once the tests are written.
const { ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath, taskType } = require("../../shared/project");
const { readSpec, failingTestsFileName } = require("../../shared/spec");
const { registerStepLogs } = require("../../shared/logs");
const { testFields, verifySchema, combine, testLine, testList } = require("./tests");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const writePromptFile = path.join(promptsDir, "3-1-write-failing-tests.md");
// Added to the writer's prompt for a bug task: at least one failing test for the bug.
const bugTaskPromptFile = path.join(promptsDir, "3-1-bug-task.md");
const verifyPromptFile = path.join(promptsDir, "3-2-verify-failing-tests.md");
const testsFileName = failingTestsFileName;
const writer = agent("test-writer");
const tester = agent("tester");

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
    untested: {
      type: "array",
      items: {
        type: "object",
        properties: { behaviour: { type: "string" }, reason: { type: "string" } },
        required: ["behaviour", "reason"],
      },
    },
  },
  required: ["summary", "tests", "removed", "visualOnly", "untested"],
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

// One line per untested behaviour. A "|" would make the line look like a test line to implement.js, which
// reads the test files from 2-failing-tests.md, so it is replaced.
const untestedLine = (u) => `- ${u.behaviour.trim().replace(/[.\s]+$/, "")}: ${u.reason.trim()}`.replace(/\s+/g, " ").replaceAll("|", "/");

// Why the task has no failing tests: purely visual, or nothing in it can be tested with the configured suites.
const noTestsLine = (visualOnly) =>
  visualOnly
    ? "None. The task is purely visual, so no new tests were written. Every existing test must still pass once the task is done."
    : "None. The configured test suites cannot test what the task asks for (see Not tested), so no new tests were written. Every existing test must still pass once the task is done.";

function saveTests(task, { tests, removed, untested = [], visualOnly = false, summary }) {
  const lines = [
    "# Failing tests",
    "",
    ...(tests.length
      ? [
          "Written or updated before the task was built. Each one fails now and must pass once the task is done.",
          "",
          ...tests.map(testLine),
        ]
      : [noTestsLine(visualOnly)]),
    "",
    ...(untested.length ? ["## Not tested", "", "Behaviour the specification asks for that the configured test suites cannot test. No test checks it: build and check it from the specification.", "", ...untested.map(untestedLine), ""] : []),
    ...(removed.length ? ["## Removed tests", "", "Existing tests deleted because the task removes the behaviour they checked.", "", ...removed.map((r) => `- ${r}`), ""] : []),
    "## Summary",
    "",
    summary.trim(),
    "",
  ];
  fs.writeFileSync(path.join(taskPath(task), testsFileName), lines.join("\n"));
}

// The writer's prompt, with the note for a bug task at the end; a feature task's prompt is left as it is.
function withTaskTypeNote(task, prompt) {
  if (taskType(task) !== "bug") return prompt;
  return `${prompt.trimEnd()}\n\n${fs.readFileSync(bugTaskPromptFile, "utf8").trim()}\n`;
}

function register() {
  // Writes failing tests for a ready task ("ready/name") and checks that they fail.
  // Resolves with { result: { ok, summary, tests: [{ suite, file, name, scenario, change, state, reason }], removed, otherFailures, visualOnly, untested } },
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
      const writePrompt = withTaskTypeNote(
        task,
        fs.readFileSync(writePromptFile, "utf8").replace("{{spec}}", () => spec).replace("{{suites}}", () => suiteList),
      );
      const written = await runAgent(writer, writePrompt, { schema: writeSchema, onEvent: send, log });
      const tests = written.tests || [];
      const removed = written.removed || [];
      const untested = (written.untested || []).filter((u) => u.behaviour?.trim() && u.reason?.trim());
      if (!tests.length) {
        // A purely visual task needs no failing tests, and neither does one whose behaviour the suites cannot
        // test, when the writer says what and why. Any other task without tests is not ready.
        const visualOnly = written.visualOnly === true;
        const ok = visualOnly || untested.length > 0;
        if (ok) saveTests(task, { tests: [], removed, untested, visualOnly, summary: written.summary });
        return { result: { ok, visualOnly, untested, summary: written.summary, tests: [], removed, otherFailures: [] } };
      }
      send({ kind: "tests", tests });

      send({ kind: "phase", phase: "verifying" });
      const verifyPrompt = fs.readFileSync(verifyPromptFile, "utf8").replace("{{suites}}", () => suiteList).replace("{{tests}}", () => testList(tests));
      const verified = await runAgent(tester, verifyPrompt, { schema: verifySchema, onEvent: send, log });

      const result = combine(tests, verified);
      const otherFailures = verified.otherFailures || [];
      // Ready when at least one test fails as it should and none is broken. A test that already passes
      // (e.g. a guard that realistic values stay valid) is allowed: the Implement step must keep it passing.
      const ok = result.some((t) => t.state === "red") && !result.some((t) => t.state === "broken") && !otherFailures.length;
      const summary = `${written.summary.trim()}\n\n${verified.summary.trim()}`;
      if (ok) saveTests(task, { tests, removed, untested, summary });
      return { result: { ok, summary, tests: result, removed, otherFailures, untested } };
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
