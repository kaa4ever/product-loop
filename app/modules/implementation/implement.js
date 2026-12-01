// Implementation: the step after "Write failing tests" for a ready task, the "green" step of
// test-driven development. It starts when the failing tests are written (<task folder>/2-failing-tests.md).
//   1. The "implementer" agent reads the spec and the failing tests and writes the source code
//      (prompts/4-1-implement.md). It does not ask questions.
//   2. A separate "tester" agent runs all configured suites (prompts/4-2-run-tests.md). Both the existing
//      tests and the task's new tests must pass.
//   3. If any test fails, the implementer fixes the code in the same conversation
//      (prompts/4-3-fix-failing-tests.md), and the tester runs the suites again. After maxFixRounds
//      rounds of fixing and testing, the step fails.
// Both agents' raw input and output is added to their logs in the task folder (shared/logs.js).
// The implementer may change source code only. Before each test run, any test file it changed is put
// back as it was when the step started (shared/snapshot.js), and it is told so.
// When all tests pass, what was built and the source files it changed are saved in
// <task folder>/3-implementation.md (shared/spec.js), for the Review step.
// When the user stops the step, every change made since the step started is rolled back.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "implementation:progress" events):
//   { kind: "phase", phase: "writing" | "testing" | "fixing", round }   a new item in the step
//   { kind: "tests", passed, failures }                                 how a test run ended
//   { kind: "text", text }                                              the implementer's messages
//   { kind: "note", text }                                              a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath, projectDir } = require("../../shared/project");
const { readSpec, failingTestsFileName, writeImplementation } = require("../../shared/spec");
const { takeSnapshot, changedSince, restore, isTestFile } = require("../../shared/snapshot");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const implementPromptFile = path.join(promptsDir, "4-1-implement.md");
const testPromptFile = path.join(promptsDir, "4-2-run-tests.md");
const fixPromptFile = path.join(promptsDir, "4-3-fix-failing-tests.md");
const maxFixRounds = 10;
const implementer = agent("implementer");
const tester = agent("tester");

const summarySchema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
const testSchema = {
  type: "object",
  properties: { passed: { type: "boolean" }, summary: { type: "string" }, failures: { type: "array", items: { type: "string" } } },
  required: ["passed", "summary", "failures"],
};

let snapshot = null; // the project as it was when the step started, while the step runs
let current = null; // the running agent, if any
let stopping = false; // stop was asked for: no new agent starts

// Runs one agent and resolves with its answer ({ result, sessionId }). Throws { stopped: true } when stopped.
async function runAgent(who, prompt, opts) {
  if (stopping) throw { stopped: true };
  const run = who.start(prompt, opts);
  current = run;
  try {
    return await run.done;
  } catch (e) {
    if (run.stopped || stopping) throw { stopped: true };
    throw e;
  } finally {
    current = null;
  }
}

