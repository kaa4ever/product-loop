// The "Implement" step. Clicking the icon starts the implementer, or stops it while it works.
// Clicking the rest of the card shows or hides its items: one status line per round of writing,
// running tests and fixing. The details are in the Agent Chat.
// The step is locked until the failing tests are written. Once it has failed, its icon does nothing.
// The CSS shows only the icon for the current data-state.
import { html } from "../../../ui/shell.js";
import { onKey } from "../../testing/renderer.js";
import { Suite } from "../../testing/components/Suite.js";
import { store as testWriting } from "../../test-writing/renderer.js";
import { store, toggleImplementing, canStart } from "../renderer.js";

const titles = { idle: "Implement", working: "Implementing", done: "Implemented", failed: "Implementation failed" };
const itemNames = { writing: "Writing source code", testing: "Running tests", fixing: "Fixing failing tests" };

export function ImplementStep() {
  const { state, open, items } = store.use();
  testWriting.use(); // re-render when the "Write failing tests" step changes, which unlocks this one
  const working = state === "working";
  const locked = state === "idle" && !canStart();
  const toggle = () => store.set({ open: !open });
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
          disabled=${locked || state === "done" || state === "failed"}
          onClick=${onIconClick}
        >
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
        <h2 class=${working ? "dots" : ""}>${titles[state]}</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${open && items.length > 0 && html`
        <ul class="suite-list">
          ${items.map((i) => html`<${Suite} key=${i.key} name=${itemNames[i.phase]} state=${i.state} />`)}
        </ul>
      `}
    </div>
  `;
}
