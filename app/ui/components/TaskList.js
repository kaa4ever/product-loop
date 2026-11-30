// The tasks with one status ("drafts", "ready" or "completed"). open("status/name") is called on click,
// remove("status/name") when the trash can at the right of a row is clicked. Without remove, there is no trash can.
import { html, shell, prettyName } from "../shell.js";

export function TaskList({ status, names, open, remove }) {
  const { active, busy } = shell.use();
  if (!names.length) return html`<ul class="task-list"><li class="empty">None</li></ul>`;
  return html`
    <ul class="task-list">
      ${names.map((name) => {
        const value = `${status}/${name}`;
        return html`
          <li key=${value} class=${value === active ? "active" : ""} title=${name} onClick=${() => open(value)}>
            <span class="task-name">${prettyName(name)}</span>
            ${remove && html`<button class="task-delete" type="button" title="Delete task" aria-label="Delete task" disabled=${busy}
              onClick=${(e) => { e.stopPropagation(); remove(value); }}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5"/></svg>
            </button>`}
          </li>
        `;
      })}
    </ul>
  `;
}
