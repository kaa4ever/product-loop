// Writing tasks: state and actions for the specification editor (components/EditorView.js)
// and the question-and-answer session with Claude in the chat. A Sentry issue link pasted in the chat
// becomes a bug-fix spec written by Claude. A follow-up task starts from a completed task (followUp).
// Fix a bug (fixBug) starts a bug task: the chat goes to the bug-hunter agent, which writes the bug report.
import { createRef } from "preact";
import {
  createStore, shell, askers, chatHandlers, chatDraft, emptyDraft, say, addMessage, updateMessage, removeMessage, clearMessages,
  startThinking, setBusy, setInputMode, show, refreshTasks, prettyName, park, clearStatus, renderMarkdown, focusChat,
} from "../../ui/shell.js";
import { start as openProjectSetup } from "../setup/renderer.js";
import { findSentryLinks } from "./sentry-links.js";
import { acceptedImageFiles, isImageFile } from "./image-files.mjs";

const api = window.work.writing;

export const store = createStore({
  current: null, // "status/name", "" for a new unsaved task, null when the editor is not shown
  type: "feature", // "feature", or "bug" for a bug task, whose spec is a bug report the bug-hunter writes
  title: "",
  followUpOf: null, // the completed task ("completed/name") the task follows up, if any
  // While the user answers Claude's questions: { questions, answers, by, editing }. answers: [{ text, images, messageId }],
  // without text and images when skipped; by: "writer" or "verifier"; editing: { index, draft } while the user changes
  // an earlier answer, with the draft of the current answer that is put back afterwards, else null.
  qa: null,
  edits: 0, // counts the changes to the spec in the editor since it was opened
  editsSeen: 0, // the value of edits when Claude last got the spec
  accepted: false, // Claude accepted the spec as it is in the editor; the button is Save and close
  // What to load into the editor. Bumping `version` replaces the editor's content; keepScroll keeps the
  // editor where it is scrolled to instead of going back to the top.
  doc: { markdown: "", version: 0, focus: false },
});

// The editor is a contenteditable element that the user edits directly, so Preact only
// renders the empty element; its content is set and read through this ref.
export const editor = createRef();

function showInEditor(title, markdown) {
  park(); // a running task keeps running in the background
  endQA();
  store.set((s) => ({ title, edits: 0, editsSeen: 0, doc: { markdown: markdown || "", version: s.doc.version + 1, focus: true } }));
  clearMessages();
  show("editor");
}

// Opens a task ("status/name") in the editor.
export async function open(value) {
  if (shell.get().busy || value === store.get().current) return;
  const data = await api.openTask(value);
  if (data.error) return say("error", "Error: " + data.error);
  showInEditor(prettyName(value.split("/")[1]), data.result);
  const type = data.type === "bug" ? "bug" : "feature";
  store.set({ current: data.task, type, accepted: data.task.startsWith("ready/"), followUpOf: data.followUpOf || null });
  for (const message of data.chat || []) say(message.role === "user" ? "user" : "assistant", message.text);
  shell.set({ active: data.task });
  clearStatus(data.task);
  refreshTasks();
}

export async function newTask() {
  await startNewDraft();
}

// The + icon: closes what is open and shows the start screen, where the user picks the kind of task.
export function showStartScreen() {
  if (shell.get().busy) return;
  park(); // a running task keeps running in the background
  closeEditor();
}

// Closes the editor and its chat, and shows the start screen in their place.
function closeEditor() {
  endQA();
  store.set({ current: null, accepted: false });
  clearMessages();
  shell.set({ active: null });
  show("empty");
}

// Fix a bug: opens an empty bug report, locked until the bug-hunter writes it, and asks the user for the bug.
// Nothing is saved until the user's first message.
export async function fixBug() {
  if (shell.get().busy) return;
  const data = await api.newBug();
  if (data?.error) return say("error", "Error: " + data.error);
  showInEditor("New bug", "");
  store.set({ current: "", type: "bug", accepted: false, followUpOf: null });
  shell.set({ active: null });
  say(
    "assistant",
    "Which bug are you fixing? Describe what you did, what you expected to happen, and what happened instead. I will hunt for it in the code, and ask you if I need to know more.",
  );
  focusChat();
}

