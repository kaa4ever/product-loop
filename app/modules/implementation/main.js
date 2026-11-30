// Implementation: connects the step (implement.js) to the window.
const { ipcMain } = require("electron");
const { implementTask, stop, stopAndRollBack } = require("./implement");

function register() {
  // Implements a ready task ("ready/name"). See implementTask for the answer.
  ipcMain.handle("implementation:run", (event, task) =>
    implementTask(task, (progress) => !event.sender.isDestroyed() && event.sender.send("implementation:progress", progress)),
  );

  ipcMain.handle("implementation:stop", () => {
    stop();
    return {};
  });
}

module.exports = { register, stop, stopAndRollBack };
