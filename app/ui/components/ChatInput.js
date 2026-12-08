// Sends a question to Claude about what is open, unless a module took over the input. An asker answers
// { result } or { error }, and may add a note to show after the answer.
// Disabled while Claude is working, or while the open task's loop runs.
import { useEffect, useRef, useState } from "preact/hooks";
import { html, shell, askers, chatHandlers, say, setBusy, startThinking, focusChat } from "../shell.js";

export function ChatInput() {
  const { busy: working, running, active, inputMode, view, focusChat: focusRequest } = shell.use();
  const busy = working || (Boolean(running) && running === active);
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
    if (chatHandlers[view]?.(message)) return;
    const ask = askers[view];
    if (!ask) return;
    say("user", message);
    setBusy(true);
    const thinking = startThinking();
    try {
      const data = await ask(message);
      thinking.stop();
      if (data.error) say("error", "Error: " + data.error);
      else {
        say("assistant", data.result || "(No answer.)");
        if (data.note) say("note", data.note);
      }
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

