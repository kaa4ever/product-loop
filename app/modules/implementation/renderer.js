// Implementation: state and actions for the "Implement" step (components/ImplementStep.js).
// It runs as part of the loop (modules/loop/) after the "Write failing tests" step is done.
// An implementer agent writes the source code, then a tester agent runs all suites; while tests fail,
// the implementer fixes them and the tests run again, up to 10 rounds. Implement commits as it goes.
// When a reviewer sends the task back, the loop reopens this step (reopen): the run before stays listed above,
// and the new run builds the reviewer's findings, shown as "Sent back by Code Review" (or UA Testing).
// The step lists one line per round ("Writing source code", "Running tests", "Fixing failing tests").
// The Agent Chat shows only high-level progress: the implementer's short messages and the app's notes.
import { onTaskOpened, onReadiedInBackground } from "../testing/renderer.js";
import { store as testWriting } from "../test-writing/renderer.js";
import { createStore, shell, runChat, isCompleted, savingRun, savedRuns } from "../../ui/shell.js";

const api = window.work.implementation;
export const maxFixRounds = 10;

const fresh = () => ({
  state: "idle", // idle, working, done or failed
  open: false, // whether the items are shown under the step
  items: [], // [{ key, phase, state }], phase: writing, testing or fixing; state: pending, running, passed or failed
  ran: false, // whether the step ran (or was stopped) since the task was opened: shows its items and result
  history: [], // earlier runs, oldest first, kept viewable: [{ state, items, sentBackBy }]
  sentBackBy: null, // "review" or "uat" while this run builds a reviewer's findings
});

export const store = createStore(fresh(), { run: true });

// One run's items, as shown in the step and saved in the task folder.
const runOf = ({ state, items, sentBackBy }) => ({ state, items, sentBackBy });

// The running task's state (see createStore in ui/shell.js): the run and its progress write here,
// and the step's runs are saved in the task folder after each change.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.ran ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/ImplementStep.js).
export const readLog = () => api.log?.(shell.get().active);
export const openLog = (agent) => api.openLog?.(shell.get().active, agent);

// The step can start only after the failing tests are written.
// `at` reads a store: the open task's state by default, or the running task's with (s) => s.run.get().
export const canStart = (at = (s) => s.get()) => at(testWriting).state === "done";

// Marks the running item as passed (or `state`).
const finishItem = (state = "passed") =>
  run.set(({ items }) => ({ items: items.map((i) => (i.state === "running" ? { ...i, state } : i)) }));

export const reviewerNames = { review: "Code Review", uat: "UA Testing" };

api.onProgress((p) => {
  if (run.get().state !== "working") return;
  if (p.kind === "rework") {
    run.set({ sentBackBy: p.from });
    return runChat.say("note", `${reviewerNames[p.from] || "A reviewer"} sent the task back: the implementer builds its findings.`);
  }
  if (p.kind === "commit") return runChat.say("note", `Committed: ${p.message}`);
  if (p.kind === "phase") {
    finishItem();
    run.set(({ items }) => ({ items: [...items, { key: items.length, phase: p.phase, state: "running" }] }));
    if (p.phase === "testing") return runChat.say("note", "A test agent runs all test suites.");
    if (p.phase === "fixing") return runChat.say("note", `Round ${p.round} of ${maxFixRounds}: the implementer fixes the failing tests.`);
    return;
  }
  if (p.kind === "tests") {
    finishItem(p.passed ? "passed" : "failed");
    return runChat.say("note", p.passed ? "All tests pass." : `${p.failures || "Some"} test${p.failures === 1 ? "" : "s"} failing.`);
  }
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "note") runChat.say("note", p.text);
});

// Called with the task ("ready/name") right after it was implemented, open or in the background.
const doneListeners = new Set();
export const onImplemented = (fn) => doneListeners.add(fn);

// Implements the task. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function implement(task) {
  const before = run.get().state;
  await build(task);
  const { state } = run.get();
  if (before !== "done" && state === "done") {
    for (const fn of doneListeners) await fn(task);
  }
  return run.get().state;
}

async function build(task) {
  const { state } = run.get();
  if (!canStart((s) => s.run.get()) || state === "working" || state === "failed" || state === "done") return;
  // An earlier run is kept above this one.
  run.set((s) => ({ ...fresh(), history: s.ran ? [...s.history, runOf(s)] : s.history, ran: true, state: "working", open: true, sentBackBy: s.sentBackBy }));
  runChat.say("note", "Implementer started. It builds the task until all tests pass. Click the pause button next to the task title to stop it: its commits and the code it wrote are then rolled back.");
  try {
    const data = await api.run(task);
    if (data.stopped) {
      if (data.rollbackError) runChat.say("error", "Stopped, but the code could not be rolled back: " + data.rollbackError);
      else runChat.say("note", `Stopped. The code the implementer wrote was rolled back${data.rolledBack?.length ? ` (${data.rolledBack.length} file${data.rolledBack.length === 1 ? "" : "s"})` : ""}.`);
      // The stopped run stays listed, with the item it stopped at back to pending.
      finishItem("pending");
      return run.set({ state: "idle", open: false });
    }
    if (data.error) {
      finishItem("failed");
      runChat.say("error", "Error: " + data.error);
      return run.set({ state: "failed" });
    }
    const { ok, summary } = data.result;
    runChat.say("assistant", summary);
    if (ok) {
      runChat.say("note", "All tests pass. The task is implemented.");
      return run.set({ state: "done", open: false });
    }
    finishItem("failed");
    runChat.say("error", `Implementation failed: tests still fail after ${maxFixRounds} rounds of fixes.`);
    run.set({ state: "failed" });
  } catch (e) {
    finishItem("failed");
    runChat.say("error", "Error: " + e.message);
    run.set({ state: "failed" });
  }
}

// A reviewer ("review" or "uat") sent the task back: the step runs again. The run so far stays
// listed above the next one.
export function reopen(from) {
  run.set((s) => ({ history: s.ran ? [...s.history, runOf(s)] : s.history, ran: false, items: [], state: "idle", open: true, sentBackBy: from || null }));
}

// Stops the implementer or the tester, if one is working. The code written so far is rolled back.
export function stopImplementing() {
  if (run.get().state === "working") api.stop();
}

// The step's state from the runs saved for the task: { history, state? }. A run that was still working
// (the app was closed or crashed) is shown as failed, and so is the step.
async function savedState(task) {
  const runs = await savedRuns(api, task);
  const last = runs.at(-1);
  const crashed = last?.state === "working";
  if (crashed) runs[runs.length - 1] = { ...last, state: "failed", items: (last.items || []).map((i) => (i.state === "running" ? { ...i, state: "failed" } : i)) };
  return { history: runs, ...(crashed && !isCompleted(task) && { state: "failed" }) };
}

// A completed task shows this step as done. The runs saved for the task are shown again.
onTaskOpened(async (task) => {
  store.set({ ...fresh(), ...(isCompleted(task) && { state: "done" }) });
  const saved = await savedState(task);
  if (shell.get().active !== task || store.get().ran) return;
  store.set(saved);
});
onReadiedInBackground(store, savedState);
