// The "+ Log details" link at the bottom of a completed (passed or failed) step. Clicking it expands the
// step further to show what the step's agents did, made readable (see parseRun in shared/logs.js): per run,
// a heading (agent, time, how long, how it ended), what the agent said, and one line per thing it did.
// The agent's final answer (e.g. the bugs it found) is shown open, as plain text. Clicking a line shows its full input and output; "Copy log" copies the run as shown, as plain text;
// "Show prompt" shows what the agent was asked, and
// "Raw log" opens the agent's log file. Clicking the link again collapses the log. Clicks here do not
// expand or collapse the step itself.
// load() resolves with { result: [run] }; openRaw(agent) opens that agent's raw log file.
import { useEffect, useState } from "preact/hooks";
import { html } from "../shell.js";

const agentTitle = (name) => name.charAt(0).toUpperCase() + name.slice(1).replace(/-/g, " ");
const time = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};
function duration(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
const statusMark = { passed: "✓", failed: "✗", stopped: "■", problem: "✗" };
const statusText = { passed: "done", failed: "failed", stopped: "stopped" };
// The run's outcome: a finished run whose answer reports a problem (bugs, issues, failed tests) is marked failed with it.
const outcome = (run) => (run.status === "passed" && run.problem ? "problem" : run.status);

const runFacts = (run) =>
  [time(run.at), run.durationMs && duration(run.durationMs), run.filesChanged && `${run.filesChanged} file${run.filesChanged === 1 ? "" : "s"} changed`].filter(Boolean);

function eventText(event, isOpen) {
  if (event.kind === "text") return event.text;
  if (event.kind === "answer") return `Answer\n${event.detail}`;
  if (!isOpen) return event.label;
  return [event.label, event.detail, event.output].filter(Boolean).join("\n");
}

// The run as plain text, as it is shown: the prompt only while shown, and a line's input and output only while open.
function runText(run, { showPrompt, openTools }) {
  const status = outcome(run);
  const heading = [statusMark[status], agentTitle(run.agent), status === "problem" && run.problem, runFacts(run).join(" · ")].filter(Boolean).join(" ");
  const events = run.events.map((event, index) => eventText(event, openTools.has(index)));
  return [heading, showPrompt && run.prompt, ...events].filter(Boolean).join("\n\n");
}

const COPY_FEEDBACK_MS = 2000;

// "Copy log": copies text() to the clipboard and reads "Copied" for a moment. When the clipboard cannot be
// written, the link is disabled for a moment instead.
const COPY_IDLE = { state: "idle" };

function CopyLog({ text, disabled }) {
  const [copyResult, setCopyResult] = useState(COPY_IDLE);

  // Every copy stores a new copyResult object, so each one restarts the feedback timer, even a repeated "copied".
  useEffect(() => {
    if (copyResult === COPY_IDLE) return;
    const timer = setTimeout(() => setCopyResult(COPY_IDLE), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copyResult]);

  const unavailable = disabled || copyResult.state === "failed";
  async function copy() {
    if (unavailable) return;
    try {
      await navigator.clipboard.writeText(text());
      setCopyResult({ state: "copied" });
    } catch {
      setCopyResult({ state: "failed" });
    }
  }

  return html`<button class="log-action" type="button" disabled=${unavailable} onClick=${copy}>${copyResult.state === "copied" ? "Copied" : "Copy log"}</button>`;
}

function Tool({ event, open, onToggle }) {
  return html`
    <li class="log-tool" data-error=${String(event.error)}>
      <button class="log-tool-line" aria-expanded=${String(open)} onClick=${onToggle}>
        <span class="log-tool-label" title=${event.label}>${event.label}</span>
      </button>
      ${open &&
      html`<div class="log-tool-body">
        ${event.detail && html`<pre class="log-pre">${event.detail}</pre>`}
        ${event.output && html`<pre class="log-pre log-output">${event.output}</pre>`}
      </div>`}
    </li>
  `;
}

function Run({ run, openRaw }) {
  const [showPrompt, setShowPrompt] = useState(false);
  const [openTools, setOpenTools] = useState(() => new Set());
  const status = outcome(run);
  const facts = runFacts(run);

  function toggleTool(index) {
    const next = new Set(openTools);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setOpenTools(next);
  }

  return html`
    <section class="log-run">
      <header class="log-run-head">
        <span class="log-status" data-status=${status} title=${run.problem || statusText[run.status]}>${statusMark[status]}</span>
        <strong>${agentTitle(run.agent)}</strong>
        ${status === "problem" && html`<span class="log-problem">${run.problem}</span>`}
        <span class="log-facts">${facts.join(" · ")}</span>
        <span class="log-actions">
          <${CopyLog} text=${() => runText(run, { showPrompt, openTools })} disabled=${!run.events.length} />
          <button class="log-action" aria-expanded=${String(showPrompt)} onClick=${() => setShowPrompt(!showPrompt)}>${showPrompt ? "Hide prompt" : "Show prompt"}</button>
          ${openRaw && html`<button class="log-action" onClick=${() => openRaw(run.agent)}>Raw log</button>`}
        </span>
      </header>
      ${showPrompt && html`<pre class="log-pre log-prompt">${run.prompt}</pre>`}
      <ol class="log-events">
        ${run.events.map((e, index) =>
          e.kind === "text" ? html`<li class="log-say">${e.text}</li>`
          : e.kind === "answer" ? html`<li class="log-answer"><strong>Answer</strong><div class="log-answer-text">${e.detail}</div></li>`
          : html`<${Tool} event=${e} open=${openTools.has(index)} onToggle=${() => toggleTool(index)} />`,
        )}
        ${!run.events.length && html`<li class="log-empty">The agent did nothing that was logged.</li>`}
      </ol>
    </section>
  `;
}

export function LogDetails({ load, openRaw }) {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState(null);
  const [message, setMessage] = useState("");

  async function toggle(e) {
    e.preventDefault();
    if (open) return setOpen(false);
    setOpen(true);
    setRuns(null);
    setMessage("Loading…");
    try {
      const data = await load();
      const result = Array.isArray(data?.result) ? data.result : [];
      setRuns(result);
      setMessage(result.length ? "" : "There is no log for this step.");
    } catch (err) {
      setMessage("The log could not be read: " + err.message);
    }
  }

  return html`
    <div class="log-details" onClick=${(e) => e.stopPropagation()}>
      <a class="log-link" href="#" role="button" aria-expanded=${String(open)} onClick=${toggle}>${open ? "−" : "+"} Log details</a>
      ${open &&
      html`<div class="log-view">
        ${message && html`<p class="log-empty">${message}</p>`}
        ${runs?.map((run) => html`<${Run} key=${run.at + run.agent} run=${run} openRaw=${openRaw} />`)}
      </div>`}
    </div>
  `;
}
