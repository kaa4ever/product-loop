// One chat message. The kinds and their fields are listed at addMessage in ui/shell.js.
import { html } from "../shell.js";
import { Markdown } from "./Markdown.js";
import { Thinking } from "./Thinking.js";

export function Message({ kind, text, meta, skipped, name, detail, isError, label, onClick }) {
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
