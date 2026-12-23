// The "Run test suite" step. Its icon only shows the step's state: the tests are run, paused and stopped
// from the loop's play / pause button next to the task title (modules/loop/).
// Clicking the rest of the card shows or hides the items listed below it; while the tests run, the step stays open.
// The title stays the same. Once the tests were run, a "Running tests" item lists the suites, and the result is the last item.
// Earlier runs (also those saved in the task folder) stay listed above the latest one.
// A passed or failed step has a "+ Log details" link at its bottom, for the step's agent log.
// The CSS shows only the icon for the current data-state.
import { html, shell } from "../../../ui/shell.js";
import { LogDetails } from "../../../ui/components/LogDetails.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { store, onKey, readLog, openLog } from "../renderer.js";
import { Suite } from "./Suite.js";
import { ProgressItem } from "./ProgressItem.js";

const results = { passed: "Test completed", failed: "Test failed" };
const progressStates = { idle: "pending", running: "running", passed: "passed", failed: "failed" };

// The items of one run: "Running tests" with its suites, and the result.
function RunItems({ testState, suites = [], children, earlier }) {
  const suiteItems = children ?? suites.map((s) => html`<${Suite} key=${s.key} ...${s} />`);
  return html`
    <ul class=${earlier ? "suite-list earlier-run" : "suite-list"}>
      <${ProgressItem} label="Running tests" state=${progressStates[testState] || "pending"}>${suiteItems}<//>
      ${results[testState] && html`<${ProgressItem} label=${results[testState]} state=${testState} />`}
    </ul>
  `;
}

export function TestStep() {
  const { testState, suites, suiteNote, testsOpen, ran, history } = store.use();
  const { active } = shell.use();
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
        <div class="step-icon">
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </div>
        <h2 class=${running ? "dots" : ""}>Run test suite</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && history.map((r, i) => html`<${RunItems} key=${i} ...${r} earlier=${ran || i < history.length - 1} />`)}
      ${open && ran && html`<${RunItems} testState=${testState}>${hasSuites && suiteItems}<//>`}
      ${open && !ran && hasSuites && html`<ul class="suite-list">${suiteItems}</ul>`}
      ${open && !running && html`<${CostLine} phase="test" />`}
      ${open && !running && (results[testState] || history.length > 0) && html`<${LogDetails} key=${active} load=${readLog} openRaw=${openLog} />`}
    </div>
  `;
}
