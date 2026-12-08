// Integration tests for creating a follow-up task from a completed task. Next to the checkmark in the title of a
// completed task, a "Follow up" button (tooltip "Create follow-up task") starts a new draft in the editor. Above the
// template's "1. High-Level Description" it shows a paragraph the user cannot edit, "This is a follow up task of
// XXX", where XXX is the parent task's title, linking back to the parent task. The paragraph stays on the follow-up
// task as a draft, ready task and completed task, until the parent task is deleted. Otherwise the draft follows
// the regular editor flows, like "something new".
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work in place of the
// main process. Every call the window makes to it is recorded in `calls` with its arguments, so the tests can
// check that the main process is told the parent of a new follow-up draft, whichever call does it.
// The main process answers opening a task (window.work.writing.openTask, window.work.testing.openTask) with
// { result: spec, task, followUpOf: "completed/<name>" } for a follow-up task whose parent still exists, and
// without followUpOf otherwise (shared/follow-up.js: followUpOf).
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const parent = "completed/2-old-feature";
const parentTitle = "Old feature";
const template = "## 1\\. High-Level Description\n\nWhat the user does.\n\n## 2\\. Design Reference\n\nMock-ups.";
const completedSpec = "# Old feature\n\nThe old feature works.";
const followUpSpec = "## 1\\. High-Level Description\n\nThe old feature also works in Danish.";
const draft = "drafts/greet-in-danish";

let calls; // every call to the main process: { name, args }
let parents; // the follow-up tasks' parents as the main process knows them: { "status/name": "completed/name" }
let confirms; // how often the window asked window.confirm

const specOf = (task) => (task.startsWith("completed/2-") ? completedSpec : followUpSpec);
const opened = (task) => ({ result: specOf(task), task, ...(parents[task] && { followUpOf: parents[task] }) });
// The parent named in a call's arguments, if any.
const parentIn = (args) => args.find((a) => typeof a === "string" && a.startsWith("completed/")) || args.find((a) => a && typeof a === "object" && typeof a.task === "string")?.task;

// Records every call. Calls this file does not know (e.g. one that starts a follow-up draft) answer with the template.
const recording = (prefix, known) =>
  new Proxy(known, {
    get(target, name) {
      if (typeof name !== "string" || name === "then") return undefined;
      if (name in target && typeof target[name] !== "function") return target[name]; // a module's API
      if (name.startsWith("on")) return target[name] || (() => {});
      return (...args) => {
        calls.push({ name: `${prefix}${name}`, args });
        if (target[name]) return target[name](...args);
        const from = parentIn(args);
        return Promise.resolve({ result: template, ...(from && { followUpOf: from }) });
      };
    },
  });

const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      return async () => ({});
    },
  });

const writingApi = recording("writing.", {
  openTask: async (task) => opened(task),
  newTask: async (...args) => {
    const from = parentIn(args);
    return { result: template, ...(from && { followUpOf: from }) };
  },
  ask: async () => ({ result: "An answer." }),
  submitSpec: async () => ({
    result: { needs_more_info: true, questions: [{ section: "Edge Cases", question: "What if the name is empty?" }], message: "A question first.", short_name: "greet-in-danish" },
    task: draft,
    file: `.product-loop/tasks/${draft}/1-specification.md`,
  }),
  saveImage: async () => ({ error: "not in tests" }),
  pickImages: async () => [],
});

const testingApi = anything({
  openTask: async (task) => opened(task),
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
  run: () => new Promise(() => {}),
});

