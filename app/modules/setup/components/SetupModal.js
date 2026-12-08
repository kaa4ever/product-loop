// The project setup wizard, as a dialog over the app: which page is open, that page,
// and Back / Next / Save. Escape and a click on the backdrop close it, once the project
// has a saved configuration (the first time it must be saved). The Test configuration page
// can switch to "Create test suite" (CreateSuitePage), which cannot be saved itself.
import { useEffect, useRef } from "preact/hooks";
import { html } from "../../../ui/shell.js";
import { store, pages, back, next, cancel, save, suitesProblem, servicesProblem, sentryProblem } from "../renderer.js";
import { TestConfigPage } from "./TestConfigPage.js";
import { SentryPage } from "./SentryPage.js";
import { ServicesPage } from "./ServicesPage.js";
import { CreateSuitePage } from "./CreateSuitePage.js";

const pageComponents = { tests: TestConfigPage, services: ServicesPage, sentry: SentryPage };

export function SetupModal() {
  const state = store.use();
  const { open, page, configured, suites, services, scanning, servicesScanning, saving, saveError, view } = state;
  const dialog = useRef(null);

  useEffect(() => {
    if (!open) return;
    dialog.current?.focus();
    const onKey = (e) => e.key === "Escape" && configured && cancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, configured]);

  if (!open) return null;
  const creating = view === "create";
  const Page = creating ? CreateSuitePage : pageComponents[pages[page].key];
  const last = page === pages.length - 1;
  const problem = suitesProblem(suites) || servicesProblem(services) || sentryProblem(state);
  const busy = scanning || servicesScanning;
  return html`
    <div class="modal-backdrop" onMouseDown=${(e) => e.target === e.currentTarget && configured && cancel()}>
      <div class="modal setup-modal" role="dialog" aria-modal="true" aria-labelledby="setup-title" tabindex="-1" ref=${dialog}>
        <div class="modal-head">
          <h1 id="setup-title">Project setup</h1>
          ${configured && html`
            <button class="icon-btn" type="button" title="Close" aria-label="Close" onClick=${cancel}>
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
            </button>
          `}
        </div>
        <ol class="wizard-pages">
          ${pages.map((p, i) => html`
            <li key=${p.key} class=${i === page ? "current" : i < page ? "done" : ""}>
              <span class="wizard-num">${i + 1}</span>${p.title}
            </li>
          `)}
        </ol>
        <div class="wizard-body"><${Page} /></div>
        <div class="wizard-foot">
          <span class="wizard-hint">${saveError ? "Could not save: " + saveError : !busy && !creating && problem}</span>
          ${configured && html`<button class="secondary" type="button" onClick=${cancel}>Cancel</button>`}
          ${page > 0 && !creating && html`<button class="secondary" type="button" onClick=${back}>Back</button>`}
          ${last
            ? html`<button class="primary" type="button" disabled=${busy || saving || creating || !!problem} onClick=${save}>Save</button>`
            : !creating && html`<button class="primary" type="button" onClick=${next}>Next</button>`}
        </div>
      </div>
    </div>
  `;
}
