You built this task earlier and all its tests pass, but an independent reviewer found that the tests could pass while the behaviour is wrong, and sent the task back to you. Fix the source code as the reviewer instructs. This is go-back {{round}} of at most {{rounds}} for the task.

The task specification:

<specification>
{{spec}}
</specification>

The tests written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}

The task's work so far is committed on its own branch, which started from commit {{base}} (see it with `git diff {{base}}..HEAD`). The source files changed for the task so far:
{{files}}

The reviewer's findings:
{{issues}}

The reviewer's instructions:

<review-instructions>
{{instructions}}
</review-instructions>

Steps:
1. Read the instructions, the specification and the code they point to. Do not ask any questions. The specification comes first: where the instructions ask for more than the specification, build only what the specification asks for, and say so.
2. Write one short message saying what you will fix.
3. Fix the source code. Make it right for every input the specification covers, not only for the inputs the tests use. Keep every test passing.
4. You may run the suites to check your work. A separate test agent runs them all when you are done, the app commits your work, and then the reviewer and the bug hunter check the task again.

Remember: change source code only. Never change a test file, even if the reviewer says a test is weak.

Your answer:
- "summary": a short Markdown report for the user: what you fixed, in a few bullets.