// The files in the failing tests list (`- suite | \`file\` | name: scenario`), relative to the project folder.
function listedTestFiles(failingTests) {
  return [...failingTests.matchAll(/^- [^|\n]*\|\s*`([^`]+)`/gm)].map((m) => path.normalize(m[1]));
}

// Puts back every test file changed since the step started. Returns the files it put back.
function putBackTestFiles(snap, listed) {
  const touched = changedSince(snap).filter((f) => isTestFile(f) || listed.has(path.normalize(f)));
  return restore(snap, touched);
}

const fill = (file, values) =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, () => v), fs.readFileSync(file, "utf8"));

// Runs the tests, and while they fail lets the implementer (conversation sessionId) fix them, up to
// maxFixRounds rounds. Test files the implementer changed are put back before each run.
// runAgent runs one agent for the calling step (so that step can stop it).
// Resolves with { ok, summary, failures, summaries: [the implementer's fix summaries], sessionId }.
async function buildUntilGreen({ runAgent, send, snap, listed, sessionId, suiteList, failingTests, log, onEvent }) {
  const testPrompt = fill(testPromptFile, { suites: suiteList, tests: failingTests });
  const summaries = [];
  for (let round = 0; ; round++) {
    const touched = putBackTestFiles(snap, listed);
    if (touched.length) send({ kind: "note", text: `The implementer changed test files, which it may not do. They were put back: ${touched.join(", ")}` });

    send({ kind: "phase", phase: "testing" });
    const run = (await runAgent(tester, testPrompt, { schema: testSchema, log })).result;
    const failures = run.failures || [];
    const passed = run.passed && !failures.length;
    send({ kind: "tests", passed, failures: failures.length });
    if (passed) return { ok: true, summary: run.summary, failures: [], summaries, sessionId };
    if (round === maxFixRounds) return { ok: false, summary: run.summary, failures, summaries, sessionId };

    send({ kind: "phase", phase: "fixing", round: round + 1 });
    const violation = touched.length
      ? `\nYou changed these test files, which you may not do. They were put back as they were: ${touched.join(", ")}\n`
      : "";
    const fixPrompt = fill(fixPromptFile, {
      round: String(round + 1),
      rounds: String(maxFixRounds),
      failures: (failures.length ? failures : [run.summary]).map((f) => `- ${f}`).join("\n"),
      violation,
    });
    const answer = await runAgent(implementer, fixPrompt, { schema: summarySchema, sessionId, onEvent, log });
    sessionId = answer.sessionId || sessionId;
    summaries.push(answer.result.summary.trim());
  }
}

// Implements a ready task ("ready/name") until all tests pass. Resolves with
// { result: { ok, summary, failures } }, { stopped: true, rolledBack: [files] | rollbackError } or { error }.
async function implementTask(task, send = () => {}) {
  if (snapshot) return { error: "The task is already being implemented." };
  if (!String(task).startsWith("ready/") || !taskExists(task)) return { error: `No ready task named ${task}` };
  const suites = readConfig()?.testSuites || [];
  if (!suites.length) return { error: "No test suites are configured. Add them in Project setup." };
  const spec = readSpec(task).trim();
  if (!spec) return { error: "This task has no specification." };
  let failingTests;
  try {
    failingTests = fs.readFileSync(path.join(taskPath(task), failingTestsFileName), "utf8").trim();
  } catch {
    return { error: "The failing tests for this task have not been written yet." };
  }
  let snap;
  try {
    snap = takeSnapshot(projectDir());
  } catch (e) {
    return { error: e.message };
  }
  snapshot = snap;
  stopping = false;

  // Only the implementer's own messages reach the chat: no tool calls or command output.
  const onEvent = (p) => p.kind === "text" && send(p);
  const log = { task, step: "implement" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  try {
    send({ kind: "phase", phase: "writing" });
    const implementPrompt = fill(implementPromptFile, { spec, tests: failingTests, suites: suiteList });
    const answer = await runAgent(implementer, implementPrompt, { schema: summarySchema, onEvent, log });
    const summaries = [answer.result.summary.trim()];
    const done = await buildUntilGreen({ runAgent, send, snap, listed, sessionId: answer.sessionId, suiteList, failingTests, log, onEvent });
    summaries.push(...done.summaries);
    if (!done.ok) return { result: { ok: false, summary: done.summary, failures: done.failures } };
    writeImplementation(task, summaries.join("\n\n"), changedSince(snap).filter((f) => !isTestFile(f) && !listed.has(path.normalize(f))));
    return { result: { ok: true, summary: summaries.join("\n\n"), failures: [] } };
  } catch (e) {
    if (!e?.stopped) return { error: e.message };
    try {
      return { stopped: true, rolledBack: restore(snap) };
    } catch (err) {
      return { stopped: true, rollbackError: err.message };
    }
  } finally {
    snapshot = null;
    stopping = false;
  }
}

// True while a task is being implemented.
const running = () => Boolean(snapshot);

// Stops the running agent and the commands it started. The run then rolls its changes back.
function stop() {
  if (!snapshot) return;
  stopping = true;
  if (current) {
    current.stopped = true;
    current.stop();
  }
}

// When the app quits: stops the step and rolls its changes back at once, without waiting for the run to end.
function stopAndRollBack() {
  if (!snapshot) return;
  stop();
  try {
    restore(snapshot);
  } catch {
    // Nothing more can be done while quitting.
  }
}

module.exports = { implementTask, running, stop, stopAndRollBack, maxFixRounds, buildUntilGreen, listedTestFiles, fill, summarySchema };
