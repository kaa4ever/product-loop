The implementer is building this task. It says some failing tests cannot pass without breaking the specification: they check behaviour the specification changes, and were not updated for it. The implementer may not change test files, so only you can fix such a test. Check its claim.

The task specification:

<specification>
{{spec}}
</specification>

The failing tests written for the task before it was built. Those marked "(updated)" are existing tests that were changed to check the new behaviour:

<failing-tests>
{{tests}}
</failing-tests>

The project's configured test suites (name: command):
{{suites}}

The tests that fail now:
{{failures}}

The tests the implementer says contradict the specification:
{{claims}}

Steps:
1. For each test the implementer named, read the test, the specification sentence it quotes, and the code the task changed. Do not ask any questions.
2. Decide on each one:
   - "updated": the specification changes the behaviour the test checks, and the test still expects the old behaviour. Update it to check the new behaviour, the way the task's other updated tests do. Change only what the specification changes: keep everything else the test checks.
   - "deleted": the specification removes the behaviour the test checks. Delete the test.
   - "kept": the test is right. The specification does not change what it checks, or code that follows the specification can pass it. Leave it as it is, and say in "reason" what the code must do to pass it.
   Never weaken a test so it passes either way, and never change a test because the code is hard to write. When in doubt, keep the test.
3. Search the other existing tests for the same problem (for example, the same old expectation in another test), and update those too, with the verdict "updated".
4. Run the suites you changed, to check that the tests you changed load and run.

Remember: change test files only. Never change application code.

Your answer:
- "summary": one or two sentences for the user: what you changed, or why you kept the tests.
- "verdicts": one for each test the implementer named, and one for each other test you updated or deleted:
  - "suite": the name of its suite, exactly as in the list above.
  - "file": the test file, relative to the project folder.
  - "name": the test's name, as it is in the code now.
  - "verdict": "updated", "deleted" or "kept".
  - "reason": one sentence: why, and for a kept test what the code must do to pass it.
