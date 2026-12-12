// Code Review: the step after "UA Testing" for a ready task, and the last before the pull request. All tests pass and
// no bugs were found; the review is a code review: bugs, convoluted code, best practices, and tests that could
// pass while the behaviour is wrong. It needs the task implemented (<task folder>/3-implementation.md, written
// by the Implement step). The review is read-only; only the failing tests written to prove its logic issues are kept:
//   1. The task branch starts clean: Implement committed its work.
//   2. A fresh "reviewer" agent reads the plan (the spec), then the code changes (diffed against the task's
//      base commit, shared/git.js), then the tests written for the task, and looks for bugs, code that needs
//      a refactoring or does not follow the best practices, test gaming, test tampering, weak mutation
//      adequacy and coverage gaps in property-based and oracle tests (prompts/6-1-review.md). It may change
//      files and run the suites to try mutations.
//   3. When it is done, every file outside the task folder is put back to HEAD. If that fails, the step
//      fails, listing the files: it never sends the task back on top of a dirty tree.
//   4. If it approves, the step is done, and the loop opens a pull request for the task (Git: Opening pull request).
//   5. If it finds issues after maxGoBacks go-backs (both reviewers together), the step fails.
//   6. Otherwise each logic issue (every kind but code-quality and test-tampering) is proven by a failing
//      test (modules/test-writing/finding-tests.js), with the same guidelines as the "Write failing tests"
//      step: a test writer writes a test for each one (prompts/6-2-write-issue-tests.md), except for a purely
//      visual issue, or one the suites cannot test, and a tester checks that each one fails because of its
//      issue (prompts/6-3-verify-issue-tests.md); if not, the tests are put back. Kept tests are added to
//      <task folder>/2-failing-tests.md, so the implementer must make them pass and may not change them,
//      and each issue lists its tests.
//   7. The issues and instructions are saved as pending rework (shared/rework.js), and the step ends "sent
//      back": the loop goes back to Implement, which builds them and commits, and then UA Testing and Code
//      Review run again. When tests were written for logic issues, the step first commits
//      "Code Review: Write failing tests" (with the report).
// Each review is added to <task folder>/5-review.md. Weak tests behind correct code are reported as test
// gaps for the user, not sent back: the implementer may not change tests.
// When the user stops the step, all files are put back to HEAD, and nothing is committed.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "review:progress" events):
//   { kind: "phase", phase: "reviewing", round }   a new item; also phase "writing-tests" and "verifying-tests"
//   { kind: "review", approved, issues }           how a review ended
//   { kind: "failing-tests", tests, kept }         how many failing tests were written for the issues, and if they were kept
//   { kind: "commit", message }                    a commit was made
//   { kind: "text", text }                         the reviewer's messages
//   { kind: "note", text }                         a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath } = require("../../shared/project");
const { readSpec, failingTestsFileName, readImplementedFiles, reviewFileName } = require("../../shared/spec");
const { isTestFile } = require("../../shared/snapshot");
const gitRepo = require("../../shared/git");
const rework = require("../../shared/rework");
const { trace, brief } = require("../../shared/trace");
const { listedTestFiles, fill, bullets, issueLine, bugLine, issueList } = require("../implementation/implement");
const findingTests = require("../test-writing/finding-tests");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const reviewPromptFile = path.join(promptsDir, "6-1-review.md");
const writeTestsPromptFile = path.join(promptsDir, "6-2-write-issue-tests.md");
const verifyTestsPromptFile = path.join(promptsDir, "6-3-verify-issue-tests.md");
const reviewer = agent("reviewer");
const commitMessage = "Code Review: Write failing tests";

const issueKinds = ["bug", "code-quality", "spec-mismatch", "test-gaming", "test-tampering", "mutation", "coverage-gap"];
// Issues that are not about the logic: no failing test can prove them, so none is written.
const notLogic = {
  "code-quality": "Code quality: the behaviour is right, so there is nothing for a test to prove.",
  "test-tampering": "Test tampering: undo what changes what the tests check; a new test cannot prove it.",
};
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

let reviewing = null; // the task being reviewed, while the step runs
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

