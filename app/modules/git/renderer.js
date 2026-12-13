// Git in the task cycle: state and actions for the git mini steps of the loop (components/GitStep.js)
// and the commit history sidebar (components/CommitHistory.js). The work happens in the main process
// (shared/git.js, modules/git/main.js).
//   verify       "Git: Verifying clean branch"     before Run test suite, only when a task starts
//   checkout     "Git: Checking out task branch"   after a green Run test suite
//   commitTests  "Git: Committing"                 after Write failing tests: "Write failing tests"
//   commitImpl   "Git: Committing"                 after Implement: "<prefix>Implement", what is left
//   merge        "Git: Opening pull request"       before Handover: "Complete task", the squash into product-loop, push, the pull request
// Each step's state: idle, working, done or failed. A failed git step does not block the loop: the play
// button runs it again (e.g. after the user cleaned up the project).
// These steps never write to the task folder (no logs or saved items), so product-loop is clean once the pull request is open.
import { onTaskOpened, onTaskLoad } from "../testing/renderer.js";
import { createStore, shell, runChat, isCompleted } from "../../ui/shell.js";

const api = window.work.git || {};

export const keys = ["verify", "checkout", "commitTests", "commitImpl", "merge"];

const fresh = (state = "idle") => ({
  ...Object.fromEntries(keys.map((k) => [k, state])),
  errors: {}, // key -> the error a failed step shows
  notes: {}, // key -> a muted line under a done step, e.g. the commit it made or skipped
});

export const store = createStore(fresh(), { run: true });

// The commit history of the open task, for the sidebar: [{ sha, subject }], oldest first.
export const commits = createStore({ task: null, list: [] });

const set = (key, state, extra = {}) =>
  store.run.set((s) => ({
    [key]: state,
    errors: { ...s.errors, [key]: extra.error || null },
    notes: { ...s.notes, [key]: extra.note || null },
  }));

// Calls the main process; an answer that is missing counts as success.
async function call(name, ...args) {
  try {
    const data = await api[name]?.(...args);
    return data || {};
  } catch (e) {
    return { error: e.message };
  }
}

// Runs one git step. Resolves with its state afterwards.
async function runStep(key, work) {
  set(key, "working");
  const data = await work();
  if (data.error) {
    runChat.say("error", data.error);
    set(key, "failed", { error: data.error });
  } else {
    set(key, "done", { note: data.note });
  }
  refreshCommits();
  return store.run.get()[key];
}

// Git: Verifying clean branch.
export const verifyClean = () =>
  runStep("verify", async () => {
    const data = await call("verify");
    if (!data.error) runChat.say("note", "The project is a clean git repository on main or product-loop.");
    return data;
  });

// Git: Checking out task branch.
export const checkoutBranch = (task) =>
  runStep("checkout", async () => {
    const data = await call("checkout", task);
    if (data.error) return data;
    if (data.branch) runChat.say("note", `Checked out the task branch ${data.branch}.`);
    return { note: data.branch || null };
  });

// Git: Committing, with `message`. Nothing to commit is not an error: the commit is skipped.
export const commitStep = (key, message) =>
  runStep(key, async () => {
    const data = await call("commit", message);
    if (data.error) return data;
    if (data.sha) runChat.say("note", `Committed: ${message}`);
    return { note: data.sha ? message : "Nothing to commit" };
  });

// Git: Opening pull request. Moves the task to the completed folder, commits that ("Complete task"), pushes the task branch
// and opens a pull request into main (see completeAndOpenPullRequest in shared/git.js). Resolves with
// { state, task, pullRequest } (task: "completed/name" once the folder was moved; pullRequest: its URL).
export async function mergeTask(task) {
  set("merge", "working");
  let data;
  try {
    data = (await window.work.completeTask(task)) || {};
  } catch (e) {
    data = { error: e.message };
  }
  if (data.error) {
    runChat.say("error", "Could not open the pull request: " + data.error);
    set("merge", "failed", { error: data.error });
  } else {
    set("merge", "done");
  }
  refreshCommits();
  return { state: store.run.get().merge, task: data.task || null, pullRequest: data.pullRequest || null };
}

// A halted task continues on its own branch: checks it out if another branch is checked out. When the task
// already has a branch, "Git: Verifying clean branch" and "Git: Checking out task branch" do not run again.
// Resolves with false when the branch could not be checked out (the loop does not start).
export async function resumeBranch(task) {
  const data = await call("resume", task);
  if (data.error) {
    runChat.say("error", "Could not continue on the task branch: " + data.error);
    return false;
  }
  if (data.branch) {
    const s = store.run.get();
    if (s.verify !== "done") set("verify", "done");
    if (s.checkout !== "done") set("checkout", "done", { note: data.branch });
  }
  return true;
}

// A reviewer sent the task back: the commit after Implement runs again.
export function reopenCommit() {
  set("commitImpl", "idle");
}

// Loads the open task's commits for the sidebar.
export async function refreshCommits(task = shell.get().active) {
  if (!task || !/^(ready|completed)\//.test(task)) return commits.set({ task, list: [] });
  const data = await call("commits", task);
  if (shell.get().active !== task) return;
  commits.set({ task, list: Array.isArray(data.result) ? data.result : [] });
}

api.onChanged?.(() => refreshCommits());

// A completed task shows its git steps as done.
const openedState = (task) => fresh(isCompleted(task) ? "done" : "idle");

onTaskLoad(store, openedState);
onTaskOpened((task) => {
  commits.set({ task, list: [] });
  refreshCommits(task);
});
