// Running tests: state and actions for a ready task's view (components/TestsView.js).
// Clicking the play icon on the "Run test" step starts a separate test agent that runs the suites configured
// in Project setup; its progress is shown in the Agent Chat and on each suite in the step.
import { onSaved } from "../setup/renderer.js";
import { createStore, shell, askers, say, addMessage, clearMessages, setBusy, show, refreshTasks, prettyName, isCompleted, readOnly } from "../../ui/shell.js";

const api = window.work.testing;

export const store = createStore({
  title: "",
  spec: "",
  specOpen: false,
  testsOpen: false, // whether the suites are shown under the "Run test" step
  testState: "idle", // idle, running, passed or failed
  ran: false, // whether the tests were run (or stopped) since the task was opened: shows the "Running tests" item
  suites: [], // [{ key, name, state }], state: pending, running, passed or failed
  suiteNote: null, // a muted line shown instead of the suites, e.g. while they are being found
});

// The next steps of the loop reset themselves when a task is opened (fn gets "status/name").
const openedListeners = new Set();
export const onTaskOpened = (fn) => openedListeners.add(fn);

// Enter or Space on a focused card acts like a click.
export const onKey = (fn) => (e) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  fn();
};

// --- Test suites ---------------------------------------------------------------
// Sets a suite's state, adding it at the end of the list if it is not there yet.
// Without a state, an existing suite keeps its state and a new one is pending.
// Suites are matched by name, ignoring case and surrounding spaces.
function setSuite(name, state) {
  const key = name.trim().toLowerCase();
  store.set(({ suites }) => {
    const found = suites.some((s) => s.key === key);
    return {
      suiteNote: null,
      suites: found ? suites.map((s) => (s.key === key ? { ...s, state: state || s.state } : s)) : [...suites, { key, name: name.trim(), state: state || "pending" }],
    };
  });
}

// Sets the state of every suite that is in `from` (all of them when `from` is omitted).
function setAllSuites(state, from) {
  store.set(({ suites }) => ({ suites: suites.map((s) => (!from || s.state === from ? { ...s, state } : s)) }));
}

// Lists the project's configured suites, all waiting to run.
async function loadSuites(task) {
  store.set({ suites: [], suiteNote: null });
  const data = await api.suites();
  // Ignore the answer if another task is open or a run has started meanwhile.
  if (shell.get().active !== task || store.get().testState !== "idle") return;
  if (data.error) return store.set({ suiteNote: "Could not read the test suites: " + data.error });
  if (!data.result.length) return store.set({ suiteNote: "No test suites are configured. Add them in Project setup." });
  store.set({ suiteNote: null, suites: data.result.map((s) => ({ key: s.name.trim().toLowerCase(), name: s.name.trim(), state: "pending" })) });
}

// Shows the test agent's progress in the step and in the Agent Chat.
api.onProgress((p) => {
  if (store.get().testState !== "running") return;
  if (p.kind === "suites") return p.names.forEach((name) => setSuite(name));
  if (p.kind === "suite") return setSuite(p.name, p.state);
  if (p.kind === "text") return say("assistant", p.text);
  if (p.kind === "tool") return addMessage("tool", { name: p.name, detail: p.detail });
  if (p.kind === "output" && p.text.trim()) addMessage("output", { text: p.text, isError: p.isError });
});

// Runs the configured suites. Resolves with the step's state afterwards: passed, failed,
// or idle when it was stopped (or did not start because something else is running).
export async function runTests() {
  await run();
  return store.get().testState;
}

async function run() {
  if (shell.get().busy || readOnly()) return;
  setBusy(true);
  // Every suite is waiting again. The suites open while the tests run.
  store.set({ testState: "running", ran: true, suiteNote: null, testsOpen: true });
  setAllSuites("pending");
  clearMessages();
  say("note", "Test agent started. It runs the configured test suites. Click the stop icon to stop it.");
  try {
    const data = await api.run();
    // A suite that was running when the agent stopped did not finish.
    setAllSuites("pending", "running");
    if (data.stopped) {
      say("note", "Test agent stopped.");
      return store.set({ testState: "idle" });
    }
    if (data.error) {
      say("error", "Error: " + data.error);
      return store.set({ testState: "failed" });
    }
    // The final answer has the last word on each suite.
    for (const s of data.result.suites || []) setSuite(s.name, s.passed ? "passed" : "failed");
    say("assistant", data.result.summary);
    // Passed tests close the suites again; failed ones stay open to show what failed.
    const passed = data.result.passed;
    store.set({ testState: passed ? "passed" : "failed", ...(passed && { testsOpen: false }) });
  } catch (e) {
    setAllSuites("pending", "running");
    say("error", "Error: " + e.message);
    store.set({ testState: "failed" });
  } finally {
    setBusy(false);
  }
}

// Stops the test agent, if it is running.
export function stopTests() {
  if (store.get().testState === "running") api.stop();
}

export function toggleTests() {
  if (store.get().testState === "running") stopTests();
  else runTests();
}

// --- Opening a ready or completed task -----------------------------------------
// Called when a ready or completed task ("ready/name", "completed/name") is clicked in the task list.
// A completed task opens read-only, with all its steps shown as passed.
export async function open(value) {
  const { busy, view, active } = shell.get();
  if (busy || (view === "tests" && value === active)) return;
  const data = await api.openTask(value);
  if (data.error) return say("error", "Error: " + data.error);
  const completed = isCompleted(value);
  store.set({ title: prettyName(value.split("/")[1]), spec: data.result, specOpen: false, testsOpen: false, testState: completed ? "passed" : "idle", ran: false, suites: [], suiteNote: null });
  shell.set({ active: value });
  clearMessages();
  openedListeners.forEach((fn) => fn(value));
  show("tests");
  refreshTasks();
  if (!completed) loadSuites(value);
}

// Runs all ready tasks. Not wired up yet.
export function runReady() {}

// A saved project setup changes the suites: list them again, unless tests are running.
onSaved(() => {
  const { view, active } = shell.get();
  if (view === "tests" && store.get().testState !== "running") {
    store.set({ testState: "idle", ran: false });
    loadSuites(active);
  }
});

// A question in the chat is about this task and its last test run.
askers.tests = (question) => api.ask(question);
