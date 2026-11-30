// Writing failing tests: state and actions for the "Write failing tests" step (components/WriteTestsStep.js).
// It runs as part of the loop (modules/loop/) after the "Run test" step passed, or from its own icon once the tests are green.
// A test-writer agent writes tests for the task's spec, then a tester agent checks that they fail.
// Their progress is shown in the Agent Chat, and the tests in the step.
import { store as testing, onTaskOpened } from "../testing/renderer.js";
import { createStore, shell, say, addMessage, setBusy, isCompleted, readOnly } from "../../ui/shell.js";

const api = window.work.testWriting;

const fresh = () => ({
  state: "idle", // idle, writing, verifying, done or failed
  phase: null, // the last phase reached in the last run: null, writing or verifying (shows the step's progress items)
  open: false, // whether the tests are shown under the step
  tests: [], // [{ key, suite, file, name, scenario, change, state, reason }], change: new or updated (an existing test), state: written, running, red, passed or broken
  note: null, // a muted line shown instead of the tests
});

export const store = createStore(fresh());

// The step can start only after every configured suite passed in the "Run test" step.
export const canStart = () => testing.get().testState === "passed";

const keyOf = (t) => `${t.file}\n${t.name}`.trim().toLowerCase();

api.onProgress((p) => {
  const { state } = store.get();
  if (state !== "writing" && state !== "verifying") return;
  if (p.kind === "phase" && p.phase === "verifying") {
    store.set(({ tests }) => ({ state: "verifying", phase: "verifying", tests: tests.map((t) => ({ ...t, state: "running" })) }));
    return say("note", "Tests written. A test agent now runs the suites to check that the new tests fail.");
  }
  if (p.kind === "tests") return store.set({ note: null, tests: p.tests.map((t) => ({ ...t, key: keyOf(t), state: "written" })) });
  if (p.kind === "text") return say("assistant", p.text);
  if (p.kind === "tool") return addMessage("tool", { name: p.name, detail: p.detail });
  if (p.kind === "output" && p.text.trim()) addMessage("output", { text: p.text, isError: p.isError });
});

// Writes failing tests and checks them. Resolves with the step's state afterwards: done, failed,
// or idle when it was stopped (or did not start).
export async function writeTests(task) {
  await write(task);
  return store.get().state;
}

async function write(task) {
  if (shell.get().busy || readOnly() || !canStart()) return;
  setBusy(true);
  store.set({ ...fresh(), state: "writing", phase: "writing", open: true, note: "The test writer is reading the specification…" });
  say("note", "Test writer started. It writes tests for this task that should fail until the task is built. Click the stop icon to stop it.");
  try {
    const data = await api.run(task);
    if (shell.get().active !== task) return;
    if (data.stopped) {
      say("note", "Stopped. Tests that were already written stay in the project.");
      return store.set(({ tests }) => ({ state: "idle", tests: tests.map((t) => ({ ...t, state: "written" })) }));
    }
    if (data.error) {
      say("error", "Error: " + data.error);
      return store.set({ state: "failed", note: null });
    }
    const { ok, summary, tests, otherFailures } = data.result;
    store.set({
      state: ok ? "done" : "failed",
      ...(ok && { open: false }), // a step that succeeded closes; a failed one stays open
      tests: tests.map((t) => ({ ...t, key: keyOf(t) })),
      note: tests.length ? null : "No tests were written.",
    });
    say("assistant", summary);
    if (ok) return say("note", "Every new and updated test fails because the task is not built yet. Ready for the next step.");
    const problems = [];
    const passed = tests.filter((t) => t.state === "passed").length;
    const broken = tests.filter((t) => t.state === "broken").length;
    if (!tests.length) problems.push("no tests were written");
    if (passed) problems.push(`${passed} new test${passed > 1 ? "s" : ""} already pass${passed > 1 ? "" : "es"}`);
    if (broken) problems.push(`${broken} new test${broken > 1 ? "s fail" : " fails"} for the wrong reason`);
    if (otherFailures.length) problems.push(`other tests fail too: ${otherFailures.join("; ")}`);
    say("error", `Not ready: ${problems.join(", ")}. Click the icon to try again.`);
  } catch (e) {
    say("error", "Error: " + e.message);
    store.set({ state: "failed" });
  } finally {
    setBusy(false);
  }
}

// Stops the test writer or the tester checking its tests, if one is working.
export function stopWriting() {
  const { state } = store.get();
  if (state === "writing" || state === "verifying") api.stop();
}

// The step's icon: starts the test writer, or stops it while it works.
export function toggleWriting() {
  const { state } = store.get();
  if (state === "writing" || state === "verifying") stopWriting();
  else writeTests(shell.get().active);
}

// A completed task shows this step as done.
onTaskOpened((task) => store.set({ ...fresh(), ...(isCompleted(task) && { state: "done" }) }));
