// Services a project's test suites need, such as a Docker daemon, a database or an API container. They are set
// in the project setup wizard (modules/setup/) and kept in .product-loop/config.json:
//   { services: [{ name, check, start }] }
// check: a shell command that exits 0 when the service is up, e.g. `docker inspect -f '{{.State.Running}}' api | grep -q true`
// start: a shell command that starts it, e.g. `open -a Docker && until docker info >/dev/null 2>&1; do sleep 2; done && docker compose up -d`
// Before the tests run, ensureServices() checks each service, in order. One that is down is started, then
// checked again until it is up or the time runs out. Services are left running afterwards.
// The commands run by the app itself, not by an agent, from the project folder. Without Electron, so it can be tested.
const { spawn } = require("node:child_process");

const checkTimeoutMs = 30_000; // one check command
const startTimeoutMs = 5 * 60_000; // starting one service, until its check passes
const pollMs = 2_000; // between checks while a service comes up
const outputLines = 20; // the end of a command's output shown with an error

// Keeps services with a name and a check command, all three fields trimmed. start may be empty: such a service
// is only checked.
function cleanServices(services) {
  return (Array.isArray(services) ? services : [])
    .map((s) => ({ name: String(s?.name || "").trim(), check: String(s?.check || "").trim(), start: String(s?.start || "").trim() }))
    .filter((s) => s.name && s.check);
}

// The last lines of a command's output, trimmed.
const tail = (text) => text.trim().split("\n").slice(-outputLines).join("\n");

// Runs a shell command from `cwd`, in its own process group, so that stopping it also stops what it started.
// Resolves with { code, output } (code null when it timed out or was stopped).
function runCommand(command, { cwd, timeoutMs, running }) {
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const child = spawn("/bin/sh", ["-c", command], { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const kill = () => {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill();
      }
    };
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(kill);
      resolve({ code, output });
    };
    const timer = setTimeout(() => {
      kill();
      finish(null);
    }, timeoutMs);
    running.add(kill);
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (e) => {
      output += e.message;
      finish(null);
    });
    child.on("close", (code) => finish(code));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Checks the services, in order, and starts each one that is down. Returns { done, stop }:
// done resolves with { checked, started } (started: the names of the services that were started) and rejects
// with an Error naming the service that could not be started and the end of its output; stop() stops the
// running command, and done then rejects with an error whose `stopped` is true.
// onEvent({ kind: "checking" | "starting" | "up", name }) follows the progress.
function ensureServices(services, { cwd, onEvent = () => {}, timeouts = {} } = {}) {
  const limits = { check: checkTimeoutMs, start: startTimeoutMs, poll: pollMs, ...timeouts };
  const running = new Set(); // kill functions of the commands that run
  let stopped = false;
  const stopError = () => Object.assign(new Error("Stopped."), { stopped: true });
  const check = (s) => runCommand(s.check, { cwd, timeoutMs: limits.check, running });

  async function ensure(s) {
    onEvent({ kind: "checking", name: s.name });
    const first = await check(s);
    if (stopped) throw stopError();
    if (first.code === 0) return false;
    if (!s.start) throw new Error(`${s.name} is not running, and it has no start command. Its check failed:\n${tail(first.output) || "(no output)"}`);

    onEvent({ kind: "starting", name: s.name });
    const deadline = Date.now() + limits.start;
    const started = await runCommand(s.start, { cwd, timeoutMs: limits.start, running });
    if (stopped) throw stopError();
    if (started.code !== 0) {
      const why = started.code === null ? "timed out" : `exited with code ${started.code}`;
      throw new Error(`Could not start ${s.name}: its start command ${why}:\n${tail(started.output) || "(no output)"}`);
    }
    // The start command may return before the service is ready: check until it is.
    let last = { output: "" };
    while (Date.now() < deadline) {
      last = await check(s);
      if (stopped) throw stopError();
      if (last.code === 0) return true;
      await sleep(limits.poll);
      if (stopped) throw stopError();
    }
    throw new Error(`${s.name} did not come up within ${Math.round(limits.start / 1000)} seconds. Its check failed:\n${tail(last.output) || "(no output)"}`);
  }

  const done = (async () => {
    const started = [];
    for (const s of cleanServices(services)) {
      if (await ensure(s)) started.push(s.name);
      onEvent({ kind: "up", name: s.name });
    }
    return { checked: cleanServices(services).length, started };
  })();

  const stop = () => {
    stopped = true;
    for (const kill of running) kill();
  };
  return { done, stop };
}

module.exports = { cleanServices, ensureServices };