let window, document, shell, testing, writing;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.confirm = () => {
    confirms++;
    return true;
  };
  calls = [];
  parents = {};
  confirms = 0;
  window.work = recording("work.", {
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: ["greet-in-danish"], completed: ["2-old-feature"] }),
    writing: writingApi,
    testing: testingApi,
    testWriting: anything(),
    implementation: anything(),
    review: anything(),
    uat: anything(),
    handover: anything(),
    git: anything({ commits: async () => ({ result: [] }) }),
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
  testing = await import("../../modules/testing/renderer.js");
  writing = await import("../../modules/writing/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

beforeEach(async () => {
  calls = [];
  parents = {};
  confirms = 0;
  writing.endQA();
  writing.store.set({ current: null });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const $ = (selector) => document.querySelector(selector);

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

async function openTask(task) {
  await testing.open(task, { reload: true });
  await settle();
  assert.equal(shell.get().active, task, `${task} is open`);
}

// The "Follow up" button in the open task's title: its tooltip is "Create follow-up task".
const followUpButton = () =>
  [...document.querySelectorAll(".content-head button, .content-head [role=button]")].find(
    (el) => el.getAttribute("title") === "Create follow-up task" || el.getAttribute("aria-label") === "Create follow-up task",
  ) || null;

async function createFollowUp() {
  await openTask(parent);
  click(followUpButton());
  await settle();
  await settle();
}

const noteText = /This is a follow up task of\W*/i;

// The deepest element in the content area that holds the follow-up paragraph, or null.
function followUpNote() {
  const all = [...document.querySelectorAll(".content *")].filter((el) => noteText.test(el.textContent));
  return all.find((el) => ![...el.children].some((child) => noteText.test(child.textContent))) || null;
}

// The link in the follow-up paragraph (or the paragraph itself, when it is the link).
function followUpLink() {
  const note = followUpNote();
  assert.ok(note, "the follow-up paragraph is shown");
  let el = note;
  while (el && !el.matches?.("a, button, [role=link]")) el = el.parentElement;
  return el || note.querySelector("a, button, [role=link]");
}

// Whether the user can edit an element: its nearest contenteditable ancestor (or itself) says "true".
function isEditable(el) {
  for (let node = el; node && node.getAttribute; node = node.parentElement) {
    const value = node.getAttribute("contenteditable");
    if (value !== null) return value !== "false";
  }
  return false;
}

function assertNoteFor(title) {
  const note = followUpNote();
  assert.ok(note, `the paragraph "This is a follow up task of ${title}" is shown, got: ${JSON.stringify($(".content")?.textContent)}`);
  assert.match(note.textContent, new RegExp(`This is a follow up task of\\W*${title}`, "i"));
  assert.ok(followUpLink(), "the paragraph links to the parent task");
  return note;
}

const callsNaming = (task) => calls.filter((c) => c.args.some((a) => a === task || (a && typeof a === "object" && Object.values(a).includes(task))));
const messages = () => shell.get().messages.map((m) => m.text || "").join("\n");

// --- The Follow up button -----------------------------------------------------------

test("a completed task has a Follow up button next to the checkmark in its title, with the tooltip Create follow-up task; a ready task has none", async () => {
  await openTask(parent);
  const button = followUpButton();
  assert.ok(button, "the completed task's title has a Create follow-up task button");
  const head = button.closest(".content-head");
  assert.ok(head?.querySelector(".loop-button"), "it is in the title, with the completed task's checkmark");
  assert.equal(button.getAttribute("title"), "Create follow-up task", "its tooltip");
  assert.equal(button.disabled, false);

  await openTask("ready/greet-in-danish");
  assert.equal(followUpButton(), null, "a ready task has no Follow up button");
});

// --- Creating a follow-up task -------------------------------------------------------

test("clicking Follow up opens a new draft in the editor right away, starting with the locked paragraph linking to the parent", async () => {
  await createFollowUp();

  assert.equal(shell.get().view, "editor", "the editor is open");
  assert.equal(writing.store.get().current, "", "it is a new draft");
  assert.ok(callsNaming(parent).some((c) => c.name !== "testing.openTask" && c.name !== "writing.openTask"), "the main process is told which task the draft follows up");

  const editor = $("#editor");
  assert.ok(editor, "the editor is shown");
  assert.ok(editor.textContent.includes("High-Level Description"), "the editor holds the template");
  const note = assertNoteFor(parentTitle);
  assert.equal(isEditable(note), false, "the user cannot change the paragraph");
  const all = [...document.querySelectorAll("*")];
  const heading = [...editor.querySelectorAll("h1, h2, h3")].find((h) => h.textContent.includes("High-Level Description"));
  assert.ok(all.indexOf(note) < all.indexOf(heading), "the paragraph is above 1. High-Level Description");
});

test("the follow-up draft starts like a normal new draft: same title and template, Submit, a fresh chat with the usual note", async () => {
  await writing.newTask();
  await settle();
  const normal = { title: writing.store.get().title, accepted: writing.store.get().accepted, editor: $("#editor").textContent };

  await createFollowUp();

  assert.equal(writing.store.get().title, normal.title, "the title is empty by default, like a normal draft");
  assert.equal(writing.store.get().accepted, normal.accepted);
  assert.ok($("#editor").textContent.includes(normal.editor.trim()), "the editor holds the template, like a normal draft");
  const submit = $("#submit");
  assert.ok(submit, "the button is Submit");
  assert.equal(submit.disabled, false, "Submit can be clicked");
  assert.equal($("#editor").getAttribute("contenteditable"), "true", "the template can be filled out");
  assert.equal(shell.get().active, null, "no saved task is highlighted, like a normal new draft");
  assert.match(messages(), /Fill out the template and click Submit when ready\./, "the usual note is shown");
  assert.equal(shell.get().messages.filter((m) => m.kind === "user").length, 0, "the chat starts fresh");
  assertNoteFor(parentTitle);
});

test("while Claude is busy, the Follow up button does not start a draft", async () => {
  await openTask(parent);
  shell.set({ busy: true });
  await settle();
  const button = followUpButton();
  assert.ok(button, "the Follow up button is shown");
  if (!button.disabled) {
    click(button);
    await settle();
  }
  assert.equal(shell.get().view, "tests", "the completed task stays open");
  assert.equal(shell.get().active, parent);
  shell.set({ busy: false });
});

test("submitting the follow-up draft goes through the usual review, and the paragraph stays", async () => {
  await createFollowUp();
  assertNoteFor(parentTitle);

  click($("#submit"));
  await settle();
  await settle();

  assert.ok(calls.some((c) => c.name === "writing.submitSpec"), "the spec is submitted for review like any draft");
  assert.equal(writing.store.get().current, draft, "the draft is saved");
  assert.ok(writing.store.get().qa, "the writer's questions are asked in the chat");
  assert.match(messages(), /What if the name is empty\?/);
  const note = assertNoteFor(parentTitle);
  assert.equal(isEditable(note), false, "the paragraph is still locked");
});

test("clicking the link in the paragraph opens the completed parent task, which shows nothing about its follow-ups", async () => {
  await createFollowUp();
  click(followUpLink());
  await settle();
  await settle();

  assert.equal(shell.get().active, parent, "the parent task is open");
  assert.equal(shell.get().view, "tests", "its steps are shown");
  assert.equal(followUpNote(), null, "the parent task does not mention its follow-up task");
});

test("several follow-up tasks can be created from the same completed task, without warnings", async () => {
  await createFollowUp();
  assert.equal(shell.get().view, "editor");
  assertNoteFor(parentTitle);
  const first = callsNaming(parent).filter((c) => !c.name.endsWith("openTask")).length;

  await createFollowUp();
  assert.equal(shell.get().view, "editor", "a second follow-up draft is opened");
  assertNoteFor(parentTitle);
  assert.ok(callsNaming(parent).filter((c) => !c.name.endsWith("openTask")).length > first, "the second draft also follows up the parent");
  assert.equal(confirms, 0, "no warning is asked");
  assert.doesNotMatch(messages(), /already|warning/i, "no warning is shown");
});

// --- The paragraph on a saved follow-up task -----------------------------------------

test("a saved follow-up draft opened again in the editor shows the locked paragraph with its link", async () => {
  parents[draft] = parent;
  await writing.open(draft);
  await settle();

  assert.equal(shell.get().view, "editor");
  const note = assertNoteFor(parentTitle);
  assert.equal(isEditable(note), false, "the user cannot change the paragraph");
});

test("the paragraph stays on the follow-up task once it is ready and once it is completed, and links to the parent", async () => {
  parents["ready/greet-in-danish"] = parent;
  parents["completed/greet-in-danish"] = parent;

  await openTask("ready/greet-in-danish");
  assertNoteFor(parentTitle);

  await openTask("completed/greet-in-danish");
  assertNoteFor(parentTitle);
  click(followUpLink());
  await settle();
  await settle();
  assert.equal(shell.get().active, parent, "the link opens the parent task");
});

test("once the parent task is deleted, the follow-up task no longer shows the paragraph or its link", async () => {
  parents["ready/greet-in-danish"] = parent;
  await openTask("ready/greet-in-danish");
  assertNoteFor(parentTitle);

  delete parents["ready/greet-in-danish"]; // the parent was deleted: the main process no longer names it
  await openTask("ready/greet-in-danish");
  assert.equal(followUpNote(), null, "the paragraph is gone");

  await writing.open("drafts/greet-in-danish");
  await settle();
  assert.equal(shell.get().view, "editor");
  assert.equal(followUpNote(), null, "a draft whose parent was deleted has no paragraph either");
  assert.deepEqual(
    shell.get().messages.filter((m) => m.kind === "error"),
    [],
    "no error is shown",
  );
});
