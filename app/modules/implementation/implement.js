// Implementation: the step after "Write failing tests" for a ready task, the "green" step of
// test-driven development. It starts when the failing tests are written (<task folder>/2-failing-tests.md).
//   1. The "implementer" agent reads the spec and the failing tests and writes the source code
//      (prompts/4-1-implement.md). It does not ask questions.
//      When a reviewer sent the task back (pending rework, shared/rework.js), a new implementer conversation
//      builds from the reviewer's findings instead: prompts/6-4-address-review.md after Code Review,
//      prompts/5-4-fix-bugs.md after UA Testing.
//   2. A separate "tester" agent runs all configured suites (prompts/4-2-run-tests.md). Both the existing
//      tests and the task's new tests must pass.
//   3. If any test fails, the implementer fixes the code in the same conversation
//      (prompts/4-3-fix-failing-tests.md), and the tester runs the suites again. After maxFixRounds
//      rounds of fixing and testing, the step fails.
// Both agents' raw input and output is added to their logs in the task folder (shared/logs.js).
// The implementer may change source code only. Before each test run, any test file it changed is put
// back as it was when the step started (shared/snapshot.js), and it is told so.
// Git (shared/git.js): each fix round that leaves changes is committed once its test run is done
// ("<prefix>Implement - Fix tests"), and when all tests pass the step commits "<prefix>Implement". The prefix
// names the reviewer that sent the task back ("Code Review: ", "UA Testing: "), if any.
// When all tests pass, what was built and the source files it changed are saved in
// <task folder>/3-implementation.md (shared/spec.js), for the reviewers, and the pending rework is cleared.
// When the user stops the step, the branch goes back to the commit it was on when the step started: the
// step's commits and its uncommitted changes are undone. The task folder keeps its files.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "implementation:progress" events):
//   { kind: "rework", from }                                            building a reviewer's rework
//   { kind: "phase", phase: "writing" | "testing" | "fixing", round }   a new item in the step
//   { kind: "tests", passed, failures }                                 how a test run ended
//   { kind: "commit", message }                                         a commit was made
//   { kind: "text", text }                                              the implementer's messages
//   { kind: "note", text }                                              a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath, projectDir } = require("../../shared/project");
const { readSpec, failingTestsFileName, writeImplementation, addToImplementation } = require("../../shared/spec");
const { takeSnapshot, changedSince, restore, isTestFile } = require("../../shared/snapshot");
const gitRepo = require("../../shared/git");
const rework = require("../../shared/rework");
const { trace, brief } = require("../../shared/trace");
const { findingTests } = require("../test-writing/finding-tests");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const implementPromptFile = path.join(promptsDir, "4-1-implement.md");
const testPromptFile = path.join(promptsDir, "4-2-run-tests.md");
const fixPromptFile = path.join(promptsDir, "4-3-fix-failing-tests.md");
const reworkPromptFiles = {
  review: path.join(promptsDir, "6-4-address-review.md"),
  uat: path.join(promptsDir, "5-4-fix-bugs.md"),
};
const reworkHeadings = { review: "After review", uat: "After UA Testing" };
const maxFixRounds = 10;
const implementer = agent("implementer");
const tester = agent("tester");

const summarySchema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
// Building a reviewer's rework, the implementer also says what it did about each finding (for the loop trace).
const reworkSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    fixes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          finding: { type: "string" },
          outcome: { type: "string", enum: ["fixed", "partly fixed", "not fixed"] },
          reason: { type: "string" },
        },
        required: ["finding", "outcome", "reason"],
      },
    },
  },
  required: ["summary", "fixes"],
};
const testSchema = {
  type: "object",
  properties: { passed: { type: "boolean" }, summary: { type: "string" }, failures: { type: "array", items: { type: "string" } } },
  required: ["passed", "summary", "failures"],
};

let started = null; // { task, commit, snap } while the step runs: commit is HEAD when it started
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

const bullets = (items) => items.map((i) => `- ${i}`).join("\n");
const issueLine = (i) => `${i.kind} | \`${i.file}\` | ${i.problem}`;
const bugLine = (b) => `${b.kind} | \`${b.file}\` | ${b.title}`;
// The bug specifications, numbered, each under its own heading, with the failing tests UA Testing wrote for
// it (b.tests: "suite | `file` | name" lines), or why it has none (b.untested).
const bugSpecs = (bugs) =>
  bugs.map((b, i) => [`### Bug ${i + 1}: ${b.title}`, `${b.kind} · \`${b.file}\``, String(b.specification || "").trim(), findingTests(b)].filter(Boolean).join("\n\n")).join("\n\n");
