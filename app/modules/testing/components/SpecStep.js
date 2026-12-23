// The finished task specification. Clicking the card expands or collapses it.
import { html, markdownToPlainText } from "../../../ui/shell.js";
import { Markdown } from "../../../ui/components/Markdown.js";
import { CopyButton } from "./CopyButton.js";
import { CostLine } from "../../costs/components/CostLine.js";
import { EditButton } from "../../loop/components/EditButton.js";
import { store, onKey } from "../renderer.js";

export function SpecStep() {
  const { spec, specOpen } = store.use();
  // Clicking the card toggles the spec, unless the click ends a text selection inside it.
  const toggle = () => store.set({ specOpen: !specOpen });
  const onClick = () => {
    if (specOpen && String(window.getSelection()).trim()) return;
    toggle();
  };
  return html`
    <div class="step done expandable" role="button" tabindex="0" aria-expanded=${String(specOpen)} onClick=${onClick} onKeyDown=${onKey(toggle)}>
      <div class="step-head">
        <div class="step-icon">
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        </div>
        <h2>Task specification</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${specOpen && html`
        <div class="spec-body">
          <div class="spec-actions">
            <${EditButton} />
            ${spec && html`<${CopyButton} text=${markdownToPlainText(spec)} label="Copy specification" />`}
          </div>
          <${Markdown} class="step-body" text=${spec || "*This task has no specification.*"} />
        </div>
        <${CostLine} phase="specification" withTime=${false} />
      `}
    </div>
  `;
}
