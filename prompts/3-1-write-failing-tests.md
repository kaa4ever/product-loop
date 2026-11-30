Write failing tests for this task, before it is built. All the project's test suites passed just now, so any test that fails after your work is one of yours.

The task specification:

<specification>
{{spec}}
</specification>

The project's configured test suites (name: command). Put your tests in these suites, so they run with these commands. Do not add a new suite.
{{suites}}

Steps:
1. Read the specification and work out the behaviour it asks for, including its edge cases and error cases.
2. Read the code the task touches and the existing tests in the suites above, to learn how tests are written here.
3. Pick a few test scenarios (usually 2 to 6) that together show whether the task is done. Prefer scenarios a user would notice. Pick the suite that fits each one best. Before you write any code, list the scenarios in one short message.
4. Write the tests.
5. Run the suites you changed, to check that your tests load and run, and that each one fails because the behaviour is missing. If a test fails for another reason (a syntax error, a wrong import, a typo in the test), fix the test. If a test passes, the behaviour already exists: change or drop that test, and say so.

Earlier attempts: this task may already have tests from an earlier attempt that were not committed (check `git status` and `git diff`). Build on them and fix them instead of adding the same tests again.

If the specification asks for nothing that can be tested automatically with the suites above, write no tests and explain why in "summary".

Your answer:
- "summary": a short Markdown report for the user: the scenarios you covered, the files you added or changed, and anything in the specification that you could not test, and why.
- "tests": each test you wrote, with:
  - "suite": the name of its suite, exactly as in the list above.
  - "file": the test file, relative to the project folder.
  - "name": the test's name, exactly as it is in the code, so it can be found in the test output.
  - "scenario": one short sentence on what it checks.
