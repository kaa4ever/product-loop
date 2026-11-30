// The "Implement" step. Clicking the icon starts the implementer, or stops it while it works.
// Clicking the rest of the card shows or hides its items: one status line per round of writing,
// running tests and fixing, and the result as the last item. The details are in the Agent Chat.
// The title stays the same, and the step stays open while it works.
// The step is locked until the failing tests are written. Once it has failed, its icon does nothing.
// The CSS shows only the icon for the current data-state.
import { html, shell, readOnly } from "../../../ui/shell.js";
import { onKey } from "../../testing/renderer.js";
import { Suite } from "../../testing/components/Suite.js";
import { store as testWriting } from "../../test-writing/renderer.js";
import { store, toggleImplementing, canStart } from "../renderer.js";

const results = { done: ["Implemented", "passed"], failed: ["Implementation failed", "failed"] };
const itemNames = { writing: "Writing source code", testing: "Running tests", fixing: "Fixing failing tests" };

export function ImplementStep() {
  const { state, open: opened, items } = store.use();
  testWriting.use(); // re-render when the "Write failing tests" step changes, which unlocks this one
  shell.use();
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
  const onIconClick = (e) => {
    e.stopPropagation();
    toggleImplementing();
  };
  const iconLabel = {
    idle: locked ? "Write the failing tests first" : "Implement",
    working: "Stop implementing and roll back the code",
    done: "Implemented",
    failed: "Implementation failed",
  }[state];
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
        <button
          type="button"
          class="step-icon"
          title=${iconLabel}
          aria-label=${iconLabel}
          disabled=${locked || readOnly() || state === "done" || state === "failed"}
          onClick=${onIconClick}
        >
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
        <h2 class=${working ? "dots" : ""}>Implement</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && (items.length > 0 || result) && html`
        <ul class="suite-list">
          ${items.map((i) => html`<${Suite} key=${i.key} name=${itemNames[i.phase]} state=${i.state} />`)}
          ${result && html`<${Suite} key="result" name=${result[0]} state=${result[1]} />`}
        </ul>
      `}
    </div>
  `;
}
