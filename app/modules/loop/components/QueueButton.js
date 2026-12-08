// The play button right of the Ready title: runs the Ready queue (see ../queue.js). While the queue runs, it is
// a pause button. While a single task's loop runs, or something else is working (busy), it is disabled.
import { html, shell } from "../../../ui/shell.js";
import { toggleQueue } from "../queue.js";

const labels = {
  idle: "Run ready tasks",
  running: "Pause ready tasks",
  pausing: "Pausing ready tasks…",
};

export function QueueButton() {
  const { queue, running, busy } = shell.use();
  const disabled = queue === "pausing" || (queue === "idle" && (Boolean(running) || busy));
  return html`
    <button class="icon-btn queue-button" type="button" data-state=${queue} title=${labels[queue]} aria-label=${labels[queue]} disabled=${disabled} onClick=${toggleQueue}>
      <svg class="icon-play" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
      <svg class="icon-pause" viewBox="0 0 12 12" fill="currentColor"><rect x="2.6" y="2" width="2.3" height="8" rx="0.8"/><rect x="7.1" y="2" width="2.3" height="8" rx="0.8"/></svg>
      <svg class="icon-pausing" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
    </button>
  `;
}
