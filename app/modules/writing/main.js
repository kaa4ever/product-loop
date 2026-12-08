// Writing tasks: the specification editor, images, Claude's review of a submitted spec,
// merging the user's answers to Claude's questions into the spec, and verifying the result.
// The review and the merge are done by the "writer" agent (shared/agents.js). Each task has its own
// writer conversation: the spec is saved as <task folder>/1-specification.md, the session id in .session.
// When the writer is done (no questions, or the answers are merged), the "spec-verifier" agent re-reads
// the spec and the agreed answers in a fresh conversation, looking for contradictions and ambiguities.
// Its questions are asked in the chat too, and it merges the answers. A verified spec moves to ready only when
// the user clicks Save and close.
// A Sentry issue link pasted in the chat is fetched by the app (shared/sentry.js), and the writer writes a
// bug-fix spec from the issue data, which the window then submits like any other spec.
// A follow-up task starts from a completed task (shared/follow-up.js): the link is saved with the new draft, and the
// writer is told where to find the specs and logs of the completed tasks it follows up.
const { ipcMain, dialog, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { agent, webTools } = require("../../shared/agents");
const { statuses, dataDir, tasksDir, taskPath, taskExists, moveToBottomOfReady } = require("../../shared/project");
const { specFileName, readSpec } = require("../../shared/spec");
const { findSentryLinks, fetchSentryIssue } = require("../../shared/sentry");
const { readSentryToken } = require("../../shared/secrets");
const { sentrySpecPrompt } = require("./sentry-spec-prompt");
const { isCompletedTask, setFollowUpOf, followUpOf, followUpChain, chainFrom, withFollowUpContext } = require("../../shared/follow-up");

const rootDir = path.join(__dirname, "..", "..", "..");
// "Something new" opens this template in the editor (based on the Confluence page "Deliverable Template").
const newTaskTemplate = path.join(rootDir, "templates", "task-template.md");
const chatPromptFile = path.join(rootDir, "prompts", "1-1-specification-chat.md");
const reviewPromptFile = path.join(rootDir, "prompts", "1-2-specification-review.md");
const mergePromptFile = path.join(rootDir, "prompts", "1-3-specification-merge.md");
const verifyPromptFile = path.join(rootDir, "prompts", "1-4-specification-verification.md");
const clarifyPromptFile = path.join(rootDir, "prompts", "1-5-specification-clarification-merge.md");
const noSentryTokenMessage = "Sentry debugging needs a token. Add one in Project setup → Sentry.";
const agents = { writer: agent("writer"), verifier: agent("spec-verifier") };

// Shape of Claude's answer when it reviews a submitted specification.
const reviewSchema = {
  type: "object",
  properties: {
    needs_more_info: { type: "boolean" },
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: { section: { type: "string" }, question: { type: "string" } },
        required: ["section", "question"],
      },
    },
    message: { type: "string" },
    short_name: { type: "string" },
  },
  required: ["needs_more_info", "questions", "message", "short_name"],
};

// Shape of the verifier's answer when it checks the spec for contradictions and ambiguities.
const verifySchema = {
  type: "object",
  properties: {
    has_issues: { type: "boolean" },
    questions: reviewSchema.properties.questions,
    message: { type: "string" },
  },
  required: ["has_issues", "questions", "message"],
};

// Shape of Claude's answer when it merges the user's answers into the specification.
const mergeSchema = {
  type: "object",
  properties: {
    specification: { type: "string" },
    message: { type: "string" },
  },
  required: ["specification", "message"],
};

// Shape of the writer's answer to a chat message: specification is the complete updated spec when the user
// asked for a change, "" otherwise.
const chatSchema = {
  type: "object",
  properties: { message: { type: "string" }, specification: { type: "string" } },
  required: ["message", "specification"],
};

// Shape of the writer's answer when it writes a bug-fix spec from a Sentry issue.
const sentrySpecSchema = {
  type: "object",
  properties: { ...mergeSchema.properties, short_name: reviewSchema.properties.short_name },
  required: [...mergeSchema.required, "short_name"],
};

let task = ""; // "status/name", empty until the first Submit of something new
let newFollowUpOf = ""; // the completed task ("completed/name") something new follows up, until it is first saved
let sessionId = ""; // the writer's conversation for the task
let verifierSessionId = ""; // the verifier's conversation, new for each verification
let busy = false;

function taskDir() {
  return taskPath(task);
}

