// Integration tests for shared/agents.js against a fake `claude` CLI.
const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();
const project = require("../../shared/project");
const { agent, agentNames, webTools } = require("../../shared/agents");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts", "agents");
const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-project-")));
project.setProject(projectDir);

after(() => {
  fake.cleanup();
  fs.rmSync(projectDir, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(projectDir, "CLAUDE.md"), { force: true });
  fs.rmSync(path.join(projectDir, "AGENTS.md"), { force: true });
  fs.rmSync(path.join(projectDir, ".claude"), { recursive: true, force: true });
});

function readPrompt(name) {
  return fs.readFileSync(path.join(promptsDir, `${name}.md`), "utf8").trim();
}

test("the app has the writer, spec-verifier, tester, test-builder, test-writer, implementer, uat, reviewer, handover and bug-hunter agents", () => {
  assert.deepEqual(
    [...agentNames].sort(),
    ["writer", "spec-verifier", "tester", "test-builder", "test-writer", "implementer", "uat", "reviewer", "handover", "bug-hunter"].sort(),
  );
  assert.throws(() => agent("nobody"), /No agent named nobody/);
});

// Fix a bug: a separate agent hunts for the bug the user describes. It may read files, run tests, check logs and
// run the app (Bash), so it has Bash and the read-only tools; the app undoes its changes.
test("the bug-hunter agent has its own system prompt and may read files and run commands", async () => {
  fake.respondJson({ result: "", session_id: "hunter-1" });
  await agent("bug-hunter").ask("x");
  const { args } = fake.lastCall();
  assert.equal(flag(args, "--system-prompt"), `${readPrompt("bug-hunter")}\n\nThe project folder, your working directory, is ${projectDir}`);
  for (const other of agentNames.filter((name) => name !== "bug-hunter")) {
    assert.notEqual(readPrompt("bug-hunter"), readPrompt(other), `the bug-hunter's prompt is its own, not the ${other}'s`);
  }
  const tools = flag(args, "--tools").split(",");
  for (const tool of ["Bash", "Read", "Glob", "Grep"]) assert.ok(tools.includes(tool), `the bug-hunter may use ${tool}, got: ${tools}`);
});

test("an agent runs in the project folder with its system prompt and its tools", async () => {
  fake.respondJson({ result: "hi", session_id: "writer-1" });
  const answer = await agent("writer").ask("Hello");
  assert.deepEqual(answer, { result: "hi", sessionId: "writer-1" });

  const { args, cwd } = fake.lastCall();
  assert.equal(cwd, projectDir);
  assert.equal(flag(args, "-p"), "Hello");
  assert.equal(flag(args, "--system-prompt"), `${readPrompt("writer")}\n\nThe project folder, your working directory, is ${projectDir}`);
  assert.equal(flag(args, "--tools"), "Read,Glob,Grep");
});

test("each agent gets its own tools", async () => {
  const expected = {
    writer: "Read,Glob,Grep",
    "spec-verifier": "Read,Glob,Grep",
    tester: "Bash,Read,Glob,Grep",
    "test-builder": "Bash,Edit,Write,Read,Glob,Grep",
    "test-writer": "Bash,Edit,Write,Read,Glob,Grep",
    implementer: "Bash,Edit,Write,Read,Glob,Grep",
    reviewer: "Bash,Read,Glob,Grep",
    "uat": "Bash,Read,Glob,Grep",
  };
  for (const [name, tools] of Object.entries(expected)) {
    fake.respondJson({ result: "" });
    await agent(name).ask("x");
    assert.equal(flag(fake.lastCall().args, "--tools"), tools, name);
  }
});

test("a call can narrow the agent's tools but not add to them", async () => {
  fake.respondJson({ result: "" });
  await agent("tester").ask("x", { tools: ["Read"] });
  assert.equal(flag(fake.lastCall().args, "--tools"), "Read");

  fake.respondJson({ result: "" });
  await agent("tester").ask("x", { tools: [] });
  assert.equal(flag(fake.lastCall().args, "--tools"), "");

  await assert.rejects(agent("spec-verifier").ask("x", { tools: ["Read", "Bash", "Write"] }), {
    message: "The spec-verifier agent may not use Bash, Write.",
  });
  assert.throws(() => agent("writer").start("x", { tools: ["Edit"] }), /The writer agent may not use Edit/);
});

