// Task list. Clicking a draft opens it in the editor; clicking a ready task opens its tests. + shows the start screen.
// Completed tasks open read-only, and cannot be deleted.
// The ready tasks are a priority list, top to bottom, that is reordered by dragging; the running task is at the top.
// The play button right of the Ready title runs them all, in that order (the Ready queue, modules/loop/queue.js).
// "Project setup" at the bottom opens the setup wizard again once it has been saved.
import { html, shell, show, say, clearMessages, refreshTasks } from "../shell.js";
import * as writing from "../../modules/writing/renderer.js";
import * as testing from "../../modules/testing/renderer.js";
import * as setup from "../../modules/setup/renderer.js";
import { QueueButton } from "../../modules/loop/components/QueueButton.js";
import { TaskList } from "./TaskList.js";

// Deletes a task after the main process has asked the user to confirm. If it was open,
// the content area goes back to the start screen.
async function removeTask(value) {
  if (shell.get().busy || shell.get().running === value) return;
  const data = await window.work.deleteTask(value);
  if (data.error) return say("error", "Error: " + data.error);
  if (data.cancelled) return;
  if (shell.get().active === value || writing.store.get().current === value) {
    writing.store.set({ current: null });
    shell.set({ active: null });
    clearMessages();
    show("empty");
  }
  refreshTasks();
}

// The folder name of the running task when it is a ready task, otherwise null.
function runningReadyName(running) {
  return String(running || "").startsWith("ready/") ? running.slice("ready/".length) : null;
}

// The ready tasks in their saved order, with the running task at the top.
function readyList(names, running) {
  const runningName = runningReadyName(running);
  if (!names.includes(runningName)) return { names, pinned: 0 };
  return { names: [runningName, ...names.filter((name) => name !== runningName)], pinned: 1 };
}

// The order to save after a drag: the running task is only shown at the top while it runs,
// so it keeps the place it has in the saved order and the other tasks take their dragged order.
function orderToSave(draggedNames, savedNames, running) {
  const runningName = runningReadyName(running);
  const savedIndex = savedNames.indexOf(runningName);
  if (savedIndex < 0) return draggedNames;
  const others = draggedNames.filter((name) => name !== runningName);
  others.splice(savedIndex, 0, runningName);
  return others;
}

// Saves the order the ready tasks were dragged into, showing it at once.
async function reorderReady(draggedNames) {
  const { tasks, running } = shell.get();
  const names = orderToSave(draggedNames, tasks.ready, running);
  shell.set((s) => ({ tasks: { ...s.tasks, ready: names } }));
  const data = await window.work.saveReadyOrder(names);
  if (data?.error) say("error", "Error: " + data.error);
  refreshTasks();
}

export function Sidebar() {
  const { tasks, running } = shell.use();
  const ready = readyList(tasks.ready, running);
  const { configured, open } = setup.store.use();
  return html`
    <aside class="col sidebar">
      <div class="col-head">
        <span>Tasks</span>
        <button class="icon-btn" type="button" title="New task" aria-label="New task" onClick=${writing.showStartScreen}>
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5v9M1.5 6h9"/></svg>
        </button>
      </div>
      <${TaskList} status="drafts" names=${tasks.drafts} open=${writing.open} remove=${removeTask} />
      <div class="col-head ready">
        <span>Ready</span>
        <${QueueButton} />
      </div>
      <${TaskList} status="ready" names=${ready.names} pinned=${ready.pinned} open=${testing.open} remove=${removeTask} reorder=${reorderReady} />
      <div class="col-head ready completed">
        <span>Completed</span>
      </div>
      <${TaskList} status="completed" names=${tasks.completed || []} open=${testing.open} />
      ${configured && html`
        <div class="sidebar-foot">
          <button class="secondary" type="button" disabled=${open} onClick=${setup.start}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h7M12.5 4h1M2.5 8h2M7.5 8h6M2.5 12h7M12.5 12h1"/><circle cx="11" cy="4" r="1.5"/><circle cx="6" cy="8" r="1.5"/><circle cx="11" cy="12" r="1.5"/></svg>
            Project setup
          </button>
        </div>
      `}
    </aside>
  `;
}
