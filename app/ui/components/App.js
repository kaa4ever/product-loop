// The window: title bar, task list, the content area (one view at a time), the Agent Chat,
// and the project setup dialog on top when it is open.
import { html, shell } from "../shell.js";
import { EditorView } from "../../modules/writing/components/EditorView.js";
import { TestsView } from "../../modules/testing/components/TestsView.js";
import { SetupModal } from "../../modules/setup/components/SetupModal.js";
import { Sidebar } from "./Sidebar.js";
import { Chat } from "./Chat.js";

const views = {
  empty: () => html`<div class="view empty-state">Pick a task, or start a new one with +</div>`,
  editor: EditorView,
  tests: TestsView,
};

export function App() {
  const { project, view } = shell.use();
  const View = views[view];
  return html`
    <div class="titlebar">${project}</div>
    <div class="main">
      <${Sidebar} />
      <section class="col content"><${View} /></section>
      <${Chat} />
    </div>
    <${SetupModal} />
  `;
}
