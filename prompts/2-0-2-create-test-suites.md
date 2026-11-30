The user accepted these test suites. Create them now, directly in the project code:

{{suites}}

For each suite:
1. Install the test framework and the tools it needs as development dependencies, with the project's own package manager.
2. Add the framework's configuration and a script that runs the suite, so the command above works from the project folder. If a different command is a better fit once you have set it up, use it and say so in your answer.
3. Write a first set of meaningful tests for the most important behaviour that exists today: a solid starting point that the team can build on, not full coverage.
4. Run the suite's command and make sure it passes. Fix your own tests and setup until it does. If a test fails because of a bug in the application, do not fix the application: leave that test out and report the bug.

Before each suite, write one short line saying which suite you are working on.

Your answer:
- "summary": a short report for the user: the files you added or changed, the dependencies you installed, and any bugs you found or anything the user should do.
- "suites": each suite you created, in the order they should run, with:
  - "name": the suite's name.
  - "command": the exact command that runs it from the project folder.
  - "passed": true when its last run passed.
