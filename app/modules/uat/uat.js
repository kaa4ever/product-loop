// UA Testing: the step after "Implement" for a ready task; "Code Review" follows. All tests pass; this step
// checks that the task does what its specification says, and nothing else, like a real UA tester. The hunt
// is read-only, like Code Review; only the failing tests written for the bugs it finds are kept:
//   1. The task branch starts clean: Implement committed its work.
//   2. A fresh "uat" agent makes a test plan from the behaviours the spec states (and the edge cases it
//      lists), reads the code changes (diffed against the task's base commit, shared/git.js), and tests
//      each item with realistic input (prompts/5-1-uat.md). It may run the code to reproduce a bug.
//   3. When it is done, every file outside the task folder is put back to HEAD. If that fails, the step
//      fails, listing the files.
//   4. If it finds no bugs (or only rejected ones), the step is done, and the loop continues with Code Review.
//   5. The UAT agent tests only what the specification says: each bug quotes the sentence it breaks. A bug
//      whose quote is missing or not in the specification is rejected (listed, not sent back).
//      For each bug it writes a bug specification. After maxGoBacks go-backs (both reviewers together),
//      a hunt that still finds bugs fails the step.
//   6. Failing tests for the bugs (modules/test-writing/finding-tests.js), with the same guidelines as the
//      "Write failing tests" step: a test writer writes a test for each bug from its specification
//      (prompts/5-2-write-bug-tests.md), except for a purely visual bug, or one the suites cannot test, and a
//      tester checks that each one fails because of its bug (prompts/5-3-verify-bug-tests.md); if not, the
//      tests are put back. Kept tests are added to <task folder>/2-failing-tests.md, so the implementer must
//      make them pass and may not change them, and each bug lists its tests.
//   7. The bug specifications are saved as pending rework (shared/rework.js), the step commits
//      "UA Testing: Write failing tests" (with the report), and it ends "sent back": the loop goes back to
//      Implement, which fixes them and commits, and then UA Testing and Code Review run again.
// Each hunt, with every bug specification and its tests, is added to <task folder>/4-uat.md.
// When the user stops the step, all files are put back to HEAD, and nothing is committed.
// No Electron here, so it can be tested on its own; main.js connects it to the window.
// Progress is passed to send(progress) (the window gets it as "uat:progress" events):
//   { kind: "phase", phase: "hunting", round }   a new item; also phase "writing-tests" and "verifying-tests"
//   { kind: "hunt", bugs }                       how a hunt ended
//   { kind: "failing-tests", tests, kept }       how many failing tests were written for the bugs, and if they were kept
//   { kind: "commit", message }                  a commit was made
//   { kind: "text", text }                       the UAT agent's messages
//   { kind: "note", text }                       a note from the app
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { readConfig, taskExists, taskPath } = require("../../shared/project");
const { readSpec, failingTestsFileName, readImplementedFiles, uatFileName } = require("../../shared/spec");
const { isTestFile } = require("../../shared/snapshot");
const gitRepo = require("../../shared/git");
const rework = require("../../shared/rework");
const { listedTestFiles, fill, bullets, bugSpecs } = require("../implementation/implement");
const { earlierFindings } = require("../review/review");
const findingTests = require("../test-writing/finding-tests");
const { trace, brief } = require("../../shared/trace");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const huntPromptFile = path.join(promptsDir, "5-1-uat.md");
const writeTestsPromptFile = path.join(promptsDir, "5-2-write-bug-tests.md");
const verifyTestsPromptFile = path.join(promptsDir, "5-3-verify-bug-tests.md");
const uatAgent = agent("uat");
const commitMessage = "UA Testing: Write failing tests";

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
          earlier: { type: "string" },
          specRule: { type: "string" },
        },
        required: ["title", "kind", "file", "specification", "earlier", "specRule"],
      },
    },
  },
  required: ["summary", "bugs"],
};

let hunting = null; // the task being reviewed, while the step runs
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

// Keeps only bugs with a title and a specification, with a known kind.
const cleanBugs = (bugs) =>
  (Array.isArray(bugs) ? bugs : [])
    .map((b) => ({
      title: String(b?.title || "").trim(),
      kind: bugKinds.includes(b?.kind) ? b.kind : "other",
      file: String(b?.file || "").trim(),
      specification: String(b?.specification || "").trim(),
      // For the loop trace: "new", or the earlier go-back it was already found in; and the rule in the task
      // specification it breaks, "" when the specification does not ask for it.
      ...(String(b?.earlier || "").trim() && { earlier: String(b.earlier).trim() }),
      ...(String(b?.specRule || "").trim() && { specRule: String(b.specRule).trim() }),
    }))
    .filter((b) => b.title && b.specification);