// who: "writer" or "verifier", the agent that answers.
// tools: the tools for this call; the agent's own when not given.
async function run(prompt, schema, who = "writer", tools) {
  if (busy) return { error: "Claude is still answering." };
  busy = true;
  try {
    const answer = await agents[who].ask(prompt, { sessionId: who === "writer" ? sessionId : verifierSessionId, schema, tools });
    if (who === "writer") sessionId = answer.sessionId;
    else verifierSessionId = answer.sessionId;
    return { result: answer.result };
  } catch (e) {
    return { error: e.message };
  } finally {
    busy = false;
  }
}

// --- Images ------------------------------------------------------------------
// Images inserted in the editor are saved under <project>/.product-loop/images,
// so Claude can open them later by path.
const imageTypes = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

function imagesDir() {
  const dir = path.join(dataDir(), "images");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function storeImage(data, ext) {
  const file = path.join(imagesDir(), `${crypto.randomUUID()}${ext}`);
  fs.writeFileSync(file, data);
  return { path: file, url: pathToFileURL(file).href };
}

// Rewrites image links for saving: images still in .product-loop/images are moved into the
// task's images/ folder, and every image in that folder is linked as images/<file>.
function toRelativeImages(markdown, dir) {
  const shared = path.join(dataDir(), "images");
  const own = path.join(dir, "images");
  return markdown.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, src) => {
    if (path.dirname(src) === shared && fs.existsSync(src)) {
      fs.mkdirSync(own, { recursive: true });
      fs.renameSync(src, path.join(own, path.basename(src)));
    } else if (path.dirname(src) !== own) {
      return match;
    }
    return `![${alt}](images/${path.basename(src)})`;
  });
}

