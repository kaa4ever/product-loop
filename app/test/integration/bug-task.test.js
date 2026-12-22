// Integration tests for the bug fixing task mode in the window: the start screen, the "Fix a bug" flow in the editor
// and its Agent Chat, and the task type icons in the sidebar. The real window (ui/components/App.js) is rendered
// into a domino DOM, with a fake window.work in place of the main process.
//
// The start screen fills the content area when no task is open (a fresh window, or after +): two clickable areas,
// "Draft a new task" (the usual task spec flow from the template) and "Fix a bug". Fix a bug opens the editor empty
// and locked, and the agent asks the user to explain the bug in the chat. Each message goes to the bug-hunter:
//   window.work.writing.huntBug(message, markdown) resolves with { result: { message, specification }, task, file }
//   or { error }. specification is "" while the bug is not found (message then holds its follow-up questions, or
//   says it could not find it), and the bug report once it is found, which fills the editor (Save and close).
// The fake answers huntBug by hand (a deferred promise). Any other writing method the window adds (e.g. one that
// starts a new bug task in the main process) is recorded and answers with the open task.
// A bug task opened from the sidebar answers openTask with type: "bug" and its chat history,
// chat: [{ role: "user" | "assistant", text }]. listTasks lists the bug tasks in bugs: ["status/name"].
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const template = "# Something new\n\nFill this out.";
const description = "The login button does nothing when I click it a second time.";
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

let calls; // every call to window.work.writing: { name, args }
let hunts; // the pending huntBug calls: [{ message, markdown, resolve }]
let tasks; // what listTasks answers
let currentTask = "";

const fileOf = (task) => `.product-loop/tasks/${task}/1-specification.md`;

