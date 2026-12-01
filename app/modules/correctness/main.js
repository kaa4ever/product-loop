// Review correctness: connects the step (correctness.js) to the window.
const { ipcMain } = require("electron");
const { reviewCorrectness, stop, stopAndRollBack } = require("./correctness");
const { registerStepLogs } = require("../../shared/logs");

function register() {
  // Hunts for bugs in a ready task ("ready/name"). See reviewCorrectness for the answer.
  ipcMain.handle("correctness:run", (event, task) =>
    reviewCorrectness(task, (progress) => !event.sender.isDestroyed() && event.sender.send("correctness:progress", progress)),
  );

  ipcMain.handle("correctness:stop", () => {
    stop();
    return {};
  });

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "correctness", "correctness");
}

module.exports = { register, stop, stopAndRollBack };
