// What the window shell shares with the modules: Preact's `html` tag, small stores,
// and the shell's state and actions (busy flag, chat messages, views, task list).
import { h } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import htm from "htm";

export const html = htm.bind(h);

// Lists of elements are iterable in every browser. Some DOM implementations (e.g. domino, used to
// render the window outside Electron) leave this out for lists found by tag name and for an element's
// children: add it there.
const elementLists = [globalThis.document?.getElementsByTagName?.("*"), globalThis.document?.documentElement?.children];
for (const list of elementLists) {
  if (!list || list[Symbol.iterator]) continue;
  Object.getPrototypeOf(list)[Symbol.iterator] = function* () {
    for (let index = 0; index < this.length; index++) yield this.item(index);
  };
}
// querySelector finds nothing: null in every browser, undefined in domino. Domino's prototypes cannot
// be changed, so the document and each element it creates get their own querySelector that gives null.
const doc = globalThis.document;
if (doc?.querySelector && doc.querySelector("#__no-such-element__") === undefined) {
  const nullOnMiss = (node) => {
    const original = node.querySelector;
    Object.defineProperty(node, "querySelector", { value: (selector) => original.call(node, selector) ?? null, configurable: true });
    return node;
  };
  nullOnMiss(doc);
  for (const create of ["createElement", "createElementNS"]) {
    const original = doc[create];
    Object.defineProperty(doc, create, { value: (...args) => nullOnMiss(original.apply(doc, args)), configurable: true });
  }
}

// --- Stores -------------------------------------------------------------------------
// A store holds plain state. set() merges a patch (or the result of fn(state)) and
// re-renders every component that called use(). Stores live outside components, so
// async code (Claude answers, agent progress) can update them at any time.
//
// A store made with { run: true } holds the state of the task whose loop runs, when it is open.
// Its `run` view (store.run.get / store.run.set) always reaches the running task's state: the open
// state while the running task is open, the parked state while the user is elsewhere (see park()).
export function createStore(initial, { run = false } = {}) {
  let state = initial;
  const listeners = new Set();
  const store = {
    get: () => state,
    set(patch) {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
      for (const fn of listeners) fn();
    },
    // Subscribes right after the first render, and re-renders at once if the state
    // changed in between (e.g. a fast IPC answer), so no update is missed.
    use() {
      const [, rerender] = useState(0);
      const rendered = state;
      useLayoutEffect(() => {
        const fn = () => rerender((n) => n + 1);
        listeners.add(fn);
        if (state !== rendered) fn();
        return () => listeners.delete(fn);
      }, []);
      return state;
    },
  };
  if (run) {
    store.initial = initial; // the state of a task that was just opened, before anything ran
    runStores.add(store);
    store.run = {
      get: () => (parked ? parked.states.get(store) : state),
      set(patch) {
        if (!parked) return store.set(patch);
        const old = parked.states.get(store);
        parked.states.set(store, { ...old, ...(typeof patch === "function" ? patch(old) : patch) });
      },
    };
  }
  return store;
}

// --- Shell state --------------------------------------------------------------------
export const shell = createStore({
  project: "product-loop", // project folder name, shown in the title bar
  busy: false, // Claude is working on what is open; blocks switching tasks and the chat input
  running: null, // the ready task ("ready/name") whose loop runs, in the background or open; only one at a time
  queue: "idle", // the Ready queue (modules/loop/): idle, running (its tasks' loops run one after another) or pausing
  statuses: {}, // "status/name" -> "failed" or "completed": the icon at the right of a task in the list, until it is opened
  active: null, // task highlighted in the list ("status/name")
  view: "empty", // what fills the content area: "empty" (the start screen), "editor" or "tests"
  tasks: { drafts: [], ready: [], completed: [], bugs: [] }, // bugs: the bug tasks ("status/name")
  messages: [], // chat messages, see addMessage
  // While a module uses the chat input for something else: { placeholder, draft?, send(text, images), skip(),
  // saveImages(files), acceptedFiles, addLateImages?(images) }. draft is what the input starts with (see chatDraft);
  // saveImages saves the image files among the files the user adds, and resolves with [{ path, url, name }];
  // acceptedFiles is the accept attribute of the file picker; addLateImages gets the images that were saved only
  // after another input mode took over (without it, they are discarded).
  inputMode: null,
  focusChat: 0, // bumped to ask the chat input for focus as soon as it is enabled
});

