# Failing tests

Written before the task was built. Each one fails now and must pass once the task is done.

- Integration | `app/test/integration/steps.test.js` | Run test keeps its title while running and lists the suites under a running progress item: Title stays "Run test"; a running "Running tests" item lists the suites; on success the step collapses and "Test completed" is the last item.
- Integration | `app/test/integration/steps.test.js` | a failed Run test adds Test failed as the last item, stays open, and running again clears the earlier items: On failure "Test failed" is the last item and the step stays open; a new run clears the earlier items.
- Integration | `app/test/integration/steps.test.js` | the active step stays expanded when the user clicks its card: Clicking a running step does not collapse it.
- Integration | `app/test/integration/steps.test.js` | Write failing tests keeps its title and lists the tests under both of its progress items: Title stays the same; the tests are sub-items under both the writing and checking items; "Failing tests written" is the last item and the step collapses.
- Integration | `app/test/integration/steps.test.js` | Implement keeps its title, keeps one item per round, and adds Implementation failed as the last item: Title stays "Implement"; the round items are unchanged and "Implementation failed" is added last.

## Summary

I added 5 failing integration tests in `app/test/integration/steps.test.js`. Like the existing `editor.test.js`, they render the real window into a test DOM, with a fake `window.work` that the tests answer by hand. All 5 fail because the feature isn't built yet: the titles still change (for example to "Running tests" and "Implementing") and a click still collapses the running step. The other 44 integration tests still pass.

**What the tests check**
- **Run test:** the title stays "Run test" while running. A "Running tests" item shows a spinner and lists the suites under it. When the tests pass, the step collapses, the item gets a check and "Test completed" is the last item.
- **Run test, failed then run again:** "Test failed" is the last item, the progress item gets a cross and the step stays open. Running it again clears the earlier items.
- **Active step:** clicking the card of a running step doesn't collapse it.
- **Write failing tests:** the title doesn't change. The tests are listed under both "Writing failing tests" and "Checking that the new tests fail". "Failing tests written" is the last item, and the step collapses when it's done.
- **Implement:** the title stays "Implement". The round items are unchanged, and "Implementation failed" is added as the last item.

**What the tests expect from the build**
- Each progress item is a list item with a `data-state` of `running`, `passed` or `failed`, the same way the suite items work now.
- Sub-items sit inside their parent list item.
- The result item's text is the old result title ("Test completed", "Test failed", "Failing tests written", "Implementation failed").

**Not tested**
- The dot animation: it's done in CSS, so these tests can't see it.
- That inactive steps open only when the user expands them. The existing behaviour already covers this, so a test for it would pass now.

**All 5 new tests fail, and all for the right reason.** No other tests failed.

- **Unit:** 23 ran, 0 failed.
- **Integration:** 49 ran, 5 failed. The 5 failures are exactly the 5 new tests.

Each new test fails on an assertion about behaviour that isn't built yet:
- Step titles still change while a step runs ("Running tests", "Writing failing tests", "Implementing"). The tests expect each title to stay the same.
- After a failed run, the title becomes "Test failed" instead of staying "Run test".
- Clicking the card of the active step still collapses it.
