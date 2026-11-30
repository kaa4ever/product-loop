// Wizard page "Test configuration": the project's test suites, found by a scan, which
// the user can remove, edit and add to. Test runs run exactly these suites. A project
// without suites cannot be saved: "Create test suite" lets an agent set them up.
import { html } from "../../../ui/shell.js";
import { store, scanTests, addSuite, removeSuite, updateSuite, openCreate } from "../renderer.js";

export function TestConfigPage() {
  const { suites, scanning, scanError } = store.use();
  return html`
    <section class="wizard-page">
      <h2>Test configuration</h2>
      <p class="wizard-intro">
        These test suites run, in this order, before work on a task starts. Remove the ones you do not want, and add any that were missed.
      </p>
      ${scanning
        ? html`<p class="suite-note dots">Looking for test suites</p>`
        : html`
            ${scanError && html`<p class="wizard-error">Could not scan the project: ${scanError}</p>`}
            ${suites.length
              ? html`
                  <div class="suite-table">
                    <div class="suite-row suite-row-head"><span>Name</span><span>Command</span><span /></div>
                    ${suites.map((s) => html`
                      <div class="suite-row" key=${s.id}>
                        <input type="text" aria-label="Suite name" placeholder="Unit" value=${s.name} onInput=${(e) => updateSuite(s.id, "name", e.currentTarget.value)} />
                        <input type="text" class="mono" aria-label="Command" placeholder="npm test" spellcheck="false" value=${s.command} onInput=${(e) => updateSuite(s.id, "command", e.currentTarget.value)} />
                        <button class="icon-btn" type="button" title="Remove suite" aria-label=${`Remove ${s.name || "suite"}`} onClick=${() => removeSuite(s.id)}>
                          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                        </button>
                      </div>
                    `)}
                  </div>
                `
              : html`
                  <div class="wizard-notice">
                    <p><strong>No test suites${scanError ? "" : " found"}.</strong> Product Loop only works with projects that have automated tests: it runs them before work on a task starts, to know the project is in a good state.</p>
                    <p>Add a suite you know of, scan again, or let an agent create a test suite for this project.</p>
                  </div>
                `}
            <div class="wizard-actions">
              <button class="secondary" type="button" onClick=${addSuite}>Add suite</button>
              <button class="secondary" type="button" onClick=${scanTests}>Scan again</button>
              ${!suites.length && html`<button class="secondary" type="button" onClick=${openCreate}>Create test suite</button>`}
            </div>
          `}
    </section>
  `;
}
