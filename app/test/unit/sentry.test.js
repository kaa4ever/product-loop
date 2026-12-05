// Unit tests for shared/sentry.js: spotting a Sentry issue link in a chat message, and fetching the issue
// from the Sentry API (the app does this, not the agent). The API is called with the global fetch, which
// these tests replace with a fake Sentry.
//   findSentryLinks(text)            [{ url, org, issueId }], one per Sentry issue link in the text
//   fetchSentryIssue(link, token)    link: { org, issueId }. Resolves with { result }, the issue data as the
//                                    writer gets it (shortened), or { error, kind }: kind "auth" (wrong,
//                                    expired or missing access), "not-found", or "network" (network error
//                                    or rate limit).
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { findSentryLinks, fetchSentryIssue } = require("../../shared/sentry");

// --- Spotting a link -----------------------------------------------------------------

const pick = (links) => links.map(({ org, issueId }) => ({ org, issueId: String(issueId) }));

test("findSentryLinks finds both forms of Sentry issue link, with their organization and issue id", () => {
  assert.deepEqual(pick(findSentryLinks("https://acme.sentry.io/issues/4242/")), [{ org: "acme", issueId: "4242" }]);
  assert.deepEqual(pick(findSentryLinks("https://acme.sentry.io/issues/4242")), [{ org: "acme", issueId: "4242" }]);
  assert.deepEqual(
    pick(findSentryLinks("See https://sentry.io/organizations/big-co/issues/987654/?project=12&query=is%3Aunresolved please")),
    [{ org: "big-co", issueId: "987654" }],
  );
  assert.deepEqual(
    pick(findSentryLinks("this happens after login https://acme.sentry.io/issues/77/?environment=production")),
    [{ org: "acme", issueId: "77" }],
  );
});

test("findSentryLinks ignores self-hosted Sentry and plain text, and finds every link when there are several", () => {
  assert.deepEqual(findSentryLinks("https://sentry.mycompany.com/organizations/acme/issues/4242/"), []);
  assert.deepEqual(findSentryLinks("https://mycompany.com/sentry/issues/4242/"), []);
  assert.deepEqual(findSentryLinks("Why does the greeting crash after login?"), []);
  assert.deepEqual(findSentryLinks("https://acme.sentry.io/projects/web/"), [], "not an issue link");

  assert.deepEqual(
    pick(findSentryLinks("https://acme.sentry.io/issues/1/ and https://sentry.io/organizations/acme/issues/2/")),
    [{ org: "acme", issueId: "1" }, { org: "acme", issueId: "2" }],
  );
});

// --- Fetching ----------------------------------------------------------------------

const realFetch = globalThis.fetch;
let requests; // [{ url, authorization }]
let answer; // (url) => Response, the fake Sentry

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url || String(input);
    const headers = new Headers(init.headers || (typeof input === "object" && input.headers) || {});
    requests.push({ url, authorization: headers.get("authorization") });
    return answer(url);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const issue = {
  id: "4242",
  shortId: "WEB-4242",
  title: "TypeError: Cannot read properties of undefined (reading 'name')",
  culprit: "greet(src/greet.js)",
  level: "error",
  count: "57",
  userCount: 12,
  firstSeen: "2026-11-02T08:15:00Z",
  lastSeen: "2026-12-04T17:40:00Z",
  permalink: "https://acme.sentry.io/issues/4242/",
};

function latestEvent({ breadcrumbs = [{ category: "ui.click", message: "Clicked login" }], frames } = {}) {
  return {
    eventID: "abc123",
    dateCreated: "2026-12-04T17:40:00Z",
    release: { version: "web@1.4.2" },
    tags: [
      { key: "browser", value: "Chrome 131" },
      { key: "environment", value: "production" },
      { key: "release", value: "web@1.4.2" },
    ],
    entries: [
      {
        type: "exception",
        data: {
          values: [
            {
              type: "TypeError",
              value: "Cannot read properties of undefined (reading 'name')",
              stacktrace: {
                frames: frames || [
                  { filename: "node_modules/react-dom/index.js", function: "render", lineNo: 900, inApp: false },
                  { filename: "src/greet.js", absPath: "app:///src/greet.js", function: "greet", lineNo: 12, colNo: 20, inApp: true, context: [[12, "  return 'Hi ' + user.name;"]] },
                ],
              },
            },
          ],
        },
      },
      { type: "breadcrumbs", data: { values: breadcrumbs } },
    ],
  };
}

