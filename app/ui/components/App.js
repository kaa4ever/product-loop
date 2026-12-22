// The window: title bar, task list, the content area (one view at a time; the start screen when no task is open), the Agent Chat
// (only in the editor; the content area takes its place on every other view),
// the commit history of a ready or completed task at the right of its steps (modules/git/),
// and the project setup dialog on top when it is open.
import { html, shell } from "../shell.js";
import { EditorView } from "../../modules/writing/components/EditorView.js";
import { StartScreen } from "../../modules/writing/components/StartScreen.js";
import { TestsView } from "../../modules/testing/components/TestsView.js";
import { SetupModal } from "../../modules/setup/components/SetupModal.js";
import { Sidebar } from "./Sidebar.js";
import { Chat } from "./Chat.js";
import { CommitHistory } from "../../modules/git/components/CommitHistory.js";

const views = {
  empty: StartScreen,
  editor: EditorView,
  tests: TestsView,
};

export function App() {
  const { project, view } = shell.use();
  const View = views[view];
  const chat = view === "editor";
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
