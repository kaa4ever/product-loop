// Wizard page "Services": what the test suites need to be running (a Docker container, a database, ...). For each,
// a check command that exits 0 when it is up and a start command for when it is not. The loop runs them before the
// tests run (modules/services/). The tester agent suggests them from the suites; the user edits the list.
import { html } from "../../../ui/shell.js";
import { store, scanServices, addService, removeService, updateService } from "../renderer.js";

export function ServicesPage() {
  const { services, suites, servicesScanning, servicesScanError } = store.use();
  return html`
    <section class="wizard-page">
      <h2>Services</h2>
      <p class="wizard-intro">
        What the test suites need to be running, such as Docker or a database. Before the tests run, Product Loop runs each
        <strong>check</strong> command from the project folder, and the <strong>start</strong> command of any service whose check fails,
        then waits for the check to pass. Services are left running.
      </p>
      ${servicesScanning
        ? html`<p class="suite-note dots">Looking for services the test suites need</p>`
        : html`
            ${servicesScanError && html`<p class="wizard-error">Could not look for services: ${servicesScanError}</p>`}
            ${services.length
              ? html`
                  <div class="suite-table">
                    <div class="suite-row service-row suite-row-head"><span>Name</span><span>Check</span><span>Start</span><span /></div>
                    ${services.map((s) => html`
                      <div class="suite-row service-row" key=${s.id}>
                        <input type="text" aria-label="Service name" placeholder="API (Docker)" value=${s.name} onInput=${(e) => updateService(s.id, "name", e.currentTarget.value)} />
                        <input type="text" class="mono" aria-label="Check command" placeholder="docker inspect -f '{{.State.Running}}' api | grep -q true" spellcheck="false" title=${s.check} value=${s.check} onInput=${(e) => updateService(s.id, "check", e.currentTarget.value)} />
                        <input type="text" class="mono" aria-label="Start command" placeholder="docker compose up -d --wait" spellcheck="false" title=${s.start} value=${s.start} onInput=${(e) => updateService(s.id, "start", e.currentTarget.value)} />
                        <button class="icon-btn" type="button" title="Remove service" aria-label=${`Remove ${s.name || "service"}`} onClick=${() => removeService(s.id)}>
                          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                        </button>
                      </div>
                    `)}
                  </div>
                `
              : html`<p class="suite-note">No services: the test suites run without anything else running.</p>`}
            <div class="wizard-actions">
              <button class="secondary" type="button" onClick=${addService}>Add service</button>
              <button class="secondary" type="button" disabled=${!suites.length} onClick=${scanServices}>Look for services</button>
            </div>
          `}
    </section>
  `;
}