// Text compared without Markdown symbols, list markers, case or extra whitespace, so a quote of a
// sentence matches the specification however that sentence is formatted.
const plainWords = (text) =>
  String(text)
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, " ")
    .replace(/[`*_#>\[\]()!\\|~"“”'‘’]/g, " ")
    .replace(/[.,;:]+(\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

// The UAT agent tests only what the specification says: a bug must quote the sentence of the specification
// it breaks (specRule). A bug without a quote, or with one that is not in the specification, is rejected:
// it does not send the task back, and is only listed in the report and the loop trace.
function splitOnSpec(bugs, spec) {
  const specWords = plainWords(spec);
  const inSpec = (bug) => {
    const quote = plainWords(bug.specRule || "");
    return quote.split(" ").length >= 3 && specWords.includes(quote);
  };
  return { bugs: bugs.filter(inSpec), rejected: bugs.filter((b) => !inSpec(b)) };
}

// Adds a hunt, with every bug specification it wrote, to the report in the task folder. Earlier hunts stay.
// Rejected bugs (see splitOnSpec) are listed by title only.
function addToReport(task, { outcome, summary, bugs, rejected = [], written = null }) {
  const file = path.join(taskPath(task), uatFileName);
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8").trimEnd();
  } catch {
    text = "# UA Testing";
  }
  const number = (text.match(/^## Hunt \d+/gm) || []).length + 1;
  const parts = [`## Hunt ${number}: ${outcome}`, summary.trim()];
  if (bugs.length) parts.push(bugSpecs(bugs));
  parts.push(findingTests.reportPart(written));
  if (rejected.length) parts.push(`### Rejected: not in the specification\n\n${rejected.map((b) => `- ${b.title}${b.specRule ? ` (quoted: "${b.specRule}")` : ""}`).join("\n")}`);
  fs.writeFileSync(file, `${text}\n\n${parts.filter(Boolean).join("\n\n")}\n`);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Adds a hunt to the loop trace (shared/trace.js): how it ended, what was hunted (the commit), how many
// bugs were found again or are new, how many the task specification does not ask for, and each bug.
function traceHunt(task, { hunt, outcome, summary, bugs, rejected = [], written = null }) {
  const count = (test) => bugs.filter(test).length;
  const again = count((b) => b.earlier && !/^new\b/i.test(b.earlier));
  const details = [`commit ${gitRepo.head().slice(0, 10)}`];
  if (bugs.length) {
    details.push(`${again} found before, ${bugs.length - again} new`);
    for (const b of bugs) {
      details.push(`- ${b.title} [${b.kind}, ${b.file || "?"}] [${b.earlier || "earlier: not said"}]`);
      details.push(`  spec: ${b.specRule ? b.specRule.replace(/\s+/g, " ") : "(not in the specification)"}`);
    }
  }
  if (rejected.length) {
    details.push(`${plural(rejected.length, "bug")} rejected: no quote of the specification, or a quote that is not in it`);
    for (const b of rejected) details.push(`- REJECTED ${b.title} [${b.kind}, ${b.file || "?"}] quoted: ${b.specRule ? `"${b.specRule.replace(/\s+/g, " ")}"` : "(nothing)"}`);
  }
  details.push(...findingTests.traceLines(written, bugs, (b) => b.title, "bug"));
  details.push("summary:", brief(summary));
  trace(task, `UA Testing, hunt ${hunt}: ${outcome}`, details);
}

// Hunts for bugs in a ready task ("ready/name"). Resolves with { result: { ok, sentBack, summary, bugs } },
// { stopped: true, rolledBack: [files] | rollbackError } or { error }.
// sentBack: the bug specifications (with their failing tests) were saved as pending rework for the Implement step.
async function runUat(task, send = () => {}) {
  if (hunting) return { error: "The task is already being UA tested." };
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
  if (!gitRepo.isRepo()) return { error: "The project is not a git repository, so the changes made during the hunt could not be put back." };
  const base = gitRepo.readBase(task);
  if (!base) return { error: "The task's base commit is not recorded: the task branch was not checked out by Product Loop." };
  hunting = task;
  stopping = false;

  const onEvent = (p) => p.kind === "text" && send(p);
  const log = { task, step: "uat" };
  const suiteList = suites.map((s) => `- ${s.name}: ${s.command}`).join("\n");
  const listed = new Set(listedTestFiles(failingTests));
  const isTest = (f) => isTestFile(f) || listed.has(path.normalize(f));
  const files = bullets(gitRepo.changedSinceBase(task).filter((f) => !isTest(f)).map((f) => `\`${f}\``)) || "- (none)";
  const rounds = rework.reworkRounds(task);

  try {
    send({ kind: "phase", phase: "hunting", round: rounds.length + 1 });
    let hunt;
    try {
      hunt = (
        await runAgent(uatAgent, fill(huntPromptFile, {
          spec,
          tests: failingTests,
          suites: suiteList,
          files,
          base,
          round: String(rounds.length + 1),
          rounds: String(rework.maxGoBacks + 1),
          earlier: earlierFindings(rounds),
        }), { schema: huntSchema, onEvent, log })
      ).result;
    } finally {
      if (!stopping) {
        let left;
        try {
          left = gitRepo.restoreToHead(task);
        } catch (e) {
          throw new Error(`The UAT agent's changes could not be put back, so the task is not sent back. ${e.message}`);
        }
        if (left.length) send({ kind: "note", text: `The UAT agent left changes, which were put back: ${left.join(", ")}` });
      }
    }
    const { bugs, rejected } = splitOnSpec(cleanBugs(hunt.bugs), spec);
    const summary = String(hunt.summary || "");
    if (rejected.length) {
      send({ kind: "note", text: `Rejected ${plural(rejected.length, "bug")} that did not quote the specification: ${rejected.map((b) => b.title).join("; ")}` });
    }
    send({ kind: "hunt", bugs: bugs.length });
    const hunted = (outcome) => traceHunt(task, { hunt: rounds.length + 1, outcome, summary, bugs, rejected });
    if (!bugs.length) {
      hunted("no bugs, passed");
      addToReport(task, { outcome: "No bugs found", summary, bugs, rejected });
      return { result: { ok: true, sentBack: false, summary: summary.trim(), bugs: [] } };
    }
    if (rounds.length >= rework.maxGoBacks) {
      hunted(`${plural(bugs.length, "bug")}, FAILED: no go-backs left (${rounds.length} of ${rework.maxGoBacks} used)`);
      addToReport(task, { outcome: `${plural(bugs.length, "bug")}, not fixed after ${rework.maxGoBacks} go-backs to Implement`, summary, bugs, rejected });
      return { result: { ok: false, sentBack: false, summary: summary.trim(), bugs } };
    }
    const huntNumber = rounds.length + 1;
    const tested = await findingTests.writeFindingTests({
      findings: bugs,
      key: "bug",
      writePrompt: writeTestsPromptFile,
      writeValues: { spec, bugs: bugSpecs(bugs), tests: failingTests },
      verifyPrompt: verifyTestsPromptFile,
      suiteList, runAgent, send, onEvent, log,
    });
    if (tested.written.kept) {
      findingTests.addFindingTests(task, `Added by UA Testing, hunt ${huntNumber}`, "Written for bugs UA Testing found. Each one fails now and must pass once its bug is fixed.", tested.written.tests);
    }
    const sent = { summary, bugs: tested.findings, rejected, written: tested.written };
    traceHunt(task, { hunt: huntNumber, outcome: `${plural(bugs.length, "bug")}, sent back to Implement (go-back ${rounds.length + 1} of ${rework.maxGoBacks})`, ...sent });
    rework.sendBack(task, "uat", { bugs: sent.bugs });
    addToReport(task, { outcome: `${plural(bugs.length, "bug")}, sent back to Implement`, ...sent });
    if (gitRepo.commit(commitMessage, `Hunt ${huntNumber}`)) send({ kind: "commit", message: commitMessage });
    return { result: { ok: false, sentBack: true, summary: summary.trim(), bugs: sent.bugs } };
  } catch (e) {
    if (!e?.stopped) {
      // Nothing half-done is left behind, such as tests written for bugs that were not sent back.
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
    hunting = null;
    stopping = false;
  }
}

// True while a task is being UA tested.
const running = () => Boolean(hunting);

// Stops the running agent and the commands it started. The run then puts the files back.
function stop() {
  if (!hunting) return;
  stopping = true;
  if (current) {
    current.stopped = true;
    current.stop();
  }
}

// When the app quits: stops the step and puts the files back at once, without waiting for the run to end.
function stopAndRollBack() {
  if (!hunting) return;
  const task = hunting;
  stop();
  try {
    gitRepo.restoreToHead(task);
  } catch {
    // Nothing more can be done while quitting.
  }
}

module.exports = { runUat, running, stop, stopAndRollBack };
