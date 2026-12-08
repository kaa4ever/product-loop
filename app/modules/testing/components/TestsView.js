// The content area for a ready task: its title with the loop's revert and play buttons, its finished spec, and the
// steps of the loop in order, with the git mini steps between them (modules/git/), Starting services (modules/services/) before the first test run, and the Handover last.
import { html } from "../../../ui/shell.js";
import { store } from "../renderer.js";
import { SpecStep } from "./SpecStep.js";
import { TestStep } from "./TestStep.js";
import { WriteTestsStep } from "../../test-writing/components/WriteTestsStep.js";
import { ImplementStep } from "../../implementation/components/ImplementStep.js";
import { ReviewStep } from "../../review/components/ReviewStep.js";
import { UatStep } from "../../uat/components/UatStep.js";
import { LoopButton } from "../../loop/components/LoopButton.js";
import { RevertButton } from "../../loop/components/RevertButton.js";
import { GitStep } from "../../git/components/GitStep.js";
import { ServicesStep } from "../../services/components/ServicesStep.js";
import { HandoverStep } from "../../handover/components/HandoverStep.js";

export function TestsView() {
  const { title } = store.use();
  return html`
    <div class="view test-view">
      <div class="content-head"><h1>${title}</h1><${RevertButton} /><${LoopButton} /></div>
      <div class="steps">
        <${SpecStep} />
        <${GitStep} id="git-verify-step" step="verify" title="Git: Verifying clean branch" />
        <${ServicesStep} />
        <${TestStep} />
        <${GitStep} id="git-checkout-step" step="checkout" title="Git: Checking out task branch" />
        <${WriteTestsStep} />
        <${GitStep} id="git-commit-tests-step" step="commitTests" title="Git: Committing" />
        <${ImplementStep} />
        <${GitStep} id="git-commit-implement-step" step="commitImpl" title="Git: Committing" />
        <${UatStep} />
        <${ReviewStep} />
        <${GitStep} id="git-merge-step" step="merge" title="Git: Merging to main" />
        <${HandoverStep} />
      </div>
    </div>
  `;
}
