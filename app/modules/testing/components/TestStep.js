// The "Run test" step. Clicking the icon runs the tests, or stops them while they run.
// Clicking the rest of the card shows or hides the suites listed below it.
// The CSS shows only the icon for the current data-state.
import { html } from "../../../ui/shell.js";
import { store, onKey, toggleTests } from "../renderer.js";
import { Suite } from "./Suite.js";

const testTitles = { idle: "Run test", running: "Running tests", passed: "Test completed", failed: "Test failed" };

export function TestStep() {
  const { testState, suites, suiteNote, testsOpen } = store.use();
  const hasSuites = Boolean(suiteNote || suites.length > 0);
  // Clicking the card shows or hides the suites, unless the click ends a text selection inside it.
  const toggle = () => store.set({ testsOpen: !testsOpen });
  const onClick = () => {
    if (testsOpen && String(window.getSelection()).trim()) return;
    toggle();
  };
  // Only the icon runs or stops the tests.
  const onIconClick = (e) => {
    e.stopPropagation();
    toggleTests();
  };
  return html`
    <div
      class="step expandable"
      id="test-step"
      data-state=${testState}
      role="button"
      tabindex="0"
      aria-expanded=${String(testsOpen)}
      onClick=${onClick}
      onKeyDown=${onKey(toggle)}
    >
      <div class="step-head">
        <button
          type="button"
          class="step-icon"
          title=${testState === "running" ? "Stop tests" : "Run tests"}
          aria-label=${testState === "running" ? "Stop tests" : "Run tests"}
          onClick=${onIconClick}
        >
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
        <h2 class=${testState === "running" ? "dots" : ""}>${testTitles[testState]}</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${testsOpen && hasSuites && html`
        <ul class="suite-list">
          ${suiteNote
            ? html`<li class="suite-note">${suiteNote}</li>`
            : suites.map((s) => html`<${Suite} key=${s.key} ...${s} />`)}
        </ul>
      `}
    </div>
  `;
}
