// Failing tests, shared by the steps that write them: "Write failing tests" (main.js) and UA Testing, which
// writes a failing test for each bug it finds (modules/uat/uat.js). No Electron here.
//   - the fields of a test in the agents' answers, and the schema of the tester's verifying answer,
//   - combine(): joins the tests that were written with how they ran,
//   - testLine(): a test as listed in <task folder>/2-failing-tests.md, which the Implement step reads.

const testFields = { suite: { type: "string" }, file: { type: "string" }, name: { type: "string" } };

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

const key = (t) => `${t.file}\n${t.name}`.trim().toLowerCase();

// Joins what was written with how it ran. Each test gets a state:
// "red" (fails because the behaviour is missing: what we want), "passed" or "broken" (fails for another reason).
function combine(written, verified) {
  const found = new Map((verified.tests || []).map((t) => [key(t), t]));
  return written.map((t) => {
    const v = found.get(key(t));
    if (!v) return { ...t, state: "broken", reason: "Not found in the test output." };
    const state = !v.failed ? "passed" : v.rightReason ? "red" : "broken";
    return { ...t, state, reason: v.reason };
  });
}

// "- suite | `file` | name: scenario", as in 2-failing-tests.md (listedTestFiles in implement.js reads the files).
const testLine = (t) => `- ${t.suite} | \`${t.file}\` | ${t.name}: ${t.change === "updated" ? "(updated) " : ""}${t.scenario}`;

// "- suite | file | name", the list the tester gets.
const testList = (tests) => tests.map((t) => `- ${t.suite} | ${t.file} | ${t.name}`).join("\n");

module.exports = { testFields, verifySchema, combine, testLine, testList };
