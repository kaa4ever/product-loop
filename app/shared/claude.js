// Runs the `claude` CLI in the project folder.
const { spawn } = require("node:child_process");

// Resolves with { result, sessionId }. result is Claude's text answer, or the parsed
// object when a JSON schema is given. Pass sessionId to continue a conversation.
function askClaude(prompt, { cwd, sessionId = "", schema } = {}) {
  return new Promise((resolve, reject) => {
    const cliArgs = ["-p", prompt, "--output-format", "json"];
    if (sessionId) cliArgs.push("--resume", sessionId);
    if (schema) cliArgs.push("--json-schema", JSON.stringify(schema));
    const child = spawn("claude", cliArgs, { cwd, stdio: ["ignore", "pipe", "pipe"] });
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
      if (schema && !data.structured_output) return reject(new Error("Claude did not return the expected answer."));
      resolve({ result: schema ? data.structured_output : data.result || "", sessionId: data.session_id || sessionId });
    });
  });
}

// Starts a new, separate Claude agent and reports its progress while it works.
// tools: the built-in tools it may use, all allowed without asking.
// onEvent gets simple progress events:
//   { kind: "text", text }               something Claude wrote
//   { kind: "tool", name, detail }       a tool call, e.g. Bash with its command
//   { kind: "output", text, isError }    what the tool returned (the end, if long)
// Returns { done, stop }. done resolves with { result, sessionId } like askClaude.
const maxOutput = 4000;

function toolDetail(name, input = {}) {
  if (name === "Bash") return input.command || "";
  if (name === "Read") return input.file_path || "";
  if (name === "Glob" || name === "Grep") return [input.pattern, input.path].filter(Boolean).join(" in ");
  return JSON.stringify(input);
}

function resultText(content) {
  const text = Array.isArray(content) ? content.map((c) => c.text || "").join("\n") : String(content || "");
  return text.length > maxOutput ? "…" + text.slice(-maxOutput) : text;
}

function startAgent(prompt, { cwd, schema, tools = [], onEvent = () => {} } = {}) {
  const cliArgs = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--tools", ...tools, "--allowedTools", ...tools];
  if (schema) cliArgs.push("--json-schema", JSON.stringify(schema));
  // Its own process group, so stop() also ends the commands it started (e.g. a test run).
  const child = spawn("claude", cliArgs, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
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
      buffer += d;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.forEach(handle);
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (buffer.trim()) handle(buffer);
      if (signal) return reject(new Error("The agent was stopped."));
      if (!final) return reject(new Error(err.trim() || `claude exited with code ${code}`));
      if (final.is_error) return reject(new Error(final.result || "Claude returned an error."));
      if (schema && !final.structured_output) return reject(new Error("Claude did not return the expected answer."));
      resolve({ result: schema ? final.structured_output : final.result || "", sessionId: final.session_id || "" });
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

module.exports = { askClaude, startAgent };
