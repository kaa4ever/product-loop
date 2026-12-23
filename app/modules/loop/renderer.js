// The loop: runs a ready task's steps in order, from the play button just right of the task title
// (components/LoopButton.js). Each step runs only when the ones before it are done, so the loop
// starts at the beginning the first time, and later picks up at the first step that is not done:
// one that failed, or one that was paused.
// Git is part of the loop (modules/git/): the task is checked for a clean main or product-loop, runs on its own
// branch task/<short-name> made from product-loop (brought up to date with main), is committed after the steps
// that change code, and is squashed into product-loop as the last git step, which pushes product-loop and opens
// its pull request into main. A halted task continues on its branch: the clean check and the branch checkout do not run again.
// Pausing stops the step that is running (its agent and the commands it started). Implement undoes its
// commits and changes; UA Testing and Code Review put all files back. The step runs again from its
// start when the loop continues.
// When UA Testing or Code Review finds problems, it ends "sent back": Implement, its commit, UA Testing and
// Code Review are marked not done (their earlier runs stay viewable), and the loop continues at
// Implement, which builds the reviewer's findings.
// A step with failed() true blocks the loop: it does not continue past it, and the play button is disabled.
// To add a step: add it to `steps`, with run(task) resolving with the step's state afterwards.
// A step with a phase is measured: its time, tokens and estimated cost (modules/costs/). Handover measures itself, as
// its numbers go into its commit.
// Starting services (modules/services/) runs every time the loop starts, before Run test suite, and checks the
// services again before each later step that runs the tests (needsServices): one that stopped is started again.
// When Git: Opening pull request passes, the task has moved to the completed folder, and stays open there, read-only
// (nothing runs from a completed task). The last step, Handover (modules/handover/), then leaves the user notes
// about the completed task, once.
// One loop runs at a time. While it runs, the user can open other tasks: the loop keeps going in the
// background (see park() in ui/shell.js), and the task list shows its state at the right of the task:
// running, failed (until the task is opened) or completed.
// The Ready queue (queue.js) runs the ready tasks' loops one after another with runLoop.
// The step checks take `at`, which reads a store: the open task's state by default (view),
// or the running task's state (ofRun).
import { createStore, shell, runChat, say, refreshTasks, readOnly, dropParked, setStatus, clearStatus } from "../../ui/shell.js";
import { store as testing, runTests, stopTests, open as openTask } from "../testing/renderer.js";
import { store as writing, writeTests, stopWriting } from "../test-writing/renderer.js";
import { store as implementation, implement, stopImplementing, reopen as reopenImplement } from "../implementation/renderer.js";
import { store as reviewing, review, stopReviewing, reopen as reopenReview } from "../review/renderer.js";
import { store as uat, runUat, stopUat, reopen as reopenUat } from "../uat/renderer.js";
import { step as handover, handOver, forgetHandover } from "../handover/renderer.js";
import { open as openInEditor } from "../writing/renderer.js";
import { store as services, ensureServices, stopServices, reopen as reopenServices } from "../services/renderer.js";
import { measurePhase } from "../costs/renderer.js";
import { store as git, commits, verifyClean, checkoutBranch, commitStep, mergeTask, resumeBranch, reopenCommit } from "../git/renderer.js";

const view = (s) => s.get();
const ofRun = (s) => s.run.get();

// The prefix of a commit made after a reviewer sent the task back: "Code Review: " or "UA Testing: ".
const prefixes = { review: "Code Review: ", uat: "UA Testing: " };
const reworkPrefix = () => prefixes[implementation.run.get().sentBackBy] || "";

// A git mini step: a failed one does not block the loop, so the play button runs it again.
const gitStep = (key, name, run) => ({
  name,
  mini: true,
  done: (at = view) => at(git)[key] === "done",
  started: (at = view) => at(git)[key] !== "idle",
  run,
  stop: () => {},
});

