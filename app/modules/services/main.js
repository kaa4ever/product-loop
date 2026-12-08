// Starting services: the mini step of the loop that makes sure the services the tests need (a Docker daemon,
// a database container, ...) are running, before the first test run and again before each later step that runs
// the tests. The services are set in the project setup wizard; the work is done by shared/services.js.
const { ipcMain } = require("electron");
const { readConfig, projectDir } = require("../../shared/project");
const { ensureServices } = require("../../shared/services");

let current = null; // the running check, if any: { done, stop }

function register() {
  // Checks the configured services and starts those that are down. Resolves with
  // { result: { checked, started } }, { stopped: true } or { error }. Progress goes out as "services:progress".
  ipcMain.handle("services:ensure", async (event) => {
    if (current) return { error: "The services are already being checked." };
    const send = (progress) => !event.sender.isDestroyed() && event.sender.send("services:progress", progress);
    const run = ensureServices(readConfig()?.services || [], { cwd: projectDir(), onEvent: send });
    current = run;
    try {
      return { result: await run.done };
    } catch (e) {
      return e.stopped ? { stopped: true } : { error: e.message };
    } finally {
      current = null;
    }
  });

  ipcMain.handle("services:stop", () => {
    stop();
    return {};
  });
}

// Stops the running check or start command, if any. The services that are already up keep running.
function stop() {
  current?.stop();
}

module.exports = { register, stop };
