// Integration tests for the "Copy log" link in each run of a step's Log details (ui/components/LogDetails.js).
// LogDetails is rendered into a domino DOM with a fake clipboard (navigator.clipboard.writeText, or a
// window.work method for the clipboard) that records what was copied, or fails.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");

let copied; // every text written to the clipboard
let clipboardFails; // whether clipboard writes fail

// Records a clipboard write, or fails it.
const writeClipboard = async (text) => {
  if (clipboardFails) throw new Error("Clipboard is not available");
  copied.push(String(text));
};

// Everything the window asks the main process for. A method for the clipboard the window may add
// (e.g. work.copyText) records what it is given.
const anything = () =>
  new Proxy(
    {},
    {
      get(target, name) {
        if (typeof name !== "string" || name === "then") return undefined;
        if (name.startsWith("on")) return () => {};
        if (/clip|copy/i.test(name)) return async (text) => (await writeClipboard(text), {});
        return anything();
      },
    },
  );

const tester = {
  agent: "tester",
  at: "2026-12-08T12:15:00.000Z",
  durationMs: 28000,
  status: "passed",
  prompt: "SECRET PROMPT: run every suite and report.",
  events: [
    { kind: "text", text: "SUITES: Lint (app) | Unit (www)" },
    { kind: "tool", name: "Bash", label: "Ran npm test", detail: "HIDDEN INPUT: cd app && npm test", output: "HIDDEN OUTPUT: 12 passing", error: false },
    { kind: "answer", label: "Answered", detail: "All suites pass." },
  ],
};
const implementer = {
  agent: "implementer",
  at: "2026-12-08T12:20:00.000Z",
  durationMs: 61000,
  status: "passed",
  prompt: "Build it.",
  events: [{ kind: "text", text: "IMPLEMENTER SAYS: built the greeting." }],
};
const silent = { agent: "test-writer", at: "2026-12-08T12:30:00.000Z", durationMs: 1000, status: "stopped", prompt: "Write tests.", events: [] };

let window;
let document;
let preact;
let html;
let LogDetails;
let root;
let unhandled;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  const navigator = { clipboard: { writeText: writeClipboard }, userAgent: "node" };
  window.navigator = navigator;
  Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true, writable: true });
  window.work = anything();
  globalThis.window = window;
  globalThis.document = document;
  // Preact runs effects on the next frame (or only after 100 ms without one).
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  process.on("unhandledRejection", (e) => unhandled.push(e));

  preact = await import("preact");
  ({ html } = await import("../../ui/shell.js"));
  ({ LogDetails } = await import("../../ui/components/LogDetails.js"));
});

