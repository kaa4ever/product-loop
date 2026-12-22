// The start screen, in the content area when no task is open (a fresh window, after + and after Save and close):
// two clickable areas side by side, one to draft a new task from the template and one to fix a bug.
import { html } from "../../../ui/shell.js";
import { newTask, fixBug } from "../renderer.js";

export function StartScreen() {
  return html`
    <div class="view start-screen">
      <button type="button" class="start-choice" onClick=${newTask}>
        <span class="start-choice-title">Draft a new task</span>
        <span class="start-choice-text">Fill out the task template, and the agent reviews it with you.</span>
      </button>
      <button type="button" class="start-choice" onClick=${fixBug}>
        <span class="start-choice-title">Fix a bug</span>
        <span class="start-choice-text">Describe the bug, and the agent hunts for it and writes the bug report.</span>
      </button>
    </div>
  `;
}
