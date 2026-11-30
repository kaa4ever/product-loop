// Implementation: connects the step (implement.js) to the window.
const { ipcMain } = require("electron");
const { implementTask, stop, stopAndRollBack } = require("./implement");
const { registerStepLogs } = require("../../shared/logs");

function register() {
  // Implements a ready task ("ready/name"). See implementTask for the answer.
  ipcMain.handle("implementation:run", (event, task) =>
    implementTask(task, (progress) => !event.sender.isDestroyed() && event.sender.send("implementation:progress", progress)),
  );

  ipcMain.handle("implementation:stop", () => {
    stop();
    return {};
  });

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "implementation", "implement");
}

module.exports = { register, stop, stopAndRollBack };