export const steps = [
  gitStep("verify", "Git: Verifying clean branch", () => verifyClean()),
  {
    name: "Starting services",
    mini: true,
    done: (at = view) => at(services).state === "done",
    started: (at = view) => at(services).state !== "idle",
    run: () => ensureServices(),
    stop: stopServices,
  },
  {
    name: "Run test suite",
    phase: "test",
    done: (at = view) => at(testing).testState === "passed",
    started: (at = view) => at(testing).testState !== "idle",
    run: () => runTests(),
    stop: stopTests,
  },
  gitStep("checkout", "Git: Checking out task branch", (task) => checkoutBranch(task)),
  {
    name: "Write failing tests",
    phase: "write-tests",
    needsServices: true,
    done: (at = view) => at(writing).state === "done",
    started: (at = view) => at(writing).state !== "idle",
    run: (task) => writeTests(task),
    stop: stopWriting,
  },
  gitStep("commitTests", "Git: Committing", () => commitStep("commitTests", "Write failing tests")),
  {
    name: "Implement",
    phase: "implement",
    needsServices: true,
    done: (at = view) => at(implementation).state === "done",
    started: (at = view) => at(implementation).state !== "idle",
    // What the user can do after a failed implementation is not decided yet: until then the loop stops here.
    failed: (at = view) => at(implementation).state === "failed",
    run: (task) => implement(task),
    stop: stopImplementing,
  },
  gitStep("commitImpl", "Git: Committing", () => commitStep("commitImpl", `${reworkPrefix()}Implement`)),
  {
    name: "UA Testing",
    phase: "uat",
    needsServices: true,
    done: (at = view) => at(uat).state === "done",
    started: (at = view) => at(uat).state !== "idle",
    // Like Implement: what the user can do after a failed UA test is not decided yet, so the loop stops here.
    failed: (at = view) => at(uat).state === "failed",
    run: (task) => runUat(task),
    stop: stopUat,
  },
  {
    name: "Code Review",
    phase: "review",
    needsServices: true,
    done: (at = view) => at(reviewing).state === "done",
    started: (at = view) => at(reviewing).state !== "idle",
    // Like Implement: what the user can do after a failed review is not decided yet, so the loop stops here.
    failed: (at = view) => at(reviewing).state === "failed",
    run: (task) => review(task),
    stop: stopReviewing,
  },
  gitStep("merge", "Git: Opening pull request", (task) => completeTask(task)),
  {
    name: "Handover",
    done: (at = view) => at(handover).state === "done",
    started: (at = view) => at(handover).state !== "idle",
    run: (task) => handOver(task),
    // It cannot be stopped: pausing waits for it.
    stop: () => {},
  },
];

// The steps that must be done before the pull request is opened.
const stepsBeforeMerge = steps.slice(0, steps.findIndex((s) => s.name === "Git: Opening pull request"));

export const store = createStore({
  running: false, // the loop is working through the steps
  pausing: false, // pause was clicked: the running step is being stopped
}, { run: true });

let current = null; // the step that is running

export const allDone = (at = view) => steps.every((s) => s.done(at));
// The loop has been started before: some step has run.
export const started = (at = view) => steps.some((s) => s.started(at));
// A step has failed in a way the loop cannot continue from.
export const blocked = (at = view) => steps.some((s) => s.failed?.(at));

// A reviewer sent the task back: Implement, its commit, UA Testing and Code Review run again, in order.
// Their earlier runs stay viewable above the new ones.
function goBackToImplement(from) {
  reopenImplement(from);
  reopenCommit();
  reopenUat();
  reopenReview();
  runChat.say("note", `${from === "review" ? "Code Review" : "UA Testing"} sent the task back to Implement.`);
}

// Runs the open task's steps that are not done yet, in order, until one does not finish (it failed
// or was paused). Nothing starts while another task's loop or the Ready queue runs.
export async function startLoop() {
  const { running, busy, queue } = shell.get();
  if (store.get().running || running || busy || queue !== "idle" || readOnly() || allDone() || blocked()) return;
  dropParked(); // the state of an earlier run that is not open is let go
  await runLoop(shell.get().active);
}

// Runs the steps of `task` ("ready/name") that are not done yet, open or parked in the background.
// Resolves with how the run ended: "completed" (the task moved to Completed), "failed" or "paused".
export async function runLoop(task) {
  if (blocked(ofRun)) return "failed";
  clearStatus(task);
  forgetHandover();
  shell.set({ running: task });
  store.run.set({ running: true, pausing: false });
  reopenServices(); // the services are checked every time the loop starts
  let outcome = "paused";
  try {
    // A halted task continues on its own branch.
    outcome = (await resumeBranch(task)) ? await runSteps(task) : "failed";
    return outcome;
  } finally {
    current = null;
    store.run.set({ running: false, pausing: false });
    shell.set({ running: null });
    // A task that failed while the user was elsewhere shows an X until it is opened.
    if (outcome === "failed" && shell.get().active !== task) setStatus(task, "failed");
  }
}

