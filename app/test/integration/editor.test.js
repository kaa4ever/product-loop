// Integration tests for the specification editor's bottom button (modules/writing) and the
// Agent Chat input. The real window (ui/components/App.js) is rendered into a domino DOM,
// with a fake window.work in place of the main process.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const readySpec = "# Greet by name\n\nThe greeting says the user's name.";
const draftSpec = "# Something new\n\nFill this out.";
const clarifiedSpec = "# Greet by name\n\nThe greeting says the user's first name.";
const clear = { has_issues: false, questions: [], message: "The specification is clear and consistent." };
const withIssues = {
  has_issues: true,
  questions: [{ section: "2. In-depth Description", question: "\"The name\" can be the first or full name. Which one?" }],
  message: "One thing is unclear.",
};

let calls; // every call to window.work.writing: { name, args }
let reviews; // what the next submitSpec calls answer, in turn
let checks; // what the next verifySpec calls answer, in turn; a clear spec when empty

// The main process side of the writing module. Methods the window may add for this task
// (e.g. one that saves the editor's spec) are recorded and answer with the open task.
let currentTask = "";
const knownWriting = {
  openTask: async (name) => {
    currentTask = name;
    return { result: name.startsWith("ready/") ? readySpec : draftSpec, task: name };
  },
  newTask: async () => {
    currentTask = "";
    return { result: draftSpec };
  },
  ask: async () => ({ result: "An answer." }),
  submitSpec: async () => {
    const review = reviews.shift();
    currentTask = "drafts/1-greet-by-name";
    return { result: review, task: currentTask, file: `.product-loop/tasks/${currentTask}/1-specification.md` };
  },
  mergeAnswers: async () => {
    currentTask = "drafts/1-greet-by-name";
    return {
      result: { specification: readySpec, message: "Merged your answers." },
      task: currentTask,
      file: `.product-loop/tasks/${currentTask}/1-specification.md`,
    };
  },
  verifySpec: async () => {
    // Like the real verifier, it answers after the window has rendered what it was given.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const check = checks.shift() || clear;
    return { result: check, task: currentTask, file: `.product-loop/tasks/${currentTask}/1-specification.md` };
  },
  mergeClarifications: async () => {
    currentTask = "drafts/1-greet-by-name";
    return {
      result: { specification: clarifiedSpec, message: "Clarified the greeting." },
      task: currentTask,
      file: `.product-loop/tasks/${currentTask}/1-specification.md`,
    };
  },
  saveImage: async () => ({ error: "not in tests" }),
  pickImages: async () => [],
};

