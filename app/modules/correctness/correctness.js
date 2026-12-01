// Review correctness: the step after "Review" for a ready task, and the last step of the loop. All tests
// pass and the tests have been reviewed; this step hunts for the bugs that survive a green test suite.
// It starts when the task is implemented (<task folder>/3-implementation.md, written by the Implement step).
//   1. A fresh "bug-hunter" agent (a new conversation each round) starts from what the task was supposed to
//      do (the spec), then reads the code changes, and looks for bugs no test catches: off-by-one errors,
//      edge cases nobody wrote a test for, error paths that leak (resources, secrets, half-written state,
//      swallowed errors), input that makes it fail, and behaviour that differs from the spec
//      (prompts/6-1-review-correctness.md). It may run the code to reproduce a bug; anything it changes
//      is put back afterwards.
//   2. If it finds no bugs, the step is done. Its report is saved in <task folder>/5-correctness.md.
//   3. For each bug it finds it writes a bug specification. The specifications go back to implementation:
//      a new "implementer" conversation fixes them (prompts/6-2-fix-bugs.md), then, as in the Implement
//      step, the tests run and the implementer fixes failures until they pass (buildUntilGreen in
//      implementation/implement.js, up to its maxFixRounds), and the step goes back to 1.
// After maxBugRounds rounds of fixing, a hunt that still finds bugs fails the step, and so does a round
// whose tests still fail after the fix rounds.
// The implementer may change source code only: test files it changed are put back before each test run.
// When the user stops the step, every change made since the step started is rolled back.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "correctness:progress" events):
//   { kind: "phase", phase: "hunting" | "fixing-bugs" | "testing" | "fixing", round }   a new item
//   { kind: "hunt", bugs }                                                             how a hunt ended
//   { kind: "tests", passed, failures }                                                how a test run ended
//   { kind: "text", text }                                  the implementer's and the bug hunter's messages
//   { kind: "note", text }                                                             a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath, projectDir } = require("../../shared/project");
const { readSpec, failingTestsFileName, readImplementedFiles, addToImplementation, correctnessFileName } = require("../../shared/spec");
const { takeSnapshot, changedSince, restore, isTestFile } = require("../../shared/snapshot");
const { buildUntilGreen, listedTestFiles, fill, summarySchema } = require("../implementation/implement");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const huntPromptFile = path.join(promptsDir, "6-1-review-correctness.md");
const fixPromptFile = path.join(promptsDir, "6-2-fix-bugs.md");
const maxBugRounds = 3;
const bugHunter = agent("bug-hunter");
const implementer = agent("implementer");

const bugKinds = ["off-by-one", "edge-case", "error-path", "input", "spec-mismatch", "other"];
const huntSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    bugs: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          kind: { type: "string", enum: bugKinds },
          file: { type: "string" },
          specification: { type: "string" },
        },
        required: ["title", "kind", "file", "specification"],
      },
    },
  },
  required: ["summary", "bugs"],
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
const bugLine = (b) => `${b.kind} | \`${b.file}\` | ${b.title}`;
// The bug specifications, numbered, each under its own heading.
const bugSpecs = (bugs) => bugs.map((b, i) => `### Bug ${i + 1}: ${b.title}\n\n${b.kind} · \`${b.file}\`\n\n${b.specification.trim()}`).join("\n\n");

// Keeps only bugs with a title and a specification, with a known kind.
const cleanBugs = (bugs) =>
  (Array.isArray(bugs) ? bugs : [])
    .map((b) => ({
      title: String(b?.title || "").trim(),
      kind: bugKinds.includes(b?.kind) ? b.kind : "other",
      file: String(b?.file || "").trim(),
      specification: String(b?.specification || "").trim(),
    }))
    .filter((b) => b.title && b.specification);

