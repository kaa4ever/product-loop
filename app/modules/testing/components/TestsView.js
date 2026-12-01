// The content area for a ready task: its title with the loop's play button, its finished spec,
// the "Run test suite" step, the "Write failing tests" step, the "Implement" step, the "Review" step
// and the "Review correctness" step.
import { html } from "../../../ui/shell.js";
import { store } from "../renderer.js";
import { SpecStep } from "./SpecStep.js";
import { TestStep } from "./TestStep.js";
import { WriteTestsStep } from "../../test-writing/components/WriteTestsStep.js";
import { ImplementStep } from "../../implementation/components/ImplementStep.js";
import { ReviewStep } from "../../review/components/ReviewStep.js";
import { CorrectnessStep } from "../../correctness/components/CorrectnessStep.js";
import { LoopButton } from "../../loop/components/LoopButton.js";

export function TestsView() {
  const { title } = store.use();
  return html`
    <div class="view test-view">
      <div class="content-head"><h1>${title}</h1><${LoopButton} /></div>
      <div class="steps">
        <${SpecStep} />
        <${TestStep} />
        <${WriteTestsStep} />
        <${ImplementStep} />
        <${ReviewStep} />
        <${CorrectnessStep} />
      </div>
    </div>
  `;
}
