// The "Log details +" link at the bottom of a completed (passed or failed) step. Clicking it expands the
// step further to show the raw input and output of the step's agents (their logs in the task folder),
// and clicking it again collapses the log. Clicks here do not expand or collapse the step itself.
// load() resolves with { result: text }.
import { useState } from "preact/hooks";
import { html } from "../shell.js";

export function LogDetails({ load }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  async function toggle(e) {
    e.preventDefault();
    if (open) return setOpen(false);
    setOpen(true);
    setText("Loading…");
    try {
      const data = await load();
      setText(data?.result || "");
    } catch (err) {
      setText("The log could not be read: " + err.message);
    }
  }

  return html`
    <div class="log-details" onClick=${(e) => e.stopPropagation()}>
      <a class="log-link" href="#" role="button" aria-expanded=${String(open)} onClick=${toggle}>Log details ${open ? "−" : "+"}</a>
      ${open && html`<pre class="log-text">${text || "There is no log for this step."}</pre>`}
    </div>
  `;
}