// The report saved in the task folder: how the hunt ended, and every bug specification it wrote.
function writeReport(task, { ok, hunts, summary, found }) {
  const parts = [
    `# Review correctness\n\n${ok ? "No bugs found" : "Bugs remain"} after ${hunts} hunt${hunts === 1 ? "" : "s"}.`,
    summary.trim(),
  ];
  found.forEach((bugs, i) => {
    if (!bugs.length) return;
    const fixed = ok || i < found.length - 1;
    parts.push(`## Hunt ${i + 1}: ${bugs.length} bug${bugs.length === 1 ? "" : "s"}${fixed ? ", sent to the implementer" : ", not fixed"}\n\n${bugSpecs(bugs)}`);
  });
  fs.writeFileSync(path.join(taskPath(task), correctnessFileName), parts.filter(Boolean).join("\n\n") + "\n");
}

// Hunts for bugs in a ready task ("ready/name") and has the implementer fix them. Resolves with
// { result: { ok, summary, bugs, failures } }, { stopped: true, rolledBack: [files] | rollbackError } or { error }.
async function reviewCorrectness(task, send = () => {}) {
  if (snapshot) return { error: "The task's correctness is already being reviewed." };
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
  const log = { task, step: "correctness" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  const isTest = (f) => isTestFile(f) || listed.has(path.normalize(f));
  // The source files changed for the task: by the earlier steps, and by this step so far.
  const changedFiles = () => [...new Set([...implemented, ...changedSince(snap).filter((f) => !isTest(f))])].sort();
  const fileList = () => bullets(changedFiles().map((f) => `\`${f}\``)) || "- (none)";
  const summaries = [];
  const found = []; // the bugs each hunt found
  const finish = (ok, summary, bugs, failures = []) => {
    writeReport(task, { ok, hunts: found.length, summary, found });
    if (summaries.length) addToImplementation(task, "After correctness review", summaries, changedFiles());
    return { result: { ok, summary: summary.trim(), bugs, failures } };
  };

  try {
    for (let round = 0; ; round++) {
      // 1. A fresh bug hunter. Whatever it changes while reproducing bugs is put back.
      send({ kind: "phase", phase: "hunting", round: round + 1 });
      const before = takeSnapshot(projectDir());
      const previous = found.at(-1);
      const earlier = previous
        ? `\nAn earlier hunt found these bugs, and the implementer has fixed them since. Check that each one is really fixed, for every input its specification covers, and look for new bugs, also in the fixes:\n${bullets(previous.map(bugLine))}\n`
        : "";
      let hunt;
      try {
        hunt = (
          await runAgent(bugHunter, fill(huntPromptFile, {
            spec,
            tests: failingTests,
            suites: suiteList,
            files: fileList(),
            round: String(round + 1),
            rounds: String(maxBugRounds + 1),
            earlier,
          }), { schema: huntSchema, onEvent, log })
        ).result;
      } finally {
        if (!stopping) {
          const left = restore(before);
          if (left.length) send({ kind: "note", text: `The bug hunter left changes, which were put back: ${left.join(", ")}` });
        }
      }
      const bugs = cleanBugs(hunt.bugs);
      const summary = String(hunt.summary || "");
      found.push(bugs);
      send({ kind: "hunt", bugs: bugs.length });
      if (!bugs.length || round === maxBugRounds) return finish(!bugs.length, summary, bugs);

      // 2. The bug specifications go to a new implementer conversation, then the tests run until they pass.
      send({ kind: "phase", phase: "fixing-bugs", round: round + 1 });
      const answer = await runAgent(implementer, fill(fixPromptFile, {
        spec,
        tests: failingTests,
        suites: suiteList,
        files: fileList(),
        bugs: bugSpecs(bugs),
        round: String(round + 1),
        rounds: String(maxBugRounds),
      }), { schema: summarySchema, onEvent, log });
      summaries.push(answer.result.summary.trim());
      const done = await buildUntilGreen({ runAgent, send, snap, listed, sessionId: answer.sessionId, suiteList, failingTests, log, onEvent });
      summaries.push(...done.summaries);
      if (!done.ok) return finish(false, done.summary, bugs, done.failures);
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

// True while a task's correctness is being reviewed.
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

module.exports = { reviewCorrectness, running, stop, stopAndRollBack, maxBugRounds };
