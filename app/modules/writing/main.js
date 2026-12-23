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
// Fix a bug starts a bug task: the "bug-hunter" agent hunts for the bug the user describes in the chat, asks
// follow-up questions until it finds it, and then writes a bug report from its own template, which becomes the
// task's spec. The bug task is saved as a draft from the first message on, with its chat history. It hunts in a
// working copy of the project (shared/working-copy.js), which is thrown away before each answer, so its changes
// are undone and nothing else is. An edited bug report goes back to the bug-hunter, not to the writer.
const { ipcMain, dialog, BrowserWindow, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { agent, webTools } = require("../../shared/agents");
const { statuses, projectDir, dataDir, tasksDir, taskPath, taskExists, moveToBottomOfReady, taskType, markAsBug } = require("../../shared/project");
const { specFileName, readSpec, toAbsoluteImages } = require("../../shared/spec");
const { createWorkingCopy } = require("../../shared/working-copy");
const { findSentryLinks, fetchSentryIssue } = require("../../shared/sentry");
const { readSentryToken } = require("../../shared/secrets");
const { sentrySpecPrompt } = require("./sentry-spec-prompt");
const { isCompletedTask, setFollowUpOf, followUpOf, followUpChain, chainFrom, withFollowUpContext } = require("../../shared/follow-up");
const { readChat, addToChat } = require("./chat-history");
const { specificationPhase, saveRun } = require("../../shared/costs");

const rootDir = path.join(__dirname, "..", "..", "..");
// "Something new" opens this template in the editor (based on the Confluence page "Deliverable Template").
const newTaskTemplate = path.join(rootDir, "templates", "task-template.md");
// The bug-hunter writes its bug report from this template.
const bugReportTemplate = path.join(rootDir, "templates", "bug-template.md");
const chatPromptFile = path.join(rootDir, "prompts", "1-1-specification-chat.md");
const reviewPromptFile = path.join(rootDir, "prompts", "1-2-specification-review.md");
const mergePromptFile = path.join(rootDir, "prompts", "1-3-specification-merge.md");
const verifyPromptFile = path.join(rootDir, "prompts", "1-4-specification-verification.md");
const clarifyPromptFile = path.join(rootDir, "prompts", "1-5-specification-clarification-merge.md");
const bugHuntPromptFile = path.join(rootDir, "prompts", "1-6-bug-hunt.md");
const noSentryTokenMessage = "Sentry debugging needs a token. Add one in Project setup → Sentry.";
const agents = { writer: agent("writer"), verifier: agent("spec-verifier"), hunter: agent("bug-hunter") };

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
// asked for a change, "" otherwise. The bug-hunter answers the same way: specification is the whole bug report
// once it found the bug, "" while message holds its follow-up questions.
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
let isBugTask = false; // the open task is a bug task (Fix a bug), which the bug-hunter writes
let newFollowUpOf = ""; // the completed task ("completed/name") something new follows up, until it is first saved
let sessionId = ""; // the task's own conversation: the writer's, or the bug-hunter's for a bug task
let verifierSessionId = ""; // the verifier's conversation, new for each verification
let unsavedUsages = []; // what the agents used for something new, until it has a task folder to save it in
let busy = false;

function taskDir() {
  return taskPath(task);
}

// who: "writer", "verifier" or "hunter", the agent that answers. The writer and the bug-hunter continue the
// task's own conversation; the verifier has its own.
// tools: the tools for this call; the agent's own when not given.
// cwd: the folder the agent works in; the project folder when not given.
async function run(prompt, schema, who = "writer", tools, cwd) {
  if (busy) return { error: "Claude is still answering." };
  busy = true;
  const onUsage = (usage) => unsavedUsages.push(usage);
  try {
    const isVerifier = who === "verifier";
    const answer = await agents[who].ask(prompt, { sessionId: isVerifier ? verifierSessionId : sessionId, schema, tools, cwd, onUsage });
    if (isVerifier) verifierSessionId = answer.sessionId;
    else sessionId = answer.sessionId;
    return { result: answer.result };
  } catch (e) {
    return { error: e.message };
  } finally {
    busy = false;
    saveUsages();
  }
}

// Adds what the agents used to the costs of writing the open task's specification, once the task has a folder.
function saveUsages() {
  if (!unsavedUsages.length || !task || !taskExists(task)) return;
  saveRun(task, specificationPhase, unsavedUsages);
  unsavedUsages = [];
}

// --- Images ------------------------------------------------------------------
// Images inserted in the editor are saved under <project>/.product-loop/images,
// so Claude can open them later by path. So are the images of the user's answers.
const imageTypes = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

// The image formats the window can show by itself. An image in another format, such as HEIC or TIFF, needs a preview.
const displayableTypes = new Set([
  ...Object.keys(imageTypes),
  "image/apng", "image/avif", "image/bmp", "image/svg+xml", "image/vnd.microsoft.icon", "image/x-icon",
]);
const previewSize = { width: 224, height: 224 }; // sharp in a thumbnail of 56 x 56, also when it is cropped

// The file extension for an image of any format: the one in its file name, or else one made from its type,
// e.g. "image/svg+xml" -> ".svg".
function imageExtension(type, name) {
  if (imageTypes[type]) return imageTypes[type];
  const ownExtension = path.extname(name).toLowerCase();
  if (/^\.\w+$/.test(ownExtension)) return ownExtension;
  return "." + type.replace("image/", "").replace(/\+.*$/, "").replace(/[^\w.-]/g, "");
}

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

// A picture of the image that the window can show, as a data URL, or null when the system cannot make one.
async function previewUrl(file) {
  try {
    const preview = await nativeImage.createThumbnailFromPath(file, previewSize);
    return preview.isEmpty() ? null : preview.toDataURL();
  } catch {
    return null;
  }
}

// Rewrites image links for saving: images still in .product-loop/images are moved into the
// task's images/ folder, and every image in that folder is linked as images/<file>. That includes images that
// were moved there by an earlier save, while the editor or an answer still has their old path.
function toRelativeImages(markdown, dir) {
  const shared = path.join(dataDir(), "images");
  const own = path.join(dir, "images");
  return markdown.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, src) => {
    const ownFile = path.join(own, path.basename(src));
    const movedEarlier = path.isAbsolute(src) && !fs.existsSync(src) && fs.existsSync(ownFile);
    if (path.dirname(src) === shared && fs.existsSync(src)) {
      fs.mkdirSync(own, { recursive: true });
      fs.renameSync(src, ownFile);
    } else if (path.dirname(src) !== own && !movedEarlier) {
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
  saveSession();
}

// Saves the Claude session id in the current task folder, which is made when it does not exist yet, and what the
// agents used before that.
function saveSession() {
  fs.mkdirSync(taskDir(), { recursive: true });
  if (sessionId) fs.writeFileSync(path.join(taskDir(), ".session"), sessionId + "\n");
  saveUsages();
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

// An answer with its images moved to the task's images/ folder, so their paths stay valid once the answer is merged.
function withTaskImages(answer) {
  const dir = taskDir();
  return toAbsoluteImages(toRelativeImages(String(answer || ""), dir), dir).trim();
}

// [{ section, question, answer }] as a numbered list for a prompt; "" answers are skipped.
function formatAnswers(items) {
  return (items || [])
    .map((q, i) => `${i + 1}. ${q.section ? `(${q.section}) ` : ""}${q.question}\nAnswer: ${withTaskImages(q.answer) || "(skipped)"}`)
    .join("\n\n");
}

const nonEmptyQuestions = (questions) => (questions || []).filter((q) => String(q.question || "").trim());

// Has an agent merge answers into the spec and saves the result in tasks/<status>/. editedSpec is the editor's text
// when the user changed the spec while answering; it is saved first. Without it, the saved spec is used.
async function mergeAnswers({ items, editedSpec, promptFile, who, status }) {
  if (!task) return { error: "Submit the specification first." };
  if (busy) return { error: "Claude is still answering." };
  const specChanged = typeof editedSpec === "string";
  if (specChanged && !editedSpec.trim()) return { error: "The specification is empty." };
  let prompt;
  try {
    if (specChanged) saveTask(editedSpec);
    prompt = fs.readFileSync(promptFile, "utf8")
      .replace("{{specification}}", () => readSpec(task).trim())
      .replace("{{answers}}", () => formatAnswers(items));
  } catch (e) {
    return { error: `Could not save the specification: ${e.message}` };
  }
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

// --- Bug hunting ---------------------------------------------------------------
// The bug-hunter's prompt, with the bug report template, the user's chat message ("" when the user only changed
// the bug report) and the bug report as it is in the editor ("" before it is written).
function bugHuntPrompt(message, report) {
  return fs.readFileSync(bugHuntPromptFile, "utf8")
    .replace("{{template}}", () => fs.readFileSync(bugReportTemplate, "utf8").trim())
    .replace("{{specification}}", () => report || "(none yet: the bug has not been found)")
    .replace("{{message}}", () => message || "(no message: the user changed the bug report in the editor; re-read it)");
}

// Runs the bug-hunter in a working copy of the project, with the user's uncommitted changes, and throws the copy
// away before its answer is used. So its own changes are undone, and only those: the project itself, with the
// user's uncommitted changes and those a task loop running in the background makes meanwhile, is left as it is.
async function huntAndUndo(prompt) {
  let workingCopy;
  try {
    workingCopy = createWorkingCopy(projectDir());
  } catch (e) {
    return { error: e.message };
  }
  const answer = await run(prompt, chatSchema, "hunter", undefined, workingCopy.dir);
  try {
    workingCopy.remove();
  } catch (e) {
    return { error: `Could not undo the bug hunter's changes to the project: ${e.message}` };
  }
  return answer;
}

// Saves the bug task as a draft before a hunt, so it is kept with the user's message even when the hunt fails:
// a new one is named after the user's first message. A ready bug task moves back to drafts, like any edited ready
// task, until Save and close.
function saveBugDraft(message, report) {
  if (!task) task = `drafts/${newTaskName(draftShortName(message || report))}`;
  fs.mkdirSync(taskDir(), { recursive: true });
  markAsBug(task);
  addToChat(task, [{ role: "user", text: message }]);
  moveTask("drafts");
}

// Saves the bug-hunter's answer in the bug draft: its conversation, its reply in the chat, and as the spec its new
// report, else the report as it is in the editor, if any.
function saveHuntAnswer({ report, reply }) {
  const specification = reply.specification || report;
  if (specification) saveTask(specification);
  else saveSession();
  addToChat(task, [{ role: "assistant", text: reply.message }]);
}

// --- IPC ---------------------------------------------------------------------
function register() {
  // Opens a task ("status/name") in the editor and continues its Claude conversation. A bug task also answers
  // type: "bug" and its chat history, chat: [{ role, text }].
  ipcMain.handle("writing:open-task", (_event, name) => {
    if (busy) return { error: "Claude is still answering." };
    if (!taskExists(name)) return { error: `No task named ${name}` };
    task = name;
    unsavedUsages = [];
    isBugTask = taskType(task) === "bug";
    newFollowUpOf = "";
    const sessionFile = path.join(taskDir(), ".session");
    sessionId = fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, "utf8").trim() : "";
    const parent = followUpOf(task);
    return {
      result: readSpec(task),
      task,
      ...(parent && { followUpOf: parent }),
      ...(isBugTask && { type: "bug", chat: readChat(task) }),
    };
  });

  // Starts something new from the Deliverable template; Claude first sees it on Submit. With `parent`, a
  // completed task ("completed/name"), the new draft is a follow-up of it.
  ipcMain.handle("writing:new-task", (_event, parent) => {
    if (busy) return { error: "Claude is still answering." };
    task = "";
    unsavedUsages = [];
    isBugTask = false;
    sessionId = "";
    newFollowUpOf = isCompletedTask(parent) ? parent : "";
    const result = fs.readFileSync(newTaskTemplate, "utf8");
    return { result, ...(newFollowUpOf && { followUpOf: newFollowUpOf }) };
  });

  // Starts a new bug task (Fix a bug), with an empty bug report. Nothing is saved until the user's first message.
  ipcMain.handle("writing:new-bug", () => {
    if (busy) return { error: "Claude is still answering." };
    task = "";
    unsavedUsages = [];
    isBugTask = true;
    sessionId = "";
    newFollowUpOf = "";
    return { result: "" };
  });

  // A message to the bug-hunter in the open bug task's conversation, with the bug report as it is in the editor
  // ("" before it is written; with an empty message when the user changed the report and submitted it). The
  // bug-hunter hunts for the bug, and its own changes to the project are undone before it answers. The bug task
  // is saved as a draft with the user's message before the hunt (see saveBugDraft), and with the answer after it
  // (see saveHuntAnswer). Resolves with { result: { message, specification }, task, file }: specification is the
  // bug report once the bug is found, "" while message holds follow-up questions. A failed hunt resolves with
  // { error, task, file }.
  ipcMain.handle("writing:hunt-bug", async (_event, message, markdown) => {
    if (!isBugTask) return { error: "Open a bug task first." };
    if (busy) return { error: "Claude is still answering." };
    const text = String(message || "").trim();
    const report = String(markdown || "").trim();
    if (!text && !report) return { error: "Empty message." };
    try {
      saveBugDraft(text, report);
    } catch (e) {
      return { error: `Could not save the bug task: ${e.message}` };
    }
    const answer = await huntAndUndo(bugHuntPrompt(text, report));
    if (answer.error) return { ...answer, task, file: specFile() };
    const reply = {
      message: String(answer.result?.message || "").trim(),
      specification: String(answer.result?.specification || "").trim(),
    };
    try {
      saveHuntAnswer({ report, reply });
    } catch (e) {
      return { error: `Could not save the bug task: ${e.message}`, task, file: specFile() };
    }
    return { result: reply, task, file: specFile() };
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

  // Saves an image the user adds to an answer. Unlike in the editor, every image format is accepted (image-files.mjs).
  // The url is for showing the image: a preview when the window cannot show the format itself.
  ipcMain.handle("writing:save-answer-image", async (_event, bytes, type, name = "") => {
    const { isImageFile } = await import("./image-files.mjs");
    if (!isImageFile({ type, name })) return { error: `Not an image: ${name || type || "unknown"}` };
    const image = storeImage(Buffer.from(bytes), imageExtension(type, name));
    if (displayableTypes.has(type)) return image;
    return { ...image, url: (await previewUrl(image.path)) || image.url };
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
    if (busy) return { error: "Claude is still answering." };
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
  // ready: the button is only shown for a spec Claude accepted (verified, a Sentry bug-fix spec it wrote, or a bug
  // report from the bug-hunter).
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
  // question) into the saved spec, or into editedSpec when the user changed the spec in the editor. The updated spec is saved; the task stays in drafts until
  // the window has it verified (writing:verify-spec).
  ipcMain.handle("writing:merge-answers", (_event, items, editedSpec) =>
    mergeAnswers({ items, editedSpec, promptFile: mergePromptFile, who: "writer", status: "drafts" }));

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
  ipcMain.handle("writing:merge-clarifications", (_event, items, editedSpec) =>
    mergeAnswers({ items, editedSpec, promptFile: clarifyPromptFile, who: "verifier", status: "drafts" }));
}

module.exports = { register };
