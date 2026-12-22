// Integration tests for debugging a Sentry issue from a draft task's chat (modules/writing): the user pastes a
// Sentry issue link in the Agent Chat, the app fetches the issue, and the writer replaces the editor's text with a
// bug-fix spec, saved as a draft. The button is then Save and close, which moves the spec to ready without a
// review; an edit turns it back into Submit, which starts the usual review. The real window
// (ui/components/App.js) is rendered into a domino DOM, with a fake window.work in place of the main process.
//
// window.work.writing.sentryIssue(url) has the main process fetch the issue with the project's saved token.
// It resolves with { result } (the issue data) or { error, kind }, kind "no-token", "auth", "not-found" or
// "network". The fake answers it by hand (a deferred promise).
// writeSentrySpec(issue, context) answers { result: { specification, message }, task, file } with the writer's
// bug-fix spec, saved as a draft. Any other writing method the window adds (e.g. one that saves the edited
// draft) is recorded and answers the same.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const template = "# Something new\n\nFill this out.";
const link = "https://acme.sentry.io/issues/4242/";
const bugSpec = [
  "## 1. High-Level Description",
  "",
  "Signing in greets the user without crashing.",
  "",
  "## 2. In-depth Description",
  "",
  "Cause: `src/greet.js` line 12 reads `user.name` while `user` is still undefined right after login.",
  "",
  `Sentry issue: [WEB-4242](${link})`,
].join("\n");
const cause = "The likely cause is in src/greet.js, line 12: the user is not loaded yet after login.";
const tokenMessage = "Sentry debugging needs a token. Add one in Project setup → Sentry.";
const issue = { title: "TypeError: Cannot read properties of undefined (reading 'name')", permalink: link };

let calls = []; // every call to window.work.writing: { name, args }
let fetches = []; // the pending sentryIssue calls: [{ url, resolve }]
let currentTask = "";