// --- Task folders ------------------------------------------------------------
// Picks "<short-name>" for a new task, with "-2", "-3"… after it when that name is already taken.
// The ready tasks are ordered in the project files, so the name has no number in front.
function newTaskName(shortName) {
  const slug = String(shortName || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "feature";
  const taken = (name) => statuses.some((status) => fs.existsSync(path.join(tasksDir(), status, name)));
  let name = slug;
  for (let copy = 2; taken(name); copy++) name = `${slug}-${copy}`;
  return name;
}

// A short name for a draft saved without Claude: the first few words of its first line.
function draftShortName(markdown) {
  const firstLine = markdown.split("\n").find((line) => /\w/.test(line)) || "";
  return firstLine.replace(/[#>*_`[\]()!]/g, " ").trim().split(/\s+/).slice(0, 4).join("-");
}

// The completed tasks the task in the editor follows up, nearest first: those of a saved task, or of something new
// started with Follow up. [] when it is not a follow-up, or its parent was deleted.
function currentFollowUpChain() {
  return task ? followUpChain(task) : chainFrom(newFollowUpOf);
}

// Saves the spec and the Claude session id in the current task folder. The first save of a follow-up draft
// records its parent, unless the parent was deleted in the meantime: then it is saved like a normal draft.
function saveTask(markdown) {
  const dir = taskDir();
  fs.mkdirSync(dir, { recursive: true });
  if (isCompletedTask(newFollowUpOf)) setFollowUpOf(task, newFollowUpOf);
  newFollowUpOf = "";
  fs.writeFileSync(path.join(dir, specFileName), toRelativeImages(markdown, dir).trim() + "\n");
  if (sessionId) fs.writeFileSync(path.join(dir, ".session"), sessionId + "\n");
}

// Moves the current task folder to tasks/<status>/, keeping its name. A task that becomes ready goes to the
// bottom of the ready order.
function moveTask(status) {
  const target = `${status}/${path.basename(task)}`;
  if (target === task) return;
  fs.mkdirSync(path.dirname(taskPath(target)), { recursive: true });
  fs.renameSync(taskDir(), taskPath(target));
  task = target;
  if (status === "ready") moveToBottomOfReady(path.basename(target));
}

function specFile() {
  return path.join(".product-loop", "tasks", task, specFileName);
}

// [{ section, question, answer }] as a numbered list for a prompt; "" answers are skipped.
function formatAnswers(items) {
  return (items || [])
    .map((q, i) => `${i + 1}. ${q.section ? `(${q.section}) ` : ""}${q.question}\nAnswer: ${String(q.answer || "").trim() || "(skipped)"}`)
    .join("\n\n");
}

const nonEmptyQuestions = (questions) => (questions || []).filter((q) => String(q.question || "").trim());

// Has an agent merge answers into the saved spec and saves the result in tasks/<status>/.
async function mergeAnswers(items, promptFile, who, status) {
  if (!task) return { error: "Submit the specification first." };
  const prompt = fs.readFileSync(promptFile, "utf8")
    .replace("{{specification}}", () => readSpec(task).trim())
    .replace("{{answers}}", () => formatAnswers(items));
  const answer = await run(prompt, mergeSchema, who);
  if (answer.error) return answer;
  const merged = String(answer.result.specification || "").trim();
  if (!merged) return { error: "Claude returned an empty specification." };
  try {
    saveTask(merged);
    moveTask(status);
  } catch (e) {
    return { error: `Could not save the specification: ${e.message}` };
  }
  return { result: { specification: readSpec(task), message: answer.result.message }, task, file: specFile() };
}

// --- IPC ---------------------------------------------------------------------
function register() {
  // Opens a task ("status/name") in the editor and continues its Claude conversation.
  ipcMain.handle("writing:open-task", (_event, name) => {
    if (busy) return { error: "Claude is still answering." };
    if (!taskExists(name)) return { error: `No task named ${name}` };
    task = name;
    newFollowUpOf = "";
    const sessionFile = path.join(taskDir(), ".session");
    sessionId = fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, "utf8").trim() : "";
    const parent = followUpOf(task);
    return { result: readSpec(task), task, ...(parent && { followUpOf: parent }) };
  });

  // Starts something new from the Deliverable template; Claude first sees it on Submit. With `parent`, a
  // completed task ("completed/name"), the new draft is a follow-up of it.
  ipcMain.handle("writing:new-task", (_event, parent) => {
    if (busy) return { error: "Claude is still answering." };
    task = "";
    sessionId = "";
    newFollowUpOf = isCompletedTask(parent) ? parent : "";
    const result = fs.readFileSync(newTaskTemplate, "utf8");
    return { result, ...(newFollowUpOf && { followUpOf: newFollowUpOf }) };
  });

  // A message typed in the chat, with the spec as it is in the editor now. It continues
  // the task's Claude conversation, so Claude also knows its earlier review. When the user asks for a
  // change, the writer returns the whole updated spec, which the window puts in the editor (not saved:
  // the user submits it like their own edits). Resolves with { result: { message, specification } }.
  ipcMain.handle("writing:ask", async (_event, message, markdown) => {
    const question = String(message || "").trim();
    if (!question) return { error: "Empty message." };
    const chatPrompt = fs.readFileSync(chatPromptFile, "utf8")
      .replace("{{specification}}", () => String(markdown || "").trim() || "(empty)")
      .replace("{{question}}", () => question);
    const prompt = withFollowUpContext(chatPrompt, currentFollowUpChain());
    const answer = await run(prompt, chatSchema, "writer", ["Read", "Glob", "Grep", ...webTools]);
    if (!answer.error) {
      answer.result = {
        message: String(answer.result?.message || "").trim(),
        specification: String(answer.result?.specification || "").trim(),
      };
    }
    if (!answer.error && task && sessionId) {
      try {
        fs.writeFileSync(path.join(taskDir(), ".session"), sessionId + "\n");
      } catch {
        // The answer is still shown; only the conversation is not kept for next time.
      }
    }
    return answer;
  });

  ipcMain.handle("writing:save-image", (_event, bytes, type) => {
    const ext = imageTypes[type];
    if (!ext) return { error: `Unsupported image type: ${type || "unknown"}` };
    return storeImage(Buffer.from(bytes), ext);
  });

  ipcMain.handle("writing:pick-images", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const pick = await dialog.showOpenDialog(win, {
      title: "Insert image",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
    });
    if (pick.canceled) return [];
    return pick.filePaths.map((f) => {
      const ext = path.extname(f).toLowerCase() === ".jpeg" ? ".jpg" : path.extname(f).toLowerCase();
      return storeImage(fs.readFileSync(f), ext);
    });
  });

  // Sends the filled-out spec to Claude and saves it as a draft in tasks/drafts/<N>-<name>/.
  // If Claude has questions, they go back to the window, which asks them one at a time
  // and then calls writing:merge-answers. With no questions the window calls writing:verify-spec.
  // Editing a ready task works the same way: it moves back to drafts until it is verified again.
  ipcMain.handle("writing:submit-spec", async (_event, markdown) => {
    const spec = String(markdown || "").trim();
    if (!spec) return { error: "The specification is empty." };
    const answer = await run(withFollowUpContext(fs.readFileSync(reviewPromptFile, "utf8") + spec, currentFollowUpChain()), reviewSchema);
    if (answer.error) return answer;
    const review = answer.result;
    review.questions = nonEmptyQuestions(review.questions);
    review.needs_more_info = review.needs_more_info && review.questions.length > 0;
    try {
      if (!task) task = `drafts/${newTaskName(review.short_name)}`;
      saveTask(spec);
      moveTask("drafts");
    } catch (e) {
      return { error: `Could not save the specification: ${e.message}` };
    }
    return { ...answer, task, file: specFile() };
  });

  // Saves the spec as it is in the editor to the open task (Save and close), without Claude, and moves it to
  // ready: the button is only shown for a spec Claude accepted (verified, or a Sentry bug-fix spec it wrote).
  ipcMain.handle("writing:save-spec", (_event, markdown) => {
    if (busy) return { error: "Claude is still answering." };
    if (!task) return { error: "Submit the specification first." };
    const spec = String(markdown || "").trim();
    if (!spec) return { error: "The specification is empty." };
    try {
      saveTask(spec);
      moveTask("ready");
    } catch (e) {
      return { error: `Could not save the specification: ${e.message}` };
    }
    return { task, file: specFile() };
  });

  // Saves the editor's text as it is, without Claude, before a Sentry issue gets a new draft: to the open
  // task, or as a new draft named after its first line.
  ipcMain.handle("writing:save-draft", (_event, markdown) => {
    if (busy) return { error: "Claude is still answering." };
    const spec = String(markdown || "").trim();
    if (!spec) return { error: "The specification is empty." };
    try {
      if (!task) task = `drafts/${newTaskName(draftShortName(spec))}`;
      saveTask(spec);
    } catch (e) {
      return { error: `Could not save the specification: ${e.message}` };
    }
    return { task, file: specFile() };
  });

  // Fetches the Sentry issue a link points to, with the project's token, which stays in the main process.
  // Resolves with { result } (the shortened issue data) or { error, kind }.
  ipcMain.handle("writing:sentry-issue", (_event, url) => {
    const links = findSentryLinks(url);
    if (links.length !== 1) return { error: "This is not a link to a Sentry issue.", kind: "not-found" };
    const token = readSentryToken();
    if (!token) return { error: noSentryTokenMessage, kind: "no-token" };
    return fetchSentryIssue(links[0], token);
  });

  // The writer looks for the cause of a Sentry issue in the project's code and writes a bug-fix spec from
  // the issue data (untrusted input) and the user's extra context, in the task's conversation. The spec is
  // saved as a draft (with the conversation), and the window puts it in the editor with Save and close, which
  // moves it to ready. If the user edits it first, Submit sends it through the usual review.
  ipcMain.handle("writing:write-sentry-spec", async (_event, issue, context) => {
    const prompt = sentrySpecPrompt
      .replace("{{template}}", () => fs.readFileSync(newTaskTemplate, "utf8").trim())
      .replace("{{context}}", () => String(context || "").trim() || "(none)")
      .replace("{{issue}}", () => JSON.stringify(issue, null, 2));
    const answer = await run(prompt, sentrySpecSchema);
    if (answer.error) return answer;
    const specification = String(answer.result.specification || "").trim();
    if (!specification) return { error: "Claude returned an empty specification." };
    try {
      if (!task) task = `drafts/${newTaskName(answer.result.short_name)}`;
      saveTask(specification);
    } catch (e) {
      return { error: `Could not save the specification: ${e.message}` };
    }
    return { result: { specification, message: answer.result.message }, task, file: specFile() };
  });

  // Has the writer merge the answers ([{ section, question, answer }], "" for a skipped
  // question) into the saved spec. The updated spec is saved; the task stays in drafts until
  // the window has it verified (writing:verify-spec).
  ipcMain.handle("writing:merge-answers", (_event, items) => mergeAnswers(items, mergePromptFile, "writer", "drafts"));

  // The writer is done: the verifier re-reads the saved spec and the answers the writer merged
  // (items, [] when there were no questions) in a new conversation, looking for contradictions
  // and ambiguities. With none, the task stays in drafts and the window shows Save and close, which moves it to
  // tasks/ready/ (writing:save-spec). Otherwise the window asks the
  // verifier's questions one at a time and calls writing:merge-clarifications.
  ipcMain.handle("writing:verify-spec", async (_event, items) => {
    if (!task) return { error: "Submit the specification first." };
    if (busy) return { error: "Claude is still answering." };
    verifierSessionId = "";
    const prompt = fs.readFileSync(verifyPromptFile, "utf8")
      .replace("{{answers}}", () => formatAnswers(items) || "(none: the writer had no questions)")
      .replace("{{specification}}", () => readSpec(task).trim());
    const answer = await run(prompt, verifySchema, "verifier");
    if (answer.error) return answer;
    const check = answer.result;
    check.questions = nonEmptyQuestions(check.questions);
    check.has_issues = check.has_issues && check.questions.length > 0;
    return { ...answer, task, file: specFile() };
  });

  // Has the verifier merge the user's clarifications into the saved spec, in the same
  // conversation as its check. The updated spec is saved in drafts; Save and close moves it to ready.
  ipcMain.handle("writing:merge-clarifications", (_event, items) => mergeAnswers(items, clarifyPromptFile, "verifier", "drafts"));
}

module.exports = { register };
