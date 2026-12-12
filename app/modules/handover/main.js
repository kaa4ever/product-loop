// Handover: connects the step (handover.js) to the window.
const { ipcMain } = require("electron");
const { runHandover, readHandover } = require("./handover");

function register() {
  // Runs the handover for a completed task ("completed/name"). See runHandover for the answer.
  ipcMain.handle("handover:run", (_event, task) => runHandover(task));

  // The handover saved for a task: { result: { notes, pullRequest } }, or { result: null } when it has none.
  ipcMain.handle("handover:items", (_event, task) => ({ result: readHandover(task) }));
}

module.exports = { register };