const known = {
  openTask: async (name) => {
    currentTask = name;
    return { result: template, task: name };
  },
  newTask: async () => {
    currentTask = "";
    return { result: template };
  },
  ask: async () => ({ result: "An answer." }),
  sentryIssue: (url) => new Promise((resolve) => fetches.push({ url, resolve })),
  submitSpec: async () => {
    currentTask = "drafts/greeting-crash-after-login";
    return {
      result: { needs_more_info: false, questions: [], message: "The specification is complete.", short_name: "greeting-crash-after-login" },
      task: currentTask,
      file: `.product-loop/tasks/${currentTask}/1-specification.md`,
    };
  },
  verifySpec: async () => {
    currentTask = "ready/greeting-crash-after-login";
    return {
      result: { has_issues: false, questions: [], message: "The specification is clear and consistent." },
      task: currentTask,
      file: `.product-loop/tasks/${currentTask}/1-specification.md`,
    };
  },
  writeSentrySpec: async () => {
    currentTask = "drafts/greeting-crash-after-login";
    return {
      result: { specification: bugSpec, message: cause },
      task: currentTask,
      file: `.product-loop/tasks/${currentTask}/1-specification.md`,
    };
  },
  saveSpec: async () => {
    currentTask = currentTask.replace(/^drafts\//, "ready/");
    return { task: currentTask, file: `.product-loop/tasks/${currentTask}/1-specification.md` };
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
      return Promise.resolve({
        result: { specification: bugSpec, message: cause },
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

let window;
let document;
let shell;
let writingModule;
let setup;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: [], completed: [] }),
    writing,
    testing: anything({ suites: async () => ({ result: [] }) }),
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
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  writingModule = await import("../../modules/writing/renderer.js");
  setup = await import("../../modules/setup/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Starts each test on a new task, with the template in the editor.
beforeEach(async () => {
  fetches = [];
  if (setup.store.get().open) setup.cancel();
  writingModule.endQA();
  writingModule.store.set({ current: null });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
  await writingModule.newTask();
  await settle();
  calls = [];
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const editorText = () => $("#editor").textContent;
const chatTexts = () => [...document.querySelectorAll("#messages > *")].map((m) => m.textContent);
const chatButtons = () => [...document.querySelectorAll("#messages button")];
const callsOf = (name) => calls.filter((c) => c.name === name);
const mentions = (c, text) => JSON.stringify(c.args).includes(text);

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

// The user pastes a message in the chat input and sends it.
async function sendInChat(message) {
  const input = $(".chat #chat-input");
  assert.ok(input, "the chat input is shown");
  input.value = message;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
  $(".chat .chat-foot").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

// Answers the pending Sentry fetch.
async function answerFetch(answer) {
  assert.equal(fetches.length, 1, "the Sentry issue is being fetched");
  fetches.shift().resolve(answer);
  await settle();
  await settle();
}

test("a Sentry link in the chat of an untouched draft is fetched, the writer's bug-fix spec replaces the editor text, and nothing is submitted on its own", async () => {
  await sendInChat(`${link} this happens after login`);

  assert.ok(chatTexts().some((t) => t.includes("Fetching Sentry issue")), "the chat says the issue is being fetched");
  assert.equal(fetches.length, 1, "the app fetches the issue");
  assert.ok(fetches[0].url.includes(link) || (fetches[0].url.includes("acme") && fetches[0].url.includes("4242")), "the pasted issue is fetched");
  assert.ok(editorText().includes("Fill this out."), "the editor is unchanged while the issue is fetched");

  await answerFetch({ result: issue });

  const writer = calls.filter((c) => !["sentryIssue", "submitSpec", "verifySpec", "ask", "newTask", "openTask"].includes(c.name));
  assert.ok(writer.some((c) => mentions(c, "this happens after login")), "the text besides the link goes to the writer as context");
  assert.equal(callsOf("ask").length, 0, "the link is not sent as an ordinary question");
  assert.ok(!editorText().includes("Fill this out."), "the template text is replaced");
  assert.ok(editorText().includes("src/greet.js"), "the editor has the writer's bug-fix spec");
  assert.ok($(`#editor a[href="${link}"]`), "the spec links to the Sentry issue");
  assert.ok(chatTexts().some((t) => t.includes(cause)), "the chat sums up the likely cause");
  assert.equal(callsOf("submitSpec").length, 0, "the spec is not submitted on its own");
  assert.equal(callsOf("verifySpec").length, 0, "nor verified");
  assert.equal(writingModule.store.get().current, "drafts/greeting-crash-after-login", "the spec is saved as a draft");
  assert.ok($("#save-and-close"), "the button is Save and close");
  assert.ok(!$("#submit"), "there is no Submit button");
});

test("Save and close on the unedited bug-fix spec moves it to ready without a review", async () => {
  await sendInChat(link);
  await answerFetch({ result: issue });

  click($("#save-and-close"));
  await settle();

  assert.equal(callsOf("saveSpec").length, 1, "the spec is saved");
  assert.ok(mentions(callsOf("saveSpec")[0], "src/greet.js"), "the bug-fix spec is what is saved");
  assert.equal(currentTask, "ready/greeting-crash-after-login", "the task moves to ready");
  assert.equal(callsOf("submitSpec").length, 0, "nothing is reviewed");
  assert.equal(writingModule.store.get().current, null, "the editor is closed");
});

test("Save and close on the bug-fix spec closes the Agent Chat and clears its messages", async () => {
  await sendInChat(link);
  await answerFetch({ result: issue });
  assert.ok(chatTexts().some((t) => t.includes(cause)), "the likely cause is in the chat");

  click($("#save-and-close"));
  await settle();

  assert.ok($(".content").textContent.includes("Draft a new task"), "the start screen is shown");
  assert.ok(!$(".chat"), "the Agent Chat is closed");
  assert.deepEqual(shell.get().messages, [], "the closed task's messages are cleared");
  assert.ok($(".main").classList.contains("no-chat"), "the start screen takes up the space of the chat");
});

test("editing the bug-fix spec turns the button into Submit, which starts the usual review", async () => {
  await sendInChat(link);
  await answerFetch({ result: issue });

  typeInEditor(`<h2>1. High-Level Description</h2><p>Signing in never crashes, even on a slow network.</p><p><a href="${link}">WEB-4242</a></p>`);
  await settle();

  assert.ok(!$("#save-and-close"), "Save and close is gone after an edit");
  click($("#submit"));
  await settle();
  await settle();

  assert.equal(callsOf("submitSpec").length, 1, "the edited spec is reviewed");
  assert.ok(mentions(callsOf("submitSpec")[0], "slow network"), "the review gets the edited spec");
  assert.equal(callsOf("verifySpec").length, 1, "then the verifier's check");
});

test("a Sentry link in the chat of an edited draft saves that draft as it is and writes the bug-fix spec in a new draft that carries the link", async () => {
  typeInEditor("<h1>Dark mode</h1><p>The app follows the system theme.</p>");
  await settle();

  await sendInChat(link);
  assert.ok(
    !calls.some((c) => c.name !== "sentryIssue" && mentions(c, "follows the system theme")),
    "nothing is saved before the issue is fetched",
  );

  await answerFetch({ result: issue });

  const fetchAt = calls.findIndex((c) => c.name === "sentryIssue");
  assert.ok(
    calls.slice(fetchAt + 1).some((c) => !["submitSpec", "ask"].includes(c.name) && mentions(c, "The app follows the system theme.")),
    "the edited draft is saved as it was",
  );
  assert.ok(!editorText().includes("follows the system theme"), "the editor shows the new draft");
  assert.ok(editorText().includes("src/greet.js"), "the bug-fix spec is written in the new draft");
  assert.ok(chatTexts().some((t) => t.includes(link)), "the Sentry link is carried over to the new draft's chat");
  assert.equal(callsOf("submitSpec").length, 0, "the new draft is not submitted on its own");
  assert.ok($("#save-and-close"), "the new draft's button is Save and close");
});

test("when the fetch fails on an edited draft, no new draft is made, the editor is left as it was, and the fetch can be tried again", async () => {
  typeInEditor("<h1>Dark mode</h1><p>The app follows the system theme.</p>");
  await settle();

  await sendInChat(link);
  await answerFetch({ error: "Could not reach Sentry: network error.", kind: "network" });

  assert.ok(editorText().includes("The app follows the system theme."), "the editor text is left as it was");
  assert.ok(!calls.some((c) => c.name !== "sentryIssue" && mentions(c, "follows the system theme")), "the draft is not saved away");
  assert.equal(callsOf("newTask").length, 0, "no new draft is made");
  assert.equal(writingModule.store.get().current, "", "the user stays on their draft");
  assert.equal(callsOf("submitSpec").length, 0, "nothing is reviewed");
  assert.ok(chatTexts().some((t) => t.includes("Could not reach Sentry")), "the error is shown");

  const again = chatButtons().find((b) => b.textContent.trim() === "Try again");
  click(again);
  await settle();
  assert.equal(fetches.length, 1, "Try again fetches the issue again");
});

test("without a Sentry token the chat says so, with a button that opens Project setup", async () => {
  await sendInChat(link);
  await answerFetch({ error: tokenMessage, kind: "no-token" });

  assert.ok(chatTexts().some((t) => t.includes(tokenMessage)), "the no-token message is shown");
  assert.ok(editorText().includes("Fill this out."), "the editor is left as it was");
  assert.equal(setup.store.get().open, false);
  const buttons = chatButtons();
  assert.ok(buttons.length > 0, "a button is shown");
  click(buttons[buttons.length - 1]);
  await settle();
  assert.equal(setup.store.get().open, true, "Project setup opens");
  assert.ok($(".setup-modal"), "the setup dialog is shown");
});

test("a message with more than one Sentry link fetches nothing and says only one is supported", async () => {
  await sendInChat(`${link} and https://sentry.io/organizations/acme/issues/5151/`);

  assert.equal(fetches.length, 0, "nothing is fetched");
  assert.ok(!calls.some((c) => mentions(c, "5151")), "the links are not sent to the main process");
  assert.ok(chatTexts().some((t) => t.includes("Only one Sentry issue per message is supported.")), "the chat says only one is supported");
  assert.ok(editorText().includes("Fill this out."), "the editor is left as it was");
});
