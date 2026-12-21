// Integration tests for the bug fixing task mode in the main process: the "bug-hunter" agent hunts for the bug the
// user describes, asks follow-up questions until it finds it, and writes a bug report from its own template, which
// becomes the task's spec. The real IPC handlers of modules/writing/main.js (and modules/test-writing/main.js) run
// against a fake `claude` CLI, in a temporary git project; `electron` is replaced by a stand-in ipcMain that keeps
// the handlers, so a test can call them like the window does.
//
//   writing:new-bug                      starts a new bug task ("Fix a bug"); nothing is saved yet.
//   writing:hunt-bug (message, markdown)  the bug-hunter gets the user's chat message and the spec as it is in the
//                                        editor ("" before the bug report), in the bug task's own conversation.
//                                        Resolves with { result: { message, specification }, task, file } or { error }.
// The bug-hunter answers with structured output { message, specification }: specification is "" while the bug is not
// found (message holds its follow-up questions) and the whole bug report once it is.
// A bug task is saved as a draft with its chat history from the first message on, named after that message.
// writing:open-task answers a bug task with type: "bug" and chat: [{ role: "user" | "assistant", text }].
// shared/project.js listTasks() lists the bug tasks in bugs: ["status/name"].
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();

// A stand-in for electron: ipcMain.handle keeps each handler by channel.
const handlers = {};
const electronStub = {
  ipcMain: { handle: (channel, fn) => (handlers[channel] = fn), on() {}, removeHandler: (channel) => delete handlers[channel] },
  // The warning before Revert or Edit of a task with progress: the user confirms.
  dialog: { showMessageBox: async () => ({ response: 0 }) },
  BrowserWindow: { fromWebContents: () => null },
  // app.js (main.js) waits for the app to be ready before it opens a window: never, here.
  app: { whenReady: () => new Promise(() => {}), on() {}, getPath: () => os.tmpdir() },
  shell: {},
};
const electronPath = require.resolve("electron");
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electronStub };

const project = require("../../shared/project");
require("../../modules/writing/main").register();
require("../../modules/test-writing/main").register();
// The app's own handlers (revert-task, edit-task, ...) from the Electron main file.
require("../../main");

const rootDir = path.join(__dirname, "..", "..", "..");
const readAgentPrompt = (name) => fs.readFileSync(path.join(rootDir, "prompts", "agents", `${name}.md`), "utf8").trim();

const description = "Login button does nothing on the second click.";
const question = "Does it happen on the sign-in page or in the sign-in dialog?";
const bugReport = [
  "## 1. Problem",
  "",
  "A second click on the login button is ignored.",
  "",
  "## 2. Cause",
  "",
  "`src/login.js` keeps the button disabled after the first request fails.",
].join("\n");

let dir;
const file = (name) => path.join(dir, name);
const read = (name) => fs.readFileSync(file(name), "utf8");
const write = (name, text) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
};
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString();

// Calls a handler the way the window does.
const sender = { isDestroyed: () => false, send() {} };
function invoke(channel, ...args) {
  assert.ok(handlers[channel], `the ${channel} handler is registered`);
  return handlers[channel]({ sender }, ...args);
}

// One answer of the fake claude, readable both as --output-format json and stream-json.
function answer(structured, { sessionId = "hunter-1", writes } = {}) {
  const line = JSON.stringify({ type: "result", is_error: false, result: "", structured_output: structured, session_id: sessionId });
  return { stdout: line + "\n", ...(writes && { writes }) };
}