// What the user has in the chat input but has not sent yet. images: [{ path, url, name }].
export const emptyDraft = { text: "", images: [] };
export const chatDraft = createStore(emptyDraft);

// Answers a question typed in the chat, per view: async (question) => { result } or { error }.
// Each module adds its own.
export const askers = {};

// Takes over a message typed in the chat before it goes to askers, per view: (message) => true when it
// handled the message itself (showing it in the chat too), false to let the asker answer it.
export const chatHandlers = {};

// A completed task ("completed/name") is read-only: its steps can be browsed, but nothing runs.
export const isCompleted = (task) => String(task || "").startsWith("completed/");
export const readOnly = () => isCompleted(shell.get().active);

export function setBusy(on) {
  shell.set({ busy: on });
}

export function show(view) {
  shell.set({ view });
}

// Lets a module take over the chat input (e.g. for answers), or gives it back with null.
export function setInputMode(mode) {
  shell.set({ inputMode: mode });
  if (mode) focusChat();
}

export function focusChat() {
  shell.set((s) => ({ focusChat: s.focusChat + 1 }));
}

export async function refreshTasks() {
  shell.set({ tasks: await window.work.listTasks() });
}

// --- The running task ----------------------------------------------------------------
// While a task's loop runs, the user can open other tasks. The running task's state (the run stores)
// and its chat are then parked here, and its progress keeps going into them. Opening the task again
// brings them back. The parked state stays after the loop ends, until the task is opened again,
// another loop starts or the task moves to Completed.
const runStores = new Set();
let parked = null; // { task, states: Map(store -> state), messages }

export const runningElsewhere = () => {
  const { running, active } = shell.get();
  return Boolean(running) && running !== active;
};

// Called before another task (or a new one) is opened: parks the running task if it is open.
export function park() {
  const { running, active, messages } = shell.get();
  if (parked || !running || running !== active) return;
  parked = { task: running, states: new Map([...runStores].map((s) => [s, s.get()])), messages };
}

// Opens the parked task again ("status/name"), as it is now. False if that task is not parked.
export function unpark(task) {
  if (!parked || parked.task !== task) return false;
  const { states, messages } = parked;
  parked = null;
  for (const [store, state] of states) store.set(state);
  shell.set({ active: task, messages, inputMode: null });
  clearStatus(task);
  return true;
}

// Whether `task` ("status/name") is parked: it ran in the background and its state is kept.
export function isParked(task) {
  return parked?.task === task;
}

// Every run store's state for a task that was just opened: its first state, with `patches` (store -> state) on top.
export function openedStates(patches = new Map()) {
  return new Map([...runStores].map((s) => [s, { ...s.initial, ...patches.get(s) }]));
}

// Parks a ready task that is not open with `states` (see openedStates), so its loop can run in the background.
// Replaces any parked task.
export function parkAs(task, states) {
  parked = { task, states, messages: [] };
}

// Forgets the parked task, e.g. when another loop starts or the parked task was completed.
export function dropParked(task) {
  if (!task || parked?.task === task) parked = null;
}

export function setStatus(task, status) {
  shell.set((s) => ({ statuses: { ...s.statuses, [task]: status } }));
}

export function clearStatus(task) {
  if (!(task in shell.get().statuses)) return;
  shell.set((s) => {
    const { [task]: _, ...rest } = s.statuses;
    return { statuses: rest };
  });
}

// --- Chat messages --------------------------------------------------------------------
// A message is { id, kind, ...fields }. Kinds:
//   assistant { text, meta? }   Markdown; meta is a small line above it
//   user { text, skipped?, images?, onEdit? }   images: [{ path, url, name }]; onEdit shows a pencil that calls it
//   note { text }   error { text }   thinking {}
//   tool { name, detail }       output { text, isError }
//   action { label, onClick }   a button in the chat
let nextId = 1;

