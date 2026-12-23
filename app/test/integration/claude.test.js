// Integration tests for shared/claude.js against a fake `claude` CLI.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const { askClaude, startClaude } = require("../../shared/claude");

after(() => fake.cleanup());

const cwd = fs.realpathSync(fake.dir);
const base = { cwd, systemPrompt: "You are a test." };

// --- askClaude -----------------------------------------------------------------

test("askClaude runs claude isolated, with the prompt, system prompt and tools", async () => {
  fake.respondJson({ result: "hi", session_id: "s1" });
  await askClaude("Hello?", { ...base, tools: ["Read", "Glob"] });
  const { args, cwd: runCwd, autoMemory } = fake.lastCall();

  assert.equal(flag(args, "-p"), "Hello?");
  assert.equal(flag(args, "--output-format"), "stream-json");
  assert.ok(args.includes("--verbose"));
  assert.equal(flag(args, "--system-prompt"), "You are a test.");
  assert.ok(args.includes("--safe-mode"));
  assert.equal(flag(args, "--setting-sources"), "");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.ok(args.includes("--disable-slash-commands"));
  assert.equal(flag(args, "--tools"), "Read,Glob");
  assert.equal(flag(args, "--allowedTools"), "Read,Glob");
  assert.ok(!args.includes("--resume"));
  assert.ok(!args.includes("--json-schema"));
  assert.equal(runCwd, cwd);
  assert.equal(autoMemory, "1");
});

test("askClaude with no tools passes an empty tool list and allows none", async () => {
  fake.respondJson({ result: "ok" });
  await askClaude("x", base);
  const { args } = fake.lastCall();
  assert.equal(flag(args, "--tools"), "");
  assert.ok(!args.includes("--allowedTools"));
});

test("askClaude passes the session and the JSON schema", async () => {
  const schema = { type: "object", properties: { a: { type: "string" } } };
  fake.respondJson({ structured_output: { a: "b" }, session_id: "s2" });
  await askClaude("x", { ...base, sessionId: "s1", schema });
  const { args } = fake.lastCall();
  assert.equal(flag(args, "--resume"), "s1");
  assert.deepEqual(JSON.parse(flag(args, "--json-schema")), schema);
});

test("askClaude needs a system prompt", async () => {
  await assert.rejects(askClaude("x", { cwd }), /needs a system prompt/);
});

test("askClaude resolves with the text result and the session id", async () => {
  fake.respondJson({ result: "The answer", session_id: "abc" });
  assert.deepEqual(await askClaude("x", base), { result: "The answer", sessionId: "abc" });
});

test("askClaude keeps the given session id when claude returns none", async () => {
  fake.respondJson({});
  assert.deepEqual(await askClaude("x", { ...base, sessionId: "old" }), { result: "", sessionId: "old" });
});

test("askClaude with a schema resolves with the structured output", async () => {
  fake.respondJson({ result: "text", structured_output: { ok: true }, session_id: "s" });
  const answer = await askClaude("x", { ...base, schema: { type: "object" } });
  assert.deepEqual(answer, { result: { ok: true }, sessionId: "s" });
});

test("askClaude with a schema rejects when there is no structured output", async () => {
  fake.respondJson({ result: "text" });
  await assert.rejects(askClaude("x", { ...base, schema: { type: "object" } }), /did not return the expected answer/);
});

test("askClaude rejects with claude's error result", async () => {
  fake.respondJson({ is_error: true, result: "Rate limited" });
  await assert.rejects(askClaude("x", base), /Rate limited/);
});

test("askClaude rejects with stderr, or the exit code, when the output is not JSON", async () => {
  fake.respond({ stdout: "not json", stderr: "  Something broke\n", code: 1 });
  await assert.rejects(askClaude("x", base), { message: "Something broke" });
  fake.respond({ code: 3 });
  await assert.rejects(askClaude("x", base), { message: "claude exited with code 3" });
});

// --- What a run used -----------------------------------------------------------

// What the real CLI reports for a run that resumed a conversation: the total cost and modelUsage are those of the whole
// conversation. This run made one fifth of it.
const model = (costUSD, share) => ({ "claude-opus-5-6": { inputTokens: 125000 * share, outputTokens: 12500 * share, cacheReadInputTokens: 625000 * share, cacheCreationInputTokens: 0, costUSD } });
const resumedResult = {
  type: "result", result: "ok", session_id: "s-old", total_cost_usd: 1.25,
  usage: { input_tokens: 25000, output_tokens: 2500, cache_read_input_tokens: 125000, cache_creation_input_tokens: 0 },
  modelUsage: model(1.25, 1),
  model_usage_since_last_result: model(0.25, 0.2),
};
const run = { ask: askClaude, start: (prompt, options) => startClaude(prompt, options).done };

for (const [name, claude] of Object.entries(run)) {
  // Calls claude and returns what it reported to onUsage.
  const usagesOf = async (...lines) => {
    fake.respondStream(lines);
    const usages = [];
    await claude("x", { ...base, sessionId: "s-old", onUsage: (usage) => usages.push(usage) });
    return usages;
  };

  test(`${name}: a resumed run reports its own cost, not that of the conversation, also when nothing is known of the earlier runs`, async () => {
    assert.deepEqual(await usagesOf(resumedResult), [{ input: 25000, output: 2500, cached: 125000, cost: 0.25 }]);
  });

  test(`${name}: a run with several results costs all of them together`, async () => {
    const [usage] = await usagesOf(resumedResult, { ...resumedResult, total_cost_usd: 1.75, model_usage_since_last_result: model(0.5, 0.2) });
    assert.equal(usage.cost, 0.75);
  });

  test(`${name}: without the cost of the run by itself, as from an older CLI, the total counts`, async () => {
    const { model_usage_since_last_result: _, ...older } = resumedResult;
    assert.equal((await usagesOf(older))[0].cost, 1.25);
  });
}