// Runs the steps that are not done yet, in order. Resolves with "completed", "failed" or "paused".
async function runSteps(task) {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.done(ofRun)) continue;
    if (store.run.get().pausing) return "paused";
    const state = step.phase ? await measurePhase(task, step.phase, () => runStep(step, task)) : await runStep(step, task);
    // Opening the pull request lets go of a task's parked state as it moves to Completed, so its answer counts too.
    if (state === "done" || step.done(ofRun)) continue;
    if (state === "sent-back") {
      goBackToImplement(step === steps.find((s) => s.name === "Code Review") ? "review" : "uat");
      i = -1; // the first step that is not done is Implement
      continue;
    }
    return state === "failed" ? "failed" : "paused";
  }
  return "completed";
}

// Runs one step, once the services it needs are up. Resolves with the step's state, or with "failed" or "paused" when
// it did not start because of its services.
async function runStep(step, task) {
  if (step.needsServices) {
    current = { stop: stopServices };
    const up = await ensureServices({ again: true });
    if (up !== "done") return up === "failed" ? "failed" : "paused";
    if (store.run.get().pausing) return "paused";
  }
  current = step;
  return step.run(task);
}

// Asks the running step to stop, open or in the background. The loop ends once it has.
export function pauseLoop() {
  if (!store.run.get().running || store.run.get().pausing) return;
  store.run.set({ pausing: true });
  current?.stop();
}

// The open task has progress to revert: a step has run (also one that was paused), or its branch has commits.
export const hasProgress = () =>
  started() || [testing, writing, implementation, reviewing, uat].some((s) => s.get().history?.length) || commits.get().list.length > 0;

// The open task is a ready task, and no loop runs and Claude is not working: it can be reverted or edited.
const canChange = (task) =>
  !store.get().running && !shell.get().running && !shell.get().busy && !readOnly() && String(task).startsWith("ready/");

// Reverts the open ready task to before it was started, after the main process has asked the user to confirm:
// its branch is deleted and its task folder keeps only the spec. The task is then opened again, with no progress.
export async function revertTask() {
  const task = shell.get().active;
  if (!canChange(task)) return;
  const data = await window.work.revertTask(task);
  if (data.cancelled) return;
  if (data.error) return say("error", "Could not revert the task: " + data.error);
  dropParked(task);
  clearStatus(task);
  await openTask(task, { reload: true });
  say("note", `The task was reverted${data.branch ? ` and its branch ${data.branch} deleted` : ""}. Only the task specification is kept.`);
}

// Puts the open ready task back in drafts and opens it in the editor with its current spec, to be reviewed again
// like a new draft. A task with progress is reset first, after the main process has asked the user to confirm.
export async function editTask() {
  const task = shell.get().active;
  if (!canChange(task)) return;
  const data = await window.work.editTask(task, hasProgress());
  if (data.cancelled) return;
  if (data.error) return say("error", "Could not edit the task: " + data.error);
  dropParked(task);
  clearStatus(task);
  await openInEditor(data.task);
}

export function toggleLoop() {
  if (store.get().running) pauseLoop();
  else startLoop();
}

// Git: Opening pull request, the step before Handover. Moves the running ready task ("ready/name") to the completed folder,
// commits that on the task branch, squashes it into product-loop and opens its pull request into main (see mergeTask in modules/git/), then shows
// a completed icon on it in the task list. If it is open, it stays open, with its steps as they are, under
// its new name. Resolves with the step's state.
export async function completeTask(task) {
  if (!String(task).startsWith("ready/") || !stepsBeforeMerge.every((s) => s.done(ofRun))) return git.run.get().merge;
  const { state, task: completed, pullRequest } = await mergeTask(task);
  if (completed) {
    if (state === "done") runChat.say("note", `All steps passed. The task was moved to Completed and a pull request was opened: ${pullRequest}`);
    if (shell.get().active === task) shell.set({ active: completed });
    dropParked(task); // a completed task opens read-only, with all its steps passed
    if (state === "done") setStatus(completed, "completed");
  }
  await refreshTasks();
  return state;
}
