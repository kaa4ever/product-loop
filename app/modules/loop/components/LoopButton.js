// The play button just right of a ready task's title. It runs the task's steps in order, or
// continues from the first step that is not done. While the steps run, it is a pause button.
// While another task's loop runs, it is disabled, with a note next to it. While the Ready queue runs,
// it can pause the task the queue runs, but no task can be started.
import { html, shell, readOnly, runningElsewhere } from "../../../ui/shell.js";
import { store as testing } from "../../testing/renderer.js";
import { store as writing } from "../../test-writing/renderer.js";
import { store as implementation } from "../../implementation/renderer.js";
import { store as reviewing } from "../../review/renderer.js";
import { store as uat } from "../../uat/renderer.js";
import { store, toggleLoop, allDone, started, blocked } from "../renderer.js";

export function LoopButton() {
  const { running, pausing } = store.use();
  // The steps' own state decides what the button offers.
  testing.use();
  writing.use();
  implementation.use();
  reviewing.use();
  uat.use();
  const { busy, queue } = shell.use();
  const done = !running && allDone();
  const state = pausing ? "pausing" : running ? "running" : done ? "done" : blocked() ? "blocked" : "idle";
  const label = {
    idle: started() ? "Continue implementation" : "Start implementation",
    running: "Pause",
    pausing: "Pausing…",
    done: "All steps are done",
    blocked: uat.get().state === "failed" ? "UA Testing failed" : reviewing.get().state === "failed" ? "Code Review failed" : "Implementation failed",
  }[state];
  // Something else is working (busy), or another task runs, so the loop cannot start.
  const other = runningElsewhere() && !readOnly();
  const disabled = readOnly() || state === "pausing" || state === "done" || state === "blocked" || (state === "idle" && (busy || other || queue !== "idle"));
  return html`
    <button type="button" class="loop-button" data-state=${state} title=${label} aria-label=${label} disabled=${disabled} onClick=${toggleLoop}>
      <svg class="icon-play" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
      <svg class="icon-pause" viewBox="0 0 12 12" fill="currentColor"><rect x="2.6" y="2" width="2.3" height="8" rx="0.8"/><rect x="7.1" y="2" width="2.3" height="8" rx="0.8"/></svg>
      <svg class="icon-pausing" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
      <svg class="icon-done" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
    </button>
    ${other && html`<span class="loop-note">Another task is running</span>`}
  `;
}
