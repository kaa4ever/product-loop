// Runs the real app in Electron for the integration tests that need a real window, such as whether it can display
// an image. startApp(projectDir) opens the project in a hidden window (see electron-driver.js) and resolves with:
//   run(fn, ...args)            runs a function in the window and resolves with its result.
//   pickFiles(selector, files)  picks files in a file input of the window.
//   close()                     stops the app.
// Call installFakeClaude() first: the app gets this process's environment.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function startApp(projectDir) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-user-data-"));
  const env = { ...process.env, USER_DATA_DIR: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [path.join(__dirname, "electron-driver.js"), "--project", projectDir], {
    env,
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let errors = "";
  child.stderr.on("data", (data) => (errors += data));
  const exited = new Promise((resolve) => child.once("close", resolve));

  // The app's next message; fails when it stops instead.
  async function answer() {
    const stopped = exited.then(() => {
      throw new Error(`The app stopped: ${errors}`);
    });
    const [message] = await Promise.race([once(child, "message"), stopped]);
    if (message.error) throw new Error(message.error);
    return message.result;
  }

  function ask(message) {
    const answered = answer();
    child.send(message);
    return answered;
  }

  async function close() {
    child.kill("SIGKILL");
    await exited;
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5 });
  }

  try {
    await answer(); // ready
  } catch (e) {
    await close();
    throw e;
  }
  return {
    run: (fn, ...args) => ask({ script: `(${fn})(...${JSON.stringify(args)})` }),
    pickFiles: (selector, files) => ask({ selector, files }),
    close,
  };
}

module.exports = { startApp };