export function addMessage(kind, fields = {}) {
  const id = nextId++;
  shell.set((s) => ({ messages: [...s.messages, { id, kind, ...fields }] }));
  return id;
}

// Shorthand for the common kinds that only have text.
export const say = (kind, text) => addMessage(kind, { text });

// The running task's chat: the open chat while it is open, its parked chat while the user is elsewhere.
export const runChat = {
  addMessage(kind, fields = {}) {
    if (!parked) return addMessage(kind, fields);
    const id = nextId++;
    parked.messages = [...parked.messages, { id, kind, ...fields }];
    return id;
  },
  say: (kind, text) => runChat.addMessage(kind, { text }),
  clear() {
    if (parked) parked.messages = [];
    else clearMessages();
  },
};

// Changes fields of a message that is in the chat.
export function updateMessage(id, fields) {
  shell.set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...fields } : m)) }));
}

export function removeMessage(id) {
  shell.set((s) => ({ messages: s.messages.filter((m) => m.id !== id) }));
}

export function clearMessages() {
  shell.set({ messages: [] });
}

// Shows "Thinking..." in the chat until stop() is called.
export function startThinking() {
  const id = addMessage("thinking");
  return { stop: () => removeMessage(id) };
}

// --- Saved step items ---------------------------------------------------------------------
// A step's items are saved in the running task's folder after each change (see shared/logs.js), per run,
// so they can be shown again when the task is opened later. Returns a store's `run` view that saves too:
// pick(state) gives what to save. `api` is the step's window.work API.
export function savingRun(store, api, pick) {
  const save = () => {
    const task = shell.get().running;
    if (!task || typeof api.saveItems !== "function") return;
    Promise.resolve(api.saveItems(task, pick(store.run.get()))).catch(() => {});
  };
  return {
    get: store.run.get,
    set(patch) {
      store.run.set(patch);
      save();
    },
  };
}

// The runs saved for a step of a task ("status/name"): [run], oldest first. [] when there are none
// (e.g. a task that ran before items were saved).
export async function savedRuns(api, task) {
  if (typeof api.items !== "function") return [];
  try {
    const data = await api.items(task);
    return Array.isArray(data?.result?.runs) ? data.result.runs : [];
  } catch {
    return [];
  }
}

// --- Helpers ----------------------------------------------------------------------------
export function renderMarkdown(text) {
  return DOMPurify.sanitize(marked.parse(text || ""));
}

// Markdown as plain text: the words without Markdown symbols, and with images left out.
export function markdownToPlainText(text) {
  return blocksText(marked.lexer(text || ""), "\n\n");
}

// Block tokens (headings, paragraphs, lists...) as text, one block per line or paragraph.
function blocksText(tokens, separator) {
  return tokens.map(blockText).filter(Boolean).join(separator);
}

function blockText(token) {
  switch (token.type) {
    case "list":
      return token.items.map((item) => blocksText(item.tokens, "\n")).join("\n");
    case "table":
      return [token.header, ...token.rows].map((cells) => cells.map((cell) => inlineText(cell.tokens)).join("\t")).join("\n");
    case "code":
      return token.text;
    case "blockquote":
      return blocksText(token.tokens, "\n\n");
    default:
      return token.tokens ? inlineText(token.tokens).trim() : "";
  }
}

// Inline tokens (text, emphasis, links...) as text. Marked gives text with HTML entities, so they are decoded.
function inlineText(tokens) {
  return tokens
    .map((token) => {
      if (token.type === "image") return "";
      if (token.type === "br") return "\n";
      if (token.tokens) return inlineText(token.tokens);
      return decodeEntities(token.text || "");
    })
    .join("");
}

// A textarea reads its content as plain text, so no markup in it is ever run or loaded.
function decodeEntities(text) {
  const decoder = document.createElement("textarea");
  decoder.innerHTML = text;
  return decoder.value;
}

// "3-dark-mode-toggle" -> "Dark mode toggle"
export function prettyName(name) {
  const words = name.replace(/^\d+-/, "").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
