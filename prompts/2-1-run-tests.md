Find every automated test suite in this project and run it, to check that all tests pass before work on a new task starts.

These test suites were found in the project earlier (name: command):
{{suites}}

Steps:
1. Start from the list above. Check quickly that it is still right and complete: look for other ways tests are run (unit, integration, end-to-end (E2E) and any other automated tests) in package manifests and their scripts, Makefiles and task runners, test framework configuration, CI workflows, and the README. Keep the names from the list for the suites on it.
2. Before you run anything, write a short list of the test suites and the command for each one.
3. Run each suite, one at a time. Use the project's own commands and non-interactive flags (no watch mode). After each suite, write one line saying if it passed or failed, and how many tests ran if the output says so.

Status lines:
The app shows each suite with an icon that changes as you work. It reads these status lines from your messages. Write each one exactly as shown, on its own line, without Markdown:
- After step 2, in the same message: SUITES: <name> | <name> | ...
- Just before you run a suite: RUNNING: <name>
- Just after a suite finished: RESULT: <name> | passed   or   RESULT: <name> | failed
Name each suite by its type: Unit, Integration, E2E, Component, API, Lint, and so on. If two suites have the same type, add what makes them different, for example "Unit (backend)" and "Unit (frontend)". Use the same names in every status line. If the project has no automated tests, do not write any status lines.

Rules:
- Do not change any files in the project. Do not fix failing tests. Do not install, upgrade or remove dependencies.
- If a suite cannot run (for example a dependency, service or browser is missing), count it as failed and say why.
- If the project has no automated tests, count that as failed and say so.
- Keep your messages short. The user follows along while you work, in a narrow chat panel: use short paragraphs and bullet lists, no tables.

Your answer:
- Set "passed" to true only if you found at least one test suite and every suite you ran passed. Otherwise set it to false.
- In "suites", list each suite, with the same name as in your status lines, the command that runs it, and "passed" true or false.
- In "summary", write a short Markdown summary for the user: each suite with its command and result, and for failures, the failing tests and the reason.
