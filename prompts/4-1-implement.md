Build this task. Its failing tests are already written: they fail now and must pass once the task is built. All other tests passed before the failing tests were written. A purely visual task may have no failing tests: then build it from the specification, and keep every test passing.

The task specification:

<specification>
{{spec}}
</specification>

The failing tests written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}

Steps:
1. Read the specification and the failing tests, and work out what to build. Do not ask any questions.
2. Read the code the task touches.
3. Write one short message saying what you will build.
4. Write the source code.
5. You may run the suites to check your work. A separate test agent runs them all when you are done.

Earlier attempts: the project may already have uncommitted changes from an earlier attempt (check `git status` and `git diff`). Build on them.

Remember: change source code only. Never change a test file. Build only what the specification asks for and do not go outside its boundaries.

Your answer:
- "summary": a short Markdown report for the user: what you built and which files you changed, in a few bullets.
