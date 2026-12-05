// Integration tests for the Copy button of the finished "Task specification" card (modules/testing/components/SpecStep.js).
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work in place of the
// main process and a fake clipboard (navigator.clipboard.writeText) that records what was copied.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const task = "ready/1-greet-by-name";
const spec = [
  "## 1\\. High-Level Description",
  "",
  "We need an **easy** way to greet the user by _name_.",
  "",
  "## 2\\. Design Reference",
  "",
  "![](/tmp/tasks/ready/1-greet-by-name/images/shot.png)",
  "",
  "-   The greeting says the user's name.",
  "-   See [the guide](https://example.com/guide) for the tone.",
].join("\n");

let copied; // every text written to the clipboard
let clipboardFails; // whether the next clipboard writes fail

// Records a clipboard write, or fails it.
const writeClipboard = async (text) => {
  if (clipboardFails) throw new Error("Clipboard is not available");
  copied.push(String(text));
};

// Everything the window asks the main process for that a test does not care about.
// A method for the clipboard the window may add (e.g. work.copyText) records what it is given.
const anything = (overrides = {}) =>
  new Proxy(overrides, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== "string" || name === "then") return undefined;
      if (name.startsWith("on")) return () => {};
      if (/clip|copy/i.test(name)) return async (text) => (await writeClipboard(text), {});
      return async () => ({});
    },
  });

const testingApi = {
  openTask: async () => ({ result: spec }),
  suites: async () => ({ result: [{ name: "Unit" }] }),
  ask: async () => ({ result: "" }),
  onProgress: () => {},
  run: () => new Promise(() => {}),
  stop: () => {},
};

let window;
let document;
let shell;
let testing;
let unhandled;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  const navigator = { clipboard: { writeText: writeClipboard }, userAgent: "node" };
  window.navigator = navigator;
  Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true, writable: true });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: [] }),
    writing: anything(),
    testing: anything(testingApi),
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
  process.on("unhandledRejection", (e) => unhandled.push(e));

  const preact = await import("preact");
  ({ shell } = await import("../../ui/shell.js"));
  const { App } = await import("../../ui/components/App.js");
  testing = await import("../../modules/testing/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Opens the ready task afresh before each test, with its spec card collapsed.
beforeEach(async () => {
  copied = [];
  clipboardFails = false;
  unhandled = [];
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
  await testing.open(task);
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

// The "Task specification" card.
function specCard() {
  const card = [...document.querySelectorAll(".step")].find((el) => el.querySelector(".step-head h2")?.textContent.trim() === "Task specification");
  assert.ok(card, "the Task specification card is in the window");
  return card;
}

const isExpanded = () => specCard().getAttribute("aria-expanded") === "true";

async function expand() {
  if (!isExpanded()) click(specCard());
  await settle();
  assert.ok(isExpanded(), "the Task specification card is expanded");
}

// The card's Copy button: a button whose label or tooltip mentions copying.
function copyButton() {
  return [...specCard().querySelectorAll("button, [role=button]")].find((el) => {
    if (el === specCard()) return false;
    const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`;
    return /cop(y|ied)/i.test(label);
  }) || null;
}

test("the Copy button shows in the expanded Task specification body, not when collapsed and not in the card header", async () => {
  assert.equal(isExpanded(), false, "the card starts collapsed");
  assert.equal(copyButton(), null, "a collapsed card has no Copy button");

  await expand();
  const button = copyButton();
  assert.ok(button, "the expanded card has a Copy button");
  assert.equal(specCard().querySelector(".step-head").contains(button), false, "the Copy button is not in the card header");

  click(specCard().querySelector(".step-head"));
  await settle();
  assert.equal(isExpanded(), false, "the card collapses again");
  assert.equal(copyButton(), null, "the Copy button is gone once the card is collapsed");
});

test("clicking Copy puts the specification on the clipboard as plain text, without Markdown symbols or images", async () => {
  await expand();
  click(copyButton());
  await settle();

  assert.equal(copied.length, 1, "the specification was copied to the clipboard once");
  const text = copied[0];
  for (const words of ["1. High-Level Description", "We need an easy way to greet the user by name.", "2. Design Reference", "The greeting says the user's name.", "the guide"]) {
    assert.ok(text.includes(words), `the copied text includes "${words}", got: ${JSON.stringify(text)}`);
  }
  assert.doesNotMatch(text, /^\s*#/m, "no heading markers");
  assert.doesNotMatch(text, /\*\*|__|\b_name_\b|\\\./, "no emphasis markers or escapes");
  assert.doesNotMatch(text, /^\s*[-*+]\s/m, "no list markers");
  assert.doesNotMatch(text, /\]\(|!\[/, "no Markdown links or images");
  assert.doesNotMatch(text, /shot\.png|images\//, "images are left out");
  assert.ok(isExpanded(), "clicking Copy does not collapse the card");
});

test("after clicking Copy the button's icon changes to confirm the copy", async () => {
  await expand();
  assert.ok(copyButton(), "the expanded card has a Copy button");
  const before = copyButton().innerHTML;
  click(copyButton());
  await settle();

  assert.equal(copied.length, 1, "the specification was copied");
  const button = copyButton();
  assert.ok(button, "the Copy button is still shown");
  assert.notEqual(button.innerHTML, before, "the icon changes (to a checkmark) after copying");
});

test("when copying to the clipboard fails, it fails silently", async () => {
  clipboardFails = true;
  await expand();
  const messages = shell.get().messages.length;
  click(copyButton());
  await settle();

  assert.equal(copied.length, 0, "nothing was copied");
  assert.equal(shell.get().messages.length, messages, "no message is shown in the chat");
  assert.deepEqual(unhandled, [], "no error escapes");
  assert.ok(isExpanded(), "the card is still expanded");
  assert.ok(copyButton(), "the Copy button is still shown");
});
