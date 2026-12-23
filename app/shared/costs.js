// What each phase of a task took: its time, the tokens its agents used and their estimated cost.
// Kept per phase in <task folder>/logs/<phase>.costs.json: { runs: [{ timeMs, input, output, cached, cost }] }.
// Runs are added, never replaced, so a phase that ran several times counts every run. Runs from before this
// file existed have no numbers, and are not read from the agents' logs either.
// One phase of the loop is measured at a time, from startPhase() to finishPhase(). Meanwhile, each agent run that
// ends adds the numbers Claude Code reported (addAgentUsage). An agent that was stopped or crashed reports none.
// Writing the specification has no start or end: its agent runs are saved with saveRun(), without a time.
// No Electron here.
const fs = require("node:fs");
const path = require("node:path");
const { taskExists } = require("./project");
const { logsDir } = require("./logs");

const specificationPhase = "specification";
const phases = [specificationPhase, "test", "write-tests", "implement", "uat", "review", "handover"];
const noCosts = { timeMs: 0, input: 0, output: 0, cached: 0, cost: 0 };

const costsFileName = (phase) => `${phase}.costs.json`;
// Relative to the task folder.
const specificationCostsFile = path.join("logs", costsFileName(specificationPhase));
const costsFile = (task, phase) => path.join(logsDir(task), costsFileName(phase));

let measured = null; // the phase that runs, if any: { task, phase, startedAt, usages }

const sumCosts = (list) =>
  list.reduce((total, costs) => Object.fromEntries(Object.keys(noCosts).map((key) => [key, total[key] + (costs[key] || 0)])), noCosts);

function readRuns(task, phase) {
  try {
    const data = JSON.parse(fs.readFileSync(costsFile(task, phase), "utf8"));
    return Array.isArray(data?.runs) ? data.runs : [];
  } catch {
    return [];
  }
}

// Adds a run of a phase, with what each of its agents used: [{ input, output, cached, cost }].
// Writing never throws: numbers that cannot be saved must not stop the task.
function saveRun(task, phase, usages, timeMs = 0) {
  if (!phases.includes(phase) || !taskExists(task)) return;
  const runs = [...readRuns(task, phase), { ...sumCosts(usages), timeMs }];
  try {
    fs.mkdirSync(logsDir(task), { recursive: true });
    fs.writeFileSync(costsFile(task, phase), JSON.stringify({ runs }, null, 2) + "\n");
  } catch {
    // The numbers could not be saved: go on without them.
  }
}

function startPhase(task, phase) {
  measured = { task, phase, startedAt: Date.now(), usages: [] };
}

// Counts what an agent run used, when it belongs to the phase that is measured.
function addAgentUsage(task, phase, usage) {
  if (measured?.task === task && measured.phase === phase) measured.usages.push(usage);
}

// Saves the measured phase's run. Does nothing when no phase is measured.
function finishPhase() {
  if (!measured) return;
  const { task, phase, startedAt, usages } = measured;
  measured = null;
  saveRun(task, phase, usages, Date.now() - startedAt);
}

// The costs of a task ("status/name"): { phases: { <phase>: costs }, total: costs }, each summed over all runs.
// A phase without any finished run is left out.
function readCosts(task) {
  const finished = phases.map((phase) => [phase, readRuns(task, phase)]).filter(([, runs]) => runs.length);
  const perPhase = Object.fromEntries(finished.map(([phase, runs]) => [phase, sumCosts(runs)]));
  return { phases: perPhase, total: sumCosts(Object.values(perPhase)) };
}

module.exports = { specificationPhase, specificationCostsFile, saveRun, startPhase, addAgentUsage, finishPhase, readCosts };
