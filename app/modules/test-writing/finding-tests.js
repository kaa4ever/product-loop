// Failing tests for what a reviewer found: UA Testing's bugs (modules/uat/uat.js) and Code Review's logic
// issues (modules/review/review.js). They prove each finding, and let the implementer check its fix.
// The same guidelines as the "Write failing tests" step (main.js):
//   1. The "test-writer" agent writes a test for each finding, from its description, except for a purely
//      visual finding or one the suites cannot test, which it lists as untested, with the reason. It changes
//      test files only: any other file it changes is put back.
//   2. A "tester" agent checks that each new test fails because of its finding, and that no other test fails.
//      If not, all the new tests are put back, and the findings go back without them.
//   3. Kept tests are added to <task folder>/2-failing-tests.md (addFindingTests), so the implementer must make
//      them pass and may not change their files.
// No Electron here.
// Progress is passed to send(progress):
//   { kind: "phase", phase: "writing-tests" | "verifying-tests" }
//   { kind: "failing-tests", tests, kept }   how many tests were written, and whether they were kept
//   { kind: "note", text }
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { projectDir, taskPath } = require("../../shared/project");
const { failingTestsFileName } = require("../../shared/spec");
const { isTestFile, takeSnapshot, changedSince, restore } = require("../../shared/snapshot");
const { testFields, verifySchema, combine, testLine, testList } = require("./tests");

const testWriter = agent("test-writer");
const tester = agent("tester");

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fill = (file, values) =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{{${k}}}`, () => v), fs.readFileSync(file, "utf8"));

// The test writer's answer: a test for each finding that can be tested, by the finding's number (1, 2, ...),
// in the field `key` ("bug" or "issue").
const writeSchema = (key) => ({
  type: "object",
  properties: {
    summary: { type: "string" },
    tests: {
      type: "array",
      items: {
        type: "object",
        properties: { [key]: { type: "integer" }, ...testFields, scenario: { type: "string" }, change: { type: "string", enum: ["new", "updated"] } },
        required: [key, "suite", "file", "name", "scenario", "change"],
      },
    },
    untested: {
      type: "array",
      items: { type: "object", properties: { [key]: { type: "integer" }, reason: { type: "string" } }, required: [key, "reason"] },
    },
  },
  required: ["summary", "tests", "untested"],
});

// Writes and checks failing tests for `findings` (numbered 1, 2, ... in the prompt). The tree must be clean (at
// HEAD) when it starts.
//   key: "bug" or "issue", the word for a finding.
//   writePrompt, verifyPrompt: the prompt files; writeValues fill the first ({{suites}} is added to both).
//   runAgent(who, prompt, opts): the step's own, so stopping the step stops these agents too.
// Resolves with the findings, each with its tests ("suite | `file` | name" lines) or why it has none
// (untested), and written: { kept, tests, summary, problems } for the report and the trace.
async function writeFindingTests({ findings, key, writePrompt, writeValues, verifyPrompt, suiteList, runAgent, send, onEvent, log }) {
  const snap = takeSnapshot(projectDir());
  send({ kind: "phase", phase: "writing-tests" });
  const written = (await runAgent(testWriter, fill(writePrompt, { ...writeValues, suites: suiteList }), { schema: writeSchema(key), onEvent, log })).result;
  const tests = (Array.isArray(written.tests) ? written.tests : [])
    .map((t) => ({
      finding: Number(t?.[key]),
      suite: String(t?.suite || "").trim(),
      file: String(t?.file || "").trim(),
      name: String(t?.name || "").trim(),
      scenario: String(t?.scenario || "").trim(),
      change: t?.change === "updated" ? "updated" : "new",
    }))
    .filter((t) => t.file && t.name && findings[t.finding - 1]);
  const summary = String(written.summary || "").trim();

  // Only test files are kept: the test writer may not change source code.
  const testFiles = new Set(tests.map((t) => path.normalize(t.file)));
  const notTests = changedSince(snap).filter((f) => !isTestFile(f) && !testFiles.has(path.normalize(f)));
  if (notTests.length) {
    restore(snap, notTests);
    send({ kind: "note", text: `The test writer changed files that are not tests, which were put back: ${notTests.join(", ")}` });
  }

  let problems = [];
  if (tests.length) {
    send({ kind: "phase", phase: "verifying-tests" });
    const verified = (await runAgent(tester, fill(verifyPrompt, { suites: suiteList, tests: testList(tests) }), { schema: verifySchema, onEvent, log })).result;
    problems = [
      ...combine(tests, verified)
        .filter((t) => t.state !== "red")
        .map((t) => `${t.file}: ${t.name}: ${t.state === "passed" ? `passes, so it does not catch the ${key}` : `fails for the wrong reason: ${t.reason}`}`),
      ...(verified.otherFailures || []).map((f) => `other test fails: ${f}`),
    ];
    if (problems.length) {
      restore(snap);
      send({ kind: "note", text: `The failing tests for the ${key}s were not kept, and the ${key}s go back without them:\n${problems.map((p) => `- ${p}`).join("\n")}` });
    }
  }
  const kept = tests.length > 0 && !problems.length;
  const untested = new Map((Array.isArray(written.untested) ? written.untested : []).map((u) => [Number(u?.[key]), String(u?.reason || "").trim()]));
  const notKept = `Tests were written for it, but they did not fail because of the ${key}, so they were not kept.`;
  const withTests = findings.map((finding, index) => {
    const number = index + 1;
    const own = kept ? tests.filter((t) => t.finding === number) : [];
    if (own.length) return { ...finding, tests: own.map((t) => `${t.suite} | \`${t.file}\` | ${t.name}`) };
    const why = !kept && tests.some((t) => t.finding === number) ? notKept : untested.get(number);
    return why ? { ...finding, untested: why } : finding;
  });
  send({ kind: "failing-tests", tests: tests.length, kept });
  return { findings: withTests, written: { kept, tests: kept ? tests : [], summary, problems } };
}

