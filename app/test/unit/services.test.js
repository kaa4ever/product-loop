// Unit tests for shared/services.js: the services a project's tests need are checked, and started when down,
// with real shell commands in a temporary folder. A service is "up" when its marker file exists.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { cleanServices, ensureServices } = require("../../shared/services");

let dir;
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "pl-services-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const fast = { check: 2000, start: 2000, poll: 20 };
const ensure = (services, events = []) =>
  ensureServices(services, { cwd: dir, timeouts: fast, onEvent: (e) => events.push(`${e.kind}:${e.name}`) });

test("cleanServices trims, keeps an empty start, and drops services without a name or a check", () => {
  assert.deepEqual(
    cleanServices([
      { name: " API ", check: " true ", start: " make up " },
      { name: "DB", check: "pg_isready" },
      { name: "", check: "true" },
      { name: "No check", start: "x" },
      null,
    ]),
    [
      { name: "API", check: "true", start: "make up" },
      { name: "DB", check: "pg_isready", start: "" },
    ],
  );
  assert.deepEqual(cleanServices(undefined), []);
});

test("a service that is up is only checked, from the project folder", async () => {
  fs.writeFileSync(path.join(dir, "up"), "");
  const events = [];
  const result = await ensure([{ name: "API", check: "test -f up", start: "echo started > started" }], events).done;
  assert.deepEqual(result, { checked: 1, started: [] });
  assert.deepEqual(events, ["checking:API", "up:API"]);
  assert.equal(fs.existsSync(path.join(dir, "started")), false);
});

test("a service that is down is started, and checked until it is up", async () => {
  // The start command returns at once; the service comes up a little later.
  const start = "(sleep 0.2; touch up) >/dev/null 2>&1 &";
  const events = [];
  const result = await ensure([{ name: "API", check: "test -f up", start }], events).done;
  assert.deepEqual(result, { checked: 1, started: ["API"] });
  assert.deepEqual(events, ["checking:API", "starting:API", "up:API"]);
});

test("services are handled in order, and nothing is left to check", async () => {
  const result = await ensure([]).done;
  assert.deepEqual(result, { checked: 0, started: [] });
  const order = await ensure([
    { name: "Docker", check: "test -f docker", start: "touch docker" },
    { name: "API", check: "test -f docker && test -f api", start: "touch api" },
  ]).done;
  assert.deepEqual(order.started, ["Docker", "API"]);
});

test("a start command that fails is an error with its output, and later services are not touched", async () => {
  const run = ensure([
    { name: "Docker", check: "false", start: "echo 'Cannot connect to the Docker daemon' >&2; exit 3" },
    { name: "API", check: "touch api-checked" },
  ]);
  await assert.rejects(run.done, (e) => {
    assert.match(e.message, /Could not start Docker: its start command exited with code 3/);
    assert.match(e.message, /Cannot connect to the Docker daemon/);
    return true;
  });
  assert.equal(fs.existsSync(path.join(dir, "api-checked")), false);
});

test("a service that does not come up in time is an error with the check's output", async () => {
  const run = ensure([{ name: "API", check: "echo 'No such container: api'; exit 1", start: "true" }]);
  await assert.rejects(run.done, /API did not come up within 2 seconds[\s\S]*No such container: api/);
});

test("a service that is down without a start command is an error", async () => {
  const run = ensure([{ name: "DB", check: "echo refused; exit 2" }]);
  await assert.rejects(run.done, /DB is not running, and it has no start command[\s\S]*refused/);
});

test("stop() ends a start command that is running, and done rejects as stopped", async () => {
  const run = ensureServices([{ name: "Slow", check: "false", start: "sleep 30" }], { cwd: dir });
  setTimeout(run.stop, 100);
  const begun = Date.now();
  await assert.rejects(run.done, (e) => e.stopped === true);
  assert.ok(Date.now() - begun < 5000, "it did not wait for the command");
});
