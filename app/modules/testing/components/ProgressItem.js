// One progress item under a step's title, with an icon for its state (pending, running, passed or failed).
// Its children, if any, are listed as sub-items below it (for example the suites being run).
import { html } from "../../../ui/shell.js";

const stateTitles = { pending: "Not done", running: "In progress", passed: "Done", failed: "Failed" };

export function ProgressItem({ label, state, children }) {
  const hasChildren = [children].flat(Infinity).some(Boolean);
  return html`
    <li class="progress-item" data-state=${state} title=${stateTitles[state]}>
      <div class="progress-head">
        <span class="suite-icon">
          <svg class="i-pending" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4"/></svg>
          <svg class="i-running" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
          <svg class="i-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="i-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </span>
        <span>${label}</span>
      </div>
      ${hasChildren && html`<ul class="suite-list sub-list">${children}</ul>`}
    </li>
  `;
}
