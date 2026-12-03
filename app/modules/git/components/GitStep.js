// A git mini step in the loop ("Git: Verifying clean branch", "Git: Committing", ...): half the height of
// a regular step, with an icon for its state, and a muted line for what it did or the error it hit.
// Like the other steps, it is run from the loop's play button next to the task title (modules/loop/).
import { html } from "../../../ui/shell.js";
import { store } from "../renderer.js";

export function GitStep({ id, step, title }) {
  const s = store.use();
  const state = s[step];
  const line = state === "failed" ? s.errors[step] : state === "done" ? s.notes[step] : null;
  return html`
    <div class="step mini" id=${id} data-state=${state}>
      <div class="step-head">
        <div class="step-icon">
          <svg class="icon-idle" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="2"/><path d="M6 1v3M6 8v3"/></svg>
          <svg class="icon-working" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </div>
        <h2>${title}</h2>
        ${line && html`<span class="mini-note" title=${line}>${line}</span>`}
      </div>
    </div>
  `;
}
