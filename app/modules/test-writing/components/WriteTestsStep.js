// The "Write failing tests" step. Its icon only shows the step's state: the step is run, paused and stopped
// from the loop's play / pause button next to the task title (modules/loop/).
// Clicking the rest of the card shows or hides the items listed below it; while it works, the step stays open.
// The title stays the same. Its progress items ("Writing failing tests", "Checking that the new tests fail")
// both list the tests, and the result is the last item. Earlier runs (also those saved in the task folder) stay
// listed above the latest one. A step with a finished run (also one sent back, or saved earlier) has a "+ Log details" link at its bottom, for the step's agent log.
// The step is locked until the "Run test suite" step has passed. The CSS shows only the icon for the current data-state.
import { html, shell } from "../../../ui/shell.js";
import { LogDetails } from "../../../ui/components/LogDetails.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { onKey, store as testing } from "../../testing/renderer.js";
import { ProgressItem } from "../../testing/components/ProgressItem.js";
import { store, canStart, readLog, openLog } from "../renderer.js";

const results = { done: ["Failing tests written", "passed"], failed: ["Failing tests not ready", "failed"] };
// A run that succeeded without tests: the task is purely visual, or the suites cannot test it.
const resultOf = (state, tests) => (state === "done" && !tests.length ? ["Failing tests not needed", "passed"] : results[state]);
// The state of a progress item: running while its phase works, and pending when the run was stopped there.
const phaseStates = { writing: "running", verifying: "running", done: "passed", failed: "failed", idle: "pending" };

const testTitles = {
  written: "Written",
  running: "Running",
  red: "Fails as it should",
  passed: "Already passes: it does not test anything new",
  broken: "Fails for the wrong reason",
};

function TestItem({ name, file, scenario, change, state, reason }) {
  return html`
    <li class="suite new-test" data-state=${state} title=${testTitles[state]}>
      <span class="suite-icon">
        <svg class="i-written" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4"/></svg>
        <svg class="i-running" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
        <svg class="i-red" viewBox="0 0 12 12" fill="currentColor"><circle cx="6" cy="6" r="3.2"/></svg>
        <svg class="i-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        <svg class="i-broken" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 2.5v4.2M6 9.3v.1"/></svg>
      </span>
      <span class="new-test-text">
        <span>${scenario || name}</span>
        <span class="new-test-meta">${change === "updated" ? "Updated · " : ""}${file} · ${name}${reason && state !== "red" ? html` — ${reason}` : ""}</span>
      </span>
    </li>
  `;
}

// The items of one run: its progress items with the tests, and the result. Before a run, just the tests.
function RunItems({ state, phase, tests = [], note, earlier }) {
  return html`
    <ul class=${earlier ? "suite-list earlier-run" : "suite-list"}>
      ${phase
        ? html`
            <${ProgressItem} label="Writing failing tests" state=${phase === "verifying" ? "passed" : phaseStates[state]}>
              ${tests.map((t) => html`<${TestItem} key=${t.key} ...${t} state="written" />`)}
              ${note && html`<li class="suite-note">${note}</li>`}
            <//>
            ${phase === "verifying" && html`
              <${ProgressItem} label="Checking that the new tests fail" state=${phaseStates[state]}>
                ${tests.map((t) => html`<${TestItem} key=${t.key} ...${t} />`)}
              <//>
            `}
            ${results[state] && html`<${ProgressItem} label=${resultOf(state, tests)[0]} state=${resultOf(state, tests)[1]} />`}
          `
        : html`
            ${tests.map((t) => html`<${TestItem} key=${t.key} ...${t} />`)}
            ${note && html`<li class="suite-note">${note}</li>`}
          `}
    </ul>
  `;
}

export function WriteTestsStep() {
  const { state, phase, open: opened, tests, note, history } = store.use();
  testing.use(); // re-render when the "Run test suite" step changes, which unlocks this one
  const { active } = shell.use();
  const working = state === "writing" || state === "verifying";
  const open = opened || working; // the active step is always open
  const locked = state === "idle" && !canStart();
  const hasBody = Boolean(phase || note || tests.length);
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
      id="write-tests-step"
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
        <h2 class=${working ? "dots" : ""}>Write failing tests</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && history.map((r, i) => html`<${RunItems} key=${i} ...${r} earlier=${hasBody || i < history.length - 1} />`)}
      ${open && hasBody && html`<${RunItems} state=${state} phase=${phase} tests=${tests} note=${note} />`}
      ${open && !working && html`<${CostLine} phase="write-tests" />`}
      ${open && !working && (results[state] || history.length > 0) && html`<${LogDetails} key=${active} load=${readLog} openRaw=${openLog} />`}
    </div>
  `;
}
