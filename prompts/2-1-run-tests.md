Run the project's test suites, to check that all tests pass before work on a new task starts.

These are the test suites to run, in this order (name: command). They were configured by the user. Run exactly these: do not look for other test suites, and do not change the commands.
{{suites}}

Steps:
1. Run each suite, one at a time, in the order above, from the project folder, with its command exactly as written.
2. After each suite, write one line saying if it passed or failed, and how many tests ran if the output says so.

Status lines:
The app shows each suite with an icon that changes as you work. It reads these status lines from your messages. Write each one exactly as shown, on its own line, without Markdown, and use the suite names exactly as they are in the list above:
- Before you run anything: SUITES: <name> | <name> | ...
- Just before you run a suite: RUNNING: <name>
- Just after a suite finished: RESULT: <name> | passed   or   RESULT: <name> | failed

Rules:
- If a suite cannot run (for example a dependency, service or browser is missing, or the command does not exist), count it as failed and say why.

Your answer:
- Set "passed" to true only if every suite passed. Otherwise set it to false.
- In "suites", list each suite, with the same name as in the list above, its command, and "passed" true or false.
- In "summary", write a short Markdown summary for the user: each suite with its command and result, and for failures, the failing tests and the reason.
