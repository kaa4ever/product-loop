// Writing tasks: the specification editor with its Submit row in the content area,
// and the question-and-answer session with Claude in the chat.
import { createRef } from "preact";
import { useEffect } from "preact/hooks";
import {
  html, createStore, shell, askers, say, addMessage, removeMessage, clearMessages,
  startThinking, setBusy, setInputMode, show, refreshTasks, prettyName, renderMarkdown,
} from "../../ui/shell.js";

const api = window.work.writing;

const store = createStore({
  current: null, // "status/name", "" for a new unsaved task, null when the editor is not shown
  title: "",
  qa: null, // { questions, answers } while the user answers Claude's questions
  // What to load into the editor. Bumping `version` replaces the editor's content.
  doc: { markdown: "", version: 0, focus: false },
});

// The editor is a contenteditable element that the user edits directly, so Preact only
// renders the empty element; its content is set and read through this ref.
const editor = createRef();

// The editor and Submit are locked while Claude works and while questions are being answered.
export function EditorView() {
  const { busy } = shell.use();
  const { current, title, qa, doc } = store.use();
  const locked = busy || qa !== null;

  useEffect(() => {
    const el = editor.current;
    el.innerHTML = renderMarkdown(doc.markdown);
    el.scrollTop = 0;
    if (doc.focus) el.focus();
  }, [doc.version]);

  // Another module took over the content area.
  useEffect(() => () => {
    store.set({ current: null });
    endQA();
  }, []);

  return html`
    <div class="view">
      <div class="content-head">
        <h1>${title}</h1>
        <button class="secondary" type="button" onClick=${pickImages}>Insert image</button>
      </div>
      <div
        id="editor"
        class="md"
        ref=${editor}
        contenteditable=${locked ? "false" : "true"}
        spellcheck="true"
        onPaste=${onPaste}
        onDrop=${onDrop}
      />
      <div class="editor-foot">
        <button id="submit" type="button" disabled=${locked || current === null} onClick=${submit}>Submit</button>
      </div>
    </div>
  `;
}

function showInEditor(title, markdown) {
  endQA();
  store.set((s) => ({ title, doc: { markdown: markdown || "", version: s.doc.version + 1, focus: true } }));
  clearMessages();
  show("editor");
}

// Opens a task ("status/name") in the editor.
export async function open(value) {
  if (shell.get().busy || value === store.get().current) return;
  const data = await api.openTask(value);
  if (data.error) return say("error", "Error: " + data.error);
  showInEditor(prettyName(value.split("/")[1]), data.result);
  store.set({ current: data.task });
  shell.set({ active: data.task });
  refreshTasks();
}

export async function newTask() {
  if (shell.get().busy) return;
  const data = await api.newTask();
  if (data.error) return say("error", "Error: " + data.error);
  showInEditor("New task", data.result);
  store.set({ current: "" });
  shell.set({ active: null });
  say("note", "Fill out the template and click Submit when ready.");
  refreshTasks();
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
}

async function insertFiles(files, range) {
  for (const file of files) {
    insertImage(await api.saveImage(await file.arrayBuffer(), file.type), range);
    range = savedRange;
  }
}

const imageFiles = (list) => [...list].filter((f) => f.type.startsWith("image/"));

function onPaste(e) {
  const files = imageFiles(e.clipboardData.files);
  if (!files.length) return;
  e.preventDefault();
  insertFiles(files, window.getSelection().getRangeAt(0));
}

function onDrop(e) {
  const files = imageFiles(e.dataTransfer.files);
  if (!files.length) return;
  e.preventDefault();
  insertFiles(files, document.caretRangeFromPoint(e.clientX, e.clientY));
}

// Stop Electron from opening a dropped file in place of the app.
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());

async function pickImages() {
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

// Sends the editor to Claude. If Claude has questions, they are asked one at a time
// in the chat (task in drafts); a complete spec moves the task to Ready.
async function submit() {
  const markdown = editorMarkdown();
  const { qa, current } = store.get();
  if (!markdown || shell.get().busy || qa || current === null) return;
  say("note", "Specification submitted.");
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await api.submitSpec(markdown);
    thinking.stop();
    if (data.error) return say("error", "Error: " + data.error);
    const review = data.result;
    setTask(data.task);
    if (review.needs_more_info) {
      say("note", "Draft saved to " + data.file);
      if (review.message) say("assistant", review.message);
      startQA(review.questions);
    } else {
      say("assistant", review.message || "The specification is complete.");
      say("note", "Ready: saved to " + data.file);
    }
  } catch (e) {
    thinking.stop();
    say("error", "Error: " + e.message);
  } finally {
    setBusy(false);
    refreshTasks();
  }
}

// --- Questions and answers ---------------------------------------------------
// Claude's questions are asked one at a time in the chat, and the chat input takes
// the answers. When the last one is answered (or skipped), Claude merges the
// answers into the spec.
function startQA(questions) {
  store.set({ qa: { questions, answers: [] } });
  setInputMode({ placeholder: "Your answer", send: answer, skip: () => answer("") });
  askNext();
}

function endQA() {
  if (!store.get().qa) return;
  store.set({ qa: null });
  setInputMode(null);
}

function askNext() {
  const { questions, answers } = store.get().qa;
  const q = questions[answers.length];
  const meta = `Question ${answers.length + 1} of ${questions.length}` + (q.section ? ` · ${q.section}` : "");
  addMessage("assistant", { text: q.question, meta });
}

function answer(text) {
  const { qa } = store.get();
  if (!qa || shell.get().busy) return;
  addMessage("user", { text: text || "Skipped", skipped: !text });
  const answers = [...qa.answers, text];
  store.set({ qa: { ...qa, answers } });
  if (answers.length < qa.questions.length) return askNext();
  const items = qa.questions.map((q, i) => ({ section: q.section, question: q.question, answer: answers[i] }));
  endQA();
  merge(items);
}

// Sends all answers to Claude, which merges them into the spec. The updated spec
// replaces the editor content and the task moves to Ready.
async function merge(items) {
  say("note", "All questions answered. Claude is updating the specification.");
  setBusy(true);
  const thinking = startThinking();
  try {
    const data = await api.mergeAnswers(items);
    thinking.stop();
    if (data.error) return mergeFailed(items, data.error);
    setTask(data.task);
    store.set((s) => ({ doc: { markdown: data.result.specification, version: s.doc.version + 1, focus: false } }));
    say("assistant", data.result.message || "The specification is updated.");
    say("note", "Ready: saved to " + data.file);
  } catch (e) {
    thinking.stop();
    mergeFailed(items, e.message);
  } finally {
    setBusy(false);
    refreshTasks();
  }
}

// Keeps the answers so the merge can be tried again without answering everything anew.
function mergeFailed(items, message) {
  say("error", "Error: " + message);
  const id = addMessage("action", {
    label: "Try again",
    onClick: () => {
      if (shell.get().busy) return;
      removeMessage(id);
      merge(items);
    },
  });
}

// A question in the chat goes to the task's Claude conversation, with the editor's spec.
askers.editor = (question) => api.ask(question, editorMarkdown());
