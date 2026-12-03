// Review correctness: state and actions for the "Review correctness" step (components/CorrectnessStep.js).
// It runs as part of the loop (modules/loop/) after the "Review" step is done; "Git: Merging to main" follows.
// A fresh bug hunter looks for bugs that survive the green test suite and writes a specification for each.
// It changes nothing: with bugs, the step ends "sent back" and the loop goes back to Implement, which fixes
// them; then Review and this step run again (reopen). After maxGoBacks go-backs, bugs fail the step.
// The step lists one line per hunt ("Hunting for bugs"), and the result.
// The Agent Chat shows only high-level progress: the agents' short messages and the app's notes.
import { onTaskOpened } from "../testing/renderer.js";
import { store as reviewing } from "../review/renderer.js";
import { createStore, shell, runChat, isCompleted, savingRun, savedRuns } from "../../ui/shell.js";

const api = window.work.correctness;
export const maxGoBacks = 3; // as in shared/rework.js

const fresh = () => ({
  state: "idle", // idle, working, done, failed or sent-back (the loop then goes back to Implement)
  open: false, // whether the items are shown under the step
  items: [], // [{ key, phase, state }], phase: hunting (fixing-bugs, testing or fixing in older runs); state: pending, running, passed or failed
  ran: false, // whether the step ran (or was stopped) since the task was opened: shows its items and result
  history: [], // earlier runs, oldest first, kept viewable: [{ state, items }]
});

export const store = createStore(fresh(), { run: true });

const runOf = ({ state, items }) => ({ state, items });

// The running task's state: the run and its progress write here, and the step's runs are saved in the task folder.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.ran ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/CorrectnessStep.js).
export const readLog = () => api.log?.(shell.get().active);
export const openLog = (agent) => api.openLog?.(shell.get().active, agent);

// The step can start only after the task is reviewed.
// `at` reads a store: the open task's state by default, or the running task's with (s) => s.run.get().
export const canStart = (at = (s) => s.get()) => at(reviewing).state === "done";

// Marks the running item as passed (or `state`).
const finishItem = (state = "passed") =>
  run.set(({ items }) => ({ items: items.map((i) => (i.state === "running" ? { ...i, state } : i)) }));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

api.onProgress((p) => {
  if (run.get().state !== "working") return;
  if (p.kind === "phase") {
    finishItem();
    run.set(({ items }) => ({ items: [...items, { key: items.length, phase: p.phase, state: "running" }] }));
    if (p.phase === "hunting") return runChat.say("note", p.round > 1 ? `Hunt ${p.round}: a new bug hunter checks the fixes.` : "A bug hunter looks for bugs the tests do not catch.");
    return;
  }
  if (p.kind === "hunt") {
    finishItem(p.bugs ? "failed" : "passed");
    return runChat.say("note", p.bugs ? `The bug hunter found ${plural(p.bugs, "bug")} and wrote a specification for each.` : "The bug hunter found no bugs.");
  }
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "note") runChat.say("note", p.text);
});

// Called with the task ("ready/name") right after no bugs were found, open or in the background.
// The loop's last step, Git: Merging to main, follows it.
const doneListeners = new Set();
export const onCorrect = (fn) => doneListeners.add(fn);

// Reviews the task's correctness. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function reviewCorrectness(task) {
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
  runChat.say("note", "Correctness review started. Click the pause button next to the task title to stop it: the files are then put back as they were committed.");
  try {
    const data = await api.run(task);
    if (data.stopped) {
      if (data.rollbackError) runChat.say("error", "Stopped, but the changes could not be rolled back: " + data.rollbackError);
      else runChat.say("note", `Stopped. The changes made during the correctness review were put back${data.rolledBack?.length ? ` (${plural(data.rolledBack.length, "file")})` : ""}.`);
      finishItem("pending");
      return run.set({ state: "idle", open: false });
    }
    if (data.error) {
      finishItem("failed");
      runChat.say("error", "Error: " + data.error);
      return run.set({ state: "failed" });
    }
    const { ok, sentBack, summary, bugs = [] } = data.result;
    if (summary) runChat.say("assistant", summary);
    if (ok) {
      runChat.say("note", "The correctness review passed: no bugs found.");
      return run.set({ state: "done", open: false });
    }
    const list = bugs.map((b) => `- ${b.file}: ${b.title}`).join("\n");
    if (sentBack) {
      runChat.say("note", `The bug hunter found ${plural(bugs.length, "bug")}. Its changes were thrown away, and the task goes back to Implement with a specification for each:\n${list}`);
      return run.set({ state: "sent-back", open: false });
    }
    finishItem("failed");
    runChat.say("error", `Correctness review failed: the bug hunter still finds ${plural(bugs.length, "bug")} after the task went back to Implement ${maxGoBacks} times:\n${list}`);
    run.set({ state: "failed" });
  } catch (e) {
    finishItem("failed");
    runChat.say("error", "Error: " + e.message);
    run.set({ state: "failed" });
  }
}

// The task went back to Implement: the step runs again with a new bug hunter. The run so far stays listed.
export function reopen() {
  run.set((s) => ({ history: s.ran ? [...s.history, runOf(s)] : s.history, ran: false, items: [], state: "idle", open: true }));
}

// Stops the bug hunter, if it is working. Its changes are put back.
export function stopCorrectness() {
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
