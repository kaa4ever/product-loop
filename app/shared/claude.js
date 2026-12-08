// Runs the `claude` CLI in the project folder. Modules do not call this directly:
// they use an agent from shared/agents.js, which sets the system prompt and tools.
//
// Every run is isolated: Claude sees only the system prompt, the prompt and, when a
// sessionId is passed, that conversation. It does not load CLAUDE.md files, auto memory,
// user or project settings, skills, plugins, hooks or MCP servers.
const { spawn } = require("node:child_process");

const isolationArgs = ["--safe-mode", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands"];
const isolationEnv = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };

// tools: the built-in tools Claude may use, all allowed without asking. [] for none.
function cliArgs(prompt, outputFormat, { systemPrompt, tools = [], sessionId = "", schema }) {
  if (!systemPrompt) throw new Error("Every Claude run needs a system prompt.");
  const args = ["-p", prompt, "--output-format", outputFormat, "--system-prompt", systemPrompt, ...isolationArgs];
  args.push("--tools", tools.join(","));
  if (tools.length) args.push("--allowedTools", tools.join(","));
  if (sessionId) args.push("--resume", sessionId);
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  return args;
}

function spawnClaude(args, cwd, detached = false) {
  return spawn("claude", args, { cwd, env: isolationEnv, stdio: ["ignore", "pipe", "pipe"], detached });
}

// Resolves with { result, sessionId }. result is Claude's text answer, or the parsed
// object when a JSON schema is given. Pass sessionId to continue a conversation.
function askClaude(prompt, { cwd, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnClaude(cliArgs(prompt, "json", options), cwd);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      let data;
      try {
        data = JSON.parse(out);
      } catch {
        return reject(new Error(err.trim() || `claude exited with code ${code}`));
      }
      if (data.is_error) return reject(new Error(data.result || "Claude returned an error."));
      if (options.schema && !data.structured_output) return reject(new Error("Claude did not return the expected answer."));
      resolve({ result: options.schema ? data.structured_output : data.result || "", sessionId: data.session_id || options.sessionId || "" });
    });
  });
}

// Starts Claude and reports its progress while it works.
// onEvent gets simple progress events:
//   { kind: "text", text }               something Claude wrote
//   { kind: "tool", name, detail }       a tool call, e.g. Bash with its command
//   { kind: "output", text, isError }    what the tool returned (the end, if long)
// onRaw, if given, gets the raw output as it comes in (e.g. for an agent log).
// Returns { done, stop }. done resolves with { result, sessionId } like askClaude.
const maxOutput = 4000;

function toolDetail(name, input = {}) {
  if (name === "Bash") return input.command || "";
  if (name === "Read") return input.file_path || "";
  if (name === "WebSearch") return input.query || "";
  if (name === "WebFetch") return input.url || "";
  if (name === "Glob" || name === "Grep") return [input.pattern, input.path].filter(Boolean).join(" in ");
  return JSON.stringify(input);
}

function resultText(content) {
  const text = Array.isArray(content) ? content.map((c) => c.text || "").join("\n") : String(content || "");
  return text.length > maxOutput ? "…" + text.slice(-maxOutput) : text;
}

function startClaude(prompt, { cwd, onEvent = () => {}, onRaw = () => {}, ...options } = {}) {
  const args = cliArgs(prompt, "stream-json", options);
  args.push("--verbose");
  // Its own process group, so stop() also ends the commands it started (e.g. a test run).
  const child = spawnClaude(args, cwd, true);
  const hidden = new Set(); // ids of StructuredOutput calls; their results are not shown

  const done = new Promise((resolve, reject) => {
    let buffer = "";
    let err = "";
    let final = null;

    function handle(line) {
      let data;
      try {
        data = JSON.parse(line);
      } catch {
        return;
      }
      if (data.type === "result") final = data;
      for (const part of data.message?.content || []) {
        if (data.type === "assistant" && part.type === "text" && part.text.trim()) {
          onEvent({ kind: "text", text: part.text });
        } else if (data.type === "assistant" && part.type === "tool_use") {
          if (part.name === "StructuredOutput") hidden.add(part.id);
          else onEvent({ kind: "tool", name: part.name, detail: toolDetail(part.name, part.input) });
        } else if (data.type === "user" && part.type === "tool_result" && !hidden.has(part.tool_use_id)) {
          onEvent({ kind: "output", text: resultText(part.content), isError: !!part.is_error });
        }
      }
    }

    child.stdout.on("data", (d) => {
      onRaw(String(d));
      buffer += d;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.forEach(handle);
    });
    child.stderr.on("data", (d) => {
      onRaw(String(d));
      err += d;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (buffer.trim()) handle(buffer);
      if (signal) return reject(new Error("The agent was stopped."));
      if (!final) return reject(new Error(err.trim() || `claude exited with code ${code}`));
      if (final.is_error) return reject(new Error(final.result || "Claude returned an error."));
      if (options.schema && !final.structured_output) return reject(new Error("Claude did not return the expected answer."));
      resolve({ result: options.schema ? final.structured_output : final.result || "", sessionId: final.session_id || "" });
    });
  });

  function stop() {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill();
    }
  }

  return { done, stop };
}

module.exports = { askClaude, startClaude };
