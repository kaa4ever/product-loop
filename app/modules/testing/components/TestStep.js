// The "Run test" step. Clicking the icon runs the tests, or stops them while they run.
// Clicking the rest of the card shows or hides the items listed below it; while the tests run, the step stays open.
// The title stays the same. Once the tests were run, a "Running tests" item lists the suites, and the result is the last item.
// The CSS shows only the icon for the current data-state.
import { html, shell, readOnly } from "../../../ui/shell.js";
import { store, onKey, toggleTests } from "../renderer.js";
import { Suite } from "./Suite.js";
import { ProgressItem } from "./ProgressItem.js";

const results = { passed: "Test completed", failed: "Test failed" };
const progressStates = { idle: "pending", running: "running", passed: "passed", failed: "failed" };

export function TestStep() {
  const { testState, suites, suiteNote, testsOpen, ran } = store.use();
  shell.use();
  const locked = readOnly(); // a completed task: nothing runs
  const running = testState === "running";
  const open = testsOpen || running; // the active step is always open
  const hasSuites = Boolean(suiteNote || suites.length > 0);
  const suiteItems = suiteNote
    ? html`<li class="suite-note">${suiteNote}</li>`
    : suites.map((s) => html`<${Suite} key=${s.key} ...${s} />`);
  // Clicking the card shows or hides the items, unless the step is running or the click ends a text selection inside it.
  const toggle = () => {
    if (!running) store.set({ testsOpen: !testsOpen });
  };
  const onClick = () => {
    if (open && String(window.getSelection()).trim()) return;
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
      aria-expanded=${String(open)}
      onClick=${onClick}
      onKeyDown=${onKey(toggle)}
    >
      <div class="step-head">
        <button
          type="button"
          class="step-icon"
          title=${testState === "running" ? "Stop tests" : "Run tests"}
          aria-label=${testState === "running" ? "Stop tests" : "Run tests"}
          disabled=${locked}
          onClick=${onIconClick}
        >
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
        <h2 class=${running ? "dots" : ""}>Run test</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && ran && html`
        <ul class="suite-list">
          <${ProgressItem} label="Running tests" state=${progressStates[testState]}>${hasSuites && suiteItems}<//>
          ${results[testState] && html`<${ProgressItem} label=${results[testState]} state=${testState} />`}
        </ul>
      `}
      ${open && !ran && hasSuites && html`<ul class="suite-list">${suiteItems}</ul>`}
    </div>
  `;
}