beforeEach(() => {
  copied = [];
  clipboardFails = false;
  unhandled = [];
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

const textOf = (el) => el.textContent.replace(/\s+/g, " ").trim();

// Renders Log details for the given runs, afresh, and opens it.
async function openLog(runs) {
  if (root) preact.render(null, root);
  root = document.getElementById("app");
  root.innerHTML = "";
  preact.render(html`<${LogDetails} load=${async () => ({ result: runs })} openRaw=${() => {}} />`, root);
  await settle();
  const link = [...root.querySelectorAll("a, button, [role=button]")].find((el) => /Log details/.test(el.textContent));
  click(link);
  await settle();
  await settle();
  const sections = [...root.querySelectorAll(".log-run")];
  assert.equal(sections.length, runs.length, "every run is shown");
  return sections;
}

const buttonsOf = (run) => [...run.querySelectorAll("a, button, [role=button]")];
// The run's Copy log link (also while it reads "Copied").
const copyLinkOf = (run) => buttonsOf(run).find((el) => /^(Copy log|Copied)$/.test(textOf(el))) || null;
const showPromptOf = (run) => buttonsOf(run).find((el) => /^(Show|Hide) prompt$/.test(textOf(el)));
const isDisabled = (el) => el.disabled === true || el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";

// Waits until check() holds, up to ms milliseconds.
async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

test("each run has a Copy log link, just left of Show prompt", async () => {
  const [run] = await openLog([tester]);
  const link = copyLinkOf(run);
  assert.ok(link, "the run has a Copy log link");
  assert.equal(textOf(link), "Copy log");
  assert.equal(isDisabled(link), false, "the link works for a run with something logged");
  const buttons = buttonsOf(run);
  assert.equal(buttons.indexOf(link), buttons.indexOf(showPromptOf(run)) - 1, "Copy log comes right before Show prompt");
});

test("Copy log copies the run's text as shown, as plain text, without the hidden prompt or collapsed lines' input and output", async () => {
  const [run] = await openLog([tester]);
  click(copyLinkOf(run));
  await settle();

  assert.equal(copied.length, 1, "the log was copied to the clipboard once");
  const text = copied[0];
  for (const words of ["Tester", "SUITES: Lint (app) | Unit (www)", "Ran npm test", "All suites pass."]) {
    assert.ok(text.includes(words), `the copied text includes "${words}", got: ${JSON.stringify(text)}`);
  }
  assert.ok(!text.includes("SECRET PROMPT"), "the hidden prompt is not copied");
  assert.ok(!text.includes("HIDDEN INPUT"), "a collapsed line's input is not copied");
  assert.ok(!text.includes("HIDDEN OUTPUT"), "a collapsed line's output is not copied");
  assert.doesNotMatch(text, /<[a-z/][^>]*>/i, "the copied text is plain text, not HTML");
  assert.deepEqual(unhandled, []);
});

test("Copy log copies the prompt while it is shown, and leaves it out again once it is hidden", async () => {
  const [run] = await openLog([tester]);
  click(showPromptOf(run));
  await settle();
  click(copyLinkOf(run));
  await settle();
  assert.equal(copied.length, 1, "the log was copied");
  assert.ok(copied[0].includes("SECRET PROMPT: run every suite and report."), `the shown prompt is copied, got: ${JSON.stringify(copied[0])}`);

  click(showPromptOf(run));
  await settle();
  assert.ok(await waitFor(() => textOf(copyLinkOf(run)) === "Copy log", 5000), "the link reads Copy log again");
  click(copyLinkOf(run));
  await settle();
  assert.equal(copied.length, 2, "the log was copied again");
  assert.ok(!copied[1].includes("SECRET PROMPT"), "the prompt hidden again is not copied");
});

test("Copy log copies the input and output of an action line the user opened", async () => {
  const [run] = await openLog([tester]);
  click(run.querySelector(".log-tool-line"));
  await settle();
  click(copyLinkOf(run));
  await settle();

  assert.equal(copied.length, 1, "the log was copied");
  assert.ok(copied[0].includes("HIDDEN INPUT: cd app && npm test"), `the opened line's input is copied, got: ${JSON.stringify(copied[0])}`);
  assert.ok(copied[0].includes("HIDDEN OUTPUT: 12 passing"), "the opened line's output is copied");
});

test("with several runs, each run's Copy log copies that run's log", async () => {
  const [first, second] = await openLog([tester, implementer]);
  assert.ok(copyLinkOf(first) && copyLinkOf(second), "each run has its own Copy log link");
  click(copyLinkOf(second));
  await settle();

  assert.equal(copied.length, 1, "the log was copied");
  assert.ok(copied[0].includes("IMPLEMENTER SAYS: built the greeting."), `the second run's log is copied, got: ${JSON.stringify(copied[0])}`);
});

test("after copying, the link reads Copied for a couple of seconds, then Copy log again", async () => {
  const [run] = await openLog([tester]);
  click(copyLinkOf(run));
  await settle();
  assert.equal(copied.length, 1, "the log was copied");
  assert.equal(textOf(copyLinkOf(run)), "Copied", "the link confirms the copy");

  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(textOf(copyLinkOf(run)), "Copied", "the confirmation stays for a moment");
  assert.ok(await waitFor(() => textOf(copyLinkOf(run)) === "Copy log", 5000), "the link goes back to Copy log");
});

test("a run with nothing logged has a disabled Copy log link", async () => {
  const [run] = await openLog([silent]);
  const link = copyLinkOf(run);
  assert.ok(link, "the run has a Copy log link");
  assert.equal(isDisabled(link), true, "the Copy log link is disabled");
  click(link);
  await settle();
  assert.equal(copied.length, 0, "nothing is copied");
});

test("when copying fails, the Copy log link is disabled for a couple of seconds, then works again", async () => {
  clipboardFails = true;
  const [run] = await openLog([tester]);
  click(copyLinkOf(run));
  await settle();

  assert.equal(copied.length, 0, "nothing was copied");
  assert.ok(copyLinkOf(run), "the link is still shown");
  assert.equal(textOf(copyLinkOf(run)), "Copy log", "the link does not claim the log was copied");
  assert.equal(isDisabled(copyLinkOf(run)), true, "the link is disabled after the failed copy");
  assert.deepEqual(unhandled, [], "no error escapes");

  clipboardFails = false;
  assert.ok(await waitFor(() => !isDisabled(copyLinkOf(run)), 5000), "the link works again after a couple of seconds");
  click(copyLinkOf(run));
  await settle();
  assert.equal(copied.length, 1, "copying works again");
});