const known = {
  openTask: async (name) => {
    currentTask = name;
    if (name === "drafts/login-button-does-nothing") {
      return {
        result: "",
        task: name,
        type: "bug",
        chat: [
          { role: "user", text: description },
          { role: "assistant", text: question },
        ],
      };
    }
    return { result: template, task: name };
  },
  newTask: async () => {
    currentTask = "";
    return { result: template };
  },
  ask: async () => ({ result: { message: "An answer from the writer.", specification: "" } }),
  huntBug: (message, markdown) => new Promise((resolve) => hunts.push({ message, markdown, resolve })),
  submitSpec: async () => {
    currentTask = "drafts/greet-by-name";
    return {
      result: { needs_more_info: false, questions: [], message: "The specification is complete.", short_name: "greet-by-name" },
      task: currentTask,
      file: fileOf(currentTask),
    };
  },
  verifySpec: async () => ({
    result: { has_issues: false, questions: [], message: "The specification is clear and consistent." },
    task: currentTask,
    file: fileOf(currentTask),
  }),
  saveSpec: async () => {
    currentTask = currentTask.replace(/^drafts\//, "ready/");
    return { task: currentTask, file: fileOf(currentTask) };
  },
  saveImage: async () => ({ error: "not in tests" }),
  pickImages: async () => [],
};

const writing = new Proxy(known, {
  get(target, name) {
    if (typeof name !== "string" || name === "then") return undefined;
    return (...args) => {
      calls.push({ name, args });
      if (target[name]) return target[name](...args);
      return Promise.resolve({ result: "", task: currentTask, file: fileOf(currentTask) });
    };
  },
});

// Everything else the window asks the main process for.
const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

let window;
let document;
let shell;
let refreshTasks;
let writingModule;

before(async () => {
  calls = [];
  hunts = [];
  tasks = { drafts: [], ready: [], completed: [], bugs: [] };
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => JSON.parse(JSON.stringify(tasks)),
    writing,
    testing: anything({ openTask: async (name) => ({ result: "# A task", task: name }), suites: async () => ({ result: [] }) }),
    testWriting: anything(),
    implementation: anything(),
    review: anything(),
    uat: anything(),
    git: anything(),
    setup: anything({ config: async () => ({ result: { testSuites: [{ name: "Unit", command: "npm test" }] } }) }),
  });
  globalThis.window = window;
  globalThis.document = document;
  globalThis.marked = marked;
  globalThis.DOMPurify = { sanitize: (s) => s };
  globalThis.TurndownService = TurndownService;
  // Preact runs effects on the next frame (or only after 100 ms without one).
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const preact = await import("preact");
  ({ shell, refreshTasks } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  writingModule = await import("../../modules/writing/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Back to the window as the app opens it: nothing open, the start screen in the content area.
beforeEach(async () => {
  for (const hunt of hunts) hunt.resolve({ error: "cancelled by the test" });
  await settle();
  calls = [];
  hunts = [];
  tasks = { drafts: ["login-button-does-nothing", "greet-by-name"], ready: ["crash-on-save", "dark-mode"], completed: [], bugs: ["drafts/login-button-does-nothing", "ready/crash-on-save"] };
  writingModule.endQA();
  writingModule.store.set({ current: null, accepted: false });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null, chatInput: true });
  await refreshTasks();
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// The innermost element in the content area whose whole text is `text`; a click on it reaches its clickable area.
const choice = (text) => $$(".content *").filter((el) => el.textContent.trim() === text).pop() || null;
const hasStartScreen = () => Boolean(choice("Draft a new task") && choice("Fix a bug"));

const footButton = () => $(".editor-foot button");
const buttonText = () => footButton()?.textContent.trim();
const editorEl = () => $("#editor");
const editorLocked = () => editorEl().getAttribute("contenteditable") === "false";
const chatInput = () => $(".chat #chat-input");
const assistantTexts = () => shell.get().messages.filter((m) => m.kind === "assistant").map((m) => m.text || "");
const chatTexts = () => $$("#messages > *").map((m) => m.textContent);
const callsOf = (name) => calls.filter((c) => c.name === name);

async function sendInChat(message) {
  const input = chatInput();
  assert.ok(input, "the chat input is shown");
  input.value = message;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  $(".chat .chat-foot").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

// The user types in the editor: its content changes and an input event fires.
function typeInEditor(markdownHtml) {
  const el = editorEl();
  el.innerHTML = markdownHtml;
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
}

// Answers the oldest pending huntBug call.
async function answerHunt(result, task = "drafts/login-button-does-nothing") {
  const hunt = hunts.shift();
  assert.ok(hunt, "the bug-hunter was asked");
  currentTask = task;
  hunt.resolve({ result, task, file: fileOf(task) });
  await settle();
  await settle();
  return hunt;
}

async function fixABug() {
  click(choice("Fix a bug"));
  await settle();
  await settle();
}

// --- The start screen ------------------------------------------------------------------

test("a fresh window shows the start screen with Draft a new task and Fix a bug", async () => {
  assert.ok(choice("Draft a new task"), `"Draft a new task" is shown, got: ${$(".content").textContent}`);
  assert.ok(choice("Fix a bug"), `"Fix a bug" is shown, got: ${$(".content").textContent}`);
  assert.ok(!$(".content").textContent.includes("Pick a task, or start a new one with +"), "the old empty text is gone");
  assert.ok(!editorEl(), "no editor is open");
});

test("Draft a new task starts the usual task spec flow from the template", async () => {
  click(choice("Draft a new task"));
  await settle();
  await settle();

  assert.equal(callsOf("newTask").length, 1, "a new task is started from the template");
  assert.ok(editorEl(), "the editor is open");
  assert.ok(editorEl().textContent.includes("Fill this out."), "the editor holds the template");
  assert.equal(editorLocked(), false, "the template can be filled out");
  assert.equal(buttonText(), "Submit");
  assert.ok(chatTexts().some((t) => t.includes("Fill out the template and click Submit when ready.")), "the usual note is shown");
});

test("the + icon shows the start screen instead of opening the template", async () => {
  click($$(".sidebar .task-list li").find((li) => li.textContent.includes("Greet by name")));
  await settle();
  assert.ok(editorEl(), "a draft is open in the editor");

  click($('.sidebar [aria-label="New task"]'));
  await settle();
  await settle();

  assert.equal(callsOf("newTask").length, 0, "no task is started yet");
  assert.ok(!editorEl(), "the editor is closed");
  assert.ok(hasStartScreen(), `the start screen is shown, got: ${$(".content").textContent}`);
});

// --- Fix a bug -------------------------------------------------------------------------

test("Fix a bug opens an empty, locked editor and the agent asks the user to explain the bug", async () => {
  await fixABug();

  assert.equal(callsOf("newTask").length, 0, "the feature template is not opened");
  assert.ok(editorEl(), "the spec editor is open");
  assert.equal(editorEl().textContent.trim(), "", "the editor is empty");
  assert.ok(editorLocked(), "the user cannot type in the editor before the bug report is written");
  assert.equal(assistantTexts().length, 1, `the agent says one thing in the chat, got: ${JSON.stringify(shell.get().messages)}`);
  assert.ok(assistantTexts()[0].trim(), "the agent asks the user to explain the bug");
  assert.ok(chatInput(), "the chat input is shown");
  assert.equal(chatInput().disabled, false, "the user can describe the bug");
  assert.equal(callsOf("huntBug").length, 0, "nothing is hunted before the user writes");
});

test("the user's description goes to the bug-hunter; while it hunts the user cannot write, and its follow-up questions keep the editor locked", async () => {
  await fixABug();
  await sendInChat(description);

  assert.equal(hunts.length, 1, "the bug-hunter is asked");
  assert.equal(hunts[0].message, description);
  assert.equal(callsOf("ask").length, 0, "the description does not go to the writer");
  assert.equal(chatInput().disabled, true, "the chat input is disabled while the agent hunts");
  assert.ok(editorLocked(), "the editor stays locked while the agent hunts");

  await answerHunt({ message: question, specification: "" });

  assert.ok(chatTexts().some((t) => t.includes(question)), "the agent's follow-up question is shown in the chat");
  assert.ok(editorLocked(), "the editor stays locked: no bug report yet");
  assert.equal(editorEl().textContent.trim(), "", "the editor is still empty");
  assert.equal(chatInput().disabled, false, "the user can answer");

  await sendInChat("In the sign-in dialog.");
  assert.equal(hunts.length, 1, "the answer goes to the bug-hunter, which looks again");
  assert.equal(hunts[0].message, "In the sign-in dialog.");
});

test("when the agent cannot find the bug and has no more questions, it says so and the user can add new details", async () => {
  await fixABug();
  await sendInChat(description);
  const giveUp = "I could not find this bug, and I have no more questions. Add any new details you have.";
  await answerHunt({ message: giveUp, specification: "" });

  assert.ok(chatTexts().some((t) => t.includes(giveUp)), "the agent tells the user in the chat");
  assert.ok(editorLocked(), "no bug report is written");
  assert.equal(chatInput().disabled, false, "the user can add new details");
  await sendInChat("It only happens after a failed login.");
  assert.equal(hunts.length, 1, "the new details start a new hunt");
});

test("when the bug is found, the bug report fills the editor, which unlocks, and Save and close saves it", async () => {
  await fixABug();
  await sendInChat(description);
  await answerHunt({ message: "Found it: the button stays disabled after a failed login.", specification: bugReport });

  assert.ok(editorEl().textContent.includes("A second click on the login button is ignored."), "the bug report is in the editor");
  assert.equal(editorLocked(), false, "the user can now edit the bug report");
  assert.equal(buttonText(), "Save and close");
  assert.equal(shell.get().active, "drafts/login-button-does-nothing", "the bug task is highlighted in the sidebar");

  click(footButton());
  await settle();

  const saves = callsOf("saveSpec");
  assert.equal(saves.length, 1, "Save and close saves the bug report");
  assert.ok(saves[0].args[0].includes("A second click on the login button is ignored."));
  assert.equal(callsOf("submitSpec").length, 0, "the bug report is not sent to the writer's review");
  assert.ok(!editorEl(), "the editor is closed");
});

test("Save and close on a bug report closes the Agent Chat, and Fix a bug then opens it without the closed task's messages", async () => {
  await fixABug();
  await sendInChat(description);
  await answerHunt({ message: "Found it.", specification: bugReport });
  assert.ok(chatTexts().some((t) => t.includes(description)), "the user's description is in the chat");

  click(footButton());
  await settle();

  assert.ok(hasStartScreen(), "the start screen is shown");
  assert.ok(!$(".chat"), "the Agent Chat is closed");
  assert.deepEqual(shell.get().messages, [], "the closed task's messages are cleared");
  assert.ok($(".main").classList.contains("no-chat"), "the start screen takes up the space of the chat");

  await fixABug();
  assert.ok(chatInput(), "the chat is back with its input");
  assert.equal(chatTexts().length, 1, `only the new task's message is shown, got: ${JSON.stringify(chatTexts())}`);
  assert.ok(chatTexts()[0].includes("Which bug are you fixing?"));
});

test("editing the bug report sends it back to the bug-hunter, which re-reads it, not to the writer's review", async () => {
  await fixABug();
  await sendInChat(description);
  await answerHunt({ message: "Found it.", specification: bugReport });
  assert.equal(buttonText(), "Save and close");

  typeInEditor("<h2>1. Problem</h2><p>A second click on the logout button is ignored.</p>");
  await settle();
  assert.equal(buttonText(), "Submit", "an edit means the agent has not seen the report as it is now");

  click(footButton());
  await settle();

  assert.equal(hunts.length, 1, "the edit starts a new run of the bug-hunter");
  assert.ok(String(hunts[0].markdown).includes("logout button"), `the bug-hunter gets the edited report, got: ${hunts[0].markdown}`);
  assert.equal(callsOf("submitSpec").length, 0, "the writer does not review it");
  assert.equal(callsOf("verifySpec").length, 0, "the spec-verifier does not check it");
  assert.ok(editorLocked(), "the editor is locked while the agent runs");
  assert.equal(chatInput().disabled, true, "the user cannot write while the agent runs");

  await answerHunt({ message: "Which button do you mean?", specification: "" });
  assert.ok(chatTexts().some((t) => t.includes("Which button do you mean?")), "the look-and-ask flow starts again");
});

test("a bug draft opened from the sidebar shows its chat history, stays locked and continues the hunt", async () => {
  const row = $$(".sidebar .task-list li").find((li) => li.textContent.includes("Login button does nothing"));
  click(row);
  await settle();
  await settle();

  assert.ok(chatTexts().some((t) => t.includes(description)), "the user's description is back in the chat");
  assert.ok(chatTexts().some((t) => t.includes(question)), "the agent's question is back in the chat");
  assert.ok(editorLocked(), "the editor is locked until the bug report is written");
  assert.equal(chatInput().disabled, false);

  await sendInChat("In the sign-in dialog.");
  assert.equal(hunts.length, 1, "the answer goes to the bug-hunter");
  assert.equal(callsOf("ask").length, 0, "not to the writer");
});

// --- The sidebar -------------------------------------------------------------------------

test("each task in the sidebar has a type icon left of its title: one for bugs, one for features", async () => {
  const rows = $$(".sidebar .task-list li").filter((li) => li.querySelector(".task-name"));
  const typeOf = (title) => {
    const row = rows.find((li) => li.querySelector(".task-name").textContent.trim() === title);
    assert.ok(row, `"${title}" is in the sidebar`);
    const icon = row.querySelector(".task-type");
    assert.ok(icon, `"${title}" has a type icon`);
    const all = [...row.querySelectorAll("*")];
    assert.ok(all.indexOf(icon) < all.indexOf(row.querySelector(".task-name")), `the icon of "${title}" is left of its title`);
    return icon.getAttribute("data-type");
  };

  assert.equal(typeOf("Login button does nothing"), "bug");
  assert.equal(typeOf("Crash on save"), "bug");
  assert.equal(typeOf("Greet by name"), "feature");
  assert.equal(typeOf("Dark mode"), "feature");
});
