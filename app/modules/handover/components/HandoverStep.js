// The "Handover" step, the last one: the handover notes for the user, as a list. It looks like the task
// specification step, but is expanded by default; clicking the card collapses or expands it. Until the handover
// has run (also while it runs), it shows nothing. The first item links to the task's pull request (opened in
// the browser, see main.js). With no notes and no pull request it says "Nothing to hand over".
// It is not shown for a task completed before this step existed.
// The CSS shows only the icon for the current data-state.
import { html } from "../../../ui/shell.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { onKey } from "../../testing/renderer.js";
import { store } from "../renderer.js";

function Notes({ notes, pullRequest }) {
  if (!notes.length && !pullRequest) return html`<p class="step-body handover-empty">Nothing to hand over</p>`;
  return html`
    <ul class="step-body handover-notes">
      ${pullRequest && html`
        <li key="pull-request" class="handover-pull-request">
          Review and merge the pull request:
          ${" "}<a href=${pullRequest} target="_blank" rel="noreferrer" onClick=${(e) => e.stopPropagation()}>${pullRequest}</a>
        </li>
      `}
      ${notes.map((note, index) => html`<li key=${index}>${note}</li>`)}
    </ul>
  `;
}

export function HandoverStep() {
  const { shown, state, notes, pullRequest, open } = store.use();
  if (!shown) return null;
  // Clicking the card toggles the notes, unless the click ends a text selection inside them.
  const toggle = () => store.set({ open: !open });
  const onClick = () => {
    if (open && String(window.getSelection()).trim()) return;
    toggle();
  };
  return html`
    <div
      class="step expandable"
      id="handover-step"
      data-state=${state}
      role="button"
      tabindex="0"
      aria-expanded=${String(open)}
      onClick=${onClick}
      onKeyDown=${onKey(toggle)}
    >
      <div class="step-head">
        <div class="step-icon">
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        </div>
        <h2 class=${state === "working" ? "dots" : ""}>Handover</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && state === "done" && html`<${Notes} notes=${notes} pullRequest=${pullRequest} />`}
      ${open && state === "done" && html`<${CostLine} phase="handover" />`}
    </div>
  `;
}
