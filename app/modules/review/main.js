// Code Review: connects the step (review.js) to the window.
const { ipcMain } = require("electron");
const { reviewTask, stop, stopAndRollBack } = require("./review");
const { registerStepLogs } = require("../../shared/logs");

function register() {
  // Reviews a ready task ("ready/name"). See reviewTask for the answer.
  ipcMain.handle("review:run", (event, task) =>
    reviewTask(task, (progress) => !event.sender.isDestroyed() && event.sender.send("review:progress", progress)),
  );

  ipcMain.handle("review:stop", () => {
    stop();
    return {};
  });

  // The step's log and its saved items, per task.
  registerStepLogs(ipcMain, "review", "review");
}

module.exports = { register, stop, stopAndRollBack };
