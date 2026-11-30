// The "Run test" step. Clicking the card runs the tests, or stops them while they run.
// The CSS shows only the icon for the current data-state. The suites are listed below.
import { html } from "../../../ui/shell.js";
import { store, onKey, toggleTests } from "../renderer.js";
import { Suite } from "./Suite.js";

const testTitles = { idle: "Run test", running: "Running tests", passed: "Test completed", failed: "Test failed" };

export function TestStep() {
  const { testState, suites, suiteNote } = store.use();
  return html`
    <div
      class="step"
      id="test-step"
      data-state=${testState}
      role="button"
      tabindex="0"
      title=${testState === "running" ? "Stop tests" : "Run tests"}
      onClick=${toggleTests}
      onKeyDown=${onKey(toggleTests)}
    >
      <div class="step-head">
        <div class="step-icon">
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </div>
        <h2 class=${testState === "running" ? "dots" : ""}>${testTitles[testState]}</h2>
      </div>
      ${(suiteNote || suites.length > 0) && html`
        <ul class="suite-list" onClick=${(e) => e.stopPropagation()}>
          ${suiteNote
            ? html`<li class="suite-note">${suiteNote}</li>`
            : suites.map((s) => html`<${Suite} key=${s.key} ...${s} />`)}
        </ul>
      `}
    </div>
  `;
}