// A fake Sentry that knows the issue and its latest event; anything else is not found.
function sentryWith(event) {
  return (url) => {
    const { pathname } = new URL(url);
    if (/\/issues\/4242\/events\/latest\/?$/.test(pathname)) return json(event);
    if (/\/issues\/4242\/?$/.test(pathname)) return json(issue);
    return json({ detail: "The requested resource does not exist" }, 404);
  };
}

test("fetchSentryIssue gets the issue and its latest event from the Sentry API with the token, and leaves the token out", async () => {
  answer = sentryWith(latestEvent());

  const data = await fetchSentryIssue({ org: "acme", issueId: "4242" }, "sntrys_secret-token");

  assert.equal(data.error, undefined, `no error: ${data.error}`);
  assert.ok(data.result, "the issue data");
  assert.ok(requests.length >= 2, "the issue and its latest event are fetched");
  for (const r of requests) {
    const url = new URL(r.url);
    assert.equal(url.protocol, "https:");
    assert.ok(url.hostname === "sentry.io" || url.hostname.endsWith(".sentry.io"), `calls sentry.io: ${r.url}`);
    assert.ok(url.pathname.includes("/api/0/"), `calls the Sentry API: ${r.url}`);
    assert.equal(r.authorization, "Bearer sntrys_secret-token", "authenticates with the token");
  }
  assert.ok(requests.some((r) => /\/issues\/4242\/?$/.test(new URL(r.url).pathname)), "the issue is fetched");
  assert.ok(requests.some((r) => /\/issues\/4242\/events\/latest\/?$/.test(new URL(r.url).pathname)), "its latest event is fetched");

  const text = JSON.stringify(data.result);
  for (const expected of [
    "Cannot read properties of undefined (reading 'name')", // title and exception
    "error", // level
    "57", // number of events
    "12", // users affected
    "2026-11-02", // first seen
    "2026-12-04", // last seen
    "src/greet.js", // stack trace
    "greet",
    "Clicked login", // breadcrumbs
    "Chrome 131", // tags
    "web@1.4.2", // release
    "production", // environment
  ]) {
    assert.ok(text.includes(expected), `the issue data has ${expected}`);
  }
  assert.ok(!text.includes("sntrys_secret-token"), "the token is not in what the writer gets");
});

test("fetchSentryIssue shortens long data before it goes to the writer", async () => {
  const breadcrumbs = Array.from({ length: 5000 }, (_, i) => ({ category: "console", message: `log line ${i} ` + "x".repeat(300) }));
  const frames = Array.from({ length: 3000 }, (_, i) => ({ filename: `src/deep/file-${i}.js`, function: `fn${i}` + "y".repeat(100), lineNo: i, inApp: true }));
  answer = sentryWith(latestEvent({ breadcrumbs, frames }));

  const data = await fetchSentryIssue({ org: "acme", issueId: "4242" }, "sntrys_secret-token");

  assert.equal(data.error, undefined, `no error: ${data.error}`);
  const text = JSON.stringify(data.result);
  assert.ok(text.length < 100_000, `the data is shortened (${text.length} characters from over 1.8 million)`);
  assert.ok(text.includes("Cannot read properties of undefined (reading 'name')"), "the exception is kept");
});

test("fetchSentryIssue tells a wrong token, a missing issue and a network error or rate limit apart", async () => {
  const link = { org: "acme", issueId: "4242" };
  const failWith = async (respond) => {
    answer = respond;
    const data = await fetchSentryIssue(link, "sntrys_secret-token");
    assert.equal(data.result, undefined, "no issue data");
    assert.ok(String(data.error || "").trim(), "a clear error");
    assert.ok(!String(data.error).includes("sntrys_secret-token"), "the error does not show the token");
    return data.kind;
  };

  assert.equal(await failWith(() => json({ detail: "Invalid token" }, 401)), "auth", "wrong or expired token");
  assert.equal(await failWith(() => json({ detail: "You do not have permission to perform this action." }, 403)), "auth", "missing access");
  assert.equal(await failWith(() => json({ detail: "The requested resource does not exist" }, 404)), "not-found", "issue not found");
  assert.ok(["network", "rate-limit"].includes(await failWith(() => json({ detail: "Rate limit exceeded" }, 429))), "rate limit");
  assert.equal(
    await failWith(() => {
      throw new TypeError("fetch failed");
    }),
    "network",
    "network error",
  );
});