// Code Review's issues, numbered, with the failing tests written for each, or why it has none.
const issueList = (issues) =>
  issues.map((issue, i) => [`### Issue ${i + 1}: ${issue.kind} · \`${issue.file}\``, String(issue.problem || "").trim(), findingTests(issue)].filter(Boolean).join("\n\n")).join("\n\n");

const fill = (file, values) =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, () => v), fs.readFileSync(file, "utf8"));

// Runs the tests, and while they fail lets the implementer (conversation sessionId) fix them, up to
// maxFixRounds rounds. Test files the implementer changed are put back before each run.
// afterFixRound(round) is called when the test run after fix round `round` is done, passed or not.
// Resolves with { ok, summary, failures, summaries: [the implementer's fix summaries], sessionId, putBack: [test files put back] }.
async function buildUntilGreen({ send, snap, listed, sessionId, suiteList, failingTests, log, onEvent, afterFixRound = () => {} }) {
  const testPrompt = fill(testPromptFile, { suites: suiteList, tests: failingTests });
  const summaries = [];
  const putBack = []; // every test file put back, for the loop trace
  for (let round = 0; ; round++) {
    const touched = putBackTestFiles(snap, listed);
    putBack.push(...touched.filter((f) => !putBack.includes(f)));
    if (touched.length) send({ kind: "note", text: `The implementer changed test files, which it may not do. They were put back: ${touched.join(", ")}` });

    send({ kind: "phase", phase: "testing" });
    const run = (await runAgent(tester, testPrompt, { schema: testSchema, log })).result;
    const failures = run.failures || [];
    const passed = run.passed && !failures.length;
    send({ kind: "tests", passed, failures: failures.length });
    if (round > 0) afterFixRound(round);
    if (passed) return { ok: true, summary: run.summary, failures: [], summaries, sessionId, putBack };
    if (round === maxFixRounds) return { ok: false, summary: run.summary, failures, summaries, sessionId, putBack };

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

// The prompt that starts the implementer: the task itself, or a reviewer's pending rework.
function startPrompt({ task, pending, spec, failingTests, suiteList, files }) {
  if (!pending) return fill(implementPromptFile, { spec, tests: failingTests, suites: suiteList });
  const values = {
    spec,
    tests: failingTests,
    suites: suiteList,
    files,
    base: gitRepo.readBase(task) || "(not recorded)",
    round: String(rework.goBacks(task)),
    rounds: String(rework.maxGoBacks),
  };
  if (pending.from === "review") {
    const issues = Array.isArray(pending.issues) ? pending.issues : [];
    return fill(reworkPromptFiles.review, {
      ...values,
      issues: issueList(issues) || "- (none listed)",
      instructions: String(pending.instructions || "").trim() || bullets(issues.map(issueLine)),
    });
  }
  return fill(reworkPromptFiles.uat, { ...values, bugs: bugSpecs(Array.isArray(pending.bugs) ? pending.bugs : []) });
}

// Implements a ready task ("ready/name") until all tests pass, or builds a reviewer's pending rework.
// Resolves with { result: { ok, summary, failures }, from? } (from: the reviewer whose rework was built),
// { stopped: true, rolledBack: [files] | rollbackError } or { error }.
async function implementTask(task, send = () => {}) {
  if (started) return { error: "The task is already being implemented." };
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
  if (!gitRepo.isRepo()) return { error: "The project is not a git repository, so the changes made to it could not be rolled back." };
  let snap, commit;
  try {
    snap = takeSnapshot(projectDir());
    commit = gitRepo.head();
  } catch (e) {
    return { error: e.message };
  }
  started = { task, commit, snap };
  stopping = false;

  const pending = rework.pendingRework(task);
  const from = pending?.from && rework.reviewers[pending.from] ? pending.from : null;
  const prefix = rework.commitPrefix(from);
  // Only the implementer's own messages reach the chat: no tool calls or command output.
  const onEvent = (p) => p.kind === "text" && send(p);
  const log = { task, step: "implement" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  const isTest = (f) => isTestFile(f) || listed.has(path.normalize(f));
  // The source files changed for the task: since its base commit, or since this step started.
  const sourceFiles = () =>
    (gitRepo.readBase(task) ? gitRepo.changedSinceBase(task) : gitRepo.changedOutside(task, commit).filter((f) => !f.startsWith(".product-loop/")))
      .filter((f) => !isTest(f));
  const commitWith = (message, body) => {
    if (gitRepo.commit(message, body)) send({ kind: "commit", message });
  };
  try {
    if (from) send({ kind: "rework", from });
    send({ kind: "phase", phase: "writing" });
    const files = bullets(sourceFiles().map((f) => `\`${f}\``)) || "- (none)";
    const answer = await runAgent(implementer, startPrompt({ task, pending: from && pending, spec, failingTests, suiteList, files }), { schema: from ? reworkSchema : summarySchema, onEvent, log });
    const summaries = [answer.result.summary.trim()];
    const done = await buildUntilGreen({
      send, snap, listed, sessionId: answer.sessionId, suiteList, failingTests, log, onEvent,
      afterFixRound: (round) => commitWith(`${prefix}Implement - Fix tests`, `Fix round ${round}`),
    });
    summaries.push(...done.summaries);
    // The loop trace (shared/trace.js): what this run was given, what the implementer says it did about each
    // finding, how many fix rounds the tests needed, and what really changed in the code.
    const traced = (outcome) => {
      const given = !from ? [] : from === "uat" ? (pending.bugs || []).map((b) => b.title) : (pending.issues || []).map((i) => i.problem);
      const fixes = Array.isArray(answer.result.fixes) ? answer.result.fixes : [];
      trace(task, `Implement${from ? `, rework from ${rework.reviewers[from]} (go-back ${rework.goBacks(task)} of ${rework.maxGoBacks})` : ""}: ${outcome}`, [
        ...(given.length ? ["given:", ...given.map((g) => `- ${String(g).replace(/\s+/g, " ")}`)] : []),
        ...(from ? ["says it did:", ...(fixes.length ? fixes.map((f) => `- ${f.outcome}: ${f.finding} — ${String(f.reason || "").replace(/\s+/g, " ")}`) : ["- (no answer per finding)"])] : []),
        `test fix rounds: ${done.summaries.length}`,
        ...(done.putBack.length ? [`test files the implementer changed, put back (not kept): ${done.putBack.join(", ")}`] : []),
        "code changed in this run:",
        gitRepo.diffStat(commit) || "(nothing)",
        "summary:",
        brief(summaries[0]),
      ]);
    };
    if (!done.ok) {
      traced(`FAILED, tests still fail after ${maxFixRounds} fix rounds`);
      return { result: { ok: false, summary: done.summary, failures: done.failures }, ...(from && { from }) };
    }
    if (from) {
      addToImplementation(task, reworkHeadings[from], summaries, sourceFiles());
      rework.clearRework(task);
    } else {
      writeImplementation(task, summaries.join("\n\n"), sourceFiles());
    }
    // Before the commit, so the trace is committed with the step's logs.
    traced("done, all tests pass");
    commitWith(`${prefix}Implement`, from ? `Round ${rework.goBacks(task)} of going back to Implement` : "");
    return { result: { ok: true, summary: summaries.join("\n\n"), failures: [] }, ...(from && { from }) };
  } catch (e) {
    if (!e?.stopped) return { error: e.message };
    try {
      return { stopped: true, rolledBack: gitRepo.resetTo(task, commit) };
    } catch (err) {
      return { stopped: true, rollbackError: err.message };
    }
  } finally {
    started = null;
    stopping = false;
  }
}

// True while a task is being implemented.
const running = () => Boolean(started);

// Stops the running agent and the commands it started. The run then rolls its changes back.
function stop() {
  if (!started) return;
  stopping = true;
  if (current) {
    current.stopped = true;
    current.stop();
  }
}

// When the app quits: stops the step and rolls its changes back at once, without waiting for the run to end.
function stopAndRollBack() {
  if (!started) return;
  const { task, commit } = started;
  stop();
  try {
    gitRepo.resetTo(task, commit);
  } catch {
    // Nothing more can be done while quitting.
  }
}

module.exports = { implementTask, running, stop, stopAndRollBack, maxFixRounds, listedTestFiles, fill, bullets, issueLine, bugLine, bugSpecs, issueList };