// The findings of every earlier go-back, for the {{earlier}} slot: the reviewer checks they were really fixed.
function earlierFindings(rounds) {
  if (!rounds.length) return "";
  const parts = rounds.map((r, i) => {
    if (r.from === "review") return `Go-back ${i + 1}, sent back by Code Review:\n${bullets((r.issues || []).map(issueLine))}`;
    return `Go-back ${i + 1}, sent back by UA Testing:\n${bullets((r.bugs || []).map(bugLine))}`;
  });
  return `\nEarlier reviews sent the task back to the implementer, which has worked on their findings since. Check that each one is really fixed, and look for new issues, also in the fixes. When a finding of yours has the same cause as earlier findings (each was another case where one piece of the design goes wrong), say so in it, name that cause and the earlier findings, and ask for the cause to be fixed rather than one more case:\n\n${parts.join("\n\n")}\n`;
}

// An issue in the report, with the failing tests written for it, if any.
const reportIssue = (issue) => [issueLine(issue), ...(issue.tests || []).map((t) => `  - Failing test: ${t}`)].join("\n");

// Adds a review to the report in the task folder. Earlier reviews stay.
function addToReport(task, { outcome, review, written = null }) {
  const file = path.join(taskPath(task), reviewFileName);
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8").trimEnd();
  } catch {
    text = "# Code Review";
  }
  const number = (text.match(/^## (?:Code )?Review \d+/gm) || []).length + 1; // "Review" in reports from before the rename
  const parts = [`## Code Review ${number}: ${outcome}`, review.summary.trim()];
  if (review.issues.length) parts.push(`### Issues\n\n${review.issues.map((i) => `- ${reportIssue(i)}`).join("\n")}`);
  parts.push(findingTests.reportPart(written));
  if (review.testGaps.length) parts.push(`### Test gaps\n\nThe code is right, but these tests are weak:\n\n${bullets(review.testGaps)}`);
  fs.writeFileSync(file, `${text}\n\n${parts.filter(Boolean).join("\n\n")}\n`);
}

// Proves each logic issue with a failing test (step 6 above). Resolves with the issues, each with its tests or
// why it has none (untested), and what was written (null when no issue is about the logic).
async function proveIssues({ task, round, issues, instructions, spec, failingTests, suiteList, send, onEvent, log }) {
  const logic = issues.filter((i) => !notLogic[i.kind]);
  let proven = [];
  let written = null;
  if (logic.length) {
    ({ findings: proven, written } = await findingTests.writeFindingTests({
      findings: logic,
      key: "issue",
      writePrompt: writeTestsPromptFile,
      writeValues: { spec, issues: issueList(logic), instructions, tests: failingTests },
      verifyPrompt: verifyTestsPromptFile,
      suiteList, runAgent, send, onEvent, log,
    }));
    if (written.kept) {
      findingTests.addFindingTests(task, `Added by Code Review, review ${round}`, "Written to prove logic issues Code Review found. Each one fails now and must pass once its issue is fixed.", written.tests);
    }
  }
  return { issues: issues.map((i) => (notLogic[i.kind] ? { ...i, untested: notLogic[i.kind] } : proven[logic.indexOf(i)])), written };
}

// Reviews a ready task ("ready/name"). Resolves with
// { result: { ok, sentBack, summary, issues, testGaps } }, { stopped: true, rolledBack: [files] | rollbackError }
// or { error }. sentBack: the issues (with the failing tests that prove them) were saved as pending rework for the Implement step.
async function reviewTask(task, send = () => {}) {
  if (reviewing) return { error: "The task is already being reviewed." };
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
  if (!gitRepo.isRepo()) return { error: "The project is not a git repository, so the changes made during the review could not be put back." };
  const base = gitRepo.readBase(task);
  if (!base) return { error: "The task's base commit is not recorded: the task branch was not checked out by Product Loop." };
  reviewing = task;
  stopping = false;

  const onEvent = (p) => p.kind === "text" && send(p);
  const log = { task, step: "review" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  const isTest = (f) => isTestFile(f) || listed.has(path.normalize(f));
  const files = bullets(gitRepo.changedSinceBase(task).filter((f) => !isTest(f)).map((f) => `\`${f}\``)) || "- (none)";
  const rounds = rework.reworkRounds(task);

  try {
    send({ kind: "phase", phase: "reviewing", round: rounds.length + 1 });
    let review;
    try {
      review = (
        await runAgent(reviewer, fill(reviewPromptFile, {
          spec,
          tests: failingTests,
          suites: suiteList,
          files,
          base,
          round: String(rounds.length + 1),
          rounds: String(rework.maxGoBacks + 1),
          earlier: earlierFindings(rounds),
        }), { schema: reviewSchema, onEvent, log })
      ).result;
    } finally {
      // Throw the reviewer's changes away. A stopped run is put back below.
      if (!stopping) {
        let left;
        try {
          left = gitRepo.restoreToHead(task);
        } catch (e) {
          throw new Error(`The reviewer's changes could not be put back, so the task is not sent back. ${e.message}`);
        }
        if (left.length) send({ kind: "note", text: `The reviewer left changes, which were put back: ${left.join(", ")}` });
      }
    }
    const issues = review.issues || [];
    const testGaps = review.testGaps || [];
    const approved = Boolean(review.approved) && !issues.length;
    send({ kind: "review", approved, issues: issues.length });
    const full = { summary: String(review.summary || ""), issues: approved ? [] : issues, testGaps };
    // The loop trace (shared/trace.js): how the review ended, and each issue.
    const traced = (outcome, issuesNow = full.issues, written = null) =>
      trace(task, `Code Review ${rounds.length + 1}: ${outcome}`, [
        `commit ${gitRepo.head().slice(0, 10)}`,
        ...issuesNow.map((i) => `- [${i.kind}, ${i.file || "?"}] ${String(i.problem || "").replace(/\s+/g, " ")}`),
        ...testGaps.map((g) => `- test gap: ${g}`),
        ...findingTests.traceLines(written, issuesNow, (i) => `[${i.kind}, ${i.file || "?"}]`, "issue"),
        "summary:",
        brief(full.summary),
      ]);
    if (approved) {
      traced("approved");
      addToReport(task, { outcome: "Approved", review: full });
      return { result: { ok: true, sentBack: false, summary: full.summary.trim(), issues: [], testGaps } };
    }
    if (rounds.length >= rework.maxGoBacks) {
      traced(`${issues.length} issue(s), FAILED: no go-backs left (${rounds.length} of ${rework.maxGoBacks} used)`);
      addToReport(task, { outcome: `Not approved after ${rework.maxGoBacks} go-backs to Implement`, review: full });
      return { result: { ok: false, sentBack: false, summary: full.summary.trim(), issues, testGaps } };
    }
    const instructions = String(review.instructions || "").trim() || bullets(issues.map(issueLine));
    const { issues: sentIssues, written } = await proveIssues({ task, round: rounds.length + 1, issues, instructions, spec, failingTests, suiteList, send, onEvent, log });
    traced(`${issues.length} issue(s), sent back to Implement (go-back ${rounds.length + 1} of ${rework.maxGoBacks})`, sentIssues, written);
    rework.sendBack(task, "review", { issues: sentIssues, instructions });
    addToReport(task, { outcome: "Sent back to Implement", review: { ...full, issues: sentIssues }, written });
    if (written && gitRepo.commit(commitMessage, `Code Review ${rounds.length + 1}`)) send({ kind: "commit", message: commitMessage });
    return { result: { ok: false, sentBack: true, summary: full.summary.trim(), issues: sentIssues, testGaps } };
  } catch (e) {
    if (!e?.stopped) {
      // Nothing half-done is left behind, such as tests written for issues that were not sent back.
      try {
        gitRepo.restoreToHead(task);
      } catch {
        // The error below is the one to report.
      }
      return { error: e.message };
    }
    try {
      return { stopped: true, rolledBack: gitRepo.restoreToHead(task) };
    } catch (err) {
      return { stopped: true, rollbackError: err.message };
    }
  } finally {
    reviewing = null;
    stopping = false;
  }
}

// True while a task is being reviewed.
const running = () => Boolean(reviewing);

// Stops the running agent and the commands it started. The run then puts the files back.
function stop() {
  if (!reviewing) return;
  stopping = true;
  if (current) {
    current.stopped = true;
    current.stop();
  }
}

// When the app quits: stops the step and puts the files back at once, without waiting for the run to end.
function stopAndRollBack() {
  if (!reviewing) return;
  const task = reviewing;
  stop();
  try {
    gitRepo.restoreToHead(task);
  } catch {
    // Nothing more can be done while quitting.
  }
}

module.exports = { reviewTask, running, stop, stopAndRollBack, earlierFindings };
