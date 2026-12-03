// The revert button just left of the play button, on a ready task that has been started. After the user
// confirms, it resets all the task's progress (its steps, logs and reports, and its git branch), keeping
// only the task specification. Disabled while a loop runs or Claude is working.
import { html, shell, readOnly } from "../../../ui/shell.js";
import { store as testing } from "../../testing/renderer.js";
import { store as writing } from "../../test-writing/renderer.js";
import { store as implementation } from "../../implementation/renderer.js";
import { store as reviewing } from "../../review/renderer.js";
import { store as correctness } from "../../correctness/renderer.js";
import { store as git, commits } from "../../git/renderer.js";
import { store, hasProgress, revertTask } from "../renderer.js";

export function RevertButton() {
  const { running } = store.use();
  // The steps' own state decides whether there is progress to revert.
  testing.use();
  writing.use();
  implementation.use();
  reviewing.use();
  correctness.use();
  git.use();
  commits.use();
  const { busy, running: loop } = shell.use();
  if (readOnly() || !hasProgress()) return null;
  const label = "Revert task";
  return html`
    <button type="button" class="revert-button" title=${label} aria-label=${label} disabled=${running || Boolean(loop) || busy} onClick=${revertTask}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v3.5h3.5"/><path d="M3.4 6.5A5 5 0 1 1 3 9"/></svg>
    </button>
  `;
}
