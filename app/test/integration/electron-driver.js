// Runs in Electron for electron-app.js: starts the real app (main.js) with a hidden window and its own user data
// folder (USER_DATA_DIR), and does in that window what the test asks for, one message at a time:
//   { script }           evaluates JavaScript in the window and answers its result.
//   { selector, files }  picks files in a file input, as the file dialog does.
// Answers { result } or { error }. Sends { ready: true } once the window has loaded.
const { app, BrowserWindow } = require("electron");

app.setPath("userData", process.env.USER_DATA_DIR);
// Lets a test read the pixels of an image the window shows from a file.
app.commandLine.appendSwitch("allow-file-access-from-files");
app.dock?.hide();

const window = new Promise((resolve) => {
  app.once("browser-window-created", (_event, win) => {
    win.hide();
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once("did-finish-load", () => resolve(win));
  });
});

async function pickFiles(win, selector, files) {
  const devtools = win.webContents.debugger;
  if (!devtools.isAttached()) devtools.attach();
  const { root } = await devtools.sendCommand("DOM.getDocument");
  const { nodeId } = await devtools.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`No file input ${selector} in the window`);
  await devtools.sendCommand("DOM.setFileInputFiles", { nodeId, files });
}

process.on("message", async ({ script, selector, files }) => {
  try {
    const win = await window;
    const result = script ? await win.webContents.executeJavaScript(script) : await pickFiles(win, selector, files);
    process.send({ result });
  } catch (e) {
    process.send({ error: e.message });
  }
});
process.on("disconnect", () => app.exit(0)); // the test is gone

require("../../main");
window.then(() => process.send({ ready: true }));
