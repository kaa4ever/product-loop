// The commit history sidebar at the right of a ready or completed task, like the Agent Chat sidebar:
// the task's commits, oldest first (the commits on its branch since it left product-loop, then its squash commit
// on product-loop once it exists). Each entry shows the commit's short message, which names the step that made it.
// Before the first commit the list is empty. Below the commits is the task's Summary (modules/costs/).
import { useEffect, useRef } from "preact/hooks";
import { html, shell } from "../../../ui/shell.js";
import { Summary } from "../../costs/components/Summary.js";
import { commits, refreshCommits } from "../renderer.js";

export function CommitHistory() {
  const { active } = shell.use();
  const { task, list } = commits.use();
  const shown = task === active ? list : [];
  const ref = useRef(null);
  // Load the commits of the task that is open (also when the running task is opened again).
  useEffect(() => {
    refreshCommits(active);
  }, [active]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [shown.length]);
  return html`
    <aside class="col commits">
      <div class="col-head"><span>Commits</span></div>
      <ol class="commit-list" ref=${ref}>
        ${shown.length === 0 && html`<li class="empty">No commits yet</li>`}
        ${shown.map((c) => html`
          <li key=${c.sha} class="commit" title=${c.sha}>
            <span class="commit-dot"></span>
            <span class="commit-subject">${c.subject}</span>
            <code class="commit-sha">${c.sha.slice(0, 7)}</code>
          </li>
        `)}
      </ol>
      <${Summary} />
    </aside>
  `;
}
