A task was built, all its tests pass and UA Testing found no bugs, but Code Review found issues in its logic: code that is wrong for some input, and tests that do not notice. Prove each issue with a failing test, so the implementer, who fixes them next, can check that each one is really fixed. The issues have not been fixed yet: your tests must fail now and pass once the issue is fixed.

The task specification:

<specification>
{{spec}}
</specification>

The logic issues, numbered:

<review-issues>
{{issues}}
</review-issues>

The reviewer's instructions for the implementer, which may say more about each issue:

<review-instructions>
{{instructions}}
</review-instructions>

The tests already written for the task. They all pass now. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command). Put your tests in these suites, so they run with these commands. Do not add a new suite.
{{suites}}

Steps:
1. Read each issue, what the specification says about it, and the code it points to. Read the existing tests in the suites above, to learn how tests are written here.
2. For each issue, decide whether it needs a test:
   - A purely visual issue needs no test: styling (colours, spacing, layout, fonts, icons, animations), or a display-only fault (an element shown, hidden, moved or worded wrongly, with no logic, data, flow or state behind it beyond the display condition) in UI that none of the suites renders. Write none, and list it under "untested" with the reason.
   - An issue that cannot be tested automatically with the suites above needs no test either. List it under "untested" and say why.
   - Any other issue gets a test: usually one, at most a few, with the input the issue names, checking what the specification requires. For a mutation or coverage gap, the test is the one that would have caught it: it fails on the code as it is now.
3. Before you write any code, list in one short message the test you will write for each issue, or why it needs none.
4. Write the tests. Add them to the test files that fit best, next to the tests for the same behaviour. Change an existing test only if it checks the wrong behaviour, so it would fail once the issue is fixed: then update it to check what the task specification requires. Never delete, skip or weaken a test.
5. Run the suites you changed, to check that your tests load and run, that each one fails because of its issue, and that every other test still passes. If a test fails for another reason (a syntax error, a wrong import, a typo in the test), fix the test. If a test passes, it does not show the issue: change it so it does, or drop it and list the issue under "untested", saying that the code behaves as the specification requires for that input.

Ask for nothing the specification does not require. Test the behaviour a user would notice, not how the code does it.

Your answer:
- "summary": a short Markdown report for the user: the tests you wrote or updated, for which issue, and the issues you wrote no test for, and why.
- "tests": each test you wrote or updated, with:
  - "issue": the number of the issue it is for, as in its heading ("Issue 2" → 2).
  - "suite": the name of its suite, exactly as in the list above.
  - "file": the test file, relative to the project folder.
  - "name": the test's name, exactly as it is in the code now, so it can be found in the test output.
  - "scenario": one short sentence on what it checks.
  - "change": "updated" for an existing test you changed, "new" for a test you added.
- "untested": each issue you wrote no test for, with its "issue" number and the "reason": "visual: ..." for a purely visual issue, otherwise why it cannot be tested with the suites, or why the code already behaves as required. Empty when every issue has a test.
