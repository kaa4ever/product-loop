// One chat message. The kinds and their fields are listed at addMessage in ui/shell.js.
import { html } from "../shell.js";
import { Markdown } from "./Markdown.js";
import { Thinking } from "./Thinking.js";
import { Thumbnails } from "./Thumbnails.js";

export function Message({ kind, text, meta, skipped, images, onEdit, name, detail, isError, label, onClick }) {
  switch (kind) {
    case "assistant":
      return html`<div class="msg assistant">${meta && html`<span class="qa-meta">${meta}</span>`}<${Markdown} text=${text} /></div>`;
    case "user":
      return html`
        <div class=${"msg user" + (skipped ? " skipped" : "") + (onEdit ? " editable" : "")}>
          ${text}
          <${Thumbnails} images=${images} />
          ${onEdit && html`<button type="button" class="answer-edit" title="Edit answer" aria-label="Edit answer" onClick=${onEdit}>${pencilIcon}</button>`}
        </div>
      `;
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

const pencilIcon = html`
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/></svg>
`;
