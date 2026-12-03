// The window: title bar, task list, the content area (one view at a time), the Agent Chat
// (only in the editor, and its history right after Save and close until another view is shown;
// the content area takes its place on every other view),
// the commit history of a ready or completed task at the right of its steps (modules/git/),
// and the project setup dialog on top when it is open.
import { html, shell } from "../shell.js";
import { EditorView } from "../../modules/writing/components/EditorView.js";
import { TestsView } from "../../modules/testing/components/TestsView.js";
import { SetupModal } from "../../modules/setup/components/SetupModal.js";
import { Sidebar } from "./Sidebar.js";
import { Chat } from "./Chat.js";
import { CommitHistory } from "../../modules/git/components/CommitHistory.js";

const views = {
  empty: () => html`<div class="view empty-state">Pick a task, or start a new one with +</div>`,
  editor: EditorView,
  tests: TestsView,
};

export function App() {
  const { project, view, chatInput } = shell.use();
  const View = views[view];
  // Save and close (see modules/writing/) hides the chat input but keeps the editor's chat history in view.
  const chat = view === "editor" || (view === "empty" && !chatInput);
  const history = view === "tests";
  return html`
    <div class="titlebar">${project}</div>
    <div class=${chat || history ? "main" : "main no-chat"}>
      <${Sidebar} />
      <section class="col content"><${View} /></section>
      ${chat && html`<${Chat} />`}
      ${history && html`<${CommitHistory} />`}
    </div>
    <${SetupModal} />
  `;
}
