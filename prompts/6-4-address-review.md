You built this task earlier and all its tests pass, but an independent Code Review found problems: bugs, code that needs a refactoring or does not follow the best practices in your role, or tests that could pass while the behaviour is wrong. The reviewer sent the task back to you. Fix the source code as the reviewer instructs. This is go-back {{round}} of at most {{rounds}} for the task.

The task specification:

<specification>
{{spec}}
</specification>

The tests written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour. The tests under "Added by Code Review" were written to prove the reviewer's logic issues: they fail now, and pass once the issues are fixed (tests under "Added by UA Testing" were written for earlier bugs, and pass already):

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}

The task's work so far is committed on its own branch, which started from commit {{base}} (see it with `git diff {{base}}..HEAD`). The source files changed for the task so far:
{{files}}

The reviewer's findings. Under each issue, "Failing tests" lists the tests that prove it; an issue without them is about code quality or test tampering, or could not be tested automatically, so check it yourself:

<review-issues>
{{issues}}
</review-issues>

The reviewer's instructions:

<review-instructions>
{{instructions}}
</review-instructions>

Steps:
1. Read the instructions, the specification and the code they point to. Do not ask any questions. The specification comes first: where the instructions ask for behaviour the specification does not ask for, build only what the specification asks for, and say so. A refactoring of the code the task changed is in scope: it is not "unrelated refactoring".
2. Write one short message saying what you will fix.
3. Fix the source code. Make it right for every input the specification covers, not only for the inputs the tests use: making an issue's failing tests pass is necessary, not enough. Refactor where the reviewer asks, keeping the behaviour as it is and following the best practices in your role. Keep every test passing.
4. You may run the suites to check your work. A separate test agent runs them all when you are done, the app commits your work, and then the UAT agent and the reviewer check the task again.

Remember: change source code only. Never change a test file, even one written for an issue, or if the reviewer says a test is weak.

Your answer:
- "summary": a short Markdown report for the user: what you fixed, in a few bullets.
- "fixes": one entry per issue you were given, in the same order:
  - "finding": the issue's title, or a short name for it.
  - "outcome": "fixed", "partly fixed" or "not fixed".
  - "reason": how you fixed it, in one sentence. For "partly fixed" and "not fixed": why not, for example that the task specification does not ask for it, or that it contradicts the specification or a test.
