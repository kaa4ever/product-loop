// Integration tests for the context a follow-up task gives the spec writer and the tester, and for what the main
// process tells the window about a follow-up task's parent. The real IPC handlers of modules/writing/main.js and
// modules/testing/main.js run against a fake `claude` CLI, in a temporary project; `electron` is replaced by a
// stand-in ipcMain that keeps the handlers, so a test can call them like the window does.
// A follow-up task is created from a completed task, its parent (shared/follow-up.js: setFollowUpOf). The agents
// must be able to fetch the parent's spec and logs, and those of every task up the chain: their prompt names each
// one's task folder. Opening a follow-up task answers with followUpOf: "completed/<name>" while the parent exists.
// When a parent was deleted, the chain just breaks there, without errors.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();

// A stand-in for electron: ipcMain.handle keeps each handler by channel.
const handlers = {};
const electronStub = {
  ipcMain: { handle: (channel, fn) => (handlers[channel] = fn), on() {}, removeHandler: (channel) => delete handlers[channel] },
  dialog: {},
  BrowserWindow: { fromWebContents: () => null },
};
const electronPath = require.resolve("electron");
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electronStub };

const project = require("../../shared/project");
// Loaded when a test runs, so each test reports its own failure while the module does not exist yet.
const setFollowUpOf = (...args) => require("../../shared/follow-up").setFollowUpOf(...args);
require("../../modules/writing/main").register();
require("../../modules/testing/main").register();

const grandparent = "completed/greet-by-name";
const parent = "completed/greet-in-danish";
const draft = "drafts/greet-formally";
const ready = "ready/greet-formally";
const spec = "## 1\\. High-Level Description\n\nThe Danish greeting uses the formal form.";

let dir;
const write = (name, text) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const taskFile = (t, name) => `.product-loop/tasks/${t}/${name}`;
const deleteTask = (t) => fs.rmSync(path.join(dir, ".product-loop", "tasks", t), { recursive: true, force: true });

// Calls a handler the way the window does.
const sender = { isDestroyed: () => false, send() {} };
function invoke(channel, ...args) {
  assert.ok(handlers[channel], `the ${channel} handler is registered`);
  return handlers[channel]({ sender }, ...args);
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-follow-up-agents-")));
  project.setProject(dir);
  write(".product-loop/config.json", JSON.stringify({ testSuites: [{ name: "Unit", command: "npm test" }] }));
  // The completed chain: greet-by-name, then its follow-up greet-in-danish, each with its spec and logs.
  write(taskFile(grandparent, "1-specification.md"), "# Greet by name\n\nThe greeting says the user's name.\n");
  write(taskFile(grandparent, "logs/implementer.log"), "Built the greeting.\n");
  write(taskFile(parent, "1-specification.md"), "# Greet in Danish\n\nThe greeting is in Danish.\n");
  write(taskFile(parent, "logs/implementer.log"), "Translated the greeting.\n");
  setFollowUpOf(parent, grandparent);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

const review = () => ({
  structured_output: { needs_more_info: false, questions: [], message: "Looks good.", short_name: "greet-formally" },
  session_id: "writer-1",
});

// Opens a saved follow-up task in the editor and submits its spec; returns the answer and the writer's prompt.
async function submitFollowUp(task) {
  const opened = await invoke("writing:open-task", task);
  assert.equal(opened.error, undefined, `the task opens, got: ${JSON.stringify(opened)}`);
  fake.respondJson(review());
  const answer = await invoke("writing:submit-spec", spec);
  return { opened, answer, prompt: flag(fake.lastCall().args, "-p") };
}

test("the spec writer of a follow-up draft is told where to find the parent task and every task up the chain", async () => {
  write(taskFile(draft, "1-specification.md"), spec + "\n");
  setFollowUpOf(draft, parent);

  const { opened, answer, prompt } = await submitFollowUp(draft);

  assert.equal(opened.followUpOf, parent, "opening the draft tells the window its parent");
  assert.equal(answer.error, undefined, `the spec is reviewed, got: ${JSON.stringify(answer)}`);
  assert.ok(prompt.includes("formal form"), "the writer still gets the spec");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder, where its spec and logs are");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too: the whole chain");
});

test("editing a ready follow-up task moves it back to drafts like any ready task, and it keeps its parent", async () => {
  write(taskFile(ready, "1-specification.md"), spec + "\n");
  setFollowUpOf(ready, parent);

  const { opened, answer, prompt } = await submitFollowUp(ready);

  assert.equal(opened.followUpOf, parent, "opening the ready task in the editor tells the window its parent");
  assert.equal(answer.task, draft, "the edited task is back in drafts");
  assert.ok(prompt.includes(`tasks/${parent}`), "the writer is told about the parent");
  const reopened = await invoke("writing:open-task", draft);
  assert.equal(reopened.followUpOf, parent, "the draft is still a follow-up of the parent");
});

test("when a task up the chain was deleted, the chain breaks there without an error; once the parent is deleted, the follow-up task has no parent", async () => {
  write(taskFile(draft, "1-specification.md"), spec + "\n");
  write(taskFile(ready, "1-specification.md"), spec + "\n");
  setFollowUpOf(draft, parent);
  setFollowUpOf(ready, parent);
  deleteTask(grandparent);

  const { opened, answer, prompt } = await submitFollowUp(draft);
  assert.equal(opened.followUpOf, parent, "the parent still exists");
  assert.equal(answer.error, undefined, `the spec is reviewed, got: ${JSON.stringify(answer)}`);
  assert.equal(answer.task, draft);
  assert.ok(prompt.includes(`tasks/${parent}`), "the parent, which still exists, is named");
  assert.ok(!prompt.includes(`tasks/${grandparent}`), "the deleted task is not referred to");

  deleteTask(parent);
  const tested = await invoke("testing:open-task", ready);
  assert.equal(tested.error, undefined, "no error");
  assert.equal(tested.task, ready);
  assert.equal(tested.followUpOf, undefined, "a ready task whose parent was deleted has no parent");
  const reopened = await invoke("writing:open-task", draft);
  assert.equal(reopened.error, undefined, "no error");
  assert.equal(reopened.followUpOf, undefined, "a draft whose parent was deleted has no parent");
});

