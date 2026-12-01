// Review: the step after "Implement" for a ready task. All tests pass now; the review asks whether
// they could pass while the behaviour is wrong. It starts when the task is implemented
// (<task folder>/3-implementation.md, written by the Implement step).
//   1. A fresh "reviewer" agent (a new conversation each round) reads the plan (the spec), then the code
//      changes, then the tests written for the task, and looks for test gaming and overfitting, test
//      tampering, weak mutation adequacy and coverage gaps in property-based and oracle tests
//      (prompts/5-1-review.md). Anything it changed while trying mutations is put back afterwards.
//   2. If it approves, the step is done. Its report is saved in <task folder>/4-review.md.
//   3. If it finds issues, its instructions go to a new "implementer" conversation
//      (prompts/5-2-address-review.md). Then, as in the Implement step, the tests run and the implementer
//      fixes failures until they pass (buildUntilGreen in implementation/implement.js, up to its
//      maxFixRounds), and the step goes back to 1.
// After maxReviewRounds rounds of addressing a review, a review that still finds issues fails the step,
// and so does a round whose tests still fail after the fix rounds.
// The implementer may change source code only: test files it changed are put back before each test run.
// When the user stops the step, every change made since the step started is rolled back.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "review:progress" events):
//   { kind: "phase", phase: "reviewing" | "addressing" | "testing" | "fixing", round }   a new item
//   { kind: "review", approved, issues }                                                how a review ended
//   { kind: "tests", passed, failures }                                                 how a test run ended
//   { kind: "text", text }                                    the implementer's and the reviewer's messages
//   { kind: "note", text }                                                              a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath, projectDir } = require("../../shared/project");
const { readSpec, failingTestsFileName, readImplementedFiles, writeImplementation, implementationFileName, reviewFileName } = require("../../shared/spec");
const { takeSnapshot, changedSince, restore, isTestFile } = require("../../shared/snapshot");
const { buildUntilGreen, listedTestFiles, fill, summarySchema } = require("../implementation/implement");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const reviewPromptFile = path.join(promptsDir, "5-1-review.md");
const addressPromptFile = path.join(promptsDir, "5-2-address-review.md");
const maxReviewRounds = 3;
const reviewer = agent("reviewer");
const implementer = agent("implementer");

const issueKinds = ["test-gaming", "test-tampering", "mutation", "coverage-gap", "spec-mismatch"];
const reviewSchema = {
  type: "object",
  properties: {
    approved: { type: "boolean" },
    summary: { type: "string" },
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: { kind: { type: "string", enum: issueKinds }, file: { type: "string" }, problem: { type: "string" } },
        required: ["kind", "file", "problem"],
      },
    },
    testGaps: { type: "array", items: { type: "string" } },
    instructions: { type: "string" },
  },
  required: ["approved", "summary", "issues", "testGaps", "instructions"],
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

const bullets = (items) => items.map((i) => `- ${i}`).join("\n");
const issueLine = (i) => `${i.kind} | \`${i.file}\` | ${i.problem}`;

// The review report saved in the task folder.
function writeReport(task, { ok, rounds, review }) {
  const parts = [`# Review\n\n${ok ? "Approved" : "Not approved"} after ${rounds} review${rounds === 1 ? "" : "s"}.`, review.summary.trim()];
  if (review.issues.length) parts.push(`## Issues\n\n${bullets(review.issues.map(issueLine))}`);
  if (review.testGaps.length) parts.push(`## Test gaps\n\nThe code is right, but these tests are weak:\n\n${bullets(review.testGaps)}`);
  fs.writeFileSync(path.join(taskPath(task), reviewFileName), parts.join("\n\n") + "\n");
}

