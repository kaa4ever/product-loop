// parseRun (shared/logs.js): one run of an agent's raw log, made readable for a person.
const test = require("node:test");
const assert = require("node:assert/strict");
const project = require("../../shared/project");
const { parseRun } = require("../../shared/logs");

project.setProject("/work/app");
const line = (data) => JSON.stringify(data);
const assistant = (...content) => line({ type: "assistant", message: { content } });
const toolResult = (id, content, isError = false) =>
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] } });

const raw = [
  "=== run · implement · implementer · 2026-12-03T10:42:00.000Z ===",
  "--- Input ---",
  "Build the task.",
  "--- Output ---",
  line({ type: "system", subtype: "init", session_id: "s" }),
  line({ type: "rate_limit_event", rate_limit_info: {} }),
  assistant({ type: "thinking", thinking: "", signature: "xyz" }),
  assistant({ type: "text", text: "I'll fade the idle steps." }),
  assistant({ type: "tool_use", id: "t1", name: "Bash", input: { command: "cd /work/app && npm test\nmore" } }),
  toolResult("t1", "1 failing", true),
  assistant({ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/work/app/a.css", old_string: "x", new_string: "y" } }),
  toolResult("t2", [{ type: "text", text: "ok" }]),
  assistant({ type: "tool_use", id: "t3", name: "Write", input: { file_path: "/work/app/b.css", content: "z" } }),
  assistant({ type: "tool_use", id: "t4", name: "StructuredOutput", input: { ok: false, summary: "Two bugs found.\nMore.", bugs: ["a"] } }),
  line({ type: "result", subtype: "success", is_error: false, duration_ms: 28000, num_turns: 9 }),
].join("\n");

test("a run gives its agent, prompt, outcome and what the agent said and did, without system noise, ending with its answer", () => {
  const run = parseRun(raw);
  assert.equal(run.agent, "implementer");
  assert.equal(run.step, "implement");
  assert.equal(run.at, "2026-12-03T10:42:00.000Z");
  assert.equal(run.prompt, "Build the task.");
  assert.equal(run.status, "passed");
  assert.equal(run.durationMs, 28000);
  assert.equal(run.turns, 9);
  assert.equal(run.filesChanged, 2);
  assert.deepEqual(
    run.events.map((e) => e.kind === "text" ? `say: ${e.text}` : e.label),
    ["say: I'll fade the idle steps.", "Ran npm test", "Edited a.css", "Wrote b.css", "Answered: Two bugs found."],
  );
});

test("a tool line keeps its full input and output, and marks errors", () => {
  const [, bash, edit] = parseRun(raw).events;
  assert.equal(bash.detail, "cd /work/app && npm test\nmore");
  assert.equal(bash.output, "1 failing");
  assert.equal(bash.error, true);
  assert.equal(edit.detail, "a.css\n- x\n+ y");
  assert.equal(edit.output, "ok");
  assert.equal(edit.error, false);
});

test("a run without a result was stopped; one with only error text failed", () => {
  const stopped = raw.split("\n").slice(0, -1).join("\n");
  assert.equal(parseRun(stopped).status, "stopped");
  const crashed = parseRun("=== run · test · tester · 2026-12-03T10:00:00.000Z ===\n--- Input ---\nGo\n--- Output ---\nclaude: not logged in\n");
  assert.equal(crashed.status, "failed");
  assert.equal(crashed.events[0].label, "claude: not logged in");
  assert.equal(crashed.events[0].error, true);
});

test("the final answer is shown as plain text: the summary, then each bug with its kind, file and specification", () => {
  const answer = parseRun(raw).events.at(-1);
  assert.equal(answer.kind, "answer");
  assert.equal(answer.detail, "Two bugs found.\nMore.\n\nOk: no\n\nBugs (1):\n1. a");

  const uat = parseRun(raw.replace(/\{"type":"assistant","message":\{"content":\[\{"type":"tool_use","id":"t4".*\n/, line({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t4", name: "StructuredOutput", input: {
      summary: "Found one bug.",
      bugs: [{ title: "A list starting at 0 copies from 1", kind: "edge-case", file: "ui/shell.js", specification: "Given a list at 0\nThen it starts at 0" }],
    } }] },
  }) + "\n"));
  assert.equal(
    uat.events.at(-1).detail,
    "Found one bug.\n\nBugs (1):\n1. A list starting at 0 copies from 1 (edge-case, ui/shell.js)\n   Specification:\n      Given a list at 0\n      Then it starts at 0",
  );
});

test("a run whose answer reports a problem says what it is; one without says nothing", () => {
  assert.equal(parseRun(raw).problem, "1 bug found");
  const answer = (input) =>
    parseRun(raw.replace(/\{"type":"assistant","message":\{"content":\[\{"type":"tool_use","id":"t4".*\n/,
      line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t4", name: "StructuredOutput", input }] } }) + "\n")).problem;
  assert.equal(answer({ summary: "", bugs: [1, 2, 3, 4] }), "4 bugs found");
  assert.equal(answer({ approved: false, issues: [1] }), "1 issue found");
  assert.equal(answer({ approved: false, issues: [] }), "not approved");
  assert.equal(answer({ passed: false }), "tests failed");
  assert.equal(answer({ summary: "All good.", bugs: [] }), "");
  assert.equal(answer({ approved: true, issues: [] }), "");
});
