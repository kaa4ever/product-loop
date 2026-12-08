// The paragraph at the top of a follow-up task, "This is a follow up task of <parent>", in the editor and in the
// task's steps. The user cannot edit it; its link opens the completed parent task. Not shown without a parent
// (the task is not a follow-up, or its parent was deleted).
import { html, prettyName } from "../../../ui/shell.js";
import { open as openTask } from "../../testing/renderer.js";

export function FollowUpNote({ parent }) {
  if (!parent) return null;
  const onClick = (e) => {
    e.preventDefault();
    openTask(parent);
  };
  return html`
    <p class="follow-up-note" contenteditable="false">
      This is a follow up task of <a href="#" onClick=${onClick}>${prettyName(parent.split("/")[1])}</a>
    </p>
  `;
}
