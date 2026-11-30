// Running tests: the content area for a ready task. Shows the finished spec (click to
// expand or collapse) and the "Run test" step. Clicking that step starts a separate test
// agent; its progress is shown in the Agent Chat, and the test suites it finds are listed
// in the step, each with an icon for its state.
import { html, createStore, shell, askers, say, addMessage, clearMessages, setBusy, show, refreshTasks, prettyName, Markdown } from "../../ui/shell.js";

const api = window.work.testing;

const store = createStore({
  title: "",
  spec: "",
  specOpen: false,
  testState: "idle", // idle, running, passed or failed
  suites: [], // [{ key, name, state }], state: pending, running, passed or failed
  suiteNote: null, // a muted line shown instead of the suites, e.g. while they are being found
});

const testTitles = { idle: "Run test", running: "Running tests", passed: "Test completed", failed: "Test failed" };
const suiteTitles = { pending: "Not run", running: "Running", passed: "Passed", failed: "Failed" };

// Enter or Space on a focused card acts like a click.
const onKey = (fn) => (e) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  fn();
};

export function TestsView() {
  const { title } = store.use();
  return html`
    <div class="view test-view">
      <div class="content-head"><h1>${title}</h1></div>
      <div class="steps">
        <${SpecStep} />
        <${TestStep} />
      </div>
    </div>
  `;
}

// --- Task specification step ------------------------------------------------
function SpecStep() {
  const { spec, specOpen } = store.use();
  // Clicking the card toggles the spec, unless the click ends a text selection inside it.
  const toggle = () => store.set({ specOpen: !specOpen });
  const onClick = () => {
    if (specOpen && String(window.getSelection()).trim()) return;
    toggle();
  };
  return html`
    <div class="step done expandable" role="button" tabindex="0" aria-expanded=${String(specOpen)} onClick=${onClick} onKeyDown=${onKey(toggle)}>
      <div class="step-head">
        <div class="step-icon">
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        </div>
        <h2>Task specification</h2>
        <svg class="step-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
      </div>
      ${specOpen && html`<${Markdown} class="step-body" text=${spec || "*This task has no specification.*"} />`}
    </div>
  `;
}

// --- Run test step ------------------------------------------------------------
// Clicking the card runs the tests, or stops them while they run.
// The CSS shows only the icon for the current data-state.
function TestStep() {
  const { testState, suites, suiteNote } = store.use();
  return html`
    <div
      class="step"
      id="test-step"
      data-state=${testState}
      role="button"
      tabindex="0"
      title=${testState === "running" ? "Stop tests" : "Run tests"}
      onClick=${toggleTests}
      onKeyDown=${onKey(toggleTests)}
    >
      <div class="step-head">
        <div class="step-icon">
          <svg class="icon-idle" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 1.8v8.4L10 6z"/></svg>
          <svg class="icon-stop" viewBox="0 0 12 12" fill="currentColor"><rect x="2.5" y="2.5" width="7" height="7" rx="1.2"/></svg>
          <svg class="icon-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
          <svg class="icon-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </div>
        <h2 class=${testState === "running" ? "dots" : ""}>${testTitles[testState]}</h2>
      </div>
      ${(suiteNote || suites.length > 0) && html`
        <ul class="suite-list" onClick=${(e) => e.stopPropagation()}>
          ${suiteNote
            ? html`<li class="suite-note">${suiteNote}</li>`
            : suites.map((s) => html`<${Suite} key=${s.key} ...${s} />`)}
        </ul>
      `}
    </div>
  `;
}

function Suite({ name, state }) {
  return html`
    <li class="suite" data-state=${state} title=${suiteTitles[state]}>
      <span class="suite-icon">
        <svg class="i-pending" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4"/></svg>
        <svg class="i-running" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
        <svg class="i-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
        <svg class="i-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
      </span>
      <span>${name}</span>
    </li>
  `;
}

