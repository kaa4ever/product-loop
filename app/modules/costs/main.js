// Time, tokens and estimated cost per phase: connects the measuring (shared/costs.js) to the window.
const { ipcMain } = require("electron");
const { startPhase, finishPhase, readCosts } = require("../../shared/costs");
const { taskExists } = require("../../shared/project");

function register() {
  // The loop starts and finishes the phases it runs, so their time includes the services started for them.
  ipcMain.handle("costs:start-phase", (_event, task, phase) => startPhase(task, phase));
  ipcMain.handle("costs:finish-phase", () => finishPhase());

  // A task's costs: { result: { phases, total } } (see readCosts), or { result: null } for a task that does not exist.
  ipcMain.handle("costs:read", (_event, task) => ({ result: taskExists(task) ? readCosts(task) : null }));
}

module.exports = { register, finishPhase };
