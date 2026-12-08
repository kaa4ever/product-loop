// Code Review: state and actions for the "Code Review" step (components/ReviewStep.js).
// It runs as part of the loop (modules/loop/) after the "UA Testing" step is done; "Git: Merging to main" follows.
// A fresh reviewer agent does a code review: bugs, code that needs a refactoring, best practices, and tests that could pass while the behaviour is wrong. It changes nothing:
// when it finds issues, the step ends "sent back" and the loop goes back to Implement, which builds them; then
// UA Testing and this step run again (reopen). After maxGoBacks go-backs, issues fail the step.
// With logic issues, a test writer proves each one with a failing test, which is kept and committed if it
// fails because of the issue.
// The step lists one line per review ("Reviewing"), per writing and checking of the issues' tests, and the result.
// The Agent Chat shows only high-level progress: the agents' short messages and the app's notes.
import { onTaskOpened, onReadiedInBackground } from "../testing/renderer.js";
import { store as uat } from "../uat/renderer.js";
import { createStore, shell, runChat, isCompleted, savingRun, savedRuns } from "../../ui/shell.js";

const api = window.work.review;
export const maxGoBacks = 3; // as in shared/rework.js

const fresh = () => ({
  state: "idle", // idle, working, done, failed or sent-back (the loop then goes back to Implement)
  open: false, // whether the items are shown under the step
  items: [], // [{ key, phase, state }], phase: reviewing (addressing, testing or fixing in older runs); state: pending, running, passed or failed
  ran: false, // whether the step ran (or was stopped) since the task was opened: shows its items and result
  history: [], // earlier runs, oldest first, kept viewable: [{ state, items }]
});

export const store = createStore(fresh(), { run: true });

const runOf = ({ state, items }) => ({ state, items });

// The running task's state: the run and its progress write here, and the step's runs are saved in the task folder.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.ran ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/ReviewStep.js).
export const readLog = () => api.log?.(shell.get().active);
export const openLog = (agent) => api.openLog?.(shell.get().active, agent);

// The step can start only after the task passed UA Testing.
// `at` reads a store: the open task's state by default, or the running task's with (s) => s.run.get().
export const canStart = (at = (s) => s.get()) => at(uat).state === "done";

// Marks the running item as passed (or `state`).
const finishItem = (state = "passed") =>
  run.set(({ items }) => ({ items: items.map((i) => (i.state === "running" ? { ...i, state } : i)) }));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

api.onProgress((p) => {
  if (run.get().state !== "working") return;
  if (p.kind === "phase") {
    finishItem();
    run.set(({ items }) => ({ items: [...items, { key: items.length, phase: p.phase, state: "running" }] }));
    if (p.phase === "reviewing") return runChat.say("note", p.round > 1 ? `Code Review ${p.round}: a new reviewer checks the fixes.` : "A code reviewer checks the code for bugs, code that needs a refactoring, and tests that could pass while the behaviour is wrong.");
    if (p.phase === "writing-tests") return runChat.say("note", "The test writer proves each logic issue with a failing test.");
    if (p.phase === "verifying-tests") return runChat.say("note", "The test agent checks that each new test fails because of its issue.");
    return;
  }
  if (p.kind === "failing-tests") {
    finishItem(p.kept || !p.tests ? "passed" : "failed");
    if (p.kept) return runChat.say("note", `${plural(p.tests, "failing test")} written for the issues, and kept.`);
    return runChat.say("note", p.tests ? "The tests written for the issues did not fail because of them, so they were not kept." : "No failing tests were written: the issues could not be tested with the suites.");
  }
  if (p.kind === "commit") return runChat.say("note", `Committed: ${p.message}`);
  if (p.kind === "review") {
    finishItem(p.approved ? "passed" : "failed");
    return runChat.say("note", p.approved ? "The reviewer approved the implementation." : `The reviewer found ${plural(p.issues || 0, "issue")}.`);
  }
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "note") runChat.say("note", p.text);
});

// Called with the task ("ready/name") right after it was reviewed and approved, open or in the background.
// The loop's last step, Git: Merging to main, follows it.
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
  runChat.say("note", "Code Review started. Click the pause button next to the task title to stop it: the files are then put back as they were committed.");
  try {
    const data = await api.run(task);
    if (data.stopped) {
      if (data.rollbackError) runChat.say("error", "Stopped, but the changes could not be rolled back: " + data.rollbackError);
      else runChat.say("note", `Stopped. The changes made during the review were put back${data.rolledBack?.length ? ` (${plural(data.rolledBack.length, "file")})` : ""}.`);
      finishItem("pending");
      return run.set({ state: "idle", open: false });
    }
    if (data.error) {
      finishItem("failed");
      runChat.say("error", "Error: " + data.error);
      return run.set({ state: "failed" });
    }
    const { ok, sentBack, summary, issues = [], testGaps = [] } = data.result;
    if (summary) runChat.say("assistant", summary);
    if (testGaps.length) runChat.say("note", `Weak tests (the code is right):\n${testGaps.map((g) => `- ${g}`).join("\n")}`);
    if (ok) {
      runChat.say("note", "The review passed. The task is implemented and reviewed.");
      return run.set({ state: "done", open: false });
    }
    const list = issues.map((i) => `- ${i.file}: ${i.problem}`).join("\n");
    if (sentBack) {
      const proven = issues.filter((i) => i.tests?.length).length;
      runChat.say("note", `The reviewer found ${plural(issues.length, "issue")}. Its changes were thrown away, and the task goes back to Implement with its instructions${proven ? `, and failing tests for ${plural(proven, "issue")}` : ""}:\n${list}`);
      return run.set({ state: "sent-back", open: false });
    }
    finishItem("failed");
    runChat.say("error", `Code Review failed: the reviewer still finds ${plural(issues.length, "issue")} after the task went back to Implement ${maxGoBacks} times:\n${list}`);
    run.set({ state: "failed" });
  } catch (e) {
    finishItem("failed");
    runChat.say("error", "Error: " + e.message);
    run.set({ state: "failed" });
  }
}

// The task went back to Implement: the step runs again with a new reviewer. The run so far stays listed.
export function reopen() {
  run.set((s) => ({ history: s.ran ? [...s.history, runOf(s)] : s.history, ran: false, items: [], state: "idle", open: true }));
}

// Stops the reviewer, if it is working. Its changes are put back.
export function stopReviewing() {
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
