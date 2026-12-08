// Starting services: state and actions for the mini step of the loop (components/ServicesStep.js). The services
// the tests need (set in the project setup wizard) are checked, and those that are down are started, by the main
// process (modules/services/main.js, shared/services.js).
// The loop runs the step every time it starts, before Run test suite, and checks again before each later step that
// runs the tests (see needsServices in modules/loop/renderer.js), since a loop can take hours. The services are
// left running. A failed check does not block the loop: the play button runs it again.
import { createStore, runChat, isCompleted } from "../../ui/shell.js";
import { onTaskLoad } from "../testing/renderer.js";

const api = window.work.services || {};

// state: idle, working, done or failed. line: what the step is doing or did, or the error.
export const store = createStore({ state: "idle", line: null }, { run: true });

const phrases = { checking: "Checking", starting: "Starting" };
api.onProgress?.((p) => {
  if (store.run.get().state === "working" && phrases[p.kind]) store.run.set({ line: `${phrases[p.kind]} ${p.name}` });
});

// The step runs again the next time it is reached.
export function reopen() {
  store.run.set({ state: "idle", line: null });
}

// Checks the services and starts those that are down. Resolves with the step's state afterwards: "done",
// "failed", or "idle" when it was stopped. `again`: a check before a later step, which says nothing in the chat
// unless it had to start something or failed.
export async function ensureServices({ again = false } = {}) {
  store.run.set({ state: "working", line: null });
  let data;
  try {
    data = (await api.ensure?.()) || {};
  } catch (e) {
    data = { error: e.message };
  }
  if (data.stopped) {
    reopen();
    return "idle";
  }
  if (data.error) {
    runChat.say("error", "A service the tests need is not running: " + data.error);
    store.run.set({ state: "failed", line: data.error.split("\n")[0] });
    return "failed";
  }
  const { checked = 0, started = [] } = data.result || {};
  const line = !checked ? "No services configured" : started.length ? `Started ${started.join(", ")}` : `${checked} running`;
  if (started.length) runChat.say("note", `Started ${started.join(", ")}.`);
  else if (checked && !again) runChat.say("note", `The services the tests need are running.`);
  store.run.set({ state: "done", line });
  return "done";
}

export function stopServices() {
  api.stop?.();
}

// A completed task shows the step as done.
onTaskLoad(store, (task) => ({ state: isCompleted(task) ? "done" : "idle", line: null }));
