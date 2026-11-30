// Implementation: state and actions for the "Implement" step (components/ImplementStep.js).
// It runs as part of the loop (modules/loop/) after the "Write failing tests" step is done, or from its own icon.
// An implementer agent writes the source code, then a tester agent runs all suites; while tests fail,
// the implementer fixes them and the tests run again, up to 10 rounds.
// The step lists one line per round ("Writing source code", "Running tests", "Fixing failing tests").
// The Agent Chat shows only high-level progress: the implementer's short messages and the app's notes.
import { onTaskOpened } from "../testing/renderer.js";
import { store as testWriting } from "../test-writing/renderer.js";
import { createStore, shell, say, setBusy, isCompleted, readOnly } from "../../ui/shell.js";

const api = window.work.implementation;
export const maxFixRounds = 10;

const fresh = () => ({
  state: "idle", // idle, working, done or failed
  open: false, // whether the items are shown under the step
  items: [], // [{ key, phase, state }], phase: writing, testing or fixing; state: running, passed or failed
});

export const store = createStore(fresh());

// The step can start only after the failing tests are written.
export const canStart = () => testWriting.get().state === "done";

// Marks the running item as passed (or `state`).
const finishItem = (state = "passed") =>
  store.set(({ items }) => ({ items: items.map((i) => (i.state === "running" ? { ...i, state } : i)) }));

api.onProgress((p) => {
  if (store.get().state !== "working") return;
  if (p.kind === "phase") {
    finishItem();
    store.set(({ items }) => ({ items: [...items, { key: items.length, phase: p.phase, state: "running" }] }));
    if (p.phase === "testing") return say("note", "A test agent runs all test suites.");
    if (p.phase === "fixing") return say("note", `Round ${p.round} of ${maxFixRounds}: the implementer fixes the failing tests.`);
    return;
  }
  if (p.kind === "tests") {
    finishItem(p.passed ? "passed" : "failed");
    return say("note", p.passed ? "All tests pass." : `${p.failures || "Some"} test${p.failures === 1 ? "" : "s"} failing.`);
  }
  if (p.kind === "text") return say("assistant", p.text);
  if (p.kind === "note") say("note", p.text);
});

// Called with the task ("ready/name") right after it was implemented, while it is still open.
const doneListeners = new Set();
export const onImplemented = (fn) => doneListeners.add(fn);

// Implements the task. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function implement(task) {
  const before = store.get().state;
  await run(task);
  const { state } = store.get();
  if (before !== "done" && state === "done" && shell.get().active === task) {
    for (const fn of doneListeners) await fn(task);
  }
  return store.get().state;
}

async function run(task) {
  const { state } = store.get();
  if (shell.get().busy || readOnly() || !canStart() || state === "failed" || state === "done") return;
  setBusy(true);
  store.set({ ...fresh(), state: "working", open: true });
  say("note", "Implementer started. It builds the task until all tests pass. Click the stop icon to stop it: the code it wrote is then rolled back.");
  try {
    const data = await api.run(task);
    if (shell.get().active !== task) return;
    if (data.stopped) {
      if (data.rollbackError) say("error", "Stopped, but the code could not be rolled back: " + data.rollbackError);
      else say("note", `Stopped. The code the implementer wrote was rolled back${data.rolledBack?.length ? ` (${data.rolledBack.length} file${data.rolledBack.length === 1 ? "" : "s"})` : ""}.`);
      return store.set(fresh());
    }
    if (data.error) {
      finishItem("failed");
      say("error", "Error: " + data.error);
      return store.set({ state: "failed" });
    }
    const { ok, summary } = data.result;
    say("assistant", summary);
    if (ok) {
      say("note", "All tests pass. The task is implemented.");
      return store.set({ state: "done", open: false });
    }
    finishItem("failed");
    say("error", `Implementation failed: tests still fail after ${maxFixRounds} rounds of fixes.`);
    store.set({ state: "failed" });
  } catch (e) {
    finishItem("failed");
    say("error", "Error: " + e.message);
    store.set({ state: "failed" });
  } finally {
    setBusy(false);
  }
}

// Stops the implementer or the tester, if one is working. The code written so far is rolled back.
export function stopImplementing() {
  if (store.get().state === "working") api.stop();
}

// The step's icon: starts the implementer, or stops it while it works.
export function toggleImplementing() {
  if (store.get().state === "working") stopImplementing();
  else implement(shell.get().active);
}

// A completed task shows this step as done.
onTaskOpened((task) => store.set({ ...fresh(), ...(isCompleted(task) && { state: "done" }) }));
