// A git mini step in the loop ("Git: Verifying clean branch", "Git: Committing", ...), with a muted line for what
// it did or the error it hit. Like the other steps, it is run from the loop's play button next to the task title
// (modules/loop/).
import { html } from "../../../ui/shell.js";
import { MiniStep } from "../../../ui/components/MiniStep.js";
import { store } from "../renderer.js";

export function GitStep({ id, step, title }) {
  const s = store.use();
  const state = s[step];
  const line = state === "failed" ? s.errors[step] : state === "done" ? s.notes[step] : null;
  return html`<${MiniStep} id=${id} state=${state} title=${title} line=${line} />`;
}
