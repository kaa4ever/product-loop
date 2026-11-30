// Project setup wizard: state and actions for components/SetupModal.js, a dialog over the app.
// It opens by itself when the project has no saved configuration yet, and again from the
// "Project setup" button in the task list. Each page is one entry in `pages`.
import { createStore, say } from "../../ui/shell.js";

const api = window.work.setup;

export const pages = [{ key: "tests", title: "Test configuration" }];

let nextId = 1;
const row = (s = {}) => ({ id: nextId++, name: s.name || "", command: s.command || "" });

export const store = createStore({
  open: false, // the dialog is shown
  configured: false, // the wizard has been saved at least once
  page: 0, // index in pages
  suites: [], // [{ id, name, command }], what the user is editing
  scanning: false,
  scanError: "",
  saving: false,
  saveError: "",
  view: "suites", // "suites" (the Test configuration page) or "create" (Create test suite)
  ...freshCreate(),
});

// State of the "Create test suite" page.
function freshCreate() {
  return {
    createStep: "intro", // intro, suggesting, proposals, creating, done, failed
    createSummary: "", // the agent's summary of its suggestions, then its report
    proposals: [], // [{ id, name, framework, command, covers, selected }]
    created: [], // [{ name, command, passed }]
    createLog: [], // [{ id, kind: "text" | "tool", text }], what the agent is doing
    createError: "",
  };
}

// --- Test suites ---------------------------------------------------------------
let scanToken = 0; // ignores a scan answer when the wizard was closed or rescanned meanwhile

// Scans the project for its test suites, and replaces the list with what was found.
export async function scanTests() {
  const token = ++scanToken;
  store.set({ scanning: true, scanError: "" });
  const data = await api.scanTests().catch((e) => ({ error: e.message }));
  if (token !== scanToken) return;
  if (data.error) return store.set({ scanning: false, scanError: data.error });
  store.set({ scanning: false, suites: (data.result || []).map(row) });
}

export function addSuite() {
  store.set(({ suites }) => ({ suites: [...suites, row()] }));
}

export function removeSuite(id) {
  store.set(({ suites }) => ({ suites: suites.filter((s) => s.id !== id) }));
}

export function updateSuite(id, field, value) {
  store.set(({ suites }) => ({ suites: suites.map((s) => (s.id === id ? { ...s, [field]: value } : s)) }));
}

// Why the suites cannot be saved yet, or "". The test run tells suites apart by name.
export function suitesProblem(suites) {
  if (!suites.length) return "Product Loop needs at least one test suite.";
  if (suites.some((s) => !s.name.trim() || !s.command.trim())) return "Every suite needs a name and a command.";
  const names = suites.map((s) => s.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return "Two suites have the same name.";
  return "";
}

// --- Create test suite ---------------------------------------------------------
// For a project without tests: the "test-builder" agent suggests suites, and creates the
// ones the user accepts directly in the project code.
const maxLog = 200;
let logId = 1;
let builderToken = 0; // ignores an answer when the user left the page meanwhile

api.onBuilderProgress((p) => {
  const { createStep } = store.get();
  if (createStep !== "suggesting" && createStep !== "creating") return;
  const text = p.kind === "text" ? p.text.trim() : p.kind === "tool" ? `${p.name} ${p.detail}`.trim() : "";
  if (!text) return;
  store.set(({ createLog }) => ({ createLog: [...createLog, { id: logId++, kind: p.kind, text }].slice(-maxLog) }));
});

export function openCreate() {
  builderToken++;
  store.set({ view: "create", ...freshCreate() });
}

// Back to the Test configuration page. Stops the agent if it is working.
export function closeCreate() {
  stopBuilder();
  store.set({ view: "suites", ...freshCreate() });
}

function stopBuilder() {
  builderToken++;
  const { createStep } = store.get();
  if (createStep === "suggesting" || createStep === "creating") api.stopBuilder();
}

export async function suggestSuites() {
  const token = ++builderToken;
  store.set({ ...freshCreate(), createStep: "suggesting" });
  const data = await api.suggestSuites().catch((e) => ({ error: e.message }));
  if (token !== builderToken) return;
  if (data.stopped) return store.set({ createStep: "intro" });
  if (data.error) return store.set({ createStep: "failed", createError: data.error });
  const proposals = data.result.suites.map((s) => ({ ...s, id: nextId++, selected: true }));
  if (!proposals.length) return store.set({ createStep: "failed", createError: data.result.summary || "The agent did not suggest any test suites." });
  store.set({ createStep: "proposals", createSummary: data.result.summary, proposals });
}

export function toggleProposal(id) {
  store.set(({ proposals }) => ({ proposals: proposals.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)) }));
}

