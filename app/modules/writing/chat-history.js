// The chat history of a bug task, kept in its folder (<task folder>/.chat.json, a list of { role, text } with role
// "user" or "assistant"), so a bug draft the user comes back to shows the hunt so far.
// No Electron here, so it can be tested on its own.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath } = require("../../shared/project");

const chatFileName = ".chat.json";

const chatFile = (task) => path.join(taskPath(task), chatFileName);

// The chat of a task ("status/name"); [] when it has none.
function readChat(task) {
  try {
    const chat = JSON.parse(fs.readFileSync(chatFile(task), "utf8"));
    return Array.isArray(chat) ? chat : [];
  } catch {
    return [];
  }
}

// Adds messages ([{ role, text }]) to the end of a task's chat. Messages without text are left out.
function addToChat(task, messages) {
  const added = messages.filter((message) => String(message.text || "").trim());
  fs.writeFileSync(chatFile(task), JSON.stringify([...readChat(task), ...added], null, 2) + "\n");
}

module.exports = { chatFileName, readChat, addToChat };
