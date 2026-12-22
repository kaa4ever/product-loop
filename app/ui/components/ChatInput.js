// Sends a question to Claude about what is open, unless a module took over the input. An asker answers
// { result } or { error }, and may add a note to show after the answer.
// A module that takes over the input can also accept images, from the Add image button or dropped around the input.
// Disabled while Claude is working, or while the open task's loop runs.
import { useEffect, useRef, useState } from "preact/hooks";
import { html, shell, askers, chatHandlers, chatDraft, emptyDraft, say, setBusy, startThinking, focusChat } from "../shell.js";
import { Thumbnails } from "./Thumbnails.js";

export function ChatInput() {
  const { busy: working, running, active, inputMode, view, focusChat: focusRequest } = shell.use();
  const busy = working || (Boolean(running) && running === active);
  const { text, images } = chatDraft.use();
  const [savingImages, setSavingImages] = useState(0); // how many times images were added that are still being saved
  const input = useRef(null);
  const filePicker = useRef(null);
  const acceptsImages = Boolean(inputMode?.saveImages);
  const wantsFocus = useRef(false);

  // A new input mode starts with its own draft, or an empty input.
  useEffect(() => chatDraft.set(inputMode?.draft || emptyDraft), [inputMode]);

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
    if ((!message && !images.length) || busy || savingImages) return;
    chatDraft.set(emptyDraft);
    if (inputMode) return inputMode.send(message, images);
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

  async function addImages(files) {
    if (!acceptsImages || busy) return;
    setSavingImages((count) => count + 1);
    try {
      const added = await inputMode.saveImages(files);
      // Another input mode may have taken over while the images were saved.
      if (shell.get().inputMode === inputMode) chatDraft.set((draft) => ({ images: [...draft.images, ...added] }));
      else inputMode.addLateImages?.(added);
    } finally {
      setSavingImages((count) => count - 1);
    }
  }

  function onFilesPicked(e) {
    addImages([...e.currentTarget.files]);
    e.currentTarget.value = ""; // so the same file can be picked again
  }

  const removeImage = (removed) => chatDraft.set((draft) => ({ images: draft.images.filter((image) => image !== removed) }));

  return html`
    <form
      class="chat-foot"
      onSubmit=${(e) => { e.preventDefault(); send(); }}
      onDrop=${(e) => { e.preventDefault(); addImages([...e.dataTransfer.files]); }}
    >
      <${Thumbnails} images=${images} onRemove=${removeImage} />
      <textarea
        id="chat-input"
        ref=${input}
        rows="2"
        aria-label="Message"
        value=${text}
        disabled=${busy}
        placeholder=${busy ? "Wait for the agent to finish" : inputMode?.placeholder || "Ask a question"}
        onInput=${(e) => chatDraft.set({ text: e.currentTarget.value })}
        onKeyDown=${(e) => {
          // Enter sends, Shift+Enter adds a new line.
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div class="chat-actions">
        ${acceptsImages && html`
          <input ref=${filePicker} type="file" accept=${inputMode.acceptedFiles} multiple hidden onChange=${onFilesPicked} />
          <button class="secondary add-image" type="button" disabled=${busy} onClick=${() => filePicker.current.click()}>Add image</button>
        `}
        ${inputMode?.skip && html`<button class="secondary" type="button" disabled=${busy || savingImages > 0} onClick=${() => !busy && inputMode.skip()}>Skip</button>`}
        <button type="submit" disabled=${busy || savingImages > 0}>Send</button>
      </div>
    </form>
  `;
}

