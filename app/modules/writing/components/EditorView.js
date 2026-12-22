// The specification editor with its Submit row (Save and close once Claude accepted the spec). The editor and Submit are locked while
// Claude works, and a bug task's editor until the bug-hunter wrote the bug report. A follow-up task shows the paragraph linking to its parent
// above the editor, where the user cannot change it. While questions are being answered, Submit waits for a change to the spec.
import { useEffect, useLayoutEffect } from "preact/hooks";
import { html, shell, renderMarkdown } from "../../../ui/shell.js";
import { FollowUpNote } from "./FollowUpNote.js";
import { store, editor, endQA, pickImages, onPaste, onDrop, submit, onEdit, saveAndClose, isSpecChanged } from "../renderer.js";

export function EditorView() {
  const { busy } = shell.use();
  const { current, type, title, followUpOf, qa, doc, accepted } = store.use();
  const awaitingBugReport = type === "bug" && !doc.markdown.trim();
  const locked = busy || awaitingBugReport;
  const awaitingChange = qa !== null && !isSpecChanged();

  // Together with the render, not after it: Submit and Save and close read the spec from the editor.
  useLayoutEffect(() => {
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
      <${FollowUpNote} parent=${followUpOf} />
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
          : html`<button id="submit" type="button" disabled=${locked || awaitingChange || current === null} onClick=${submit}>Submit</button>`}
      </div>
    </div>
  `;
}