test("the chat agents may look things up on the web, but only in a call that asks for it", async () => {
  assert.deepEqual(webTools, ["WebSearch", "WebFetch"]);
  for (const name of ["writer", "tester"]) {
    fake.respondJson({ result: "" });
    await agent(name).ask("x", { tools: ["Read", ...webTools] });
    assert.equal(flag(fake.lastCall().args, "--tools"), "Read,WebSearch,WebFetch", name);
    assert.equal(flag(fake.lastCall().args, "--allowedTools"), "Read,WebSearch,WebFetch", name);

    fake.respondJson({ result: "" });
    await agent(name).ask("x");
    assert.ok(!flag(fake.lastCall().args, "--tools").includes("Web"), `${name} runs offline by default`);
  }
  for (const name of ["spec-verifier", "test-builder", "test-writer", "implementer", "uat", "reviewer"]) {
    await assert.rejects(agent(name).ask("x", { tools: ["Read", "WebFetch"] }), /may not use WebFetch/, name);
  }
});

test("a session started by one agent cannot be continued by another", async () => {
  fake.respondJson({ result: "", session_id: "writer-session" });
  await agent("writer").ask("x");

  await assert.rejects(agent("spec-verifier").ask("x", { sessionId: "writer-session" }), {
    message: "Session writer-session belongs to the writer agent, not spec-verifier.",
  });

  fake.respondJson({ result: "", session_id: "writer-session" });
  await agent("writer").ask("again", { sessionId: "writer-session" });
  assert.equal(flag(fake.lastCall().args, "--resume"), "writer-session");
});

test("sessions from start() are owned too, and unknown sessions are trusted", async () => {
  fake.respondStream([{ type: "result", result: "", session_id: "tester-run" }]);
  const answer = await agent("tester").start("x").done;
  assert.equal(answer.sessionId, "tester-run");
  assert.throws(() => agent("test-builder").start("x", { sessionId: "tester-run" }), /belongs to the tester agent/);

  fake.respondJson({ result: "" });
  await agent("writer").ask("x", { sessionId: "saved-earlier" });
  assert.equal(flag(fake.lastCall().args, "--resume"), "saved-earlier");
});

test("every agent gets the project's AGENTS.md and CLAUDE.md files", async () => {
  fs.writeFileSync(path.join(projectDir, "AGENTS.md"), "Write specs in Danish.");
  fs.writeFileSync(path.join(projectDir, "CLAUDE.md"), "  Use tabs.\n");
  fs.mkdirSync(path.join(projectDir, ".claude"));
  fs.writeFileSync(path.join(projectDir, ".claude", "CLAUDE.md"), "Run npm ci first.");

  for (const name of agentNames) {
    fake.respondJson({ result: "" });
    await agent(name).ask("x");
    const prompt = flag(fake.lastCall().args, "--system-prompt");
    assert.ok(prompt.startsWith(readPrompt(name)), name);
    assert.ok(prompt.includes(`<project-instructions file="AGENTS.md">\nWrite specs in Danish.\n</project-instructions>`), name);
    assert.ok(prompt.includes(`<project-instructions file="CLAUDE.md">\nUse tabs.\n</project-instructions>`), name);
    assert.ok(prompt.includes(`<project-instructions file="${path.join(".claude", "CLAUDE.md")}">\nRun npm ci first.\n</project-instructions>`), name);
    assert.ok(prompt.indexOf("Write specs in Danish.") < prompt.indexOf("Use tabs."), name);
    assert.ok(prompt.indexOf("Use tabs.") < prompt.indexOf("Run npm ci first."), name);
  }
});

test("empty or missing instruction files add nothing", async () => {
  fs.writeFileSync(path.join(projectDir, "CLAUDE.md"), "   \n");
  fake.respondJson({ result: "" });
  await agent("tester").ask("x");
  assert.equal(
    flag(fake.lastCall().args, "--system-prompt"),
    `${readPrompt("tester")}\n\nThe project folder, your working directory, is ${projectDir}`,
  );
});
