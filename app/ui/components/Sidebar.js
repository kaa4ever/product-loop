// Task list. Clicking a draft opens it in the editor; clicking a ready task opens its tests.
// Completed tasks open read-only, and cannot be deleted.
// "Project setup" at the bottom opens the setup wizard again once it has been saved.
import { html, shell, show, say, clearMessages, refreshTasks } from "../shell.js";
import * as writing from "../../modules/writing/renderer.js";
import * as testing from "../../modules/testing/renderer.js";
import * as setup from "../../modules/setup/renderer.js";
import { TaskList } from "./TaskList.js";

// Deletes a task after the main process has asked the user to confirm. If it was open,
// the content area goes back to empty.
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

export function Sidebar() {
  const { tasks } = shell.use();
  const { configured, open } = setup.store.use();
  return html`
    <aside class="col sidebar">
      <div class="col-head">
        <span>Tasks</span>
        <button class="icon-btn" type="button" title="New task" aria-label="New task" onClick=${writing.newTask}>
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5v9M1.5 6h9"/></svg>
        </button>
      </div>
      <${TaskList} status="drafts" names=${tasks.drafts} open=${writing.open} remove=${removeTask} />
      <div class="col-head ready">
        <span>Ready</span>
        <button class="icon-btn" type="button" title="Run ready tasks" aria-label="Run ready tasks" onClick=${testing.runReady}>
          <svg viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
        </button>
      </div>
      <${TaskList} status="ready" names=${tasks.ready} open=${testing.open} remove=${removeTask} />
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
