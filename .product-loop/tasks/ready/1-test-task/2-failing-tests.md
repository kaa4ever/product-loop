# Failing tests

Written before the task was built. Each one fails now and must pass once the task is done.

- Integration | `app/test/integration/editor.test.js` | when Claude accepts the submitted spec, Submit becomes Save and close: After Claude accepts the submitted spec, the button below the editor reads Save and close.
- Integration | `app/test/integration/editor.test.js` | after Claude's questions are answered and the updated spec is accepted, the button is Save and close: After the question round and an accepted resubmit, the button reads Save and close.
- Integration | `app/test/integration/editor.test.js` | Save and close saves the latest edits, closes the editor and shows the empty window: Clicking Save and close sends the editor's spec to the main process to be saved, does not resubmit it to Claude, and shows the empty window.
- Integration | `app/test/integration/editor.test.js` | Save and close hides the chat input and Send but keeps the chat history: After Save and close the chat input and Send button are gone, and Claude's messages remain.
- Integration | `app/test/integration/editor.test.js` | editing the spec after Claude accepted it turns the button back into Submit: Typing in the editor after acceptance changes the button back to Submit.
- Integration | `app/test/integration/editor.test.js` | reopening a ready task shows Save and close and the chat input, and an edit turns it back into Submit: Opening a ready task in the editor shows Save and close and the chat input, and an edit switches the button to Submit.

## Summary

I wrote 6 failing tests for the Save and close button. All 6 fail because the feature isn't built yet. The 38 existing integration tests and the 23 unit tests still pass.

There are no browser or DOM tests in the project yet, so the new file renders the real window in Node. It uses `domino`, an HTML library that comes with the `turndown` package. A fake `window.work` stands in for the main process. Nothing new was installed.

**Scenarios covered (Integration suite):**
- **Accepted on first try:** after Claude accepts the spec, the Submit button becomes "Save and close".
- **Accepted after questions:** the user answers Claude's questions, resubmits, Claude accepts, and the button becomes "Save and close".
- **Save and close:** the spec as it is in the editor is sent to the main process to be saved, Claude does not review it again, the editor closes, and the empty window shows.
- **Chat after Save and close:** the chat input and Send button are gone, and Claude's messages are still there.
- **Editing after acceptance:** changing the spec turns the button back into Submit.
- **Reopening a ready task:** the button shows "Save and close" and the chat input is visible. An edit turns the button back into Submit.

**File added:** `app/test/integration/editor.test.js`

**Things the builder should know:**
- **Saving:** the tests don't require a particular name for the new save function. They pass if any new `window.work.writing` method receives the editor's current Markdown.
- **Detecting edits:** the tests type in the editor by changing its content and firing an `input` event, so that is how the build needs to notice changes.
- **Reopening:** the tests open the ready task with `writing.open("ready/…")`. Clicking a ready task in the sidebar opens its tests view, not the editor, so there is no click path to the editor yet.

**Not tested:**
- Whether the main process actually writes the file to disk. The new save handler has no fixed name yet, so I couldn't call it from a test.
- Leaving the editor without clicking Save and close. The spec keeps today's behaviour and puts changing it out of scope.

**The 6 new tests fail as they should, and nothing else broke.**

- **Unit:** 23 ran, 0 failed.
- **Integration:** 44 ran, 6 failed. The 6 failures are exactly the new tests in `editor.test.js`.

**Why they fail:** each one fails on an assertion. The test expects the button to say `Save and close`, but it still says `Submit`. That is the behaviour the task will add, so they fail for the right reason. None of them failed because of a load error or a syntax error.

**Other failures:** none.

**One warning to look at:** the runner says the `before` hook in `editor.test.js` (line 75) caused an unhandled `TypeError: Cannot read properties of undefined (reading 'map')` after the test ended. No test failed because of it, but it may point to a problem in that test file's setup.
