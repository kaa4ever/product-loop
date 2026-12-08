// Running tests: state and actions for a ready task's view (components/TestsView.js).
// The loop's play button (modules/loop/) starts the "Run test suite" step: a separate test agent that runs the suites configured
// in Project setup; its progress is shown in the Agent Chat and on each suite in the step.
import { onSaved } from "../setup/renderer.js";
import {
  createStore, shell, askers, say, runChat, clearMessages, show, refreshTasks, prettyName, isCompleted, park, unpark, clearStatus,
  savingRun, savedRuns, openedStates,
} from "../../ui/shell.js";

const api = window.work.testing;

export const store = createStore({
  title: "",
  followUpOf: null, // the completed task ("completed/name") the task follows up, if any
  spec: "",
  specOpen: false,
  testsOpen: false, // whether the suites are shown under the "Run test suite" step
  testState: "idle", // idle, running, passed or failed
  ran: false, // whether the tests were run (or stopped) since the task was opened: shows the "Running tests" item
  suites: [], // [{ key, name, state }], state: pending, running, passed or failed
  suiteNote: null, // a muted line shown instead of the suites, e.g. while they are being found
  history: [], // earlier runs, oldest first, kept viewable: [{ testState, suites }]
}, { run: true });

// One run's items, as shown in the step and saved in the task folder.
const runOf = ({ testState, suites }) => ({ testState, suites });

// The running task's state (see createStore in ui/shell.js): the run and its progress write here,
// and the step's runs are saved in the task folder after each change.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.ran ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/TestStep.js).
export const readLog = () => api.log?.(shell.get().active);
export const openLog = (agent) => api.openLog?.(shell.get().active, agent);

// What else happens when a task is opened on screen, after the run stores hold its state (fn gets "status/name"),
// e.g. reading its commits. Not called for a task readied in the background.
const openedListeners = new Set();
export const onTaskOpened = (fn) => openedListeners.add(fn);

// Each run store's state for a task as it opens (see loadTask): stateOf(task) resolves with the patch on top of
// the store's first state. A store without one opens at its first state.
const loaders = new Map(); // store -> stateOf
export const onTaskLoad = (runStore, stateOf) => loaders.set(runStore, stateOf);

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
  run.set(({ suites }) => {
    const found = suites.some((s) => s.key === key);
    return {
      suiteNote: null,
      suites: found ? suites.map((s) => (s.key === key ? { ...s, state: state || s.state } : s)) : [...suites, { key, name: name.trim(), state: state || "pending" }],
    };
  });
}

// Sets the state of every suite that is in `from` (all of them when `from` is omitted).
function setAllSuites(state, from) {
  run.set(({ suites }) => ({ suites: suites.map((s) => (!from || s.state === from ? { ...s, state } : s)) }));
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
  if (run.get().testState !== "running") return;
  if (p.kind === "suites") return p.names.forEach((name) => setSuite(name));
  if (p.kind === "suite") return setSuite(p.name, p.state);
  if (p.kind === "failure") return runChat.say("error", `Failed: ${p.suite} › ${p.test}${p.error ? "\n" + p.error : ""}`);
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "tool") return runChat.addMessage("tool", { name: p.name, detail: p.detail });
  if (p.kind === "output" && p.text.trim()) runChat.addMessage("output", { text: p.text, isError: p.isError });
});

// Runs the configured suites for the running task (the loop checks that it can run).
// Resolves with the step's state afterwards: passed, failed, or idle when it was stopped.
export async function runTests() {
  await runSuites();
  return run.get().testState;
}

