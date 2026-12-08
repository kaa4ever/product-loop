// The Follow up button next to the checkmark in a completed task's title. It starts a new draft in the editor
// that follows up the task (see followUp). Only shown on a completed task, and disabled while Claude is working.
import { html, shell, readOnly } from "../../../ui/shell.js";
import { followUp } from "../renderer.js";

export function FollowUpButton() {
  const { busy, active } = shell.use();
  if (!readOnly()) return null;
  const label = "Create follow-up task";
  return html`
    <button type="button" class="follow-up-button" title=${label} aria-label=${label} disabled=${busy} onClick=${() => followUp(active)}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14V2"/><path d="M4 9c0-2.5 2-4 5-4h3.5"/><path d="M10 2.5L12.5 5 10 7.5"/></svg>
    </button>
  `;
}
