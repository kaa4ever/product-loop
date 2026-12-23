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
function cliArgs(prompt, { systemPrompt, tools = [], sessionId = "", schema }) {
  if (!systemPrompt) throw new Error("Every Claude run needs a system prompt.");
  const args = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--system-prompt", systemPrompt, ...isolationArgs];
  args.push("--tools", tools.join(","));
  if (tools.length) args.push("--allowedTools", tools.join(","));
  if (sessionId) args.push("--resume", sessionId);
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  return args;
}

function spawnClaude(args, cwd, detached = false) {
  return spawn("claude", args, { cwd, env: isolationEnv, stdio: ["ignore", "pipe", "pipe"], detached });
}

// A line of the CLI's stream-json output as an object, or null when it is not JSON.
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

// The estimated cost in US dollars of one run by itself. total_cost_usd and modelUsage are those of the whole
// conversation, also what earlier runs of it cost; model_usage_since_last_result has only what is new, for every model
// used. The CLI reports that with --output-format stream-json only, and older versions not at all: then the total counts,
// which is too high for a resumed conversation.
function runCost(results) {
  if (!results.every((r) => r.model_usage_since_last_result)) return results.at(-1).total_cost_usd || 0;
  const models = results.flatMap((r) => Object.values(r.model_usage_since_last_result));
  return models.reduce((total, model) => total + (model.costUSD || 0), 0);
}

// Calls onUsage({ input, output, cached, cost }) with the tokens and the estimated cost that Claude Code reports in the
// results of a run (usually one), also when it ended with an error. Tokens written to the cache were sent as input, so
// they count as input; cached tokens are the ones read from the cache.
function reportUsage(results, onUsage) {
  const { usage, total_cost_usd: total } = results.at(-1);
  if (!usage && total === undefined) return;
  onUsage({
    input: (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0),
    output: usage?.output_tokens || 0,
    cached: usage?.cache_read_input_tokens || 0,
    cost: runCost(results),
  });
}

// The answer in a run's final result: the text, or the parsed object when a JSON schema was given.
// Throws when Claude ended with an error or did not give that object.
function answerOf(final, schema) {
  if (final.is_error) throw new Error(final.result || "Claude returned an error.");
  if (schema && !final.structured_output) throw new Error("Claude did not return the expected answer.");
  return schema ? final.structured_output : final.result || "";
}

// Resolves with { result, sessionId }. result is Claude's text answer, or the parsed
// object when a JSON schema is given. Pass sessionId to continue a conversation.
// onUsage, if given, gets what the run used (see reportUsage).
function askClaude(prompt, { cwd, onUsage = () => {}, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnClaude(cliArgs(prompt, options), cwd);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      const results = out.split("\n").map(parseLine).filter((data) => data?.type === "result");
      if (!results.length) return reject(new Error(err.trim() || `claude exited with code ${code}`));
      reportUsage(results, onUsage);
      const final = results.at(-1);
      try {
        resolve({ result: answerOf(final, options.schema), sessionId: final.session_id || options.sessionId || "" });
      } catch (e) {
        reject(e);
      }
    });
  });
}

// Starts Claude and reports its progress while it works.
// onEvent gets simple progress events:
//   { kind: "text", text }               something Claude wrote
//   { kind: "tool", name, detail }       a tool call, e.g. Bash with its command
//   { kind: "output", text, isError }    what the tool returned (the end, if long)
// onRaw, if given, gets the raw output as it comes in (e.g. for an agent log).
// onUsage, if given, gets what the run used once it ended (see reportUsage); not when it was cut off before its result.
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

function startClaude(prompt, { cwd, onEvent = () => {}, onRaw = () => {}, onUsage = () => {}, ...options } = {}) {
  // Its own process group, so stop() also ends the commands it started (e.g. a test run).
  const child = spawnClaude(cliArgs(prompt, options), cwd, true);
  const hidden = new Set(); // ids of StructuredOutput calls; their results are not shown

  const done = new Promise((resolve, reject) => {
    let buffer = "";
    let err = "";
    const results = [];

    function handle(line) {
      const data = parseLine(line);
      if (!data) return;
      if (data.type === "result") results.push(data);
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
      if (results.length) reportUsage(results, onUsage);
      if (signal) return reject(new Error("The agent was stopped."));
      if (!results.length) return reject(new Error(err.trim() || `claude exited with code ${code}`));
      const final = results.at(-1);
      try {
        resolve({ result: answerOf(final, options.schema), sessionId: final.session_id || "" });
      } catch (e) {
        reject(e);
      }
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
