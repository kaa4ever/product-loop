// Window shell: the task list, the content area (one view at a time) and the Agent Chat.
// Each module renders its own view (modules/<name>/renderer.js); shared state and
// actions are in ui/shell.js.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { html, shell, askers, say, setBusy, startThinking, focusChat, refreshTasks, prettyName, Markdown } from "./ui/shell.js";
import * as writing from "./modules/writing/renderer.js";
import * as testing from "./modules/testing/renderer.js";

const views = {
  empty: () => html`<div class="view empty-state">Pick a task, or start a new one with +</div>`,
  editor: writing.EditorView,
  tests: testing.TestsView,
};

function App() {
  const { project, view } = shell.use();
  const View = views[view];
  return html`
    <div class="titlebar">${project}</div>
    <div class="main">
      <${Sidebar} />
      <section class="col content"><${View} /></section>
      <${Chat} />
    </div>
  `;
}

// --- Task list -----------------------------------------------------------------------
// Clicking a draft opens it in the editor; clicking a ready task opens its tests.
function Sidebar() {
  const { tasks } = shell.use();
  return html`
    <aside class="col sidebar">
      <div class="col-head">
        <span>Tasks</span>
        <button class="icon-btn" type="button" title="New task" aria-label="New task" onClick=${writing.newTask}>
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5v9M1.5 6h9"/></svg>
        </button>
      </div>
      <${TaskList} status="drafts" names=${tasks.drafts} open=${writing.open} />
      <div class="col-head ready">
        <span>Ready</span>
        <button class="icon-btn" type="button" title="Run ready tasks" aria-label="Run ready tasks" onClick=${testing.runReady}>
          <svg viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
        </button>
      </div>
      <${TaskList} status="ready" names=${tasks.ready} open=${testing.open} />
    </aside>
  `;
}

function TaskList({ status, names, open }) {
  const { active } = shell.use();
  if (!names.length) return html`<ul class="task-list"><li class="empty">None</li></ul>`;
  return html`
    <ul class="task-list">
      ${names.map((name) => {
        const value = `${status}/${name}`;
        return html`<li key=${value} class=${value === active ? "active" : ""} title=${name} onClick=${() => open(value)}>${prettyName(name)}</li>`;
      })}
    </ul>
  `;
}

// --- Agent Chat --------------------------------------------------------------------------
function Chat() {
  const { messages } = shell.use();
  const list = useRef(null);
  useEffect(() => {
    list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  return html`
    <aside class="col chat">
      <div class="col-head"><span>Agent Chat</span></div>
      <div id="messages" ref=${list}>
        ${messages.map((m) => html`<${Message} key=${m.id} ...${m} />`)}
      </div>
      <${ChatInput} />
    </aside>
  `;
}

function Message({ kind, text, meta, skipped, name, detail, isError, label, onClick }) {
  switch (kind) {
    case "assistant":
      return html`<div class="msg assistant">${meta && html`<span class="qa-meta">${meta}</span>`}<${Markdown} text=${text} /></div>`;
    case "user":
      return html`<div class=${"msg user" + (skipped ? " skipped" : "")}>${text}</div>`;
    case "thinking":
      return html`<${Thinking} />`;
    case "tool":
      return html`<div class="msg tool"><span class="tool-name">${name}</span><code>${detail}</code></div>`;
    case "output":
      return html`
        <details class=${"msg output" + (isError ? " error" : "")}>
          <summary>${isError ? "Error output" : "Output"}</summary>
          <pre>${text}</pre>
        </details>
      `;
    case "action":
      return html`<button type="button" class="secondary msg" onClick=${onClick}>${label}</button>`;
    default: // note, error
      return html`<div class=${"msg " + kind}>${text}</div>`;
  }
}

// "Thinking." -> "Thinking.." -> "Thinking..." -> "Thinking.." and round again.
const thinkingFrames = ["Thinking.", "Thinking..", "Thinking...", "Thinking.."];
function Thinking() {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((i) => (i + 1) % thinkingFrames.length), 400);
    return () => clearInterval(timer);
  }, []);
  return html`<div class="msg thinking">${thinkingFrames[frame]}</div>`;
}

// Sends a question to Claude about what is open, unless a module took over the input.
// Disabled while Claude or an agent is working.
function ChatInput() {
  const { busy, inputMode, view, focusChat: focusRequest } = shell.use();
  const [text, setText] = useState("");
  const input = useRef(null);
  const wantsFocus = useRef(false);

  // A new input mode starts with an empty input.
  useEffect(() => setText(""), [inputMode]);

  // Focus is applied once the input is enabled again.
  useEffect(() => {
    if (focusRequest) wantsFocus.current = true;
  }, [focusRequest]);
  useEffect(() => {
    if (wantsFocus.current && !busy) {
      wantsFocus.current = false;
      input.current.focus();
    }
  });

  async function send() {
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    if (inputMode) return inputMode.send(message);
    const ask = askers[view];
    if (!ask) return;
    say("user", message);
    setBusy(true);
    const thinking = startThinking();
    try {
      const data = await ask(message);
      thinking.stop();
      if (data.error) say("error", "Error: " + data.error);
      else say("assistant", data.result || "(No answer.)");
    } catch (e) {
      thinking.stop();
      say("error", "Error: " + e.message);
    } finally {
      setBusy(false);
      focusChat();
    }
  }

  return html`
    <form class="chat-foot" onSubmit=${(e) => { e.preventDefault(); send(); }}>
      <textarea
        id="chat-input"
        ref=${input}
        rows="2"
        aria-label="Message"
        value=${text}
        disabled=${busy}
        placeholder=${busy ? "Wait for the agent to finish" : inputMode?.placeholder || "Ask a question"}
        onInput=${(e) => setText(e.currentTarget.value)}
        onKeyDown=${(e) => {
          // Enter sends, Shift+Enter adds a new line.
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div class="chat-actions">
        ${inputMode?.skip && html`<button class="secondary" type="button" disabled=${busy} onClick=${() => !busy && inputMode.skip()}>Skip</button>`}
        <button type="submit" disabled=${busy}>Send</button>
      </div>
    </form>
  `;
}

render(html`<${App} />`, document.getElementById("app"));
window.work.project().then((p) => shell.set({ project: p.name }));
refreshTasks();
