// Time, tokens and estimated cost: state and actions for the line of each phase (components/CostLine.js) and the
// Summary in the right sidebar (components/Summary.js). The main process measures and saves them (shared/costs.js).
import { onTaskOpened } from "../testing/renderer.js";
import { createStore, shell } from "../../ui/shell.js";

const api = window.work.costs || {};

const noCosts = { phases: {}, total: { timeMs: 0, input: 0, output: 0, cached: 0, cost: 0 } };

// The costs of `task`, the open task: per phase, and in total.
const store = createStore({ task: null, costs: noCosts });

// The open task's costs, for a component: { phases: { <phase>: costs }, total: costs }.
export function useCosts() {
  const { active } = shell.use();
  const { task, costs } = store.use();
  return task === active ? costs : noCosts;
}

// Loads the costs of `task` again, if it is the open task.
export async function refreshCosts(task = shell.get().active) {
  if (!task || shell.get().active !== task) return;
  const data = await api.read?.(task);
  if (shell.get().active === task) store.set({ task, costs: data?.result || noCosts });
}

// Runs a phase of the loop with work(), and measures it from now until it ends, also when it fails or is paused.
// Resolves with what work() resolves with.
export async function measurePhase(task, phase, work) {
  // Not awaited, so the phase starts right after the loop checked that it is not pausing.
  api.startPhase?.(task, phase);
  try {
    return await work();
  } finally {
    await api.finishPhase?.();
    await refreshCosts(task);
  }
}

onTaskOpened((task) => refreshCosts(task));