// Starts a follow-up task of a completed task ("completed/name"): a new draft that links back to it.
export async function followUp(parent) {
  await startNewDraft(parent);
}

async function startNewDraft(parent) {
  if (shell.get().busy) return;
  if (!(await openNewDraft(parent))) return;
  say("note", "Fill out the template and click Submit when ready.");
  refreshTasks();
}

let templateMarkdown = ""; // the template "Something new" starts from, once it has been opened

// Opens something new from the template in the editor, with an empty chat; with `parent`, as a follow-up of that
// completed task. False if it could not.
async function openNewDraft(parent) {
  const data = await api.newTask(parent);
  if (data.error) {
    say("error", "Error: " + data.error);
    return false;
  }
  templateMarkdown = data.result;
  showInEditor("New task", data.result);
  store.set({ current: "", type: "feature", accepted: false, followUpOf: data.followUpOf || null });
  shell.set({ active: null });
  return true;
}

// --- Images in the editor -------------------------------------------------
// Each image is saved to <project>/.product-loop/images and shown inline. The <img> keeps
// the file's path in data-path, so Submit can later hand Claude the path.
let savedRange = null;
document.addEventListener("selectionchange", () => {
  const sel = window.getSelection();
  if (sel.rangeCount && editor.current?.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
});

function insertImage(image, range) {
  if (image.error) return say("error", "Error: " + image.error);
  const el = editor.current;
  const img = document.createElement("img");
  img.src = image.url;
  img.dataset.path = image.path;
  img.alt = "";
  if (!range || !el.contains(range.startContainer)) {
    range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
  }
  range.deleteContents();
  range.insertNode(img);
  range.setStartAfter(img);
  range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  savedRange = range.cloneRange();
  countEdit();
}

async function insertFiles(files, range) {
  for (const file of files) {
    insertImage(await api.saveImage(await file.arrayBuffer(), file.type), range);
    range = savedRange;
  }
}

const imageFiles = (list) => [...list].filter((f) => f.type.startsWith("image/"));

export function onPaste(e) {
  const files = imageFiles(e.clipboardData.files);
  if (!files.length) return;
  e.preventDefault();
  insertFiles(files, window.getSelection().getRangeAt(0));
}

export function onDrop(e) {
  const files = imageFiles(e.dataTransfer.files);
  if (!files.length) return;
  e.preventDefault();
  insertFiles(files, document.caretRangeFromPoint(e.clientX, e.clientY));
}

// Stop Electron from opening a dropped file in place of the app.
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());

export async function pickImages() {
  for (const image of await api.pickImages()) insertImage(image, savedRange);
  editor.current?.focus();
}

// --- Submit -----------------------------------------------------------------
// Turns the editor back into Markdown. Images become ![](/path/on/disk) so Claude can open them.
const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });
turndown.addRule("image", {
  filter: "img",
  replacement: (_content, node) => {
    const src = node.dataset.path || node.getAttribute("src");
    return src ? `![](${src})` : "";
  },
});

const editorMarkdown = () => turndown.turndown(editor.current.innerHTML).trim();

// The task was saved under a new name (it moves between drafts and ready).
function setTask(task) {
  store.set({ current: task, title: prettyName(task.split("/")[1]) });
  shell.set({ active: task });
}

// Sends the editor to Claude, which reviews it (review). A bug report goes to the bug-hunter. While questions are
// open, a changed spec can be submitted too: the answers so far are merged into it before the review, and the
// questions without an answer are dropped.
export async function submit() {
  if (store.get().type === "bug") return submitBugReport();
  const markdown = editorMarkdown();
  const { qa, current } = store.get();
  if (!markdown || shell.get().busy || current === null) return;
  if (qa && !isSpecChanged()) return;
  say("note", "Specification submitted.");
  const items = qa ? answeredItems(qa) : [];
  endQA();
  if (items.length) mergeAndReview(items, qa.by);
  else review(markdown, { newConversation: qa?.by === "verifier" });
}

