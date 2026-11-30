// The content area for a ready task: its finished spec and the "Run test" step.
import { html } from "../../../ui/shell.js";
import { store } from "../renderer.js";
import { SpecStep } from "./SpecStep.js";
import { TestStep } from "./TestStep.js";

export function TestsView() {
  const { title } = store.use();
  return html`
    <div class="view test-view">
      <div class="content-head"><h1>${title}</h1></div>
      <div class="steps">
        <${SpecStep} />
        <${TestStep} />
      </div>
    </div>
  `;
}