async function runSuites() {
  if (run.get().testState === "running") return;
  // Every suite is waiting again. The suites open while the tests run. An earlier run is kept above this one.
  run.set((s) => ({ history: s.ran ? [...s.history, runOf(s)] : s.history, testState: "running", ran: true, suiteNote: null, testsOpen: true }));
  setAllSuites("pending");
  runChat.clear();
  runChat.say("note", "Test agent started. It runs the configured test suites. Click the pause button next to the task title to stop it.");
  try {
    const data = await api.run(shell.get().running);
    // A suite that was running when the agent stopped did not finish.
    setAllSuites("pending", "running");
    if (data.stopped) {
      runChat.say("note", "Test agent stopped.");
      return run.set({ testState: "idle" });
    }
    if (data.error) {
      runChat.say("error", "Error: " + data.error);
      return run.set({ testState: "failed" });
    }
    // The final answer has the last word on each suite.
    for (const s of data.result.suites || []) setSuite(s.name, s.passed ? "passed" : "failed");
    runChat.say("assistant", data.result.summary);
    // Passed tests close the suites again; failed ones stay open to show what failed.
    const passed = data.result.passed;
    run.set({ testState: passed ? "passed" : "failed", ...(passed && { testsOpen: false }) });
  } catch (e) {
    setAllSuites("pending", "running");
    runChat.say("error", "Error: " + e.message);
    run.set({ testState: "failed" });
  }
}

// Stops the test agent, if it is running.
export function stopTests() {
  if (run.get().testState === "running") api.stop();
}

// --- Opening a ready or completed task -----------------------------------------
// Called when a ready or completed task ("ready/name", "completed/name") is clicked in the task list.
// A completed task opens read-only, with all its steps shown as passed.
// With { reload: true } the open task is read again from its folder (e.g. after it was reverted).
export async function open(value, { reload = false } = {}) {
  const { busy, view, active } = shell.get();
  if (busy || (view === "tests" && value === active && !reload)) return;
  // The running task (or one whose loop ended while the user was elsewhere) opens as it is.
  if (!reload && showParked(value)) return;
  const loaded = await loadTask(value);
  if (loaded.error) return say("error", "Error: " + loaded.error);
  // The Ready queue may have readied the task in the background and started it meanwhile.
  if (!reload && showParked(value)) return;
  park(); // the running task, if it is open, keeps running in the background
  clearStatus(value);
  for (const [runStore, state] of loaded.states) runStore.set(state);
  shell.set({ active: value });
  clearMessages();
  openedListeners.forEach((fn) => fn(value));
  show("tests");
  refreshTasks();
  if (!isCompleted(value)) loadSuites(value);
}

// Shows the parked task, as it is now. False if `task` is not the parked task.
function showParked(task) {
  if (!unpark(task)) return false;
  show("tests");
  refreshTasks();
  return true;
}

// Reads a task ("status/name") as it opens: every run store's state, with the runs saved in the task folder.
// Opening the task shows these states; the Ready queue (modules/loop/queue.js) parks them to run the task in
// the background. Resolves with { states: Map(store -> state) }, or { error } when the task could not be read.
export async function loadTask(task) {
  const data = await api.openTask(task);
  if (data.error) return { error: data.error };
  const patches = await Promise.all([...loaders].map(async ([runStore, stateOf]) => [runStore, await stateOf(task)]));
  const opened = { title: prettyName(task.split("/")[1]), followUpOf: data.followUpOf || null, spec: data.result, testState: isCompleted(task) ? "passed" : "idle", ...(await savedState(task)) };
  return { states: openedStates(new Map([...patches, [store, opened]])) };
}

// The step's state from the runs saved for the task: { history, testState? }. A run that was still running
// (the app was closed or crashed) is shown as failed, and so is the step.
async function savedState(task) {
  const runs = await savedRuns(api, task);
  const last = runs.at(-1);
  const crashed = last?.testState === "running";
  if (crashed) runs[runs.length - 1] = { ...last, testState: "failed", suites: (last.suites || []).map((s) => (s.state === "running" ? { ...s, state: "pending" } : s)) };
  return { history: runs, ...(crashed && !isCompleted(task) && { testState: "failed" }) };
}

// A saved project setup changes the suites: list them again, unless tests are running.
onSaved(() => {
  const { view, active } = shell.get();
  if (view === "tests" && store.get().testState !== "running") {
    store.set((s) => ({ history: s.ran ? [...s.history, runOf(s)] : s.history, testState: "idle", ran: false }));
    loadSuites(active);
  }
});

// A question in the chat is about this task and its last test run.
askers.tests = (question) => api.ask(question);
