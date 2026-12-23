// The "Code Review" step. Its icon only shows the step's state: the step is run, paused and stopped
// from the loop's play / pause button next to the task title (modules/loop/).
// Clicking the rest of the card shows or hides its items: one status line per review, per writing and checking
// the failing tests that prove its logic issues, and the result as the
// last item ("Approved", "Code Review failed" or "Sent back to Implement", when the task went back to Implement). The details are in the Agent Chat.
// The title stays the same, and the step stays open while it works. Earlier runs (also those saved in the
// task folder) stay listed above the latest one. A step with a finished run (also one sent back, or saved earlier) has a "+ Log details" link at its
// bottom, for the step's agent log.
// The step is locked until the task passed UA Testing.
// The CSS shows only the icon for the current data-state.
import { html, shell } from "../../../ui/shell.js";
import { LogDetails } from "../../../ui/components/LogDetails.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { onKey } from "../../testing/renderer.js";
import { Suite } from "../../testing/components/Suite.js";
import { store as uat } from "../../uat/renderer.js";
import { store, canStart, readLog, openLog } from "../renderer.js";

const results = { done: ["Approved", "passed"], failed: ["Code Review failed", "failed"], "sent-back": ["Sent back to Implement", "returned"] };
const itemNames = { reviewing: "Reviewing", "writing-tests": "Writing failing tests for the issues", "verifying-tests": "Checking that the tests fail", addressing: "Addressing the review", testing: "Running tests", fixing: "Fixing failing tests" };

// The items of one run: one line per round, and the result.
function RunItems({ state, items = [], earlier }) {
  const result = results[state];
  return html`
    <ul class=${earlier ? "suite-list earlier-run" : "suite-list"}>
      ${items.map((i) => html`<${Suite} key=${i.key} name=${itemNames[i.phase]} state=${i.state} />`)}
      ${result && html`<${Suite} key="result" name=${result[0]} state=${result[1]} />`}
    </ul>
  `;
}

export function ReviewStep() {
  const { state, open: opened, items, ran, history } = store.use();
  uat.use(); // re-render when the "UA Testing" step changes, which unlocks this one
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
      id="review-step"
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
        <h2 class=${working ? "dots" : ""}>Code Review</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && history.map((r, i) => html`<${RunItems} key=${i} ...${r} earlier=${ran || i < history.length - 1} />`)}
      ${open && ran && (items.length > 0 || result) && html`<${RunItems} state=${state} items=${items} />`}
      ${open && !working && html`<${CostLine} phase="review" />`}
      ${open && !working && (result || history.length > 0) && html`<${LogDetails} key=${active} load=${readLog} openRaw=${openLog} />`}
    </div>
  `;
}
