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
});

// --- Test suites ---------------------------------------------------------------
let scanToken = 0; // ignores a scan answer when the wizard was closed or rescanned meanwhile

// Scans the project for its test suites, and replaces the list with what was found.
export async function scanTests() {
  const token = ++scanToken;
  store.set({ scanning: true, scanError: "" });
  const data = await api.scanTests().catch((e) => ({ error: e.message }));
  if (token !== scanToken) return;
  if (data.error) return store.set({ scanning: false, scanError: data.error });
  store.set({ scanning: false, suites: data.result.map(row) });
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
  if (suites.some((s) => !s.name.trim() || !s.command.trim())) return "Every suite needs a name and a command.";
  const names = suites.map((s) => s.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return "Two suites have the same name.";
  return "";
}

// --- The wizard ----------------------------------------------------------------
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
    configured: !!config,
    page: 0,
    suites: (config?.testSuites || []).map(row),
    scanning: false,
    scanError: "",
    saving: false,
    saveError: "",
  });
  if (!config) scanTests();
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
  store.set({ open: false, scanning: false });
}

export async function save() {
  const { suites, scanning } = store.get();
  if (scanning || suitesProblem(suites)) return;
  store.set({ saving: true, saveError: "" });
  const data = await api.save({ testSuites: suites.map(({ name, command }) => ({ name, command })) });
  if (data.error) return store.set({ saving: false, saveError: data.error });
  store.set({ open: false, saving: false, configured: true });
  savedListeners.forEach((fn) => fn(data.result));
  say("note", `Project setup saved: ${data.result.testSuites.length} test suite${data.result.testSuites.length === 1 ? "" : "s"}.`);
}

// Opens the wizard right away when the project has never been set up.
api.config().then((data) => {
  if (data.result) store.set({ configured: true });
  else start();
});
