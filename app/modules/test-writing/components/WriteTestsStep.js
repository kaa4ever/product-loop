// The "Write failing tests" step. Clicking the icon starts the test writer, or stops it while it works.
// Clicking the rest of the card shows or hides the tests listed below it.
// The step is locked until the "Run test" step has passed. The CSS shows only the icon for the current data-state.
import { html } from "../../../ui/shell.js";
import { onKey, store as testing } from "../../testing/renderer.js";
import { store, toggleWriting, canStart } from "../renderer.js";

const titles = {
  idle: "Write failing tests",
  writing: "Writing failing tests",
  verifying: "Checking that the new tests fail",
  done: "Failing tests written",
  failed: "Failing tests not ready",
};

const testTitles = {
  written: "Written",
  running: "Running",
  red: "Fails as it should",
  passed: "Already passes: it does not test anything new",
  broken: "Fails for the wrong reason",
};

function TestItem({ name, file, scenario, state, reason }) {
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
        <span class="new-test-meta">${file} · ${name}${reason && state !== "red" ? html` — ${reason}` : ""}</span>
      </span>
    </li>
  `;
}

export function WriteTestsStep() {
  const { state, open, tests, note } = store.use();
  testing.use(); // re-render when the "Run test" step changes, which unlocks this one
  const working = state === "writing" || state === "verifying";
  const locked = state === "idle" && !canStart();
  const hasBody = Boolean(note || tests.length);
  const toggle = () => store.set({ open: !open });
  const onClick = () => {
    if (open && String(window.getSelection()).trim()) return;
    toggle();
  };
  const onIconClick = (e) => {
    e.stopPropagation();
    toggleWriting();
  };
  const iconLabel = working ? "Stop writing tests" : locked ? "Run the tests first: they must all pass" : "Write failing tests";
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
        <button type="button" class="step-icon" title=${iconLabel} aria-label=${iconLabel} disabled=${locked} onClick=${onIconClick}>
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
        <h2 class=${working ? "dots" : ""}>${titles[state]}</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && hasBody && html`
        <ul class="suite-list">
          ${tests.map((t) => html`<${TestItem} key=${t.key} ...${t} />`)}
          ${note && html`<li class="suite-note">${note}</li>`}
        </ul>
      `}
    </div>
  `;
}
