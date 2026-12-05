You built this task earlier, all its tests pass, but an independent UAT agent found bugs the tests do not catch, and sent the task back to you. Fix them from the bug specifications below. This is go-back {{round}} of at most {{rounds}} for the task.

The task specification:

<specification>
{{spec}}
</specification>

The tests written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour. The tests under "Added by UA Testing" were written for the bugs below: they fail now, and pass once the bugs are fixed:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}

The task's work so far is committed on its own branch, which started from commit {{base}} (see it with `git diff {{base}}..HEAD`). The source files changed for the task so far:
{{files}}

The bug specifications. Under each bug, "Failing tests" lists the tests written for it; a bug without them is visual or could not be tested automatically, so check its acceptance criteria yourself:

<bug-specifications>
{{bugs}}
</bug-specifications>

Steps:
1. Read the bug specifications, the task specification and the code they point to. Do not ask any questions. The task specification comes first: where a bug specification asks for more than the task specification, fix only what the task needs, and say so.
2. Write one short message saying what you will fix.
3. Fix each bug in the source code. Meet every acceptance criterion, for the whole class of input it describes, not only the example: making its failing tests pass is necessary, not enough. Fix it where it belongs, following the best practices in your role, rather than patching around it. Make every test pass.
4. You may run the code and the suites to check your work. A separate test agent runs them all when you are done, the app commits your work, and then the UAT agent and the reviewer check the task again.

Remember: change source code only. Never change a test file, even one written for a bug, or to add a test for a bug you fixed.

Your answer:
- "summary": a short Markdown report for the user: which bugs you fixed and how, in a few bullets.
- "fixes": one entry per bug you were given, in the same order:
  - "finding": the bug's title, or a short name for it.
  - "outcome": "fixed", "partly fixed" or "not fixed".
  - "reason": how you fixed it, in one sentence. For "partly fixed" and "not fixed": why not, for example that the task specification does not ask for it, or that it contradicts the specification or a test.
