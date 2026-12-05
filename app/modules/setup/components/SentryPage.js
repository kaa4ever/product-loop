// Wizard page "Sentry": an optional sentry.io token, so Product Loop can debug Sentry issues pasted in a
// draft's chat. "Test connection" checks the token with Sentry. A saved token is only shown hidden, with
// Replace and Remove.
import { html } from "../../../ui/shell.js";
import { store, updateSentryToken, testSentryToken, replaceSentryToken, removeSentryToken } from "../renderer.js";

function SavedToken() {
  return html`
    <div class="sentry-row">
      <span class="sentry-hidden-token" aria-label="Saved Sentry token">••••••••••••••••</span>
      <span class="sentry-saved">Saved on this computer</span>
      <button class="secondary" type="button" onClick=${replaceSentryToken}>Replace</button>
      <button class="secondary" type="button" onClick=${removeSentryToken}>Remove</button>
    </div>
  `;
}

function TokenField() {
  const { sentrySaved, sentryRemoving, sentryToken, sentryCheck, sentryMessage } = store.use();
  const testing = sentryCheck === "testing";
  return html`
    ${sentryRemoving && html`<p class="wizard-intro">The saved token is removed when you save.</p>`}
    ${sentrySaved && !sentryRemoving && html`<p class="wizard-intro">The new token replaces the saved one when you save.</p>`}
    <div class="sentry-row">
      <input
        type="password"
        class="mono"
        aria-label="Sentry token"
        placeholder="Sentry token"
        autocomplete="off"
        spellcheck="false"
        value=${sentryToken}
        onInput=${(e) => updateSentryToken(e.currentTarget.value)}
      />
      <button class="secondary" type="button" disabled=${!sentryToken.trim() || testing} onClick=${testSentryToken}>Test connection</button>
    </div>
    ${testing && html`<p class="suite-note dots">Testing the connection</p>`}
    ${sentryCheck === "connected" && html`<p class="sentry-connected">${sentryMessage}</p>`}
    ${sentryCheck === "failed" && html`<p class="wizard-error">${sentryMessage}</p>`}
  `;
}

export function SentryPage() {
  const { sentryEditing } = store.use();
  return html`
    <section class="wizard-page">
      <h2>Sentry</h2>
      <p class="wizard-intro">
        Optional. Add a sentry token to make Product Loop able to debug sentry issues.
        The token only needs read-only access: <code>org:read</code>, <code>project:read</code> and <code>event:read</code>.
        It is encrypted and kept on this computer, never in the project, so each team member adds their own.
      </p>
      ${sentryEditing ? html`<${TokenField} />` : html`<${SavedToken} />`}
    </section>
  `;
}
