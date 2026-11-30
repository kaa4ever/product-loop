// Window entry point: renders the shell (ui/components/App.js) and loads the first data.
// Shell components are in ui/components/, each module's in modules/<name>/components/;
// shared state and actions are in ui/shell.js.
import { render } from "preact";
import { html, shell, refreshTasks } from "./ui/shell.js";
import { App } from "./ui/components/App.js";

render(html`<${App} />`, document.getElementById("app"));
window.work.project().then((p) => shell.set({ project: p.name }));
refreshTasks();
