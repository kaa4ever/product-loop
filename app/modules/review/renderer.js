// Review: state and actions for the "Review" step (components/ReviewStep.js).
// It runs as part of the loop (modules/loop/) after the "Implement" step is done.
// A fresh reviewer agent checks whether the tests could pass while the behaviour is wrong. When it finds
// issues, the implementer addresses them, the tests run (and failures are fixed) until they pass, and a
// new reviewer reviews again, up to maxReviewRounds rounds of addressing.
// The step lists one line per item ("Reviewing", "Addressing the review", "Running tests", "Fixing failing tests").
// The Agent Chat shows only high-level progress: the agents' short messages and the app's notes.
import { onTaskOpened } from "../testing/renderer.js";
import { store as implementation } from "../implementation/renderer.js";
import { createStore, shell, runChat, isCompleted, savingRun, savedRuns } from "../../ui/shell.js";

const api = window.work.review;
export const maxReviewRounds = 3;

const fresh = () => ({
  state: "idle", // idle, working, done or failed
  open: false, // whether the items are shown under the step
  items: [], // [{ key, phase, state }], phase: reviewing, addressing, testing or fixing; state: pending, running, passed or failed
  ran: false, // whether the step ran (or was stopped) since the task was opened: shows its items and result
  history: [], // earlier runs, oldest first, kept viewable: [{ state, items }]
});

export const store = createStore(fresh(), { run: true });

const runOf = ({ state, items }) => ({ state, items });

// The running task's state: the run and its progress write here, and the step's runs are saved in the task folder.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.ran ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/ReviewStep.js).
export const readLog = () => api.log?.(shell.get().active);

// The step can start only after the task is implemented.
// `at` reads a store: the open task's state by default, or the running task's with (s) => s.run.get().
export const canStart = (at = (s) => s.get()) => at(implementation).state === "done";

// Marks the running item as passed (or `state`).
const finishItem = (state = "passed") =>
  run.set(({ items }) => ({ items: items.map((i) => (i.state === "running" ? { ...i, state } : i)) }));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

api.onProgress((p) => {
  if (run.get().state !== "working") return;
  if (p.kind === "phase") {
    finishItem();
    run.set(({ items }) => ({ items: [...items, { key: items.length, phase: p.phase, state: "running" }] }));
    if (p.phase === "reviewing") return runChat.say("note", p.round > 1 ? `Review ${p.round}: a new reviewer checks the fixes.` : "A reviewer checks whether the tests could pass while the behaviour is wrong.");
    if (p.phase === "addressing") return runChat.say("note", `Round ${p.round} of ${maxReviewRounds}: the implementer addresses the review.`);
    if (p.phase === "testing") return runChat.say("note", "A test agent runs all test suites.");
    if (p.phase === "fixing") return runChat.say("note", `The implementer fixes the failing tests (round ${p.round}).`);
    return;
  }
  if (p.kind === "review") {
    finishItem(p.approved ? "passed" : "failed");
    return runChat.say("note", p.approved ? "The reviewer approved the implementation." : `The reviewer found ${plural(p.issues || 0, "issue")}.`);
  }
  if (p.kind === "tests") {
    finishItem(p.passed ? "passed" : "failed");
    return runChat.say("note", p.passed ? "All tests pass." : `${p.failures || "Some"} test${p.failures === 1 ? "" : "s"} failing.`);
  }
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "note") runChat.say("note", p.text);
});

// Called with the task ("ready/name") right after it was reviewed and approved, open or in the background.
// The next step, Review correctness, follows it in the loop.
const doneListeners = new Set();
export const onReviewed = (fn) => doneListeners.add(fn);

// Reviews the task. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function review(task) {
  const before = run.get().state;
  await check(task);
  const { state } = run.get();
  if (before !== "done" && state === "done") {
    for (const fn of doneListeners) await fn(task);
  }
  return run.get().state;
}

async function check(task) {
  const { state } = run.get();
  if (!canStart((s) => s.run.get()) || state === "working" || state === "failed" || state === "done") return;
  run.set((s) => ({ ...fresh(), history: s.ran ? [...s.history, runOf(s)] : s.history, ran: true, state: "working", open: true }));
  runChat.say("note", "Review started. Click the pause button next to the task title to stop it: the changes made during the review are then rolled back.");
  try {
    const data = await api.run(task);
    if (data.stopped) {
      if (data.rollbackError) runChat.say("error", "Stopped, but the changes could not be rolled back: " + data.rollbackError);
      else runChat.say("note", `Stopped. The changes made during the review were rolled back${data.rolledBack?.length ? ` (${plural(data.rolledBack.length, "file")})` : ""}.`);
      finishItem("pending");
      return run.set({ state: "idle", open: false });
    }
    if (data.error) {
      finishItem("failed");
      runChat.say("error", "Error: " + data.error);
      return run.set({ state: "failed" });
    }
    const { ok, summary, issues = [], testGaps = [], failures = [] } = data.result;
    if (summary) runChat.say("assistant", summary);
    if (testGaps.length) runChat.say("note", `Weak tests (the code is right):\n${testGaps.map((g) => `- ${g}`).join("\n")}`);
    if (ok) {
      runChat.say("note", "The review passed. The task is implemented and reviewed.");
      return run.set({ state: "done", open: false });
    }
    finishItem("failed");
    if (failures.length) runChat.say("error", "Review failed: tests still fail after fixing what the review found.");
    else runChat.say("error", `Review failed: the reviewer still finds ${plural(issues.length, "issue")} after ${maxReviewRounds} rounds:\n${issues.map((i) => `- ${i.file}: ${i.problem}`).join("\n")}`);
    run.set({ state: "failed" });
  } catch (e) {
    finishItem("failed");
    runChat.say("error", "Error: " + e.message);
    run.set({ state: "failed" });
  }
}

// Stops the reviewer, implementer or tester, if one is working. Changes made during the review are rolled back.
export function stopReviewing() {
  if (run.get().state === "working") api.stop();
}

// A completed task shows this step as done. The runs saved for the task are shown again; a run that was
// still working (the app was closed or crashed) is shown as failed, and so is the step.
onTaskOpened(async (task) => {
  store.set({ ...fresh(), ...(isCompleted(task) && { state: "done" }) });
  const runs = await savedRuns(api, task);
  if (!runs.length || shell.get().active !== task || store.get().ran) return;
  const last = runs.at(-1);
  const crashed = last.state === "working";
  if (crashed) runs[runs.length - 1] = { ...last, state: "failed", items: (last.items || []).map((i) => (i.state === "running" ? { ...i, state: "failed" } : i)) };
  store.set({ history: runs, ...(crashed && !isCompleted(task) && { state: "failed" }) });
});
