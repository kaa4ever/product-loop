// The tasks with one status ("drafts" or "ready"). open("status/name") is called on click.
import { html, shell, prettyName } from "../shell.js";

export function TaskList({ status, names, open }) {
  const { active } = shell.use();
  if (!names.length) return html`<ul class="task-list"><li class="empty">None</li></ul>`;
  return html`
    <ul class="task-list">
      ${names.map((name) => {
        const value = `${status}/${name}`;
        return html`<li key=${value} class=${value === active ? "active" : ""} title=${name} onClick=${() => open(value)}>${prettyName(name)}</li>`;
      })}
    </ul>
  `;
}
