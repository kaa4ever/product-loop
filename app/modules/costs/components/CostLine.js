// The line with a phase's time, tokens and estimated cost, summed over all its runs: above "+ Log details" at the
// bottom of its step, or in that place when the step has no such link. Nothing is shown for a phase without numbers.
import { html } from "../../../ui/shell.js";
import { useCosts } from "../renderer.js";
import { formatTime, formatTokens, formatCost } from "../format.js";

// withTime: false for a phase whose time is not measured (writing the specification).
export function CostLine({ phase, withTime = true }) {
  const costs = useCosts().phases[phase];
  if (!costs) return null;
  const facts = [
    withTime && formatTime(costs.timeMs),
    `${formatTokens(costs.input)} input`,
    `${formatTokens(costs.output)} output`,
    `${formatTokens(costs.cached)} cached`,
    formatCost(costs.cost),
  ];
  return html`<div class="cost-line">${facts.filter(Boolean).join(" · ")}</div>`;
}
