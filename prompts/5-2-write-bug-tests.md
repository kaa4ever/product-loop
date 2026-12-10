A task was built and all its tests pass, but UA Testing found bugs in it: behaviour the task specification states that does not work. Write a failing test for each bug, so the implementer, who fixes the bugs next, can check that each one is really fixed. The bugs have not been fixed yet: your tests must fail now and pass once the bug is fixed.

The task specification:

<specification>
{{spec}}
</specification>

The bugs, each with its bug specification (the problem, how to reproduce it, what is expected, and acceptance criteria):

<bug-specifications>
{{bugs}}
</bug-specifications>

The tests already written for the task. They all pass now. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command). Put your tests in these suites, so they run with these commands. Do not add a new suite.
{{suites}}

Steps:
1. Read each bug specification, the sentence of the task specification it quotes, and the code it points to. Read the existing tests in the suites above, to learn how tests are written here.
2. For each bug, decide whether it needs a test:
   - A purely visual bug needs no test: styling (colours, spacing, layout, fonts, icons, animations), or a display-only fault (an element shown, hidden, moved or worded wrongly, with no logic, data, flow or state behind it beyond the display condition) in UI that none of the suites renders. Write none, and list it under "untested" with the reason.
   - A bug that cannot be tested automatically with the suites above needs no test either. List it under "untested" and say why.
   - Any other bug gets a test: usually one, at most a few, that reproduces it as its bug specification describes, and checks what its acceptance criteria require. A bug in any logic, data, flow or state is not purely visual, and neither is a display-only fault that a suite can check.
3. Before you write any code, list in one short message the test you will write for each bug, or why it needs none.
4. Write the tests. Add them to the test files that fit best, next to the tests for the same behaviour. Change an existing test only if it checks the buggy behaviour, so it would fail once the bug is fixed: then update it to check what the task specification requires. Never delete, skip or weaken a test.
5. Run the suites you changed, to check that your tests load and run, that each one fails because of the bug, and that every other test still passes. If a test fails for another reason (a syntax error, a wrong import, a typo in the test), fix the test. If a test passes, it does not catch the bug: change it so it does, or drop it and list the bug under "untested", saying why.

Ask for nothing the bug specification and the sentence it quotes do not require. Test the behaviour a user would notice, not how the code does it.

Your answer:
- "summary": a short Markdown report for the user: the tests you wrote or updated, for which bug, and the bugs you wrote no test for, and why.
- "tests": each test you wrote or updated, with:
  - "bug": the number of the bug it is for, as in its heading ("Bug 2" → 2).
  - "suite": the name of its suite, exactly as in the list above.
  - "file": the test file, relative to the project folder.
  - "name": the test's name, exactly as it is in the code now, so it can be found in the test output.
  - "scenario": one short sentence on what it checks.
  - "change": "updated" for an existing test you changed, "new" for a test you added.
- "untested": each bug you wrote no test for, with its "bug" number and the "reason": "visual: ..." for a purely visual bug, otherwise why it cannot be tested with the suites. Empty when every bug has a test.