export async function createSuites() {
  const accepted = store.get().proposals.filter((p) => p.selected);
  if (!accepted.length) return;
  const token = ++builderToken;
  store.set({ createStep: "creating", createLog: [], createError: "" });
  const data = await api.createSuites(accepted.map(({ name, framework, command, covers }) => ({ name, framework, command, covers }))).catch((e) => ({ error: e.message }));
  if (token !== builderToken) return;
  if (data.stopped) return store.set({ createStep: "failed", createError: "Stopped. The agent may already have changed files in the project: check them before you try again." });
  if (data.error) return store.set({ createStep: "failed", createError: data.error });
  const created = data.result.suites.filter((s) => s.name.trim() && s.command.trim());
  // The main process has already saved the new suites. They join the list on the Test
  // configuration page, after any suite already there.
  store.set(({ suites }) => {
    const names = new Set(suites.map((s) => s.name.trim().toLowerCase()));
    return {
      createStep: "done",
      createSummary: data.result.summary,
      created,
      configured: isConfigured(data.config),
      suites: [...suites, ...created.filter((s) => !names.has(s.name.trim().toLowerCase())).map(row)],
    };
  });
  savedListeners.forEach((fn) => fn(data.config));
  say("note", `Created and saved ${created.length} test suite${created.length === 1 ? "" : "s"}.`);
}

// Leaves "Create test suite" for the Test configuration page, where the new suites are listed.
export function finishCreate() {
  store.set({ view: "suites", ...freshCreate() });
}

// --- The wizard -------------------------------------------------------------------
// A project counts as set up once a configuration with at least one test suite is saved:
// Product Loop does not work without tests.
const isConfigured = (config) => !!config?.testSuites?.length;

// Functions called after each save, e.g. to refresh what the open view shows.
const savedListeners = new Set();
export function onSaved(fn) {
  savedListeners.add(fn);
}

// Opens the wizard. The first time, the project is scanned for its test suites;
// after that the saved suites are shown and the user can scan again.
export async function start() {
  if (store.get().open) return;
  const data = await api.config();
  const config = data.result;
  scanToken++;
  store.set({
    open: true,
    configured: isConfigured(config),
    page: 0,
    suites: (config?.testSuites || []).map(row),
    scanning: false,
    scanError: "",
    saving: false,
    saveError: "",
    view: "suites",
    ...freshCreate(),
  });
  if (!isConfigured(config)) scanTests();
}

export function back() {
  store.set(({ page }) => ({ page: Math.max(0, page - 1) }));
}

export function next() {
  store.set(({ page }) => ({ page: Math.min(pages.length - 1, page + 1) }));
}

// Closes the wizard without saving. Only offered once the project has a configuration.
export function cancel() {
  scanToken++;
  stopBuilder();
  store.set({ open: false, scanning: false, view: "suites", ...freshCreate() });
}

export async function save() {
  const { suites, scanning, view } = store.get();
  if (scanning || view !== "suites" || suitesProblem(suites)) return;
  store.set({ saving: true, saveError: "" });
  const data = await api.save({ testSuites: suites.map(({ name, command }) => ({ name, command })) });
  if (data.error) return store.set({ saving: false, saveError: data.error });
  store.set({ open: false, saving: false, configured: true });
  savedListeners.forEach((fn) => fn(data.result));
  say("note", `Project setup saved: ${data.result.testSuites.length} test suite${data.result.testSuites.length === 1 ? "" : "s"}.`);
}

// Opens the wizard right away when the project has never been set up.
api.config().then((data) => {
  if (isConfigured(data.result)) store.set({ configured: true });
  else start();
});
