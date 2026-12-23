// A fake `claude` CLI for the integration tests. installFakeClaude() puts a `claude`
// script first on PATH. Each run of it records its arguments, working folder and
// environment in <dir>/call.json (and adds them to <dir>/calls.json), then answers with
// <dir>/response.json, or with the next answer in <dir>/queue.json when there is one:
//   { stdout, stderr, code, hang, writes }   hang: true keeps it running until it is stopped.
//   writes: { "relative/path": "content" | null } changes files in its working folder first,
//   like an agent editing code (null deletes the file).
//   {{session}} in stdout becomes the id of the run's conversation, as with the real CLI: the one it resumes,
//   or a new id for a new conversation.
//   A result with model_usage_since_last_result (what the run itself used, per model) gets the modelUsage and
//   total_cost_usd of its whole conversation so far, as with the real CLI, unless it has a modelUsage already.
//   unreported: usage per model of a run that goes on after the app lost it: it only adds to its conversation.
// Call installFakeClaude() before requiring shared/claude.js: that module copies the
// environment when it loads.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.FAKE_CLAUDE_DIR;
const call = {
  args: process.argv.slice(2),
  cwd: process.cwd(),
  autoMemory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY,
};
// The tests poll these files while a run writes them: write each whole, then move it into place, so a
// read never sees a half-written (or empty) file.
const writeWhole = (file, text) => {
  fs.writeFileSync(file + ".tmp", text);
  fs.renameSync(file + ".tmp", file);
};
// Take the answer before recording the call: a test that sees the call and then stops the run must\n// find the answer already used, even when the stop kills this process right after the record.\nconst queueFile = path.join(dir, "queue.json");
let response;
if (fs.existsSync(queueFile)) {
  const queue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  response = queue.shift() || { stderr: "The fake claude has no more answers queued.", code: 1 };
  writeWhole(queueFile, JSON.stringify(queue));
} else {
  response = JSON.parse(fs.readFileSync(path.join(dir, "response.json"), "utf8"));
}
writeWhole(path.join(dir, "call.json"), JSON.stringify(call));
const callsFile = path.join(dir, "calls.json");
const calls = fs.existsSync(callsFile) ? JSON.parse(fs.readFileSync(callsFile, "utf8")) : [];
writeWhole(callsFile, JSON.stringify([...calls, call]));
for (const [file, content] of Object.entries(response.writes || {})) {
  const target = path.join(process.cwd(), file);
  if (content === null) fs.rmSync(target, { force: true });
  else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}
if (response.stderr) process.stderr.write(response.stderr);
const resumed = call.args.indexOf("--resume");
const session = resumed === -1 ? require("node:crypto").randomUUID() : call.args[resumed + 1];
// The usage per model of each conversation so far, with what this run used added.
const conversationsFile = path.join(dir, "conversations.json");
function addToConversation(used) {
  const all = fs.existsSync(conversationsFile) ? JSON.parse(fs.readFileSync(conversationsFile, "utf8")) : {};
  const total = (all[session] ||= {});
  for (const [model, counts] of Object.entries(used)) {
    total[model] ||= {};
    for (const [name, count] of Object.entries(counts)) total[model][name] = (total[model][name] || 0) + count;
  }
  writeWhole(conversationsFile, JSON.stringify(all));
  return total;
}
function withTotals(line) {
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    return line;
  }
  if (!data?.model_usage_since_last_result || data.modelUsage) return line;
  const modelUsage = addToConversation(data.model_usage_since_last_result);
  const total_cost_usd = Object.values(modelUsage).reduce((sum, model) => sum + model.costUSD, 0);
  return JSON.stringify({ ...data, modelUsage, total_cost_usd });
}
if (response.unreported) addToConversation(response.unreported);
if (response.stdout) process.stdout.write(response.stdout.replaceAll("{{session}}", session).split("\\n").map(withTotals).join("\\n"));
if (response.hang) setInterval(() => {}, 1000);
else process.exitCode = response.code || 0;
`;

function installFakeClaude() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-fake-claude-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.FAKE_CLAUDE_DIR = dir;

  return {
    dir,
    // What the next run prints and how it exits.
    respond(response) {
      fs.rmSync(path.join(dir, "call.json"), { force: true });
      fs.rmSync(path.join(dir, "queue.json"), { force: true });
      fs.writeFileSync(path.join(dir, "response.json"), JSON.stringify(response));
    },
    // Answer with one result, the last line of --output-format stream-json.
    respondJson(data) {
      this.respond({ stdout: JSON.stringify({ type: "result", ...data }) });
    },
    // Answer with JSON lines, like --output-format stream-json.
    respondStream(lines, { trailingNewline = true } = {}) {
      const text = lines.map((l) => JSON.stringify(l)).join("\n");
      this.respond({ stdout: trailingNewline ? text + "\n" : text });
    },
    // Answers for the next runs, one each, in order (see the top of this file). Forgets earlier calls.
    queue(responses) {
      fs.rmSync(path.join(dir, "calls.json"), { force: true });
      fs.writeFileSync(path.join(dir, "queue.json"), JSON.stringify(responses));
    },
    // How many queued answers are not used yet.
    queued() {
      return JSON.parse(fs.readFileSync(path.join(dir, "queue.json"), "utf8")).length;
    },
    // { args, cwd, autoMemory } of each run since queue() was called.
    calls() {
      const file = path.join(dir, "calls.json");
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
    },
    // { args, cwd, autoMemory } of the last run.
    lastCall() {
      return JSON.parse(fs.readFileSync(path.join(dir, "call.json"), "utf8"));
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

// The value that follows a flag in an argument list.
function flag(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

module.exports = { installFakeClaude, flag };
