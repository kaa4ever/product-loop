Another agent has just written new tests, and updated some existing tests, to prove logic issues that Code Review found in a task that was built. The issues have not been fixed yet. Run the project's test suites and check that these tests fail, and that they fail for the right reason. In this prompt, "new tests" means both the new and the updated tests.

Your only job is to run the suites and report what happened. You must not change any file. A failing new or updated test is the result we want here.

These are the test suites to run, in this order (name: command). Run exactly these, with the commands exactly as written:
{{suites}}

These are the new and updated tests (suite | file | name):
{{tests}}

Steps:
1. Run each suite once, in the order above, from the project folder.
2. For each new test, find it in the output and decide:
   - Did it fail?
   - If it failed: did it fail because of the issue it tests (an assertion that does not hold, or an error the code throws on the issue's input)? That is the right reason. A test that fails because it is broken (a syntax error, a wrong import of a test helper or library, a typo, a test that cannot load) fails for the wrong reason.
   - If the whole suite could not run, every new test in it failed for the wrong reason.
3. Note every other test that failed: a test that is not in the list above. All of them passed before these tests were written.
4. After each suite, write one short line saying how many of its tests ran and failed.

Rules:
- Read only. Do not edit, create or delete any file. Do not fix any test or code.
- Run each suite once. Do not change the commands or add flags.
- Do not install or change dependencies.

Your answer:
- "tests": each new test from the list above, with its "suite", "file" and "name" exactly as listed, and:
  - "failed": true if it failed.
  - "rightReason": true only if it failed because of the issue it tests.
  - "reason": one short sentence: why it failed, or that it passed.
- "otherFailures": every other test that failed, as "<suite>: <test name>: <reason>". Empty if none.
- "summary": a short Markdown summary for the user.
