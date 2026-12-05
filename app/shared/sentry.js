// Debugging a Sentry issue: spotting a sentry.io issue link in a chat message, and fetching the issue from the
// Sentry API. The app calls the API, not the agent: the writer only gets the data below, never the token.
// Long data is shortened before it goes to the writer. Self-hosted Sentry is not supported.
//
// The window has its own copy of the link pattern (modules/writing/sentry-links.js): it cannot load this file.
const apiBase = "https://sentry.io/api/0";

// https://(org).sentry.io/issues/(id) and https://sentry.io/organizations/(org)/issues/(id), with anything after them.
const linkPattern = /https:\/\/(?:([a-z0-9-]+)\.sentry\.io\/issues\/(\d+)|sentry\.io\/organizations\/([a-z0-9-]+)\/issues\/(\d+))[^\s<>()[\]]*/gi;

// [{ url, org, issueId }], one per Sentry issue link in the text.
function findSentryLinks(text) {
  return [...String(text || "").matchAll(linkPattern)].map((match) => ({
    url: match[0],
    org: match[1] || match[3],
    issueId: match[2] || match[4],
  }));
}

// --- Calling the API -------------------------------------------------------------------
const scopes = "org:read, project:read and event:read";

// Why a request failed, by HTTP status: { error, kind }. kind: "auth", "not-found" or "network".
function failure(status) {
  if (status === 401) return { error: "Sentry did not accept the token: it is wrong or has expired.", kind: "auth" };
  if (status === 403) return { error: `The token does not have the access it needs (${scopes}).`, kind: "auth" };
  if (status === 404) return { error: "Sentry could not find the issue, or the token cannot access its organization.", kind: "not-found" };
  if (status === 429) return { error: "Sentry's rate limit was reached. Wait a moment.", kind: "network" };
  return { error: `Sentry answered with an error (status ${status}).`, kind: "network" };
}

// GETs an API path with the token. Resolves with { data } or { error, kind }.
async function sentryGet(apiPath, token) {
  let response;
  try {
    response = await fetch(`${apiBase}${apiPath}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  } catch {
    return { error: "Could not reach Sentry: network error.", kind: "network" };
  }
  if (!response.ok) return failure(response.status);
  try {
    return { data: await response.json() };
  } catch {
    return { error: "Sentry sent an answer that could not be read.", kind: "network" };
  }
}

// Checks a token: resolves with { result: { organization } }, the names of the organizations it can access,
// or { error, kind }.
async function testSentryToken(token) {
  const answer = await sentryGet("/organizations/", token);
  if (answer.error) return answer;
  const names = (Array.isArray(answer.data) ? answer.data : []).map((org) => org.name || org.slug).filter(Boolean);
  if (!names.length) return { error: "The token has no access to any Sentry organization.", kind: "auth" };
  return { result: { organization: names.join(", ") } };
}

// Fetches an issue and its latest event. link: { org, issueId }.
// Resolves with { result }, the shortened issue data for the writer, or { error, kind }.
async function fetchSentryIssue({ org, issueId }, token) {
  const issuePath = `/organizations/${encodeURIComponent(org)}/issues/${encodeURIComponent(issueId)}/`;
  const [issue, event] = await Promise.all([sentryGet(issuePath, token), sentryGet(`${issuePath}events/latest/`, token)]);
  if (issue.error) return issue;
  if (event.error) return event;
  return { result: issueData(issue.data, event.data) };
}

// --- Shortening the data -----------------------------------------------------------------
const limits = { text: 500, code: 1500, frames: 40, exceptions: 5, breadcrumbs: 40, tags: 50 };

function shorten(value, max = limits.text) {
  const text = value === undefined || value === null ? "" : String(value);
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function issueData(issue, event) {
  return {
    link: issue.permalink,
    shortId: issue.shortId,
    title: shorten(issue.title),
    culprit: shorten(issue.culprit),
    level: issue.level,
    events: issue.count,
    usersAffected: issue.userCount,
    firstSeen: issue.firstSeen,
    lastSeen: issue.lastSeen,
    latestEvent: eventData(event),
  };
}

const entryValues = (event, type) => (event.entries || []).find((entry) => entry.type === type)?.data?.values || [];

function eventData(event) {
  const tags = Object.fromEntries((event.tags || []).slice(0, limits.tags).map((tag) => [shorten(tag.key, 100), shorten(tag.value)]));
  return {
    date: event.dateCreated,
    release: event.release?.version || event.release || tags.release || "",
    environment: event.environment || tags.environment || "",
    // Chained exceptions come oldest first: the last one is the error that was raised.
    exceptions: entryValues(event, "exception").slice(-limits.exceptions).map(exceptionData),
    breadcrumbs: entryValues(event, "breadcrumbs").slice(-limits.breadcrumbs).map(breadcrumbData),
    tags,
  };
}

// The stack frames come oldest call first, so the last ones are where the error happened.
function exceptionData(exception) {
  const frames = exception.stacktrace?.frames || [];
  return {
    type: shorten(exception.type),
    value: shorten(exception.value, limits.code),
    framesLeftOut: Math.max(0, frames.length - limits.frames),
    frames: frames.slice(-limits.frames).map(frameData),
  };
}

function frameData(frame) {
  const code = (frame.context || []).map(([lineNumber, line]) => `${lineNumber}: ${line}`).join("\n");
  return {
    file: shorten(frame.filename || frame.absPath),
    function: shorten(frame.function, 200),
    line: frame.lineNo,
    column: frame.colNo,
    inApp: Boolean(frame.inApp),
    ...(code && { code: shorten(code, limits.code) }),
  };
}

function breadcrumbData(breadcrumb) {
  return {
    time: breadcrumb.timestamp,
    category: shorten(breadcrumb.category, 100),
    level: breadcrumb.level,
    message: shorten(breadcrumb.message || (breadcrumb.data && JSON.stringify(breadcrumb.data))),
  };
}

module.exports = { findSentryLinks, fetchSentryIssue, testSentryToken };
