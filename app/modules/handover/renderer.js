// Handover: state and actions for the "Handover" step (components/HandoverStep.js), the last step of the loop.
// It runs on its own right after "Git: Merging to main", once, for the task that was just completed: the handover
// agent leaves the user a short list of notes (see handover.js). It cannot be run again.
// The notes belong to the completed task: they are shown only while it is open, and saved in its folder, so
// opening it later shows them. A task completed before this step existed has no Handover step.
import { onTaskLoad } from "../testing/renderer.js";
import { createStore, shell, runChat, isCompleted } from "../../ui/shell.js";

const api = window.work.handover || {};

export const store = createStore({
  shown: true, // false for a task completed before this step existed
  state: "idle", // idle, working or done
  notes: [], // the handover notes, once done
  open: true, // whether the notes are shown under the step: expanded by default
}, { run: true });

let handingOver = null; // the completed task ("completed/name") whose handover runs, if any

// "ready/name" -> "completed/name": where the merge moved the task.
const completedName = (task) => `completed/${String(task).split("/")[1]}`;

// Shows the handover's progress, but only on its own task: the user may have opened another one meanwhile.
function showOn(task, patch) {
  if (shell.get().active === task) store.set(patch);
}

async function askForNotes(task) {
  try {
    const data = await api.run?.(task);
    if (data?.error) runChat.say("error", "The handover failed: " + data.error);
    return data?.result?.notes || [];
  } catch (e) {
    runChat.say("error", "The handover failed: " + e.message);
    return [];
  }
}

// Runs the handover for the running ready task ("ready/name"), which the merge has just completed.
// Resolves with the step's state afterwards: always done, as a failed handover leaves no notes.
export async function handOver(task) {
  const completed = completedName(task);
  handingOver = completed;
  showOn(completed, { state: "working", notes: [] });
  const notes = await askForNotes(completed);
  handingOver = null;
  showOn(completed, { state: "done", notes });
  return "done";
}

// A completed task shows the handover saved for it, or no Handover step when it has none. While its handover
// runs, it shows the step working.
async function openedState(task) {
  if (!isCompleted(task)) return {};
  if (task === handingOver) return { state: "working" };
  const saved = await savedHandover(task);
  if (!saved) return { shown: false, state: "done" };
  return { state: "done", notes: saved.notes };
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
