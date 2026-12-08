// The Ready queue: the play button right of the Ready title (components/QueueButton.js) runs every ready task's
// loop, one at a time, top-down, in the background: the user stays where they are. Before each task, the Ready
// list is read again, so the queue follows Ready as it is now (reordered, or with a draft moved into it).
// The open task, or a task the queue paused or failed in the background, resumes from the state it is in;
// any other task is read the same way opening it would (loadTask in modules/testing/) and runs parked.
// A task that does not complete (it failed, also for a git reason, or was paused) stops the queue.
// While the queue runs, the button is a pause button: it pauses the running task, and the queue stops.
// The queue's state is shell.queue (ui/shell.js), so single tasks' play buttons can stay disabled while it runs.
import { shell, refreshTasks, dropParked, isParked, parkAs } from "../../ui/shell.js";
import { loadTask } from "../testing/renderer.js";
import { runLoop, pauseLoop } from "./renderer.js";

// How long the queue waits after a task completed before it reads Ready again and starts the next task,
// so the sidebar shows the completed task before the next one runs.
const PAUSE_BETWEEN_TASKS_MS = 100;

const isRunning = () => shell.get().queue === "running";
const pauseBetweenTasks = () => new Promise((resolve) => setTimeout(resolve, PAUSE_BETWEEN_TASKS_MS));

// Runs the ready tasks until Ready is empty or a task does not complete. Nothing starts while a task's loop runs.
export async function startQueue() {
  const { queue, running, busy } = shell.get();
  if (queue !== "idle" || running || busy) return;
  shell.set({ queue: "running" });
  try {
    while (isRunning()) {
      await refreshTasks();
      const [next] = shell.get().tasks.ready;
      if (!next || (await runQueued(`ready/${next}`)) !== "completed") break;
      await pauseBetweenTasks();
    }
  } finally {
    shell.set({ queue: "idle" });
  }
}

// Runs one task of the queue. Resolves with how its run ended (see runLoop).
async function runQueued(task) {
  if (!(await readyToRun(task))) return "failed";
  if (!isRunning()) return "paused";
  return runLoop(task);
}

// The open task, and a task kept in the background (paused or failed while the user was elsewhere, see park()
// in ui/shell.js), carry on from the state they are in. Any other task is loaded as opening it would, and parked.
// Resolves with false when the task could not be read.
async function readyToRun(task) {
  if (isParked(task)) return true;
  if (shell.get().active !== task) {
    const loaded = await loadTask(task);
    if (loaded.error) return false;
    // The user may have opened the task meanwhile: then it runs open, in the state opening it gave.
    if (shell.get().active !== task) {
      parkAs(task, loaded.states);
      return true;
    }
  }
  dropParked(); // the state of an earlier run that is not open is let go
  return true;
}

// Pauses the running task. The queue stops once it has.
export function pauseQueue() {
  if (!isRunning()) return;
  shell.set({ queue: "pausing" });
  pauseLoop();
}

export function toggleQueue() {
  if (shell.get().queue === "idle") startQueue();
  else pauseQueue();
}
