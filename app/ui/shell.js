// What the window shell shares with the modules: Preact's `html` tag, small stores,
// and the shell's state and actions (busy flag, chat messages, views, task list).
import { h } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import htm from "htm";

export const html = htm.bind(h);

// Lists of elements are iterable in every browser. Some DOM implementations (e.g. domino, used to
// render the window outside Electron) leave this out for lists found by tag name: add it there.
const byTag = globalThis.document?.getElementsByTagName?.("*");
if (byTag && !byTag[Symbol.iterator]) {
  Object.getPrototypeOf(byTag)[Symbol.iterator] = function* () {
    for (let i = 0; i < this.length; i++) yield this.item(i);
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
export function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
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
}

// --- Shell state --------------------------------------------------------------------
export const shell = createStore({
  project: "product-loop", // project folder name, shown in the title bar
  busy: false, // Claude or an agent is working; blocks switching tasks and the chat input
  active: null, // task highlighted in the list ("status/name")
  view: "empty", // what fills the content area: "empty", "editor" or "tests"
  tasks: { drafts: [], ready: [], completed: [] },
  messages: [], // chat messages, see addMessage
  inputMode: null, // { placeholder, send(text), skip() } while a module uses the chat input for something else
  chatInput: true, // false hides the chat input (after Save and close), until another view is shown
  focusChat: 0, // bumped to ask the chat input for focus as soon as it is enabled
});

// Answers a question typed in the chat, per view: async (question) => { result } or { error }.
// Each module adds its own.
export const askers = {
  empty: (question) => window.work.ask(question),
};

// A completed task ("completed/name") is read-only: its steps can be browsed, but nothing runs.
export const isCompleted = (task) => String(task || "").startsWith("completed/");
export const readOnly = () => isCompleted(shell.get().active);

export function setBusy(on) {
  shell.set({ busy: on });
}

export function show(view) {
  shell.set(view === "empty" ? { view } : { view, chatInput: true });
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

// --- Chat messages --------------------------------------------------------------------
// A message is { id, kind, ...fields }. Kinds:
//   assistant { text, meta? }   Markdown; meta is a small line above it
//   user { text, skipped? }     note { text }   error { text }   thinking {}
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

// --- Helpers ----------------------------------------------------------------------------
export function renderMarkdown(text) {
  return DOMPurify.sanitize(marked.parse(text || ""));
}

// "3-dark-mode-toggle" -> "Dark mode toggle"
export function prettyName(name) {
  const words = name.replace(/^\d+-/, "").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
