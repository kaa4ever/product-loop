Hunt for bugs in a task that was just built. All the project's test suites pass. Find the bugs that survive a green test suite. This is hunt {{round}} of at most {{rounds}}. You only hunt: you do not fix anything. Your bug specifications send the task back to the implementer, and a new hunt follows.

Work in this order.

1. Start from what the task was supposed to do. The task specification:

<specification>
{{spec}}
</specification>

Before you read any code, list for yourself every behaviour the specification asks for, and for each one the inputs and situations where it could go wrong: boundaries, empty and missing values, invalid or hostile input, failures of what it depends on, repeated or concurrent use.

2. Read the code changes. These source files were changed to build the task (relative to the project folder):
{{files}}

The task's work is committed on its own branch. It started from commit {{base}}: read the diffs with `git diff {{base}}..HEAD -- <file>` (the whole change set: `git diff {{base}}..HEAD`, the commits: `git log {{base}}..HEAD`), and read the code around the changes and the code they call. Plain `git diff -- <file>` shows nothing, because the work is committed.

3. Hunt. Walk each behaviour from step 1 through the code, and look for off-by-one errors, edge cases nobody wrote a test for, error paths that leak (swallowed errors, resources not released, half-written state, secrets in messages), user input that makes it fail, and behaviour that differs from the specification (see your role). Where you suspect a bug, try to reproduce it: run the code with that input, or write a throwaway script, then undo it. Every change you leave is thrown away when you are done.

4. Only then look at the tests, to make sure what you found is not already covered. These tests were written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}
{{earlier}}
Your answer:
- "summary": a short Markdown report for the user: what you checked and what you found, in a few bullets.
- "bugs": each bug the implementer must fix, empty when you found none. For each:
  - "title": a short name for the bug, under ten words.
  - "kind": "off-by-one", "edge-case", "error-path", "input", "spec-mismatch" or "other".
  - "file": the source file where it is, relative to the project folder.
  - "specification": a bug specification in Markdown that the implementer can build the fix from on its own, with these parts:
    - **Problem**: what goes wrong, in a sentence or two.
    - **Reproduce**: the exact input or steps, and what the code does now.
    - **Expected**: what it must do instead, from the task specification (quote it where you can), or from plain correctness where the specification is silent.
    - **Acceptance criteria**: a short list of checkable statements the fix must meet, covering the whole class of input, not only your example.
  - "earlier": "new" when no earlier go-back listed this bug. When one did, "not fixed: go-back <n>" if the fix did not work or was not made, or "caused by fix: go-back <n>" if the fix for that go-back caused it.
  - "specRule": the sentence of the task specification this bug breaks, quoted. Leave it empty when the specification does not ask for the behaviour and the bug is about plain correctness only.