// --- Test suites ---------------------------------------------------------------
// Sets a suite's state, adding it at the end of the list if it is not there yet.
// Without a state, an existing suite keeps its state and a new one is pending.
// Suites are matched by name, ignoring case and surrounding spaces.
function setSuite(name, state) {
  const key = name.trim().toLowerCase();
  store.set(({ suites }) => {
    const found = suites.some((s) => s.key === key);
    return {
      suiteNote: null,
      suites: found ? suites.map((s) => (s.key === key ? { ...s, state: state || s.state } : s)) : [...suites, { key, name: name.trim(), state: state || "pending" }],
    };
  });
}

// Sets the state of every suite that is in `from` (all of them when `from` is omitted).
function setAllSuites(state, from) {
  store.set(({ suites }) => ({ suites: suites.map((s) => (!from || s.state === from ? { ...s, state } : s)) }));
}

// Lists the project's suites, all waiting to run. The first time, an agent finds them.
async function loadSuites(task) {
  store.set({ suites: [], suiteNote: "Looking for tests…" });
  const data = await api.suites();
  // Ignore the answer if another task is open or a run has started meanwhile.
  if (shell.get().active !== task || store.get().testState !== "idle") return;
  if (data.error) return store.set({ suiteNote: "Could not find the tests: " + data.error });
  if (!data.result.length) return store.set({ suiteNote: "No tests found yet. Run the tests to look again." });
  store.set({ suiteNote: null, suites: data.result.map((s) => ({ key: s.name.trim().toLowerCase(), name: s.name.trim(), state: "pending" })) });
}

// Shows the test agent's progress in the step and in the Agent Chat.
api.onProgress((p) => {
  if (store.get().testState !== "running") return;
  if (p.kind === "suites") return p.names.forEach((name) => setSuite(name));
  if (p.kind === "suite") return setSuite(p.name, p.state);
  if (p.kind === "text") return say("assistant", p.text);
  if (p.kind === "tool") return addMessage("tool", { name: p.name, detail: p.detail });
  if (p.kind === "output" && p.text.trim()) addMessage("output", { text: p.text, isError: p.isError });
});

async function runTests() {
  if (shell.get().busy) return;
  setBusy(true);
  // Every suite is waiting again.
  store.set({ testState: "running", suiteNote: null });
  setAllSuites("pending");
  clearMessages();
  say("note", "Test agent started. It looks for the project's tests and runs them. Click the card again to stop it.");
  try {
    const data = await api.run();
    // A suite that was running when the agent stopped did not finish.
    setAllSuites("pending", "running");
    if (data.stopped) {
      say("note", "Test agent stopped.");
      return store.set({ testState: "idle" });
    }
    if (data.error) {
      say("error", "Error: " + data.error);
      return store.set({ testState: "failed" });
    }
    // The final answer has the last word on each suite.
    for (const s of data.result.suites || []) setSuite(s.name, s.passed ? "passed" : "failed");
    say("assistant", data.result.summary);
    store.set({ testState: data.result.passed ? "passed" : "failed" });
  } catch (e) {
    setAllSuites("pending", "running");
    say("error", "Error: " + e.message);
    store.set({ testState: "failed" });
  } finally {
    setBusy(false);
  }
}

function toggleTests() {
  if (store.get().testState === "running") api.stop();
  else runTests();
}

// --- Opening a ready task -----------------------------------------------------
// Called when a ready task ("ready/name") is clicked in the task list.
export async function open(value) {
  const { busy, view, active } = shell.get();
  if (busy || (view === "tests" && value === active)) return;
  const data = await api.openTask(value);
  if (data.error) return say("error", "Error: " + data.error);
  store.set({ title: prettyName(value.split("/")[1]), spec: data.result, specOpen: false, testState: "idle" });
  shell.set({ active: value });
  clearMessages();
  show("tests");
  refreshTasks();
  loadSuites(value);
}

// Runs all ready tasks. Not wired up yet.
export function runReady() {}

// Start finding the project's suites as soon as the app starts, so they are ready
// when a task is opened.
api.suites();

// A question in the chat is about this task and its last test run.
askers.tests = (question) => api.ask(question);
