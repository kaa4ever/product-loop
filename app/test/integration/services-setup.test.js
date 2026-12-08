// Integration tests for the "Services" page of the project setup wizard (modules/setup): what the test suites need
// to be running, each with a check and a start command, suggested by the tester agent and saved in the config.
// The real window (ui/components/App.js) is rendered into a domino DOM, with a fake window.work in place of the
// main process, which records every setup call.
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");

const suites = [{ name: "Unit", command: "npm test" }];
const found = [{ name: "API (Docker)", check: "docker inspect api", start: "docker compose up -d --wait" }];
let savedServices; // the services in the saved configuration
let scanAnswer; // what scanServices answers

let calls; // every call to window.work.setup: { name, args }

const knownSetup = {
  config: async () => ({ result: { testSuites: suites, services: savedServices } }),
  scanTests: async () => ({ result: suites }),
  scanServices: async () => scanAnswer,
  sentryTokenSaved: async () => ({ result: false }),
  save: async (config) => ({ result: { ...config } }),
  onBuilderProgress: () => {},
};

const setupApi = new Proxy(knownSetup, {
  get(target, name) {
    if (typeof name !== "string" || name === "then") return undefined;
    if (name.startsWith("on")) return target[name] || (() => {});
    return (...args) => {
      calls.push({ name, args });
      if (target[name]) return target[name](...args);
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
  savedServices = [];
  scanAnswer = { result: found };
  await setup.start();
  await settle();
});

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const $ = (selector) => document.querySelector(selector);
const modal = () => $(".setup-modal");
const button = (label) => [...(modal()?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === label);
const rows = () => [...modal().querySelectorAll(".service-row:not(.suite-row-head)")];
const valuesOf = (row) => [...row.querySelectorAll("input")].map((i) => i.value);
const bodyText = () => modal().querySelector(".wizard-body").textContent.replace(/\s+/g, " ");
const callsOf = (name) => calls.filter((c) => c.name === name);

function click(el) {
  assert.ok(el, "the element to click is in the window");
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

function type(input, text) {
  input.value = text;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function openServicesPage() {
  click(button("Next"));
  await settle();
  assert.ok(modal().querySelector(".wizard-body h2")?.textContent.includes("Services"), "the Services page is open");
}

test("the second page is Services; without saved services the agent looks for them from the suites, once", async () => {
  await openServicesPage();
  assert.deepEqual(callsOf("scanServices").map((c) => c.args[0]), [suites], "the suites on the first page are sent");
  assert.deepEqual(rows().map(valuesOf), [["API (Docker)", "docker inspect api", "docker compose up -d --wait"]]);

  click(button("Back"));
  await settle();
  await openServicesPage();
  assert.equal(callsOf("scanServices").length, 1, "going back and forth does not scan again");
});

test("saved services are shown as they are, without a scan", async () => {
  savedServices = [{ name: "DB", check: "pg_isready", start: "" }];
  setup.cancel();
  await settle();
  await setup.start();
  await settle();
  await openServicesPage();
  assert.equal(callsOf("scanServices").length, 0);
  assert.deepEqual(rows().map(valuesOf), [["DB", "pg_isready", ""]]);
});

test("no services found is fine, and a service can be added, edited and removed", async () => {
  scanAnswer = { result: [] };
  await openServicesPage();
  assert.ok(bodyText().includes("No services"));
  click(button("Add service"));
  await settle();
  const [name, check, start] = rows()[0].querySelectorAll("input");
  type(name, "Redis");
  await settle();
  assert.equal(setup.store.get().services[0].name, "Redis");
  assert.ok(modal().querySelector(".wizard-hint").textContent.includes("needs a name and a check command"), "a check is required");
  type(check, "redis-cli ping");
  type(start, "brew services start redis");
  await settle();
  assert.equal(modal().querySelector(".wizard-hint").textContent.trim(), "");
  click(rows()[0].querySelector(".icon-btn"));
  await settle();
  assert.equal(rows().length, 0);
});

test("Save sends the services with the suites", async () => {
  await openServicesPage();
  click(button("Next"));
  await settle();
  click(button("Save"));
  await settle();
  const [config] = callsOf("save").at(-1).args;
  assert.deepEqual(config.services, found);
  assert.deepEqual(config.testSuites, suites);
});

test("a failed scan says why, and Look for services tries again", async () => {
  scanAnswer = { error: "The agent stopped." };
  await openServicesPage();
  assert.ok(bodyText().includes("Could not look for services: The agent stopped."));
  scanAnswer = { result: found };
  click(button("Look for services"));
  await settle();
  assert.equal(rows().length, 1);
});