// Reviews a ready task ("ready/name") and has the implementer address what the review finds. Resolves with
// { result: { ok, summary, issues, testGaps, failures } }, { stopped: true, rolledBack: [files] | rollbackError }
// or { error }.
async function reviewTask(task, send = () => {}) {
  if (snapshot) return { error: "The task is already being reviewed." };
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
  const implemented = readImplementedFiles(task);
  if (!implemented) return { error: "This task has not been implemented yet." };
  let snap;
  try {
    snap = takeSnapshot(projectDir());
  } catch (e) {
    return { error: e.message };
  }
  snapshot = snap;
  stopping = false;

  const onEvent = (p) => p.kind === "text" && send(p);
  const log = { task, step: "review" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  const isTest = (f) => isTestFile(f) || listed.has(path.normalize(f));
  // The source files changed for the task: by the Implement step, and by this step so far.
  const changedFiles = () => [...new Set([...implemented, ...changedSince(snap).filter((f) => !isTest(f))])].sort();
  const fileList = () => bullets(changedFiles().map((f) => `\`${f}\``)) || "- (none)";
  const summaries = [];
  let previous = null; // the last review that found issues

  try {
    for (let round = 0; ; round++) {
      // 1. A fresh reviewer. Whatever it changes while trying mutations is put back.
      send({ kind: "phase", phase: "reviewing", round: round + 1 });
      const before = takeSnapshot(projectDir());
      const earlier = previous
        ? `\nAn earlier review found these issues, and the implementer has worked on them since. Check that each one is fixed, and look for new ones:\n${bullets(previous.issues.map(issueLine))}\n`
        : "";
      let review;
      try {
        review = (
          await runAgent(reviewer, fill(reviewPromptFile, {
            spec,
            tests: failingTests,
            suites: suiteList,
            files: fileList(),
            round: String(round + 1),
            rounds: String(maxReviewRounds + 1),
            earlier,
          }), { schema: reviewSchema, onEvent, log })
        ).result;
      } finally {
        if (!stopping) {
          const left = restore(before);
          if (left.length) send({ kind: "note", text: `The reviewer left changes, which were put back: ${left.join(", ")}` });
        }
      }
      const issues = review.issues || [];
      const testGaps = review.testGaps || [];
      const approved = Boolean(review.approved) && !issues.length;
      send({ kind: "review", approved, issues: issues.length });
      const full = { summary: String(review.summary || ""), issues: approved ? [] : issues, testGaps };
      if (approved || round === maxReviewRounds) {
        writeReport(task, { ok: approved, rounds: round + 1, review: full });
        if (summaries.length) writeImplementation(task, readImplementationSummary(task, summaries), changedFiles());
        return { result: { ok: approved, summary: full.summary.trim(), issues: full.issues, testGaps, failures: [] } };
      }
      previous = full;

      // 2. A new implementer conversation addresses the review, then the tests run until they pass.
      send({ kind: "phase", phase: "addressing", round: round + 1 });
      const instructions = String(review.instructions || "").trim() || bullets(issues.map(issueLine));
      const answer = await runAgent(implementer, fill(addressPromptFile, {
        spec,
        tests: failingTests,
        suites: suiteList,
        files: fileList(),
        issues: bullets(issues.map(issueLine)),
        instructions,
        round: String(round + 1),
        rounds: String(maxReviewRounds),
      }), { schema: summarySchema, onEvent, log });
      summaries.push(answer.result.summary.trim());
      const done = await buildUntilGreen({ runAgent, send, snap, listed, sessionId: answer.sessionId, suiteList, failingTests, log, onEvent });
      summaries.push(...done.summaries);
      if (!done.ok) {
        return { result: { ok: false, summary: done.summary, issues: full.issues, testGaps, failures: done.failures } };
      }
    }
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

// The Implement step's summary with what the review rounds changed added below it.
function readImplementationSummary(task, summaries) {
  let text = "";
  try {
    text = fs.readFileSync(path.join(taskPath(task), implementationFileName), "utf8");
  } catch {
    // No summary from the Implement step.
  }
  const built = text.replace(/^# Implementation\s*/, "").split(/^## Changed files$/m)[0].trim();
  return [built, `## After review\n\n${summaries.join("\n\n")}`].filter(Boolean).join("\n\n");
}

// True while a task is being reviewed.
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

module.exports = { reviewTask, running, stop, stopAndRollBack, maxReviewRounds };
