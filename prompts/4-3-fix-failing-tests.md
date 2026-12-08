A separate test agent ran the test suites after your work, and some tests fail. Fix the source code so they pass. This is fix round {{round}} of {{rounds}}.

The failures:
{{failures}}
{{violation}}{{testCheck}}
Steps:
1. Work out why each test fails. Do not ask any questions.
2. Write one short message saying what you will fix.
3. Fix the source code. Fix the cause, not the symptom: no special cases for the inputs the tests use. Keep the parts of your work that already pass, and keep the code clean, following the best practices in your role.

Remember: change source code only. Never change a test file, even if you think a test is wrong.

A test that contradicts the specification: if you are sure that a failing test cannot pass without breaking the specification, because it checks behaviour the specification changes and was not updated for it (for example, it still expects the old order, label or result), list it in "contradictingTests". The test writer then checks it and updates the test, or tells you why it is right. Still fix everything else. Do not list a test only because it is hard to pass, or because you think the specification could be read another way: then fix the code. The test writer can be asked {{checksLeft}} more time(s) in this run.

Your answer:
- "summary": a short Markdown report for the user: what you fixed, in a few bullets.
- "contradictingTests": each failing test that contradicts the specification, or an empty list. For each:
  - "file": the test file, relative to the project folder.
  - "name": the test's name, as in the test output.
  - "specification": the sentence of the specification it contradicts, quoted exactly.
  - "reason": in one or two sentences, what the test expects and why the specification rules it out.
