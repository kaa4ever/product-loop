// Writing failing tests: state and actions for the "Write failing tests" step (components/WriteTestsStep.js).
// It runs as part of the loop (modules/loop/) after the "Run test suite" step passed.
// A test-writer agent writes tests for the task's spec, then a tester agent checks that they fail.
// Their progress is shown in the Agent Chat, and the tests in the step.
import { store as testing, onTaskLoad } from "../testing/renderer.js";
import { createStore, shell, runChat, isCompleted, savingRun, savedRuns } from "../../ui/shell.js";

const api = window.work.testWriting;

const fresh = () => ({
  state: "idle", // idle, writing, verifying, done or failed
  phase: null, // the last phase reached in the last run: null, writing or verifying (shows the step's progress items)
  open: false, // whether the tests are shown under the step
  tests: [], // [{ key, suite, file, name, scenario, change, state, reason }], change: new or updated (an existing test), state: written, running, red, passed or broken
  note: null, // a muted line shown instead of the tests
  history: [], // earlier runs, oldest first, kept viewable: [{ state, phase, tests, note }]
});

export const store = createStore(fresh(), { run: true });

// One run's items, as shown in the step and saved in the task folder. A run has a phase once it started.
const runOf = ({ state, phase, tests, note }) => ({ state, phase, tests, note });

// The running task's state (see createStore in ui/shell.js): the run and its progress write here,
// and the step's runs are saved in the task folder after each change.
const run = savingRun(store, api, (s) => ({ runs: [...s.history, ...(s.phase ? [runOf(s)] : [])] }));

// The step's agent log for the open task (see components/WriteTestsStep.js).
export const readLog = () => api.log?.(shell.get().active);
export const openLog = (agent) => api.openLog?.(shell.get().active, agent);

// The step can start only after every configured suite passed in the "Run test suite" step.
// `at` reads a store: the open task's state by default, or the running task's with (s) => s.run.get().
export const canStart = (at = (s) => s.get()) => at(testing).testState === "passed";

const keyOf = (t) => `${t.file}\n${t.name}`.trim().toLowerCase();

api.onProgress((p) => {
  const { state } = run.get();
  if (state !== "writing" && state !== "verifying") return;
  if (p.kind === "phase" && p.phase === "verifying") {
    run.set(({ tests }) => ({ state: "verifying", phase: "verifying", tests: tests.map((t) => ({ ...t, state: "running" })) }));
    return runChat.say("note", "Tests written. A test agent now runs the suites to check that the new tests fail.");
  }
  if (p.kind === "tests") return run.set({ note: null, tests: p.tests.map((t) => ({ ...t, key: keyOf(t), state: "written" })) });
  if (p.kind === "text") return runChat.say("assistant", p.text);
  if (p.kind === "tool") return runChat.addMessage("tool", { name: p.name, detail: p.detail });
  if (p.kind === "output" && p.text.trim()) runChat.addMessage("output", { text: p.text, isError: p.isError });
});

// Writes failing tests and checks them. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function writeTests(task) {
  await write(task);
  return run.get().state;
}

async function write(task) {
  const { state } = run.get();
  if (state === "writing" || state === "verifying" || !canStart((s) => s.run.get())) return;
  // An earlier run is kept above this one.
  run.set((s) => ({
    ...fresh(),
    history: s.phase ? [...s.history, runOf(s)] : s.history,
    state: "writing",
    phase: "writing",
    open: true,
    note: "The test writer is reading the specification…",
  }));
  runChat.say("note", "Test writer started. It writes tests for this task that should fail until the task is built. Click the pause button next to the task title to stop it.");
  try {
    const data = await api.run(task);
    if (data.stopped) {
      runChat.say("note", "Stopped. Tests that were already written stay in the project.");
      return run.set(({ tests }) => ({ state: "idle", tests: tests.map((t) => ({ ...t, state: "written" })) }));
    }
    if (data.error) {
      runChat.say("error", "Error: " + data.error);
      return run.set({ state: "failed", note: null });
    }
    const { ok, summary, tests, otherFailures, visualOnly, untested = [] } = data.result;
    const noTestsNote = visualOnly
      ? "No tests needed: the task is purely visual."
      : untested.length
        ? "No tests possible: the test suites cannot test this task."
        : "No tests were written.";
    run.set({
      state: ok ? "done" : "failed",
      ...(ok && { open: false }), // a step that succeeded closes; a failed one stays open
      tests: tests.map((t) => ({ ...t, key: keyOf(t) })),
      note: tests.length ? null : noTestsNote,
    });
    runChat.say("assistant", summary);
    if (ok && !tests.length && visualOnly) return runChat.say("note", "The task is purely visual, so no failing tests are needed. Ready for the next step.");
    if (ok && !tests.length) return runChat.say("note", `The test suites cannot test this task, so no failing tests were written. Not tested: ${untested.map((u) => u.behaviour).join("; ")}. The implementer, UA Testing and Code Review build and check it from the specification. Ready for the next step.`);
    if (ok) return runChat.say("note", "Every new and updated test fails because the task is not built yet. Ready for the next step.");
    const problems = [];
    const passed = tests.filter((t) => t.state === "passed").length;
    const broken = tests.filter((t) => t.state === "broken").length;
    if (!tests.length) problems.push("no tests were written");
    if (passed) problems.push(`${passed} new test${passed > 1 ? "s" : ""} already pass${passed > 1 ? "" : "es"}`);
    if (broken) problems.push(`${broken} new test${broken > 1 ? "s fail" : " fails"} for the wrong reason`);
    if (otherFailures.length) problems.push(`other tests fail too: ${otherFailures.join("; ")}`);
    runChat.say("error", `Not ready: ${problems.join(", ")}. Click the play button next to the task title to try again.`);
  } catch (e) {
    runChat.say("error", "Error: " + e.message);
    run.set({ state: "failed" });
  }
}

// Stops the test writer or the tester checking its tests, if one is working.
export function stopWriting() {
  const { state } = run.get();
  if (state === "writing" || state === "verifying") api.stop();
}

// The step's state from the runs saved for the task: { history, state? }. A run that was still working
// (the app was closed or crashed) is shown as failed, and so is the step.
async function savedState(task) {
  const runs = await savedRuns(api, task);
  const last = runs.at(-1);
  const crashed = last?.state === "writing" || last?.state === "verifying";
  if (crashed) runs[runs.length - 1] = { ...last, state: "failed", tests: (last.tests || []).map((t) => (t.state === "running" ? { ...t, state: "written" } : t)) };
  return { history: runs, ...(crashed && !isCompleted(task) && { state: "failed" }) };
}

// A completed task shows this step as done. The runs saved for the task are shown again.
onTaskLoad(store, async (task) => ({ ...(isCompleted(task) && { state: "done" }), ...(await savedState(task)) }));
