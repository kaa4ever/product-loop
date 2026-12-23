// Handover: state and actions for the "Handover" step (components/HandoverStep.js), the last step of the loop.
// It runs on its own right after "Git: Opening pull request", once, for the task that was just completed: the handover
// agent leaves the user a short list of notes (see handover.js), under a link to the task's pull request.
// It cannot be run again.
// The notes belong to the completed task: they are shown only while it is open, and saved in its folder, so
// opening it later shows them. A task completed before this step existed has no Handover step.
import { onTaskLoad } from "../testing/renderer.js";
import { refreshCosts } from "../costs/renderer.js";
import { createStore, shell, runChat, isCompleted } from "../../ui/shell.js";

const api = window.work.handover || {};

export const store = createStore({
  shown: true, // false for a task completed before this step existed
  state: "idle", // idle, working or done
  notes: [], // the handover notes, once done
  pullRequest: null, // the URL of the task's pull request, once done (null for a task merged by an earlier version)
  open: true, // whether the notes are shown under the step: expanded by default
}, { run: true });

// The running loop's handover: the ready task ("ready/name") it ran for, and its state (idle, working or done).
// The loop reads it, not the store: once the last git step has moved the task to Completed, the store's run view
// reaches whichever task is open.
let ran = { task: null, state: "idle" };

// "ready/name" -> "completed/name": where the last git step moved the task.
const completedName = (task) => `completed/${String(task).split("/")[1]}`;

// The completed task ("completed/name") whose handover runs, if any.
const handingOver = () => (ran.state === "working" ? completedName(ran.task) : null);

// The Handover step's state, read like a store by the loop's steps: get() is the open task's state, and
// run.get() the state of the running loop's handover.
export const step = {
  get: () => store.get(),
  run: { get: () => ({ state: ran.task === shell.get().running ? ran.state : "idle" }) },
};

// Shows the handover's progress, but only on its own task: the user may have opened another one meanwhile.
function showOn(task, patch) {
  if (shell.get().active === task) store.set(patch);
}

async function askForNotes(task) {
  try {
    const data = await api.run?.(task);
    if (data?.error) runChat.say("error", "The handover failed: " + data.error);
    return { notes: data?.result?.notes || [], pullRequest: data?.result?.pullRequest || data?.pullRequest || null };
  } catch (e) {
    runChat.say("error", "The handover failed: " + e.message);
    return { notes: [], pullRequest: null };
  }
}

// A new loop starts: its handover has not run yet. One loop runs at a time, and it waits for its handover.
export function forgetHandover() {
  ran = { task: null, state: "idle" };
}

// Runs the handover for the running ready task ("ready/name"), which the last git step has just completed.
// Resolves with the step's state afterwards: always done, as a failed handover leaves no notes.
export async function handOver(task) {
  const completed = completedName(task);
  ran = { task, state: "working" };
  showOn(completed, { state: "working", notes: [], pullRequest: null });
  const { notes, pullRequest } = await askForNotes(completed);
  ran = { task, state: "done" };
  showOn(completed, { state: "done", notes, pullRequest });
  await refreshCosts(completed);
  return "done";
}

// A completed task shows the handover saved for it, or no Handover step when it has none. While its handover
// runs, it shows the step working.
async function openedState(task) {
  if (!isCompleted(task)) return {};
  if (task === handingOver()) return { state: "working" };
  const saved = await savedHandover(task);
  if (!saved) return { shown: false, state: "done" };
  return { state: "done", notes: saved.notes, pullRequest: saved.pullRequest || null };
}

async function savedHandover(task) {
  try {
    const data = await api.items?.(task);
    return Array.isArray(data?.result?.notes) ? data.result : null;
  } catch {
    return null;
  }
}

onTaskLoad(store, openedState);
