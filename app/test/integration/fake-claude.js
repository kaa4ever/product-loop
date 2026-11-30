// A fake `claude` CLI for the integration tests. installFakeClaude() puts a `claude`
// script first on PATH. Each run of it records its arguments, working folder and
// environment in <dir>/call.json, then answers with <dir>/response.json:
//   { stdout, stderr, code, hang }   hang: true keeps it running until it is stopped.
// Call installFakeClaude() before requiring shared/claude.js: that module copies the
// environment when it loads.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.FAKE_CLAUDE_DIR;
fs.writeFileSync(path.join(dir, "call.json"), JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  autoMemory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY,
}));
const response = JSON.parse(fs.readFileSync(path.join(dir, "response.json"), "utf8"));
if (response.stderr) process.stderr.write(response.stderr);
if (response.stdout) process.stdout.write(response.stdout);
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
      fs.writeFileSync(path.join(dir, "response.json"), JSON.stringify(response));
    },
    // Answer with one JSON object, like --output-format json.
    respondJson(data) {
      this.respond({ stdout: JSON.stringify(data) });
    },
    // Answer with JSON lines, like --output-format stream-json.
    respondStream(lines, { trailingNewline = true } = {}) {
      const text = lines.map((l) => JSON.stringify(l)).join("\n");
      this.respond({ stdout: trailingNewline ? text + "\n" : text });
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