// --- startClaude ---------------------------------------------------------------

function assistant(...content) {
  return { type: "assistant", message: { content } };
}
function toolResult(id, content, isError = false) {
  return { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] } };
}

test("startClaude streams JSON, verbosely, in its own process group", async () => {
  fake.respondStream([{ type: "result", result: "done", session_id: "s" }]);
  const run = startClaude("Go", { ...base, tools: ["Bash"], sessionId: "s0" });
  await run.done;
  const { args } = fake.lastCall();
  assert.equal(flag(args, "--output-format"), "stream-json");
  assert.ok(args.includes("--verbose"));
  assert.equal(flag(args, "--resume"), "s0");
  assert.equal(flag(args, "--tools"), "Bash");
});

test("startClaude reports text, tool calls and tool output as events", async () => {
  fake.respondStream([
    { type: "system", subtype: "init" },
    assistant({ type: "text", text: "Let me look." }, { type: "text", text: "   " }),
    assistant({ type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test" } }),
    toolResult("t1", "all passed"),
    assistant({ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/a.js" } }),
    toolResult("t2", [{ type: "text", text: "line 1" }, { type: "text", text: "line 2" }]),
    assistant({ type: "tool_use", id: "t3", name: "Glob", input: { pattern: "*.js", path: "src" } }),
    assistant({ type: "tool_use", id: "t4", name: "Grep", input: { pattern: "foo" } }),
    assistant({ type: "tool_use", id: "t5", name: "Edit", input: { file_path: "/b.js" } }),
    toolResult("t5", "failed", true),
    { type: "result", result: "Finished", session_id: "s9" },
  ]);
  const events = [];
  const answer = await startClaude("x", { ...base, onEvent: (e) => events.push(e) }).done;

  assert.deepEqual(answer, { result: "Finished", sessionId: "s9" });
  assert.deepEqual(events, [
    { kind: "text", text: "Let me look." },
    { kind: "tool", name: "Bash", detail: "npm test" },
    { kind: "output", text: "all passed", isError: false },
    { kind: "tool", name: "Read", detail: "/a.js" },
    { kind: "output", text: "line 1\nline 2", isError: false },
    { kind: "tool", name: "Glob", detail: "*.js in src" },
    { kind: "tool", name: "Grep", detail: "foo" },
    { kind: "tool", name: "Edit", detail: JSON.stringify({ file_path: "/b.js" }) },
    { kind: "output", text: "failed", isError: true },
  ]);
});

test("startClaude hides the StructuredOutput call and its result", async () => {
  fake.respondStream([
    assistant({ type: "tool_use", id: "so", name: "StructuredOutput", input: { a: 1 } }),
    toolResult("so", "Structured output provided successfully"),
    { type: "result", structured_output: { a: 1 }, session_id: "s" },
  ]);
  const events = [];
  const answer = await startClaude("x", { ...base, schema: { type: "object" }, onEvent: (e) => events.push(e) }).done;
  assert.deepEqual(events, []);
  assert.deepEqual(answer, { result: { a: 1 }, sessionId: "s" });
});

test("startClaude shows only the end of long tool output", async () => {
  const long = "a".repeat(1000) + "b".repeat(4000);
  fake.respondStream([toolResult("t", long), { type: "result", result: "" }]);
  const events = [];
  await startClaude("x", { ...base, onEvent: (e) => events.push(e) }).done;
  assert.equal(events[0].text, "…" + "b".repeat(4000));
});

test("startClaude reads a last line without a newline and skips lines that are not JSON", async () => {
  fake.respond({
    stdout: "garbage\n" + JSON.stringify(assistant({ type: "text", text: "hi" })) + "\n" + JSON.stringify({ type: "result", result: "end" }),
  });
  const events = [];
  const answer = await startClaude("x", { ...base, onEvent: (e) => events.push(e) }).done;
  assert.deepEqual(events, [{ kind: "text", text: "hi" }]);
  assert.deepEqual(answer, { result: "end", sessionId: "" });
});

test("startClaude rejects without a result, on an error result, or without structured output", async () => {
  fake.respond({ stderr: "crashed", code: 1 });
  await assert.rejects(startClaude("x", base).done, { message: "crashed" });

  fake.respondStream([{ type: "result", is_error: true, result: "Overloaded" }]);
  await assert.rejects(startClaude("x", base).done, { message: "Overloaded" });

  fake.respondStream([{ type: "result", result: "text" }]);
  await assert.rejects(startClaude("x", { ...base, schema: { type: "object" } }).done, /did not return the expected answer/);
});

test("stop() ends a running claude and the run rejects", async () => {
  fake.respond({ hang: true });
  const run = startClaude("x", base);
  // Wait until the fake has started.
  for (let i = 0; i < 100 && !fs.existsSync(`${fake.dir}/call.json`); i++) await new Promise((r) => setTimeout(r, 20));
  run.stop();
  await assert.rejects(run.done, { message: "The agent was stopped." });
});
