// The Summary below Commits in the right sidebar: the time, tokens and estimated cost of all phases of the open task
// together. A task without any numbers shows zeros. The time of writing the specification is not measured.
import { useEffect } from "preact/hooks";
import { html, shell } from "../../../ui/shell.js";
import { useCosts, refreshCosts } from "../renderer.js";
import { formatTime, formatTokens, formatCost } from "../format.js";

export function Summary() {
  const { active } = shell.use();
  const { total } = useCosts();
  // Load the costs of the task that is open (also when the running task is opened again).
  useEffect(() => {
    refreshCosts(active);
  }, [active]);
  return html`
    <section class="cost-summary">
      <div class="col-head"><span>Summary</span></div>
      <ul>
        <li>Total time: ${formatTime(total.timeMs)}</li>
        <li>Tokens Input: ${formatTokens(total.input)}</li>
        <li>Tokens Output: ${formatTokens(total.output)}</li>
        <li>Tokens Cached: ${formatTokens(total.cached)}</li>
        <li>Estimated cost: ${formatCost(total.cost)}</li>
      </ul>
    </section>
  `;
}
