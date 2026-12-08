// The edit button left of the Copy button in the expanded task specification, on a ready task. It puts the
// task back in drafts and opens its spec in the editor (see editTask). Not shown on a completed task, and
// disabled while a loop runs or Claude is working.
import { html, shell, readOnly } from "../../../ui/shell.js";
import { store, editTask } from "../renderer.js";

export function EditButton() {
  const { running } = store.use();
  const { busy, running: loop } = shell.use();
  if (readOnly()) return null;
  const label = "Edit specification";
  // The button sits inside a clickable card: its clicks and keys must not reach the card.
  const onClick = (e) => {
    e.stopPropagation();
    editTask();
  };
  return html`
    <button type="button" class="edit-button" title=${label} aria-label=${label} disabled=${running || Boolean(loop) || busy} onClick=${onClick} onKeyDown=${(e) => e.stopPropagation()}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/></svg>
    </button>
  `;
}
