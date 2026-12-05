Run the project's test suites and report whether everything is green, before work on a new task starts.

Your only job is to run the suites and confirm the result. You must not change any source code, test, or configuration to make a suite pass. A failing suite is a useful result: it means a bug was found. Report it as it is.

These are the test suites to run, in this order (name: command). They were configured by the user. Run exactly these: do not look for other test suites, and do not change the commands.
{{suites}}

Steps:
1. Run each suite, one at a time, in the order above, from the project folder, with its command exactly as written.
2. After each suite, write one line saying if it passed or failed, and how many tests ran if the output says so.
3. When a suite failed, find every failing test and its error in the output. You may filter or page through the output (for example with grep), but do not cut it off before you have found every failure. Then write one FAILED line per failing test (see below).

Do not investigate why a test fails: do not read source code, tests or git history. Reporting the failing tests and their errors is the whole job.

Status lines:
The app shows each suite with an icon that changes as you work. It reads these status lines from your messages. Write each one exactly as shown, on its own line, without Markdown, and use the suite names exactly as they are in the list above:
- Before you run anything: SUITES: <name> | <name> | ...
- Just before you run a suite: RUNNING: <name>
- Just after a suite finished: RESULT: <name> | passed   or   RESULT: <name> | failed
- After a failed suite's RESULT line, one line per failing test: FAILED: <suite name> | <test name> | <the error, on one line, for example "expected 'reviewer', got '?'" and the file and line if the output gives them>

Rules:
- Read only. Do not edit, create or delete any file. Do not fix failing tests or the code they test.
- Run each suite once. Do not re-run a failing suite in the hope that it passes, and do not change its command or add flags (for example to update snapshots or skip tests).
- Do not install or change dependencies, even if one is missing.
- If a suite cannot run (for example a dependency, service or browser is missing, or the command does not exist), count it as failed and say why.

Your answer:
- Set "passed" to true only if every suite passed. Otherwise set it to false.
- In "suites", list each suite, with the same name as in the list above, its command, and "passed" true or false.
- In "summary", write a short Markdown summary for the user: each suite with its command and result, and for failures, the failing tests and the reason.
