// Task list. Clicking a draft opens it in the editor; clicking a ready task opens its tests.
import { html, shell } from "../shell.js";
import * as writing from "../../modules/writing/renderer.js";
import * as testing from "../../modules/testing/renderer.js";
import { TaskList } from "./TaskList.js";

export function Sidebar() {
  const { tasks } = shell.use();
  return html`
    <aside class="col sidebar">
      <div class="col-head">
        <span>Tasks</span>
        <button class="icon-btn" type="button" title="New task" aria-label="New task" onClick=${writing.newTask}>
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5v9M1.5 6h9"/></svg>
        </button>
      </div>
      <${TaskList} status="drafts" names=${tasks.drafts} open=${writing.open} />
      <div class="col-head ready">
        <span>Ready</span>
        <button class="icon-btn" type="button" title="Run ready tasks" aria-label="Run ready tasks" onClick=${testing.runReady}>
          <svg viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
        </button>
      </div>
      <${TaskList} status="ready" names=${tasks.ready} open=${testing.open} />
    </aside>
  `;
}
