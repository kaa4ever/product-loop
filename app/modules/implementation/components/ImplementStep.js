// The "Implement" step. Its icon only shows the step's state: the step is run, paused and stopped
// from the loop's play / pause button next to the task title (modules/loop/).
// Clicking the rest of the card shows or hides its items: one status line per round of writing,
// running tests, fixing and the test writer checking tests, and the result as the last item. The details are in the Agent Chat.
// The title stays the same, and the step stays open while it works. Earlier runs (also those saved in the
// task folder) stay listed above the latest one. A step with a finished run (also one sent back, or saved earlier) has a "+ Log details" link at its
// bottom, for the step's agent log.
// A run that builds a reviewer's findings starts with a "Sent back by Code Review" (or UA Testing) item,
// and while it works the title has the same line below it.
// The step is locked until the failing tests are written.
// The CSS shows only the icon for the current data-state.
import { html, shell } from "../../../ui/shell.js";
import { LogDetails } from "../../../ui/components/LogDetails.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { onKey } from "../../testing/renderer.js";
import { Suite } from "../../testing/components/Suite.js";
import { store as testWriting } from "../../test-writing/renderer.js";
import { store, canStart, readLog, openLog, reviewerNames } from "../renderer.js";

const results = { done: ["Implemented", "passed"], failed: ["Implementation failed", "failed"] };
const itemNames = { writing: "Writing source code", testing: "Running tests", fixing: "Fixing failing tests", "checking-tests": "Test writer checking tests" };

// The items of one run: one line per round, and the result.
function RunItems({ state, items = [], sentBackBy, earlier }) {
  const result = results[state];
  return html`
    <ul class=${earlier ? "suite-list earlier-run" : "suite-list"}>
      ${reviewerNames[sentBackBy] && html`<${Suite} key="sent-back" name=${`Sent back by ${reviewerNames[sentBackBy]}`} state="returned" />`}
      ${items.map((i) => html`<${Suite} key=${i.key} name=${itemNames[i.phase]} state=${i.state} />`)}
      ${result && html`<${Suite} key="result" name=${result[0]} state=${result[1]} />`}
    </ul>
  `;
}

export function ImplementStep() {
  const { state, open: opened, items, ran, history, sentBackBy } = store.use();
  testWriting.use(); // re-render when the "Write failing tests" step changes, which unlocks this one
  const { active } = shell.use();
  const working = state === "working";
  const open = opened || working; // the active step is always open
  const locked = state === "idle" && !canStart();
  const result = results[state];
  const toggle = () => {
    if (!working) store.set({ open: !opened });
  };
  const onClick = () => {
    if (open && String(window.getSelection()).trim()) return;
    toggle();
  };
  return html`
    <div
      class="step expandable"
      id="implement-step"
      data-state=${locked ? "locked" : state}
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
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </div>
        <div class="step-titles">
          <h2 class=${working ? "dots" : ""}>Implement</h2>
          ${state !== "done" && reviewerNames[sentBackBy] && html`<p class="step-subtitle">Sent back by ${reviewerNames[sentBackBy]}</p>`}
        </div>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && history.map((r, i) => html`<${RunItems} key=${i} ...${r} earlier=${ran || i < history.length - 1} />`)}
      ${open && ran && (items.length > 0 || result) && html`<${RunItems} state=${state} items=${items} sentBackBy=${sentBackBy} />`}
      ${open && !working && html`<${CostLine} phase="implement" />`}
      ${open && !working && (result || history.length > 0) && html`<${LogDetails} key=${active} load=${readLog} openRaw=${openLog} />`}
    </div>
  `;
}