// The writer reviews the spec. If it has questions, they are asked one at a time in the chat (task in drafts); a
// complete spec is then verified (verify), together with the answers that were already merged into it (items).
// newConversation: the writer starts afresh, as its conversation is about an older spec than the verifier's questions.
async function review(markdown, { items = [], newConversation = false } = {}) {
  const editsSent = store.get().edits;
  let verifyNext = null; // the agreed answers, once the writer is done
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await api.submitSpec(markdown, newConversation);
    thinking.stop();
    if (data.error) return say("error", "Error: " + data.error);
    const { needs_more_info: needsMoreInfo, questions, message } = data.result;
    store.set({ editsSeen: editsSent });
    setTask(data.task);
    say("note", "Draft saved to " + data.file);
    if (needsMoreInfo) {
      if (message) say("assistant", message);
      startQA(questions, "writer");
    } else {
      say("assistant", message || "The specification is complete.");
      verifyNext = items;
    }
  } catch (e) {
    thinking.stop();
    say("error", "Error: " + e.message);
  } finally {
    setBusy(false);
    refreshTasks();
  }
  if (verifyNext) verify(verifyNext);
}

// The writer is done: the spec-verifier re-reads the saved spec and the agreed answers
// (items) for contradictions and ambiguities. Its questions are asked in the chat like the
// writer's; with none, the button is Save and close, which moves the task to Ready.
async function verify(items) {
  const editsBefore = store.get().edits;
  say("note", "Checking the specification for contradictions and ambiguities.");
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await api.verifySpec(items);
    thinking.stop();
    if (data.error) return retry(data.error, () => verify(items));
    const check = data.result;
    setTask(data.task);
    if (check.has_issues) {
      if (check.message) say("assistant", check.message);
      startQA(check.questions, "verifier");
    } else {
      say("assistant", check.message || "The specification is clear and consistent.");
      say("note", "Saved to " + data.file + ". Click Save and close to move it to Ready.");
      if (store.get().edits === editsBefore) store.set({ accepted: true });
    }
  } catch (e) {
    thinking.stop();
    retry(e.message, () => verify(items));
  } finally {
    setBusy(false);
    refreshTasks();
  }
}

// The user's edits in the editor are counted, to tell whether the spec changed since Claude got it.
// (Comparing the editor's text instead fails: a spec Claude just merged may not be rendered into it yet.)
const countEdit = () => store.set((s) => ({ edits: s.edits + 1 }));

export const isSpecChanged = () => store.get().edits !== store.get().editsSeen;

// Any edit means Claude has not seen the spec as it is now, so the button goes back to Submit.
export function onEdit() {
  countEdit();
  if (store.get().accepted) store.set({ accepted: false });
}

// After Claude accepted the spec: saves what is in the editor now, and closes the editor and its chat.
// When saving fails, both stay open and the chat shows the error.
export async function saveAndClose() {
  const { accepted, current } = store.get();
  if (!accepted || !current || shell.get().busy) return;
  const data = await api.saveSpec(editorMarkdown());
  if (data?.error) return say("error", "Error: " + data.error);
  closeEditor();
  refreshTasks();
}

// --- Questions and answers ---------------------------------------------------
// Claude's questions are asked one at a time in the chat, and the chat input takes
// the answers, with images. Until they are submitted, each answer has a pencil to change it. When the last
// question is answered (or skipped), the agent that asked them (by: "writer" or "verifier") merges the answers
// into the spec, as the user may have changed it in the meantime.
function startQA(questions, by) {
  store.set({ qa: { questions, answers: [], by, editing: null } });
  takeCurrentAnswer();
  askNext();
}

// The chat input takes the answer to the current question, starting with draft.
function takeCurrentAnswer(draft = emptyDraft) {
  const { questions } = store.get().qa;
  takeAnswers("Your answer", draft, (images) => addToSetAsideDraft(images, questions));
}

