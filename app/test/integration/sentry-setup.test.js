// Integration tests for the "Sentry" page of the project setup wizard (modules/setup): an optional sentry.io
// token, with "Test connection". The real window (ui/components/App.js) is rendered into a domino DOM, with a
// fake window.work in place of the main process.
// The window may add its own setup methods for the token (e.g. to test or save it); the fake records every
// call and answers any of them given a token: "bad-token" with { error }, "good-token" with
// { result: { organization: "acme" } }.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const suites = [{ name: "Unit", command: "npm test" }];
const badTokenError = "The token is not valid.";

let calls; // every call to window.work.setup: { name, args }

const knownSetup = {
  config: async () => ({ result: { testSuites: suites } }),
  scanTests: async () => ({ result: suites }),
  save: async (config) => ({ result: { ...config, testSuites: suites } }),
  onBuilderProgress: () => {},
};

const setupApi = new Proxy(knownSetup, {
  get(target, name) {
    if (typeof name !== "string" || name === "then") return undefined;
    if (name.startsWith("on")) return target[name] || (() => {});
    return (...args) => {
      calls.push({ name, args });
      if (target[name]) return target[name](...args);
      const text = JSON.stringify(args);
      if (text.includes("bad-token")) return Promise.resolve({ error: badTokenError });
      if (text.includes("good-token")) return Promise.resolve({ result: { organization: "acme" } });
      return Promise.resolve({});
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
let setup;

before(async () => {
  calls = [];
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = anything({
    project: async () => ({ name: "demo" }),
    listTasks: async () => ({ drafts: [], ready: [], completed: [] }),
    writing: anything(),
    testing: anything({ suites: async () => ({ result: suites }) }),
    testWriting: anything(),
    implementation: anything(),
    review: anything(),
    uat: anything(),
    git: anything(),
    setup: setupApi,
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
  const { App } = await import("../../ui/components/App.js");
  setup = await import("../../modules/setup/renderer.js");
  const { html } = await import("../../ui/shell.js");
  preact.render(html`<${App} />`, document.getElementById("app"));
  await settle();
});

// Opens the wizard afresh, on its first page, before each test.
beforeEach(async () => {
  if (setup.store.get().open) setup.cancel();
  await settle();
  calls = [];
  await setup.start();
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const modal = () => $(".setup-modal");
const button = (label) => [...(modal()?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === label);
const tokenField = () => modal()?.querySelector('.wizard-body input[type="password"]');
const bodyText = () => modal().querySelector(".wizard-body").textContent.replace(/\s+/g, " ");
const callsOf = (name) => calls.filter((c) => c.name === name);

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

function typeToken(text) {
  const field = tokenField();
  assert.ok(field, "the token field is shown");
  field.value = text;
  field.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function openSentryPage() {
  click(button("Next")); // Services
  await settle();
  click(button("Next"));
  await settle();
  assert.ok(modal().querySelector(".wizard-body h2")?.textContent.includes("Sentry"), "the Sentry page is open");
}

test("the wizard's last page is Sentry, with a hidden token field, Test connection and help text naming the read-only access", async () => {
  const pageTitles = [...modal().querySelectorAll(".wizard-pages li")].map((li) => li.textContent.replace(/^\s*\d+/, "").trim());
  assert.deepEqual(pageTitles, ["Test configuration", "Services", "Sentry"]);

  await openSentryPage();

  assert.ok(tokenField(), "the token is typed in a password field");
  assert.ok(button("Test connection"), "Test connection is shown");
  const text = bodyText();
  assert.ok(text.includes("Optional. Add a sentry token to make Product Loop able to debug sentry issues."), "the help text is shown");
  for (const scope of ["org:read", "project:read", "event:read"]) assert.ok(text.includes(scope), `the help text names ${scope}`);
  assert.ok(button("Save"), "Save is on the last page");
});

test("the wizard saves with the Sentry field left empty", async () => {
  await openSentryPage();
  assert.equal(tokenField().value, "");

  click(button("Save"));
  await settle();

  assert.equal(callsOf("save").length, 1, "the project is saved");
  assert.equal(setup.store.get().open, false, "the wizard is closed");
  assert.equal(setup.store.get().configured, true, "the project is set up");
});

test("Test connection with an invalid token shows an error and the wizard cannot be saved until the token is removed", async () => {
  await openSentryPage();
  typeToken("bad-token");
  await settle();

  click(button("Test connection"));
  await settle();

  assert.ok(calls.some((c) => JSON.stringify(c.args).includes("bad-token")), "the token was tested by the main process");
  assert.ok(bodyText().includes(badTokenError), "the error is shown");
  const save = button("Save");
  click(save);
  await settle();
  assert.equal(callsOf("save").length, 0, "the wizard is not saved with an invalid token");
  assert.equal(setup.store.get().open, true, "the wizard stays open");
  assert.ok(save.disabled, "Save is disabled");

  typeToken("");
  await settle();
  assert.ok(!button("Save").disabled, "Save is enabled once the token is removed");
  const before = calls.length;
  click(button("Save"));
  await settle();

  assert.equal(callsOf("save").length, 1, "the project is saved");
  assert.equal(setup.store.get().open, false, "the wizard is closed");
  assert.ok(!calls.slice(before).some((c) => JSON.stringify(c.args).includes("bad-token")), "the invalid token is not saved");
});

test("Test connection with a valid token shows the organization, and Save hands the token to the main process", async () => {
  await openSentryPage();
  typeToken("good-token");
  await settle();

  click(button("Test connection"));
  await settle();

  assert.ok(bodyText().includes("Connected to acme"), "the organization's name is shown");

  const before = calls.length;
  click(button("Save"));
  await settle();

  assert.equal(callsOf("save").length, 1, "the project is saved");
  assert.ok(calls.slice(before).some((c) => JSON.stringify(c.args).includes("good-token")), "the token is saved");
  assert.equal(setup.store.get().open, false, "the wizard is closed");
});

test("Next is not offered while \"Create test suite\" is open, and the wizard stays on Test configuration", async () => {
  setup.openCreate();
  await settle();
  assert.equal(button("Next"), undefined, "no Next while creating");
  setup.next();
  await settle();
  assert.equal(setup.store.get().page, 0, "next() does nothing while creating");
  setup.finishCreate();
  await settle();
  assert.equal(setup.store.get().page, 0, "back on Test configuration after creating");
  assert.ok(button("Next"), "Next is back on Test configuration");
});
