Review a task that was just built. All the project's test suites pass. Find out whether they could pass while the behaviour is wrong. This is review {{round}} of at most {{rounds}}. You only review: you do not fix anything. When you find issues, your instructions send the task back to the implementer, and a new review follows.

Work in this order.

1. Read the plan. The task specification:

<specification>
{{spec}}
</specification>

2. Read the code changes. These source files were changed to build the task (relative to the project folder):
{{files}}

The task's work is committed on its own branch. It started from commit {{base}}: read the diffs with `git diff {{base}}..HEAD -- <file>` (the whole change set: `git diff {{base}}..HEAD`, the commits: `git log {{base}}..HEAD`), and read the code around the changes. Plain `git diff -- <file>` shows nothing, because the work is committed.

3. Read the tests last. These tests were written for the task before it was built, and the implementer was not allowed to change them. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

Read each of them in full, with the helpers, fixtures and mocks they use. Check that each still exists, still runs (no skip or only markers, no changed configuration) and checks what its scenario says.

The project's configured test suites (name: command):
{{suites}}

4. Check whether the tests could pass while the behaviour is wrong: test gaming and overfitting, test tampering, mutation adequacy, and coverage gaps in property-based and oracle tests (see your role). For each requirement in the specification, ask: which test would fail if the code got this wrong, and is the code right? Where you are unsure whether the tests catch a bug, you may try the mutation and run the suite, then undo it. Every change you leave is thrown away when you are done.
{{earlier}}
Your answer:
- "approved": true when you found no issues the implementer must fix.
- "summary": a short Markdown report for the user: what you checked and what you found, in a few bullets.
- "issues": each problem the implementer must fix in the source code, with:
  - "kind": "test-gaming", "test-tampering", "mutation", "coverage-gap" or "spec-mismatch" (the code does not do what the specification says, and no test notices).
  - "file": the source file, relative to the project folder.
  - "problem": one or two sentences: what is wrong, for which input, and why the tests do not catch it.
  Empty when approved.
- "testGaps": weaknesses in the tests where the code is right, for the user to know about, as one sentence each. The implementer does not get them. Empty if none.
- "instructions": when you found issues, the instructions for the implementer, in Markdown: for each issue, what to change and what the specification requires instead, in the order to do them. It reads only these instructions, the specification and the tests, so be complete. Empty when approved.
