// Sanitized Markdown as HTML.
import { html, renderMarkdown } from "../shell.js";

export function Markdown({ text, class: cls = "" }) {
  return html`<div class=${"md " + cls} dangerouslySetInnerHTML=${{ __html: renderMarkdown(text) }} />`;
}
