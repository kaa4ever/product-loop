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
import { createStore, shell, say, refreshTasks, readOnly } from "../../ui/shell.js";
import { store as testing, runTests, stopTests, onTaskOpened } from "../testing/renderer.js";
import { store as writing, writeTests, stopWriting } from "../test-writing/renderer.js";
import { store as implementation, implement, stopImplementing, onImplemented } from "../implementation/renderer.js";

export const steps = [
  {
    name: "Run test suite",
    done: () => testing.get().testState === "passed",
    started: () => testing.get().testState !== "idle",
    run: () => runTests(),
    stop: stopTests,
  },
  {
    name: "Write failing tests",
    done: () => writing.get().state === "done",
    started: () => writing.get().state !== "idle",
    run: (task) => writeTests(task),
    stop: stopWriting,
  },
  {
    name: "Implement",
    done: () => implementation.get().state === "done",
    started: () => implementation.get().state !== "idle",
    // What the user can do after a failed implementation is not decided yet: until then the loop stops here.
    failed: () => implementation.get().state === "failed",
    run: (task) => implement(task),
    stop: stopImplementing,
  },
];

export const store = createStore({
  running: false, // the loop is working through the steps
  pausing: false, // pause was clicked: the running step is being stopped
});

let current = null; // the step that is running

export const allDone = () => steps.every((s) => s.done());
// The loop has been started before: some step has run.
export const started = () => steps.some((s) => s.started());
// A step has failed in a way the loop cannot continue from.
export const blocked = () => steps.some((s) => s.failed?.());

// Runs the steps that are not done yet, in order, until one does not finish (it failed or was paused).
export async function startLoop() {
  if (store.get().running || shell.get().busy || readOnly() || allDone() || blocked()) return;
  const task = shell.get().active;
  store.set({ running: true, pausing: false });
  try {
    for (const step of steps) {
      if (step.done()) continue;
      if (store.get().pausing || shell.get().active !== task) break;
      current = step;
      await step.run(task);
      if (!step.done()) break;
    }
  } finally {
    current = null;
    store.set({ running: false, pausing: false });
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

// Moves the open ready task ("ready/name") to the completed folder once all its steps are done.
// It stays open, with its steps as they are, under its new name.
export async function completeTask(task) {
  if (!String(task).startsWith("ready/") || shell.get().active !== task || !allDone()) return;
  try {
    const data = await window.work.completeTask(task);
    if (data?.error) return say("error", "Could not move the task to Completed: " + data.error);
    if (shell.get().active === task) shell.set({ active: data.task });
    say("note", "All steps passed. The task was moved to Completed.");
  } catch (e) {
    say("error", "Could not move the task to Completed: " + e.message);
  }
  await refreshTasks();
}

// Implement is the last step.
onImplemented(completeTask);

onTaskOpened(() => store.set({ running: false, pausing: false }));
