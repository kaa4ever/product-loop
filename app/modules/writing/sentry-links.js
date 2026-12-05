// Spotting a sentry.io issue link in a chat message, in the window. The window cannot load the main
// process's CommonJS modules, so this mirrors findSentryLinks in shared/sentry.js: keep the two in step.
// https://(org).sentry.io/issues/(id) and https://sentry.io/organizations/(org)/issues/(id). Self-hosted Sentry is not supported.
const linkPattern = /https:\/\/(?:[a-z0-9-]+\.sentry\.io\/issues\/\d+|sentry\.io\/organizations\/[a-z0-9-]+\/issues\/\d+)[^\s<>()[\]]*/gi;

// The Sentry issue links in the text, as written.
export function findSentryLinks(text) {
  return String(text || "").match(linkPattern) || [];
}