test("the tester of a ready follow-up task is told where to find the parent task and every task up the chain", async () => {
  write(taskFile(ready, "1-specification.md"), spec + "\n");
  setFollowUpOf(ready, parent);

  const opened = await invoke("testing:open-task", ready);
  assert.equal(opened.followUpOf, parent, "opening the ready task tells the window its parent");

  const final = { type: "result", is_error: false, structured_output: { passed: true, summary: "All pass.", suites: [{ name: "Unit", command: "npm test", passed: true }] }, session_id: "t-1" };
  fake.respondStream([final]);
  const answer = await invoke("testing:run", ready);

  assert.equal(answer.error, undefined, `the tests run, got: ${JSON.stringify(answer)}`);
  const prompt = flag(fake.lastCall().args, "-p");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too");
});

const chatAnswer = () => ({ structured_output: { message: "It translated the greeting.", specification: "" }, session_id: "writer-chat" });

// Asks the spec writer a question in the chat; returns the answer and the writer's prompt.
async function ask(question) {
  fake.respondJson(chatAnswer());
  const answer = await invoke("writing:ask", question, spec);
  return { answer, prompt: flag(fake.lastCall().args, "-p") };
}

test("the spec writer asked in the chat about a new follow-up draft is told where to find the parent task and every task up the chain", async () => {
  const started = await invoke("writing:new-task", parent);
  assert.equal(started.followUpOf, parent, "the new draft follows up the parent");

  const { answer, prompt } = await ask("What did the parent task build?");

  assert.equal(answer.error, undefined, `the writer answers, got: ${JSON.stringify(answer)}`);
  assert.ok(prompt.includes("What did the parent task build?"), "the writer gets the question");
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder, where its spec and logs are");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too: the whole chain");
});

test("the spec writer asked in the chat about a saved follow-up draft is told where to find the parent task and every task up the chain", async () => {
  write(taskFile(draft, "1-specification.md"), spec + "\n");
  setFollowUpOf(draft, parent);
  const opened = await invoke("writing:open-task", draft);
  assert.equal(opened.followUpOf, parent);

  const { answer, prompt } = await ask("What did the parent task build?");

  assert.equal(answer.error, undefined, `the writer answers, got: ${JSON.stringify(answer)}`);
  assert.ok(prompt.includes(`tasks/${parent}`), "the prompt names the parent task's folder");
  assert.ok(prompt.includes(`tasks/${grandparent}`), "the prompt names the folder of the parent's parent too");
});

test("the spec writer asked in the chat about a follow-up draft gets the chain up to a deleted task, and no follow-up context once the parent is deleted", async () => {
  write(taskFile(draft, "1-specification.md"), spec + "\n");
  setFollowUpOf(draft, parent);
  deleteTask(grandparent);
  await invoke("writing:open-task", draft);

  const first = await ask("What did the parent task build?");
  assert.equal(first.answer.error, undefined, `no error, got: ${JSON.stringify(first.answer)}`);
  assert.ok(first.prompt.includes(`tasks/${parent}`), "the parent, which still exists, is named");
  assert.ok(!first.prompt.includes(`tasks/${grandparent}`), "the deleted task is not referred to");

  deleteTask(parent);
  await invoke("writing:open-task", draft);
  const second = await ask("What did the parent task build?");
  assert.equal(second.answer.error, undefined, `no error, got: ${JSON.stringify(second.answer)}`);
  assert.ok(!second.prompt.includes("tasks/completed/"), "no follow-up context is added once the parent is deleted");
});

// A new follow-up draft whose parent is deleted before its first save: the chain just breaks, without errors, and
// the draft is saved like a normal draft, with no reference to the parent.
async function expectSavedAsNormalDraft(answer) {
  assert.equal(answer.error, undefined, `the draft is saved without an error, got: ${JSON.stringify(answer)}`);
  assert.ok(answer.task && answer.task.startsWith("drafts/"), `the draft is saved in drafts, got: ${JSON.stringify(answer)}`);
  assert.equal(fs.readFileSync(path.join(dir, taskFile(answer.task, "1-specification.md")), "utf8").trim(), spec, "the spec is saved");
  assert.ok(!fs.existsSync(path.join(dir, taskFile(answer.task, ".follow-up-of"))), "the draft keeps no reference to the deleted parent");
  const reopened = await invoke("writing:open-task", answer.task);
  assert.equal(reopened.error, undefined, "no error");
  assert.equal(reopened.followUpOf, undefined, "the draft has no parent");
}

test("a new follow-up draft whose parent is deleted before it is submitted is saved like a normal draft, without an error", async () => {
  const started = await invoke("writing:new-task", parent);
  assert.equal(started.followUpOf, parent, "the new draft follows up the parent");
  deleteTask(parent);

  fake.respondJson(review());
  const answer = await invoke("writing:submit-spec", spec);

  await expectSavedAsNormalDraft(answer);
});

test("a new follow-up draft whose parent is deleted before it is saved as a draft is saved like a normal draft, without an error", async () => {
  const started = await invoke("writing:new-task", parent);
  assert.equal(started.followUpOf, parent, "the new draft follows up the parent");
  deleteTask(parent);

  const answer = await invoke("writing:save-draft", spec);

  await expectSavedAsNormalDraft(answer);
});