const writing = new Proxy(knownWriting, {
  get(target, name) {
    if (typeof name !== "string") return undefined;
    return (...args) => {
      calls.push({ name, args });
      if (target[name]) return target[name](...args);
      return Promise.resolve({
        result: "",
        task: currentTask,
        file: `.product-loop/tasks/${currentTask}/1-specification.md`,
      });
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

let shell;
let writingModule;

before(async () => {
  const window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  const document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: [] }),
    writing,
    testing: anything({ suites: async () => [] }),
    testWriting: anything(),
    implementation: anything(),
    review: anything(),
    uat: anything(),
    setup: anything({ config: async () => ({ testSuites: [{ name: "Unit", command: "npm test" }] }) }),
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
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  writingModule = await import("../../modules/writing/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  calls = [];
  reviews = [];
  checks = [];
  // Back to the empty window, as when the app has just opened.
  writingModule.endQA();
  writingModule.store.set({ current: null });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const footButton = () => $(".editor-foot button");
const buttonText = () => footButton()?.textContent.trim();
const chatInput = () => $(".chat #chat-input");
const sendButton = () => [...document.querySelectorAll(".chat button")].find((b) => b.textContent.trim() === "Send");
const chatTexts = () => [...document.querySelectorAll("#messages > *")].map((m) => m.textContent);

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// The user types in the editor: its content changes and an input event fires.
function typeInEditor(markdownHtml) {
  const el = $("#editor");
  el.innerHTML = markdownHtml;
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
}

const accepted = { needs_more_info: false, questions: [], message: "The specification is complete.", short_name: "greet-by-name" };
const withQuestions = {
  needs_more_info: true,
  questions: [{ section: "Edge Cases", question: "What if the name is empty?" }],
  message: "A question first.",
  short_name: "greet-by-name",
};

async function newTaskAccepted() {
  await writingModule.newTask();
  await settle();
  reviews.push(accepted);
  click(footButton());
  await settle();
}

test("when Claude accepts the submitted spec, Submit becomes Save and close", async () => {
  await writingModule.newTask();
  await settle();
  assert.equal(buttonText(), "Submit");

  reviews.push(accepted);
  click(footButton());
  await settle();

  assert.ok(chatTexts().some((t) => t.includes("Click Save and close to move it to Ready")), "the spec was accepted");
  assert.equal(buttonText(), "Save and close");
});

test("after Claude's questions are answered, an edited and resubmitted spec that is accepted shows Save and close", async () => {
  await writingModule.newTask();
  await settle();

  reviews.push(withQuestions);
  click(footButton());
  await settle();
  assert.equal(buttonText(), "Submit", "Claude still has questions");

  // The user answers the question in the chat; Claude merges the answers.
  shell.get().inputMode.send("Then say hello.");
  await settle();

  // The user edits Claude's updated spec, so it must be submitted again.
  typeInEditor("<h1>Greet by name</h1><p>The greeting says the user's nickname.</p>");
  await settle();
  assert.equal(buttonText(), "Submit", "the edited spec must be submitted again");

  reviews.push(accepted);
  click(footButton());
  await settle();

  assert.equal(buttonText(), "Save and close");
});

test("Save and close saves the latest edits, closes the editor and shows the start screen", async () => {
  await newTaskAccepted();
  assert.equal(buttonText(), "Save and close");

  // What is in the editor now must reach the main process to be saved.
  const before = calls.length;
  click(footButton());
  await settle();

  const saves = calls.slice(before).filter((c) => !Object.keys(knownWriting).includes(c.name));
  assert.ok(
    saves.some((c) => c.args.some((a) => typeof a === "string" && a.includes("# Something new") && a.includes("Fill this out."))),
    "the editor's specification was sent to the main process to be saved",
  );
  assert.equal(calls.slice(before).filter((c) => c.name === "submitSpec").length, 0, "Save and close does not submit to Claude again");
  assert.ok(!$("#editor"), "the editor is closed");
  const content = $(".content").textContent;
  assert.ok(content.includes("Draft a new task") && content.includes("Fix a bug"), `the start screen is shown, got: ${content}`);
});

test("Save and close closes the Agent Chat and clears its messages, and the start screen takes its place", async () => {
  await newTaskAccepted();
  assert.equal(buttonText(), "Save and close");
  assert.ok(chatInput(), "the chat input is shown while the editor is open");
  assert.ok(sendButton(), "Send is shown while the editor is open");

  click(footButton());
  await settle();

  assertChatClosed();
  assert.ok(!chatInput(), "the chat input is gone");
  assert.ok(!sendButton(), "Send is gone");
});

// The start screen is shown without the Agent Chat, and takes up its space.
function assertChatClosed() {
  assert.ok($(".content").textContent.includes("Draft a new task"), "the start screen is shown");
  assert.ok(!$(".chat"), "the Agent Chat is closed");
  assert.deepEqual(chatTexts(), [], "no messages are shown");
  assert.deepEqual(shell.get().messages, [], "the closed task's messages are cleared");
  assert.ok($(".main").classList.contains("no-chat"), "the start screen takes up the space of the chat");
}

test("a new task started after Save and close shows the chat again, with only its own messages", async () => {
  await newTaskAccepted();
  click(footButton());
  await settle();
  assertChatClosed();

  click([...document.querySelectorAll(".content *")].filter((el) => el.textContent.trim() === "Draft a new task").pop());
  await settle();

  assert.ok($("#editor"), "the editor is open");
  assert.ok(chatInput(), "the chat input is shown");
  assert.ok(sendButton(), "Send is shown");
  assert.ok(!$(".main").classList.contains("no-chat"), "the chat has its space back");
  assert.equal(chatTexts().length, 1, `only the new task's message is shown, got: ${JSON.stringify(chatTexts())}`);
  assert.ok(chatTexts()[0].includes("Fill out the template and click Submit when ready."));
});

test("when saving fails the editor and the chat stay open with the error, and the chat closes once saving works", async (t) => {
  await newTaskAccepted();
  const messages = chatTexts();
  t.after(() => delete knownWriting.saveSpec);
  knownWriting.saveSpec = async () => ({ error: "disk full" });
  click(footButton());
  await settle();

  assert.ok($("#editor"), "the editor stays open");
  assert.ok(chatInput(), "the chat input stays");
  assert.deepEqual(chatTexts().slice(0, messages.length), messages, "the messages stay");
  assert.ok(chatTexts().slice(messages.length).some((text) => text.includes("Error: disk full")), "the error is shown in the chat");
  assert.equal(buttonText(), "Save and close", "the user can try again");

  delete knownWriting.saveSpec;
  click(footButton());
  await settle();

  assertChatClosed();
});

test("a chat width the user chose is given up on Save and close, and used again the next time the chat opens", async (t) => {
  // Domino has no layout and Node no localStorage: a 1400 px wide window with the 250 px sidebar.
  const main = $(".main");
  const sidebar = main.firstElementChild;
  main.getBoundingClientRect = () => ({ width: 1400, right: 1400 });
  sidebar.getBoundingClientRect = () => ({ width: 250, right: 250 });
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const saved = new Map([["chat-width", "500"]]);
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: (key) => saved.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
    delete main.getBoundingClientRect;
    delete sidebar.getBoundingClientRect;
  });
  const chatWidth = () => main.style.getPropertyValue("--chat-width") || "";

  // The width is applied when the chat opens, so start with it closed, whatever the test before left open.
  writingModule.showStartScreen();
  await settle();
  await newTaskAccepted();
  assert.equal(chatWidth(), "500px", "the chat has the chosen width");

  click(footButton());
  await settle();
  assertChatClosed();
  assert.equal(chatWidth(), "", "no width is kept for the closed chat");

  await writingModule.newTask();
  await settle();
  assert.ok($(".chat"), "the chat is open again");
  assert.equal(chatWidth(), "500px", "the chat has the chosen width again");
});

test("editing the spec after Claude accepted it turns the button back into Submit", async () => {
  await newTaskAccepted();
  assert.equal(buttonText(), "Save and close");

  typeInEditor("<h1>Greet by name</h1><p>The greeting says the user's full name.</p>");
  await settle();

  assert.equal(buttonText(), "Submit");
});

test("reopening a ready task shows Save and close and the chat input, and an edit turns it back into Submit", async () => {
  await writingModule.open("ready/1-greet-by-name");
  await settle();

  assert.ok($("#editor"), "the editor is open");
  assert.equal(buttonText(), "Save and close");
  assert.ok(chatInput(), "the chat input is shown");
  assert.ok(sendButton(), "Send is shown");

  typeInEditor("<h1>Greet by name</h1><p>Changed.</p>");
  await settle();

  assert.equal(buttonText(), "Submit");
});

// Claude's updated spec after the user answered its questions: Claude wrote it, so it is accepted.
async function newTaskMerged() {
  await writingModule.newTask();
  await settle();
  reviews.push(withQuestions);
  click(footButton());
  await settle();
  assert.equal(buttonText(), "Submit", "Claude still has questions");
  // The user answers the question in the chat; Claude merges the answers into the spec.
  shell.get().inputMode.send("Then say hello.");
  await settle();
  assert.ok(chatTexts().some((t) => t.includes("Merged your answers.")), "Claude merged the answers");
}

test("when Claude updates the spec with the answers, the button is Save and close", async () => {
  await newTaskMerged();

  assert.equal(buttonText(), "Save and close");
});

test("editing the spec Claude updated with the answers turns the button back into Submit", async () => {
  await newTaskMerged();
  assert.equal(buttonText(), "Save and close");

  typeInEditor("<h1>Greet by name</h1><p>The greeting says the user's nickname.</p>");
  await settle();

  assert.equal(buttonText(), "Submit");
});

test("Save and close after Claude updated the spec saves it without Claude and closes the editor", async () => {
  await newTaskMerged();
  assert.equal(buttonText(), "Save and close");

  const before = calls.length;
  click(footButton());
  await settle();

  const saves = calls.slice(before).filter((c) => !Object.keys(knownWriting).includes(c.name));
  assert.ok(
    saves.some((c) => c.args.some((a) => typeof a === "string" && a.includes("The greeting says the user's name."))),
    "Claude's updated specification was sent to the main process to be saved",
  );
  assert.equal(calls.slice(before).filter((c) => c.name === "submitSpec").length, 0, "it is not submitted to Claude again");
  assert.ok(!$("#editor"), "the editor is closed");
});

// --- Verifying the spec once the writer is done -------------------------------------

const callsOf = (name) => calls.filter((c) => c.name === name);

test("a spec the writer accepts is verified before it is ready", async () => {
  await newTaskAccepted();

  assert.equal(callsOf("verifySpec").length, 1, "the spec-verifier checked the spec");
  assert.deepEqual(callsOf("verifySpec")[0].args[0], [], "there were no agreed answers");
  assert.ok(chatTexts().some((t) => t.includes("The specification is clear and consistent.")));
  assert.ok(chatTexts().some((t) => t.includes("Click Save and close to move it to Ready")));
  assert.equal(buttonText(), "Save and close");
});

test("after the writer merges the answers, the verifier gets the agreed answers", async () => {
  await newTaskMerged();

  assert.equal(callsOf("verifySpec").length, 1, "the spec-verifier checked the merged spec");
  assert.deepEqual(callsOf("verifySpec")[0].args[0], [
    { section: "Edge Cases", question: "What if the name is empty?", answer: "Then say hello." },
  ]);
});

test("the verifier's questions are asked in the chat and its clarifications make the spec ready", async () => {
  await writingModule.newTask();
  await settle();
  reviews.push(accepted);
  checks.push(withIssues);
  click(footButton());
  await settle();

  assert.ok(chatTexts().some((t) => t.includes("One thing is unclear.")), "the verifier says what it found");
  assert.ok(chatTexts().some((t) => t.includes("Which one?")), "the verifier's question is asked");
  assert.equal(buttonText(), "Submit", "the spec is not ready while the verifier has questions");
  assert.equal(callsOf("mergeAnswers").length, 0);

  shell.get().inputMode.send("The first name.");
  await settle();

  const merges = callsOf("mergeClarifications");
  assert.equal(merges.length, 1, "the verifier merges the clarifications");
  assert.equal(merges[0].args[0][0].answer, "The first name.");
  assert.equal(callsOf("verifySpec").length, 1, "the clarified spec is not verified again");
  assert.ok(chatTexts().some((t) => t.includes("Clarified the greeting.")));
  assert.ok(chatTexts().some((t) => t.includes("Click Save and close to move it to Ready")));
  assert.ok($("#editor").textContent.includes("first name"), "the clarified spec is in the editor");
  assert.equal(buttonText(), "Save and close");
});

test("a failed verification can be tried again", async () => {
  await writingModule.newTask();
  await settle();
  reviews.push(accepted);
  const real = knownWriting.verifySpec;
  knownWriting.verifySpec = async () => ({ error: "boom" });
  click(footButton());
  await settle();
  knownWriting.verifySpec = real;

  assert.ok(chatTexts().some((t) => t.includes("Error: boom")));
  assert.equal(buttonText(), "Submit");
  const again = [...document.querySelectorAll("#messages button")].find((b) => b.textContent.trim() === "Try again");
  click(again);
  await settle();

  assert.equal(callsOf("verifySpec").length, 2);
  assert.equal(buttonText(), "Save and close");
});

// --- Changing the spec from the chat -----------------------------------------------

async function sendInChat(message) {
  const input = chatInput();
  input.value = message;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  $(".chat .chat-foot").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

test("a change asked for in the chat replaces the editor's spec, and the button goes back to Submit", async () => {
  await newTaskAccepted();
  assert.equal(buttonText(), "Save and close");
  const real = knownWriting.ask;
  knownWriting.ask = async () => ({ result: { message: "Replaced section 3.", specification: clarifiedSpec } });
  await sendInChat("Here is the merged section 3. Replace all of section 3 with it.");
  knownWriting.ask = real;

  assert.ok(callsOf("ask")[0].args[1].includes("Fill this out."), "Claude got the spec as it is in the editor");
  assert.ok($("#editor").textContent.includes("first name"), "Claude's updated spec is in the editor");
  assert.ok(chatTexts().some((t) => t.includes("Replaced section 3.")), "Claude says what it changed");
  assert.ok(chatTexts().some((t) => t.includes("Click Submit when it is ready")));
  assert.equal(buttonText(), "Submit", "the changed spec must be submitted again");
});

test("a question in the chat leaves the editor's spec as it is", async () => {
  await newTaskAccepted();
  const real = knownWriting.ask;
  knownWriting.ask = async () => ({ result: { message: "It greets the user.", specification: "" } });
  await sendInChat("What does it do?");
  knownWriting.ask = real;

  assert.ok($("#editor").textContent.includes("Fill this out."), "the spec is unchanged");
  assert.ok(chatTexts().some((t) => t.includes("It greets the user.")));
  assert.equal(buttonText(), "Save and close");
});
