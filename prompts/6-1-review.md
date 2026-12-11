Do a code review of a task that was just built. All the project's test suites pass, and the UAT agent has already tested the behaviour. Look for bugs in the code, code that has become too convoluted and needs a refactoring, code that does not follow the best practices in your role, and tests that could pass while the behaviour is wrong. This is review {{round}} of at most {{rounds}}. You only review: you do not fix anything. When you find issues, your instructions send the task back to the implementer, and a new review follows. Before that, a test writer proves each logic issue (a bug, a spec mismatch, test gaming, a mutation the tests miss, a coverage gap) with a failing automated test, from what you write, so name the exact input, what the code does now, and what the specification requires instead.

Work in this order.

1. Read the plan. The task specification:

<specification>
{{spec}}
</specification>

2. Read the code changes. These source files were changed to build the task (relative to the project folder):
{{files}}

The task's work is committed on its own branch. It started from commit {{base}}: read the diffs with `git diff {{base}}..HEAD -- <file>` (the whole change set: `git diff {{base}}..HEAD`, the commits: `git log {{base}}..HEAD`), and read the code around the changes. Plain `git diff -- <file>` shows nothing, because the work is committed.

Review the changed code as a code reviewer:
- Bugs: code that is wrong for an input or situation the specification covers.
- Second code paths: when the specification says the new behaviour works "the same way" as existing behaviour, and the code builds its own copy of that behaviour beside the existing one (a second way to open, load, run or save the same thing) instead of going through it, every difference between the two is a bug, now or after the next change. List the cases where they differ. Raise it as one issue about the cause, with the cases as examples, and ask the implementer to run the new behaviour through the existing code, not to patch each case.
- Code quality: code that is hard to follow and really needs a refactoring, and code that does not follow the best practices in your role (the project's own patterns, self-documenting names, no needless nesting or nested ternaries, comments that explain intent, SOLID in object-oriented code, a fitting design pattern). Compare with how the rest of the codebase does the same thing. Raise only what makes a real difference to a reader or to the next change, and name the place and the better shape. Not a matter of taste, and nothing in code the task did not change.

3. Read the tests last. These tests were written for the task before it was built, and the implementer was not allowed to change them. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

Behaviour listed there under "Not tested" has no automated test, because the suites cannot test it: check its code closely against the specification. Do not report the missing tests as an issue.

Read each of them in full, with the helpers, fixtures and mocks they use. Check that each still exists, still runs (no skip or only markers, no changed configuration) and checks what its scenario says.

The project's configured test suites (name: command):
{{suites}}

4. Check whether the tests could pass while the behaviour is wrong: test tampering, mutation adequacy, and coverage gaps in property-based and oracle tests (see your role), and code that is written to satisfy the tests rather than the specification. For each requirement in the specification, ask: which test would fail if the code got this wrong, and is the code right? Where you are unsure whether the tests catch a bug, you may try the mutation and run the suite, then undo it. Every change you leave is thrown away when you are done.
{{earlier}}
Your answer:
- "approved": true when you found no issues the implementer must fix.
- "summary": a short Markdown report for the user: what you checked and what you found, in a few bullets.
- "issues": each problem the implementer must fix in the source code, with:
  - "kind": one of:
    - "bug": the code is wrong for an input or situation.
    - "code-quality": the code needs a refactoring, or does not follow the best practices.
    - "spec-mismatch": the code does not do what the specification says, and no test notices.
    - "test-gaming": the code is written to satisfy the tests rather than the specification.
    - "test-tampering", "mutation" or "coverage-gap": see your role.
  - "file": the source file, relative to the project folder.
  - "problem": one or two sentences: what is wrong and where; for a logic issue, for which exact input, what the code does now, what the specification requires instead, and why the tests do not catch it; for code quality, what makes it hard to follow and the better shape.
  Empty when approved.
- "testGaps": weaknesses in the tests where the code is right, for the user to know about, as one sentence each. The implementer does not get them. Empty if none.
- "instructions": when you found issues, the instructions for the implementer, in Markdown: for each issue, what to change and what the specification (or, for code quality, the better shape) requires instead, in the order to do them. A refactoring must keep the behaviour as it is. It reads only these instructions, the specification and the tests, so be complete. Empty when approved.
