// The loop: runs a ready task's steps in order, from the play button just right of the task title
// (components/LoopButton.js). Each step runs only when the ones before it are done, so the loop
// starts at the beginning the first time, and later picks up at the first step that is not done:
// one that failed, or one that was paused.
// Pausing stops the step that is running (its agent and the commands it started). Work that step
// already did stays; the step runs again from its start when the loop continues.
// A step with failed() true blocks the loop: it does not continue past it, and the play button is disabled.
// To add a step: add it to `steps`, with run(task) resolving with the step's state afterwards.
// When the last step passes, the task moves to the completed folder at once, and stays open there,
// read-only (nothing runs from a completed task). A new last step must call completeTask when it passes.
// One loop runs at a time. While it runs, the user can open other tasks: the loop keeps going in the
// background (see park() in ui/shell.js), and the task list shows its state at the right of the task:
// running, failed (until the task is opened) or completed.
// The step checks take `at`, which reads a store: the open task's state by default (view),
// or the running task's state (ofRun).
import { createStore, shell, runChat, refreshTasks, readOnly, dropParked, setStatus, clearStatus } from "../../ui/shell.js";
import { store as testing, runTests, stopTests, onTaskOpened } from "../testing/renderer.js";
import { store as writing, writeTests, stopWriting } from "../test-writing/renderer.js";
import { store as implementation, implement, stopImplementing } from "../implementation/renderer.js";
import { store as reviewing, review, stopReviewing } from "../review/renderer.js";
import { store as correctness, reviewCorrectness, stopCorrectness, onCorrect } from "../correctness/renderer.js";

const view = (s) => s.get();
const ofRun = (s) => s.run.get();

export const steps = [
  {
    name: "Run test suite",
    done: (at = view) => at(testing).testState === "passed",
    started: (at = view) => at(testing).testState !== "idle",
    run: () => runTests(),
    stop: stopTests,
  },
  {
    name: "Write failing tests",
    done: (at = view) => at(writing).state === "done",
    started: (at = view) => at(writing).state !== "idle",
    run: (task) => writeTests(task),
    stop: stopWriting,
  },
  {
    name: "Implement",
    done: (at = view) => at(implementation).state === "done",
    started: (at = view) => at(implementation).state !== "idle",
    // What the user can do after a failed implementation is not decided yet: until then the loop stops here.
    failed: (at = view) => at(implementation).state === "failed",
    run: (task) => implement(task),
    stop: stopImplementing,
  },
  {
    name: "Review",
    done: (at = view) => at(reviewing).state === "done",
    started: (at = view) => at(reviewing).state !== "idle",
    // Like Implement: what the user can do after a failed review is not decided yet, so the loop stops here.
    failed: (at = view) => at(reviewing).state === "failed",
    run: (task) => review(task),
    stop: stopReviewing,
  },
  {
    name: "Review correctness",
    done: (at = view) => at(correctness).state === "done",
    started: (at = view) => at(correctness).state !== "idle",
    // Like Implement: what the user can do after a failed correctness review is not decided yet, so the loop stops here.
    failed: (at = view) => at(correctness).state === "failed",
    run: (task) => reviewCorrectness(task),
    stop: stopCorrectness,
  },
];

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

// Runs the open task's steps that are not done yet, in order, until one does not finish (it failed
// or was paused). Nothing starts while another task's loop runs.
export async function startLoop() {
  if (store.get().running || shell.get().running || shell.get().busy || readOnly() || allDone() || blocked()) return;
  const task = shell.get().active;
  dropParked(); // the state of an earlier run that is not open is let go
  clearStatus(task);
  shell.set({ running: task });
  store.run.set({ running: true, pausing: false });
  let failed = false;
  try {
    for (const step of steps) {
      if (step.done(ofRun)) continue;
      if (store.run.get().pausing) break;
      current = step;
      const state = await step.run(task);
      if (!step.done(ofRun)) {
        failed = state === "failed";
        break;
      }
    }
  } finally {
    current = null;
    store.run.set({ running: false, pausing: false });
    shell.set({ running: null });
    // A task that failed while the user was elsewhere shows an X until it is opened.
    if (failed && shell.get().active !== task) setStatus(task, "failed");
  }
}

// Asks the running step to stop. The loop ends once it has.
export function pauseLoop() {
  if (!store.get().running || store.get().pausing) return;
  store.set({ pausing: true });
  current?.stop();
}

export function toggleLoop() {
  if (store.get().running) pauseLoop();
  else startLoop();
}

// Moves the running ready task ("ready/name") to the completed folder once all its steps are done,
// and shows a completed icon on it in the task list. If it is open, it stays open, with its steps
// as they are, under its new name.
export async function completeTask(task) {
  if (!String(task).startsWith("ready/") || !allDone(ofRun)) return;
  try {
    const data = await window.work.completeTask(task);
    if (data?.error) return runChat.say("error", "Could not move the task to Completed: " + data.error);
    runChat.say("note", "All steps passed. The task was moved to Completed.");
    if (shell.get().active === task) shell.set({ active: data.task });
    dropParked(task); // a completed task opens read-only, with all its steps passed
    setStatus(data.task, "completed");
  } catch (e) {
    runChat.say("error", "Could not move the task to Completed: " + e.message);
  }
  await refreshTasks();
}

// Review correctness is the last step.
onCorrect(completeTask);

onTaskOpened(() => store.set({ running: false, pausing: false }));
