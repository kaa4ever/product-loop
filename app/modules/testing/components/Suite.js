// One test suite in the "Run test suite" step, with an icon for its state.
import { html } from "../../../ui/shell.js";

const suiteTitles = { pending: "Not run", running: "Running", passed: "Passed", failed: "Failed", returned: "Sent back" };

export function Suite({ name, state }) {
  return html`
    <li class="suite" data-state=${state} title=${suiteTitles[state]}>
      <span class="suite-icon">
        <svg class="i-pending" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4"/></svg>
        <svg class="i-running" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
        <svg class="i-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        <svg class="i-returned" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L2 5l2.5 2.5"/><path d="M2 5h5.5a2.5 2.5 0 0 1 0 5H6"/></svg>
        <svg class="i-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
      </span>
      <span>${name}</span>
    </li>
  `;
}