// Images of the current answer that were saved only after the user went on to change an earlier answer. They are
// discarded when the questions they were added for have ended.
function addToSetAsideDraft(images, questions) {
  const { qa } = store.get();
  if (qa?.questions !== questions || !qa.editing) return;
  const { draft } = qa.editing;
  store.set({ qa: { ...qa, editing: { ...qa.editing, draft: { ...draft, images: [...draft.images, ...images] } } } });
}

// The chat input takes an answer, starting with draft. addLateImages: see inputMode in ui/shell.js.
function takeAnswers(placeholder, draft, addLateImages) {
  setInputMode({
    placeholder,
    draft,
    send: (text, images = []) => answer({ text, images }),
    skip: () => answer(emptyDraft),
    saveImages: saveAnswerImages,
    acceptedFiles: acceptedImageFiles,
    addLateImages,
  });
}

// Ends the questions; the answers in the chat can no longer be changed.
export function endQA() {
  const { qa } = store.get();
  if (!qa) return;
  for (const { messageId } of qa.answers) updateMessage(messageId, { onEdit: null });
  store.set({ qa: null });
  setInputMode(null);
}

function askNext() {
  const { questions, answers } = store.get().qa;
  const q = questions[answers.length];
  const meta = `Question ${answers.length + 1} of ${questions.length}` + (q.section ? ` · ${q.section}` : "");
  addMessage("assistant", { text: q.question, meta });
}

// How an answer is shown in the chat.
function answerMessage({ text, images }) {
  const skipped = !text && !images.length;
  return { text: skipped ? "Skipped" : text, images, skipped };
}

// given: { text, images }, both empty for a skipped question.
function answer(given) {
  const { qa } = store.get();
  if (!qa || shell.get().busy) return;
  if (qa.editing) return changeAnswer(given);
  const index = qa.answers.length;
  const messageId = addMessage("user", { ...answerMessage(given), onEdit: () => editAnswer(index) });
  const answers = [...qa.answers, { ...given, messageId }];
  store.set({ qa: { ...qa, answers } });
  if (answers.length < qa.questions.length) return askNext();
  const items = answeredItems(store.get().qa);
  endQA();
  mergeAll(items, qa.by);
}

// The pencil on an answer: puts it back in the chat input. What the user was writing is set aside meanwhile.
function editAnswer(index) {
  const { qa } = store.get();
  if (!qa || shell.get().busy || qa.editing?.index === index) return;
  const draft = qa.editing ? qa.editing.draft : chatDraft.get();
  store.set({ qa: { ...qa, editing: { index, draft } } });
  const { text, images } = qa.answers[index];
  takeAnswers("Change your answer", { text, images });
}

// Replaces the answer that is being edited, and goes back to the current question.
function changeAnswer(given) {
  const { qa } = store.get();
  const { index, draft } = qa.editing;
  const { messageId } = qa.answers[index];
  updateMessage(messageId, answerMessage(given));
  store.set({ qa: { ...qa, answers: qa.answers.with(index, { ...given, messageId }), editing: null } });
  takeCurrentAnswer(draft);
}

// Saves the images among the files the user adds to an answer: [{ path, url, name }].
async function saveAnswerImages(files) {
  const images = [];
  for (const file of files.filter(isImageFile)) {
    const image = await saveAnswerImage(file).catch((e) => ({ error: e.message }));
    if (image.error) say("error", "Error: " + image.error);
    else images.push({ ...image, name: file.name });
  }
  return images;
}

const saveAnswerImage = async (file) => api.saveAnswerImage(await file.arrayBuffer(), file.type, file.name);

// The questions answered so far, for Claude: [{ section, question, answer }], with the images as Markdown.
function answeredItems({ questions, answers }) {
  return answers.map(({ text, images }, index) => {
    const { section, question } = questions[index];
    const imageLinks = images.map((image) => `![](${image.path})`);
    return { section, question, answer: [text, ...imageLinks].filter(Boolean).join("\n\n") };
  });
}

