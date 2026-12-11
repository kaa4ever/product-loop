Write failing tests for this task, before it is built. All the project's test suites passed just now, so any test that fails after your work is one of yours.

The task specification:

<specification>
{{spec}}
</specification>

The project's configured test suites (name: command). Put your tests in these suites, so they run with these commands. Do not add a new suite.
{{suites}}

Why existing tests matter: once you are done, the implementer builds the task and must make every test pass, but it may not change any test file. So an existing test that checks the old behaviour, which the task changes, would block the task for good. You are the only one who can update it.

Steps:
1. Read the specification and work out the behaviour it asks for, including its edge cases and error cases. Note what it changes or removes in the current behaviour: labels, messages, defaults, flows, options, return values, errors.
2. Read the code the task touches and the existing tests in the suites above, to learn how tests are written here.
3. Find the existing tests that check behaviour the task changes or removes. Search the tests for the code, labels, messages and names the task touches, not only the files you expect. For each one, decide:
   - It checks behaviour the task changes: update it so it checks the new behaviour. It then fails now, and passes once the task is built.
   - It checks behaviour the task removes: delete it.
   - It still holds after the task is built: leave it as it is.
4. Decide which new tests are still needed. The updated tests may already cover parts of the task: do not repeat them. Pick new test scenarios only for the behaviour that no updated test covers (usually 0 to 6, plus the cases from step 5). Prefer scenarios a user would notice. Pick the suite that fits each one best.
5. Find the sentences in the specification that tie the new behaviour to behaviour that already exists, for example "the same way X does", "like X", "as if", "whatever state it is in". Such a sentence covers every case the existing behaviour handles, and a new code path most often breaks the cases nobody thinks of. For each one, read the code of the existing behaviour and list the states and situations it handles differently (for example: not started, paused, failed, cut off by an app restart, saved by an earlier session, open on screen or in the background, changed by the user while it runs). Write a test for each case the new behaviour could get wrong, also when it looks the same as a case you already test. Do not leave one out as a repeat: if you cannot test a case, say which one and why in "summary".
6. Before you write any code, list in one short message: the existing tests you will update or delete, and why, the new scenarios, and the cases from step 5.
7. Update and delete the existing tests, then write the new ones.
8. Run the suites you changed, to check that your tests load and run, and that each updated and new test fails because the behaviour is missing. If a test fails for another reason (a syntax error, a wrong import, a typo in the test), fix the test. If a test passes, the behaviour already exists: change or drop that test (for an updated test, put it back as it was), and say so.

Purely visual tasks: if the task only changes what the user sees, not how the app behaves, it needs no new tests. That covers:
- styling: colours, spacing, layout, fonts, icons, animations;
- display-only changes to the UI: showing, hiding, moving or rewording elements on a screen, when nothing else changes (no logic beyond the display condition, no data, API, flow or state), and none of the suites above renders that UI (for example, the only suite for that code is a linter or a type check).
Write no new tests, set "visualOnly" to true, and say so in "summary". That is a fine result. Still do step 3: an existing test that checks something the task changes must be updated or deleted, or the implementer is blocked. A display-only change that a suite above can check (a component, UI or end-to-end test that renders that screen) is not purely visual: test it. A task that changes any logic, data, flow or state is not purely visual, even when it also changes how things look.

Behaviour the suites cannot test: if the task asks for behaviour (logic, data, flow or state) that none of the suites above can check, for example because the code it touches has only a linter or a type check, list each such behaviour under "untested" with the reason. Do not add a new suite or a test runner to get around it. Test everything else the task asks for that a suite can check. If nothing in the task can be tested with the suites above, write no tests: that is a fine result too, as long as "untested" says what and why. Do not list behaviour under "untested" because it is hard to test: only when no suite above can run it.

Your answer:
- "visualOnly": true only when the task is purely visual and you wrote no new tests for that reason (see above).
- "untested": each behaviour the specification asks for that no suite above can test (see above), with:
  - "behaviour": one short sentence on what is not tested.
  - "reason": why no suite above can test it.
  Do not list purely visual changes here. Empty when everything that is not purely visual has a test.
- "summary": a short Markdown report for the user: the existing tests you updated or deleted, the new scenarios you covered, the files you added or changed, and anything in the specification that you could not test, and why.
- "tests": each test you updated or wrote, with:
  - "suite": the name of its suite, exactly as in the list above.
  - "file": the test file, relative to the project folder.
  - "name": the test's name, exactly as it is in the code now, so it can be found in the test output.
  - "scenario": one short sentence on what it checks.
  - "change": "updated" for an existing test you changed, "new" for a test you added.
- "removed": each existing test you deleted, as "<file>: <test name>: <why>". Empty if none.
