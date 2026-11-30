// Wizard page "Create test suite", opened from Test configuration when the project has no
// tests. The test-builder agent reads the project and suggests suites; the ones the user
// accepts, it creates directly in the project code. The new suites then join the list on
// the Test configuration page.
import { useEffect, useRef } from "preact/hooks";
import { html } from "../../../ui/shell.js";
import { Markdown } from "../../../ui/components/Markdown.js";
import { store, closeCreate, suggestSuites, toggleProposal, createSuites, finishCreate } from "../renderer.js";

// What the agent is doing, newest at the bottom.
function ActivityLog({ log }) {
  const box = useRef(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [log.length]);
  if (!log.length) return null;
  return html`
    <ol class="builder-log" ref=${box}>
      ${log.map((l) => html`<li key=${l.id} class=${l.kind}>${l.text}</li>`)}
    </ol>
  `;
}

function Intro() {
  return html`
    <p class="wizard-intro">
      An agent reads the project's code and suggests one or more test suites that fit it, for example unit tests of the core logic. You choose which ones to create.
    </p>
    <p class="wizard-intro">
      When you accept, the agent creates them directly in the project: it installs the test framework as a development dependency, adds its configuration and a command to run each suite, writes a first set of tests, and runs them until they pass. It does not change how the application works, and it does not commit anything, so you can review the changes before you keep them.
    </p>
    <div class="wizard-actions">
      <button class="secondary" type="button" onClick=${closeCreate}>Back</button>
      <button class="primary" type="button" onClick=${suggestSuites}>Analyze project</button>
    </div>
  `;
}

function Working({ label, log }) {
  return html`
    <p class="suite-note dots">${label}</p>
    <${ActivityLog} log=${log} />
    <div class="wizard-actions">
      <button class="secondary" type="button" onClick=${closeCreate}>Stop</button>
    </div>
  `;
}

function Proposals({ summary, proposals }) {
  const count = proposals.filter((p) => p.selected).length;
  return html`
    ${summary && html`<p class="wizard-intro">${summary}</p>`}
    <p class="wizard-intro">Choose the suites to create. The agent will change files in the project.</p>
    <ul class="proposal-list">
      ${proposals.map((p) => html`
        <li key=${p.id}>
          <label class="proposal">
            <input type="checkbox" checked=${p.selected} onChange=${() => toggleProposal(p.id)} />
            <span>
              <span class="proposal-name">${p.name}</span> <span class="proposal-framework">${p.framework}</span>
              <span class="proposal-covers">${p.covers}</span>
              <code>${p.command}</code>
            </span>
          </label>
        </li>
      `)}
    </ul>
    <div class="wizard-actions">
      <button class="secondary" type="button" onClick=${closeCreate}>Back</button>
      <button class="primary" type="button" disabled=${!count} onClick=${createSuites}>
        Create ${count === 1 ? "test suite" : `${count} test suites`}
      </button>
    </div>
  `;
}

function Done({ summary, created }) {
  return html`
    <ul class="proposal-list">
      ${created.map((s) => html`
        <li key=${s.name} class="created">
          <span class="proposal-name">${s.name}</span> <span class=${s.passed ? "passed" : "failed"}>${s.passed ? "passes" : "fails"}</span>
          <code>${s.command}</code>
        </li>
      `)}
    </ul>
    ${summary && html`<${Markdown} class="builder-report" text=${summary} />`}
    <div class="wizard-actions">
      <button class="primary" type="button" onClick=${finishCreate}>Continue</button>
    </div>
  `;
}

function Failed({ error }) {
  return html`
    <p class="wizard-error">${error}</p>
    <div class="wizard-actions">
      <button class="secondary" type="button" onClick=${closeCreate}>Back</button>
      <button class="secondary" type="button" onClick=${suggestSuites}>Try again</button>
    </div>
  `;
}

export function CreateSuitePage() {
  const { createStep, createSummary, proposals, created, createLog, createError } = store.use();
  return html`
    <section class="wizard-page">
      <h2>Create test suite</h2>
      ${createStep === "intro" && html`<${Intro} />`}
      ${createStep === "suggesting" && html`<${Working} label="Analyzing the project" log=${createLog} />`}
      ${createStep === "proposals" && html`<${Proposals} summary=${createSummary} proposals=${proposals} />`}
      ${createStep === "creating" && html`<${Working} label="Creating the test suites" log=${createLog} />`}
      ${createStep === "done" && html`<${Done} summary=${createSummary} created=${created} />`}
      ${createStep === "failed" && html`<${Failed} error=${createError} />`}
    </section>
  `;
}