// All questions are answered: after the writer's merge the spec is verified; after the verifier's the button is
// Save and close, which moves it to Ready.
async function mergeAll(items, by) {
  say("note", "All questions answered. Claude is updating the specification.");
  const merged = await merge(items, by, () => mergeAll(items, by));
  if (!merged) return;
  if (by === "writer") return verify(items);
  // Claude wrote this spec, so it is accepted as it is: Save and close until the user edits it.
  store.set({ accepted: true });
  say("note", "Saved to " + merged.file + ". Click Save and close to move it to Ready.");
}

// The user submitted a changed spec before answering all questions: the writer reviews it again once the answers
// so far are in it.
async function mergeAndReview(items, by) {
  say("note", "Claude is adding your answers so far to the specification.");
  const merged = await merge(items, by, () => mergeAndReview(items, by));
  if (merged) review(merged.specification, { items, newConversation: by === "verifier" });
}

// Sends the answers to Claude, with the editor's text if the user changed it. Claude merges them into the spec, and
// the updated spec replaces the editor content. Resolves with { specification, file }, or with null when it
// failed; the chat then has a button that calls again.
async function merge(items, by, again) {
  const editedSpec = isSpecChanged() ? editorMarkdown() : undefined;
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = by === "verifier" ? await api.mergeClarifications(items, editedSpec) : await api.mergeAnswers(items, editedSpec);
    thinking.stop();
    if (data.error) {
      retry(data.error, again);
      return null;
    }
    const { specification, message } = data.result;
    setTask(data.task);
    store.set((s) => ({ editsSeen: s.edits, doc: { markdown: specification, version: s.doc.version + 1, focus: false } }));
    say("assistant", message || "The specification is updated.");
    return { specification, file: data.file };
  } catch (e) {
    thinking.stop();
    retry(e.message, again);
    return null;
  } finally {
    setBusy(false);
    refreshTasks();
  }
}

// Keeps the answers (in again) so the step can be tried again without answering everything anew.
function retry(message, again) {
  say("error", "Error: " + message);
  const id = addMessage("action", {
    label: "Try again",
    onClick: () => {
      if (shell.get().busy) return;
      removeMessage(id);
      again();
    },
  });
}

// --- Debugging a Sentry issue ---------------------------------------------------
// A Sentry issue link in the chat: the main process fetches the issue, the writer finds the likely cause in
// the code and writes a bug-fix spec, which replaces the editor's text and is saved as a draft. The button is
// then Save and close, which moves the spec to ready; an edit turns it back into Submit (the usual review).
// When the user has already written something in the editor, that is saved as it is and the spec is
// written in a new draft, but only once the issue has been fetched.
function handleSentryLinks(message) {
  const links = findSentryLinks(message);
  if (!links.length) return false;
  say("user", message);
  if (links.length > 1) say("error", "Only one Sentry issue per message is supported.");
  else debugSentryIssue(links[0], message);
  return true;
}

// The editor holds nothing, or only the unchanged template.
function editorIsEmpty() {
  const markdown = editorMarkdown();
  return !markdown || markdown === turndown.turndown(renderMarkdown(templateMarkdown)).trim();
}

// url: the Sentry link in message, the whole chat message.
async function debugSentryIssue(url, message) {
  say("note", "Fetching Sentry issue…");
  setBusy(true);
  const thinking = startThinking();
  const data = await api.sentryIssue(url).catch((e) => ({ error: e.message, kind: "network" }));
  thinking.stop();
  setBusy(false);
  if (data.error) return sentryError(data, () => debugSentryIssue(url, message));
  if (!editorIsEmpty() && !(await moveToNewDraft(message))) return;
  writeSentrySpec(data.result, message.replace(url, "").trim());
}

// Saves the edited draft as it is, and opens a new draft whose chat starts with the Sentry message.
async function moveToNewDraft(message) {
  const saved = await api.saveDraft(editorMarkdown());
  if (saved.error) {
    say("error", "Error: " + saved.error);
    return false;
  }
  if (!(await openNewDraft())) return false;
  say("user", message);
  refreshTasks();
  return true;
}

