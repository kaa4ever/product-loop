// UA Testing: connects the step (uat.js) to the window.
const { ipcMain } = require("electron");
const { runUat, stop, stopAndRollBack } = require("./uat");
const { registerStepLogs } = require("../../shared/logs");

function register() {
  // Hunts for bugs in a ready task ("ready/name"). See runUat for the answer.
  ipcMain.handle("uat:run", (event, task) =>
    runUat(task, (progress) => !event.sender.isDestroyed() && event.sender.send("uat:progress", progress)),
  );

  ipcMain.handle("uat:stop", () => {
    stop();
    return {};
  });

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "uat", "uat");
}

module.exports = { register, stop, stopAndRollBack };
