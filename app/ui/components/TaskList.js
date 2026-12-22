// The tasks with one status ("drafts", "ready" or "completed"), each with an icon left of its title for its type:
// a bug task or a feature. open("status/name") is called on click,
// remove("status/name") when the trash can at the right of a row is clicked. Without remove, there is no trash can.
// The task whose loop runs shows a play icon with a spinning arc around it at the right of its row; a task whose loop failed
// while the user was elsewhere shows an X, and a task that was just completed a check, until it is opened.
// The icon only shows the state: clicking it opens the task like the rest of the row.
// With reorder(names), the rows can be reordered by pressing and dragging them (see useDragOrder); the first
// `pinned` rows stay at the top.
import { html, shell, prettyName } from "../shell.js";
import { useDragOrder } from "./useDragOrder.js";

const statusIcons = {
  running: html`<svg viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>`,
  failed: html`<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>`,
  completed: html`<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>`,
};
const statusTitles = { running: "Running", failed: "Failed", completed: "Completed" };

const typeIcons = {
  bug: html`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5a2.5 2.5 0 0 1 5 0"/><rect x="4.5" y="4.5" width="7" height="8.5" rx="3.5"/><path d="M8 7v6M4.5 8H2M11.5 8H14M4.8 11l-2 1.5M11.2 11l2 1.5M4.8 5.5L3 4M11.2 5.5L13 4"/></svg>`,
  feature: html`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 1.5h5.5L12.5 4.5v10h-8.5z"/><path d="M9.5 1.5v3h3M6.5 8h4M6.5 10.5h4"/></svg>`,
};
const typeTitles = { bug: "Bug", feature: "Feature" };

export function TaskList({ status, names, open, remove, reorder, pinned = 0 }) {
  const { active, busy, running, statuses, tasks } = shell.use();
  const order = useDragOrder({ names, reorder, pinned });
  if (!names.length) return html`<ul class="task-list"><li class="empty">None</li></ul>`;
  const listClasses = ["task-list", order.sortable && "sortable", order.dragging && "dragging"].filter(Boolean).join(" ");
  return html`
    <ul class=${listClasses} ref=${order.list}>
      ${names.map((name, index) => {
        const value = `${status}/${name}`;
        const state = value === running ? "running" : statuses[value];
        const type = (tasks.bugs || []).includes(value) ? "bug" : "feature";
        const rowClasses = [value === active && "active", ...order.rowClasses(name, index)].filter(Boolean).join(" ");
        return html`
          <li key=${value} class=${rowClasses} title=${name} ...${order.rowProps(name)}
            onClick=${() => { if (!order.endedDrag()) open(value); }}>
            <span class="task-type" data-type=${type} title=${typeTitles[type]} aria-label=${typeTitles[type]}>${typeIcons[type]}</span>
            <span class="task-name">${prettyName(name)}</span>
            ${remove && html`<button class="task-delete" type="button" title="Delete task" aria-label="Delete task" disabled=${busy || value === running}
              onClick=${(e) => { e.stopPropagation(); remove(value); }}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5"/></svg>
            </button>`}
            ${state && html`<span class="task-status" data-state=${state} title=${statusTitles[state]} aria-label=${statusTitles[state]}>${statusIcons[state]}</span>`}
          </li>
        `;
      })}
    </ul>
  `;
}