function sentryError({ error, kind }, again) {
  if (kind === "network") return retry(error, again);
  say("error", error);
  if (kind === "no-token" || kind === "auth") addMessage("action", { label: "Open Project setup", onClick: openProjectSetup });
}

// The writer's bug-fix spec replaces the editor's text; context is what the user wrote besides the link.
// Claude wrote the spec, so it is accepted as it is: Save and close until the user edits it.
async function writeSentrySpec(issue, context) {
  say("note", "Claude is looking for the cause in the code.");
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await api.writeSentrySpec(issue, context);
    thinking.stop();
    if (data.error) return retry(data.error, () => writeSentrySpec(issue, context));
    setTask(data.task);
    store.set((s) => ({ accepted: true, doc: { markdown: data.result.specification, version: s.doc.version + 1, focus: false } }));
    say("assistant", data.result.message || "The bug-fix specification is written.");
    say("note", "Draft saved to " + data.file + ". Save and close to move it to Ready, or edit it and Submit for a review.");
  } catch (e) {
    thinking.stop();
    retry(e.message, () => writeSentrySpec(issue, context));
  } finally {
    setBusy(false);
    refreshTasks();
  }
}

// --- Fixing a bug ------------------------------------------------------------------
// In a bug task, the chat and Submit go to the bug-hunter, with the bug report as it is in the editor. While it
// has not found the bug, it answers with follow-up questions (or says it could not find it). Once it has, its bug
// report replaces the editor's text, which the user can then edit: Save and close moves it to Ready, and an edit
// turns the button back into Submit, which has the bug-hunter re-read the report.

// Sends a message ("" for an edited report) to the bug-hunter: { result, note? } or { error }, like an asker.
async function huntBug(message, markdown) {
  const data = await api.huntBug(message, markdown);
  // The bug task is saved as a draft before the hunt, so it is known even when the hunt fails.
  if (data.task) {
    setTask(data.task);
    refreshTasks();
  }
  if (data.error) return data;
  const { message: reply, specification } = data.result || {};
  if (!specification) return { result: reply };
  store.set((s) => ({ accepted: true, doc: { markdown: specification, version: s.doc.version + 1, focus: false } }));
  return {
    result: reply || "The bug report is written.",
    note: "Bug report saved to " + data.file + ". Click Save and close to move it to Ready, or edit it and Submit to have the agent re-read it.",
  };
}

// The user edited the bug report: the bug-hunter re-reads it and hunts again.
async function submitBugReport() {
  const markdown = editorMarkdown();
  if (!markdown || shell.get().busy || store.get().current === null) return;
  say("note", "Bug report submitted. The agent re-reads it.");
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await huntBug("", markdown);
    thinking.stop();
    if (data.error) return say("error", "Error: " + data.error);
    say("assistant", data.result || "(No answer.)");
    if (data.note) say("note", data.note);
  } catch (e) {
    thinking.stop();
    say("error", "Error: " + e.message);
  } finally {
    setBusy(false);
  }
}

// A Sentry link in a bug task is part of the user's description for the bug-hunter.
chatHandlers.editor = (message) => store.get().type !== "bug" && handleSentryLinks(message);

// A message in the chat goes to the task's Claude conversation, with the editor's spec: the bug-hunter's in a bug
// task, else the writer's.
askers.editor = (question) => (store.get().type === "bug" ? huntBug(question, editorMarkdown()) : askWriter(question));

// When the writer changed the spec, it replaces the editor's text like an edit of the user's: the button goes back
// to Submit.
async function askWriter(question) {
  const data = await api.ask(question, editorMarkdown());
  if (data.error || typeof data.result === "string") return data;
  const { message, specification } = data.result || {};
  if (specification && store.get().current !== null) {
    countEdit();
    store.set((s) => ({ accepted: false, doc: { markdown: specification, version: s.doc.version + 1, focus: false, keepScroll: true } }));
    return {
      result: message || "The specification is updated.",
      note: "Claude updated the specification in the editor. Click Submit when it is ready.",
    };
  }
  return { result: message };
}
