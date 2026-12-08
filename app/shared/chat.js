// The prompt for a question the user types in the chat, shared by the modules without a chat prompt of their own
// (the spec editor has prompts/1-1-specification-chat.md).
const fs = require("node:fs");
const path = require("node:path");

const chatPromptFile = path.join(__dirname, "..", "..", "prompts", "0-chat-question.md");

// context: what Claude should know besides the conversation so far, e.g. the spec. May be "".
function chatPrompt(question, context = "") {
  return fs.readFileSync(chatPromptFile, "utf8")
    .replace("{{context}}", () => (context.trim() ? context.trim() + "\n\n" : ""))
    .replace("{{question}}", () => question);
}

module.exports = { chatPrompt };
