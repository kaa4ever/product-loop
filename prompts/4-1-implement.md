Build this task. Its failing tests are already written: they fail now and must pass once the task is built. All other tests passed before the failing tests were written. A purely visual task, or one the test suites cannot test, may have no failing tests: then build it from the specification, and keep every test passing. Behaviour listed under "Not tested" has no test: build it from the specification with extra care.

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
2. Read the code the task touches, and how the codebase already solves similar things: follow its patterns and conventions.
3. Write one short message saying what you will build.
4. Write the source code, as clean, readable code that follows the best practices in your role. A code reviewer checks it for that later.
5. You may run the suites to check your work. A separate test agent runs them all when you are done. The app commits your work once the tests pass, and independent reviewers then check it.

Remember: change source code only. Never change a test file. Build only what the specification asks for and do not go outside its boundaries.

Your answer:
- "summary": a short Markdown report for the user: what you built and which files you changed, in a few bullets.
