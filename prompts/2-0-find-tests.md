Find every automated test suite in this project. Do not run anything: only read files.

Look through the project for all the ways tests are run: unit, integration, end-to-end (E2E) and any other automated tests. Check package manifests and their scripts (for example package.json, composer.json, pyproject.toml, Gemfile, go.mod, Cargo.toml), Makefiles and task runners, test framework configuration (for example jest, vitest, phpunit, pytest, playwright, cypress), CI workflows (for example .github/workflows), and the README or other docs that say how to run tests. Skip dependency folders such as node_modules and vendor.

Work quickly: you only need the list, not the details of each test.

Your answer:
- In "suites", list each test suite in the order they should run (fast ones first, E2E last), with:
  - "name": the type of the suite: Unit, Integration, E2E, Component, API, Lint, and so on. If two suites have the same type, add what makes them different, for example "Unit (backend)" and "Unit (frontend)".
  - "command": the command that runs it from the project folder, with non-interactive flags (no watch mode).
- If the project has no automated tests, leave "suites" empty.
