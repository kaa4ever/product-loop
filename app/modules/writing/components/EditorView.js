// The specification editor with its Submit row (Save and close once Claude accepted the spec). The editor and Submit are locked while
// Claude works and while questions are being answered.
import { useEffect } from "preact/hooks";
import { html, shell, renderMarkdown } from "../../../ui/shell.js";
import { store, editor, endQA, pickImages, onPaste, onDrop, submit, onEdit, saveAndClose } from "../renderer.js";

export function EditorView() {
  const { busy } = shell.use();
  const { current, title, qa, doc, accepted } = store.use();
  const locked = busy || qa !== null;

  useEffect(() => {
    const el = editor.current;
    el.innerHTML = renderMarkdown(doc.markdown);
    if (!doc.keepScroll) el.scrollTop = 0;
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
        onInput=${onEdit}
      />
      <div class="editor-foot">
        ${accepted
          ? html`<button id="save-and-close" type="button" disabled=${locked || !current} onClick=${saveAndClose}>Save and close</button>`
          : html`<button id="submit" type="button" disabled=${locked || current === null} onClick=${submit}>Submit</button>`}
      </div>
    </div>
  `;
}
