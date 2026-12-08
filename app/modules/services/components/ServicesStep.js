// "Starting services", the mini step before Run test suite: the services the tests need are checked, and started
// when down. While it works, the line names the service it is on; afterwards, what it started, or the error.
import { html } from "../../../ui/shell.js";
import { MiniStep } from "../../../ui/components/MiniStep.js";
import { store } from "../renderer.js";

export function ServicesStep() {
  const { state, line } = store.use();
  return html`<${MiniStep} id="services-step" state=${state} title="Starting services" line=${state === "idle" ? null : line} />`;
}
