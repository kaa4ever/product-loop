UA test a task that was just built. All the project's test suites pass. Check that the task does what its specification says, and nothing else: the specification is your test plan. This is hunt {{round}} of at most {{rounds}}. You only test: you do not fix anything. Your bug specifications send the task back to the implementer, and a new hunt follows, so report only bugs against the specification. Before that, a test writer turns each bug into a failing automated test (unless the bug is purely visual), from its Reproduce and Expected parts, so make those exact.

Work in this order.

1. Start from what the task was supposed to do. The task specification:

<specification>
{{spec}}
</specification>

Before you read any code, write your test plan for yourself: list every behaviour the specification states, with the sentence that states it. Add the edge cases the specification lists. For each behaviour, note the realistic ways a user of this feature would meet it in normal use. This list is everything you test. Anything that is not on it is out of scope, however you would have built it.

2. Read the code changes. These source files were changed to build the task (relative to the project folder):
{{files}}

The task's work is committed on its own branch. It started from commit {{base}}: read the diffs with `git diff {{base}}..HEAD -- <file>` (the whole change set: `git diff {{base}}..HEAD`, the commits: `git log {{base}}..HEAD`), and read the code around the changes and the code they call. Plain `git diff -- <file>` shows nothing, because the work is committed.

3. Test each item of your plan. Walk it through the code, and where you are not sure it works, try it: run the code with that input, or write a throwaway script, then undo it. Every change you leave is thrown away when you are done. Do not go beyond the plan: no extra inputs, cases or features the specification does not state.

4. Only then look at the tests, to make sure what you found is not already covered. These tests were written for the task. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

Behaviour listed there under "Not tested" has no automated test, because the suites cannot test it, so your check is the only one. If you have not tried it closely in step 3, do it now.

The project's configured test suites (name: command):
{{suites}}
{{earlier}}
If earlier go-backs are listed above: check that each earlier bug from UA Testing is fixed, as its quoted sentence of the specification requires. Code added by those fixes is tested against your plan, like the rest: it is not a new feature to test on its own terms.

5. Before you answer, check each bug you found against your role. Drop it if you cannot quote the sentence of the specification it breaks, word for word, or if the sentence you would quote does not actually say what the bug is about. Drop it if the input is not something a user of this feature would realistically meet, or if fixing it needs a decision the specification does not make. Mention what you dropped, and why, in your summary: the user can add it to the specification later.

Your answer:
- "summary": a short Markdown report for the user, in a few bullets: what you checked from your plan, what works, the bugs you found, and anything you dropped as out of scope.
- "bugs": each bug the implementer must fix, empty when the specification is met. For each:
  - "title": a short name for the bug, under ten words.
  - "kind": "spec-mismatch" (a stated behaviour works differently from how it is written), "edge-case" (an edge case the specification lists fails), "input" (realistic input breaks a stated behaviour), "error-path" (a failure the specification describes is not handled as it says), "off-by-one" or "other".
  - "file": the source file where it is, relative to the project folder.
  - "specification": a bug specification in Markdown that the implementer can build the fix from on its own, with these parts:
    - **Problem**: what goes wrong, in a sentence or two.
    - **Reproduce**: the exact input or steps, and what the code does now.
    - **Expected**: what the specification requires instead, with the sentence quoted. Ask for nothing the sentence does not require.
    - **Acceptance criteria**: a short list of checkable statements the fix must meet, each following from the quoted sentence.
  - "earlier": "new" when no earlier go-back listed this bug. When one did, "not fixed: go-back <n>" if the fix did not work or was not made, or "caused by fix: go-back <n>" if the fix for that go-back caused it.
  - "specRule": the sentence of the task specification this bug breaks, copied word for word. Required: a bug without it, or with a sentence that is not in the specification, is rejected by the app.