const isBugHunter = (call) => flag(call.args, "--system-prompt").startsWith(readAgentPrompt("bug-hunter"));
const promptOf = (call) => flag(call.args, "-p");

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-bug-hunt-")));
  project.setProject(dir);
  project.ensureTaskFolders();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  write("src/login.js", "export const login = () => 'committed';\n");
  write("src/session.js", "export const session = () => 'committed';\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

// Starts "Fix a bug" and sends the user's description; the bug-hunter answers with `first`.
async function startHunt(first, options) {
  const started = await invoke("writing:new-bug");
  assert.equal(started?.error, undefined, `a new bug task starts, got: ${JSON.stringify(started)}`);
  fake.queue([answer(first, options)]);
  const hunted = await invoke("writing:hunt-bug", description, "");
  assert.equal(hunted.error, undefined, `the bug-hunter answers, got: ${JSON.stringify(hunted)}`);
  return hunted;
}

test("Fix a bug sends the user's description to the bug-hunter agent, not the writer, and returns its follow-up questions", async () => {
  const hunted = await startHunt({ message: question, specification: "" });

  const calls = fake.calls();
  assert.equal(calls.length, 1, "one agent run");
  assert.ok(isBugHunter(calls[0]), "the bug-hunter agent hunts, with its own system prompt");
  assert.ok(promptOf(calls[0]).includes(description), "the bug-hunter gets the user's description");
  assert.equal(hunted.result.message, question);
  assert.equal(hunted.result.specification, "", "no bug report yet");
});

test("the bug-hunter is given the bug report template, not the feature task template", async () => {
  const template = fs.readFileSync(path.join(rootDir, "templates", "bug-template.md"), "utf8").trim();
  assert.ok(template, "the bug report template has content");
  assert.notEqual(template, fs.readFileSync(path.join(rootDir, "templates", "task-template.md"), "utf8").trim(), "it is its own template");

  await startHunt({ message: question, specification: "" });

  const call = fake.calls()[0];
  const given = `${promptOf(call)}\n${flag(call.args, "--system-prompt")}`;
  assert.ok(given.includes(template) || given.includes(path.join("templates", "bug-template.md")), "the bug-hunter gets the bug report template");
});

test("the first message saves a bug draft named after it, with its chat; reopening it continues the hunt in the same conversation", async () => {
  const hunted = await startHunt({ message: question, specification: "" });

  const drafts = project.listTasks().drafts;
  assert.equal(drafts.length, 1, `the bug task is saved as a draft, got: ${JSON.stringify(drafts)}`);
  assert.match(drafts[0], /^login-button/, "the draft is named after the user's first message");
  const task = `drafts/${drafts[0]}`;
  assert.equal(hunted.task, task, "the window is told the saved task");
  assert.deepEqual(project.listTasks().bugs, [task], "the draft is a bug task");

  await invoke("writing:new-task"); // the user goes elsewhere
  const opened = await invoke("writing:open-task", task);
  assert.equal(opened.error, undefined);
  assert.equal(opened.type, "bug");
  assert.deepEqual(
    opened.chat.map((m) => [m.role, m.text]),
    [["user", description], ["assistant", question]],
    "the chat history is kept",
  );

  fake.queue([answer({ message: "Which browser?", specification: "" })]);
  const again = await invoke("writing:hunt-bug", "In the sign-in dialog.", "");
  assert.equal(again.error, undefined);
  const call = fake.calls()[0];
  assert.ok(isBugHunter(call), "the bug-hunter continues");
  assert.equal(flag(call.args, "--resume"), "hunter-1", "in the bug task's conversation");
  assert.equal(again.task, task, "the same draft");
  assert.equal(project.listTasks().drafts.length, 1, "no new draft is made");

  const reopened = await invoke("writing:open-task", task);
  assert.deepEqual(
    reopened.chat.map((m) => m.text),
    [description, question, "In the sign-in dialog.", "Which browser?"],
    "the new messages are added to the chat history",
  );
});

test("closing Fix a bug before sending any message saves nothing", async () => {
  const started = await invoke("writing:new-bug");
  assert.equal(started?.error, undefined);
  fake.queue([]);

  await invoke("writing:new-task"); // the user closes it and starts something else

  assert.deepEqual(project.listTasks().drafts, [], "no draft is saved");
  assert.deepEqual(project.listTasks().bugs, [], "no bug task is saved");
  assert.equal(fake.calls().length, 0, "no agent ran");
});

test("the bug report becomes the task's spec, and Save and close moves the bug task to ready, still a bug", async () => {
  const hunted = await startHunt({ message: "Found it.", specification: bugReport });

  assert.equal(hunted.result.specification.trim(), bugReport);
  const task = hunted.task;
  assert.match(task, /^drafts\//, "the bug task is a draft until Save and close");
  assert.equal(read(`.product-loop/tasks/${task}/1-specification.md`).trim(), bugReport, "the bug report is saved as the spec");

  const saved = await invoke("writing:save-spec", bugReport);
  assert.equal(saved.error, undefined);
  const ready = saved.task;
  assert.match(ready, /^ready\//);
  assert.deepEqual(project.listTasks().ready, [ready.split("/")[1]]);
  assert.deepEqual(project.listTasks().bugs, [ready], "the ready task is still a bug task");
});

test("an edit of the bug report is sent back to the bug-hunter, which re-reads it in the same conversation", async () => {
  await startHunt({ message: "Found it.", specification: bugReport });
  const edited = bugReport.replace("login button", "logout button");

  fake.queue([answer({ message: "Which button do you mean?", specification: "" })]);
  const again = await invoke("writing:hunt-bug", "", edited);

  assert.equal(again.error, undefined);
  const call = fake.calls()[0];
  assert.ok(isBugHunter(call), "the bug-hunter runs again, not the writer");
  assert.equal(flag(call.args, "--resume"), "hunter-1");
  assert.ok(promptOf(call).includes("logout button"), "it gets the spec as the user edited it");
  assert.equal(again.result.message, "Which button do you mean?");
});

test("editing a ready bug task moves it back to drafts, like any ready task, and it stays a bug task", async () => {
  await startHunt({ message: "Found it.", specification: bugReport });
  const ready = (await invoke("writing:save-spec", bugReport)).task;

  const opened = await invoke("writing:open-task", ready);
  assert.equal(opened.type, "bug");
  fake.queue([answer({ message: "Which button do you mean?", specification: "" })]);
  const again = await invoke("writing:hunt-bug", "", bugReport.replace("login button", "logout button"));

  assert.equal(again.error, undefined);
  assert.equal(again.task, `drafts/${ready.split("/")[1]}`, "the edited bug task is back in drafts");
  assert.deepEqual(project.listTasks().ready, []);
  assert.deepEqual(project.listTasks().bugs, [again.task]);
});

test("a bug task the user has described is saved as a draft with its chat, also when the hunt fails", async () => {
  const started = await invoke("writing:new-bug");
  assert.equal(started?.error, undefined);
  fake.queue([{ stderr: "claude failed", code: 1 }]);

  const hunted = await invoke("writing:hunt-bug", description, "");

  assert.ok(hunted.error, `the failed hunt is an error, got: ${JSON.stringify(hunted)}`);
  const drafts = project.listTasks().drafts;
  assert.equal(drafts.length, 1, `the bug task is saved as a draft, got: ${JSON.stringify(drafts)}`);
  assert.match(drafts[0], /^login-button/, "the draft is named after the user's first message");
  const task = `drafts/${drafts[0]}`;
  assert.deepEqual(project.listTasks().bugs, [task], "the draft is a bug task");

  await invoke("writing:new-task"); // the user closes it
  assert.equal(project.listTasks().drafts.length, 1, "closing it keeps the draft");
  const opened = await invoke("writing:open-task", task);
  assert.equal(opened.error, undefined);
  assert.equal(opened.type, "bug");
  assert.deepEqual(opened.chat, [{ role: "user", text: description }], "the user's message is in its chat history");
});

// --- Resetting a ready bug task ------------------------------------------------------------

// A ready bug task with a chat history and progress (a step's log), as Revert or Edit finds it.
async function readyBugTaskWithProgress() {
  await startHunt({ message: "Found it.", specification: bugReport });
  const ready = (await invoke("writing:save-spec", bugReport)).task;
  assert.deepEqual(project.listTasks().bugs, [ready]);
  write(`.product-loop/tasks/${ready}/logs/tester.log`, "log\n");
  return ready;
}

async function assertStillBugTask(task) {
  assert.deepEqual(project.listTasks().bugs, [task], "it is still a bug task");
  const opened = await invoke("writing:open-task", task);
  assert.equal(opened.error, undefined);
  assert.equal(opened.type, "bug", "it opens as a bug task");
  assert.deepEqual(
    (opened.chat || []).map((m) => [m.role, m.text]),
    [["user", description], ["assistant", "Found it."]],
    "its chat history is kept",
  );
}

test("reverting a ready bug task keeps it a bug task, with its chat history", async () => {
  const ready = await readyBugTaskWithProgress();

  const reverted = await invoke("revert-task", ready);

  assert.equal(reverted.error, undefined, `reverted, got: ${JSON.stringify(reverted)}`);
  assert.equal(reverted.reverted, true);
  assert.equal(fs.existsSync(file(`.product-loop/tasks/${ready}/logs/tester.log`)), false, "its progress is reset");
  await assertStillBugTask(ready);
});

test("editing a ready bug task with progress keeps it a bug task, with its chat history", async () => {
  const ready = await readyBugTaskWithProgress();

  const edited = await invoke("edit-task", ready, true);

  assert.equal(edited.error, undefined, `edited, got: ${JSON.stringify(edited)}`);
  assert.equal(edited.task, `drafts/${ready.split("/")[1]}`);
  assert.equal(fs.existsSync(file(`.product-loop/tasks/${edited.task}/logs/tester.log`)), false, "its progress is reset");
  await assertStillBugTask(edited.task);
});

// --- Undoing the bug-hunter's own changes ------------------------------------------------

// The user has uncommitted work: a changed file and a new file. The bug-hunter changes the user's changed file,
// a committed file, and adds a scratch file.
function userChanges() {
  write("src/login.js", "export const login = () => 'the user is working on this';\n");
  write("notes.txt", "my own notes\n");
}
const hunterWrites = {
  "src/login.js": "console.log('debugging');\n",
  "src/session.js": "console.log('probe');\n",
  "tmp/probe.js": "require('../src/login');\n",
};

function assertOnlyHunterChangesUndone() {
  assert.equal(read("src/login.js"), "export const login = () => 'the user is working on this';\n", "the user's uncommitted change is kept");
  assert.equal(read("notes.txt"), "my own notes\n", "the user's new file is kept");
  assert.equal(read("src/session.js"), "export const session = () => 'committed';\n", "the agent's change to a committed file is undone");
  assert.equal(fs.existsSync(file("tmp/probe.js")), false, "the agent's new file is removed");
}

test("before the bug-hunter replies with questions, its own changes are undone and the user's uncommitted changes are left untouched", async () => {
  userChanges();
  const hunted = await startHunt({ message: question, specification: "" }, { writes: hunterWrites });

  assert.equal(hunted.result.message, question);
  assertOnlyHunterChangesUndone();
  assert.equal(project.listTasks().drafts.length, 1, "the bug draft is kept");
});

test("before the bug-hunter's report updates the spec, its own changes are undone and the user's uncommitted changes are left untouched", async () => {
  userChanges();
  const hunted = await startHunt({ message: "Found it.", specification: bugReport }, { writes: hunterWrites });

  assertOnlyHunterChangesUndone();
  assert.equal(read(`.product-loop/tasks/${hunted.task}/1-specification.md`).trim(), bugReport, "the bug report is saved");
});

test("a hunt undoes only the bug-hunter's own changes, not those a task loop running in the background makes meanwhile", async () => {
  write("src/app.js", "a\n");
  git("add", ".");
  git("commit", "-q", "-m", "app");
  userChanges();
  // A ready task's Write failing tests step runs in the background while the user starts Fix a bug.
  write(".product-loop/tasks/ready/greet-by-name/1-specification.md", "# Greet by name\n\nThe greeting says the user's name.\n");
  const started = await invoke("writing:new-bug");
  assert.equal(started?.error, undefined);
  fake.queue([{ hang: true }, answer({ message: question, specification: "" }, { writes: hunterWrites })]);
  const loop = invoke("test-writing:run", "ready/greet-by-name");
  for (let i = 0; fake.calls().length < 1; i++) {
    assert.ok(i < 500, "the background step starts");
    await new Promise((r) => setTimeout(r, 10));
  }

  try {
    const hunting = invoke("writing:hunt-bug", description, "");
    // While the bug-hunter hunts, the background step changes a committed file and adds a test file.
    write("src/app.js", "implemented\n");
    write("test/app.test.js", "test('greets', () => {});\n");
    const hunted = await hunting;

    assert.equal(hunted.error, undefined, `the bug-hunter answers, got: ${JSON.stringify(hunted)}`);
    assert.equal(hunted.result.message, question);
    assert.equal(read("src/app.js"), "implemented\n", "the background loop's change is kept");
    assert.equal(read("test/app.test.js"), "test('greets', () => {});\n", "the background loop's new file is kept");
    assertOnlyHunterChangesUndone();
  } finally {
    await invoke("test-writing:stop");
    await loop;
  }
});

// --- A bug task in the loop -----------------------------------------------------------------

test("Write failing tests asks for at least one failing test for the bug of a bug task, and not for a feature task", async () => {
  await startHunt({ message: "Found it.", specification: bugReport });
  const bugTask = (await invoke("writing:save-spec", bugReport)).task;
  write(".product-loop/tasks/ready/greet-by-name/1-specification.md", "# Greet by name\n\nThe greeting says the user's name.\n");

  const atLeastOne = /(at least|minimum( of)?)\s+(one|1)\b[^.]*failing test/i;
  const writerPrompt = async (task) => {
    fake.queue([answer({ summary: "Purely visual.", tests: [], removed: [], visualOnly: true, untested: [] }, { sessionId: "writer-run" })]);
    const run = await invoke("test-writing:run", task);
    assert.equal(run.error, undefined, `the step runs, got: ${JSON.stringify(run)}`);
    return promptOf(fake.calls()[0]);
  };

  const bugPrompt = await writerPrompt(bugTask);
  assert.ok(bugPrompt.includes("A second click on the login button is ignored."), "the test writer gets the bug report");
  assert.match(bugPrompt, atLeastOne, "the test writer is asked for at least one failing test for the bug");
  assert.match(bugPrompt, /bug/i);

  const featurePrompt = await writerPrompt("ready/greet-by-name");
  assert.doesNotMatch(featurePrompt, atLeastOne, "a feature task is not a bug task");
});