// Adds kept tests to 2-failing-tests.md under `heading`, below the task's own, so the Implement step runs
// them, must make them pass and may not change their files.
function addFindingTests(task, heading, intro, tests) {
  const file = path.join(taskPath(task), failingTestsFileName);
  const text = fs.readFileSync(file, "utf8").trimEnd();
  fs.writeFileSync(file, `${text}\n\n${[`## ${heading}`, intro, tests.map(testLine).join("\n")].join("\n\n")}\n`);
}

// Lines for the loop trace: how many tests were kept, the problems, and why findings have no test.
// title(finding) names a finding; word is "bug" or "issue".
function traceLines(written, findings, title, word) {
  if (!written) return [];
  const lines = [
    written.kept
      ? `failing tests: ${plural(written.tests.length, "test")} kept, for ${plural(findings.filter((f) => f.tests).length, word)}`
      : `failing tests: none kept${written.problems.length ? "" : " (none written)"}`,
    ...written.problems.map((p) => `- ${p.replace(/\s+/g, " ")}`),
  ];
  for (const f of findings) if (f.untested) lines.push(`- untested: ${title(f)}: ${f.untested.replace(/\s+/g, " ")}`);
  return lines;
}

// The "### Failing tests" part of a step's report: the test writer's summary and the problems.
const reportPart = (written) =>
  written ? `### Failing tests\n\n${[written.summary, ...written.problems.map((p) => `- ${p}`)].filter(Boolean).join("\n\n")}` : "";

// The tests written for a finding, or why it has none, as Markdown for the implementer.
const findingTests = (f) =>
  Array.isArray(f.tests) && f.tests.length ? `**Failing tests**: they fail now, and must pass once this is fixed.\n${f.tests.map((t) => `- ${t}`).join("\n")}`
  : f.untested ? `**Failing tests**: none. ${f.untested}`
  : "";

module.exports = { writeFindingTests, addFindingTests, traceLines, reportPart, findingTests };
