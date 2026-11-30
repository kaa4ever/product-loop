This project has no automated test suites yet. Analyze it and suggest the test suites to create. Do not change anything and do not run anything: only read files.

Find out what the project is and how it is built: its languages, frameworks, package manager, how it is started, and its most important parts. Skip dependency folders such as node_modules and vendor.

Then suggest one to three test suites that fit the project and give it the most value for the least setup. Start with fast unit tests of the core logic. Suggest integration or end-to-end (E2E) tests only when they clearly fit, for example E2E tests for a web app whose value is in its user interface. Prefer the test framework that is standard for the project's stack.

Your answer:
- "summary": one or two sentences on what the project is built with and why these suites fit it.
- "suites": each suggested suite, in the order they should run (fast ones first, E2E last), with:
  - "name": the type of the suite: Unit, Integration, E2E, and so on. If two suites have the same type, add what makes them different, for example "Unit (backend)".
  - "framework": the test framework and main tools, for example "Vitest" or "pytest".
  - "command": the command that will run the suite from the project folder once it is created, with non-interactive flags (no watch mode).
  - "covers": one or two sentences on what the first tests will cover.
