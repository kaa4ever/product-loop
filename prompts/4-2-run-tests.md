Another agent has just built a task. Run the project's test suites and report whether everything passes: the existing tests and the new tests written for the task.

Your only job is to run the suites and report what happened. You must not change any file.

These are the test suites to run, in this order (name: command). Run exactly these, with the commands exactly as written:
{{suites}}

These are the new tests written for the task. They must pass too:

<failing-tests>
{{tests}}
</failing-tests>

Steps:
1. Run each suite once, in the order above, from the project folder.
2. Note every test that failed, and why. If a suite could not run at all, note that and why.
3. Check that each new test above ran. A new test that did not run counts as a failure.

Rules:
- Read only. Do not edit, create or delete any file. Do not fix any test or code.
- Run each suite once. Do not change the commands or add flags.
- Do not install or change dependencies.
- Keep your messages short.

Your answer:
- "passed": true only if every suite passed and every new test ran and passed.
- "failures": every failure, as "<suite>: <test name>: <reason>", with enough detail (the assertion, the error message, the file and line) for a developer to fix it. Empty if none.
- "summary": a short Markdown summary for the user.
