# product-loop

A desktop app for writing task specifications with Claude Code. Tasks are saved in the project under `.product-loop/tasks/{drafts,ready,completed}/`, and the project's configuration in `.product-loop/config.json`.

The first time a project is opened, the **Project setup** wizard guides you through configuring it. Its first page is **Test configuration**: the app scans the project for its test suites and lists each one's name and command, so you can remove, edit or add suites before saving. Product Loop only works with automated tests, so the wizard cannot be saved without at least one suite. When none are found, **Create test suite** lets an agent analyze the code, suggest suites, and, once you accept them, create them directly in the project (it does not commit). The **Services** page lists what the suites need to be running, such as Docker or a database: for each, a **check** command that exits 0 when it is up and a **start** command for when it is not. The first time the page opens without services, an agent suggests them from the suites (for `docker exec api pytest`, starting Docker Desktop and the compose file's containers). The loop runs them before the tests (see [Services](#services)). The last page is the optional **Sentry** token. Open the wizard again with the **Project setup** button at the bottom of the task list.

## Requirements

- macOS
- git: a project's tasks run on git branches (see [Git in the task cycle](#git-in-the-task-cycle)), and the project needs a GitHub remote named `origin`
- [GitHub CLI](https://cli.github.com) (the `gh` command, signed in with `gh auth login`): a completed task is opened as a pull request
- Node.js and npm
- [Claude Code](https://claude.com/claude-code) (the `claude` command)

## Run

```sh
./run [--project /absolute/path/to/project] [--dev]
```

The first run installs the app's dependencies. The app opens in its own window and the terminal is free straight away.

| Flag | What it does |
|---|---|
| `--project <path>` | The project to work on. Must be an absolute path. Defaults to the current folder. |
| `--dev` | Development mode: the window reloads when `index.html`, a `.css` file, a `renderer.js`, a file in `app/ui/` or a file in a `components/` folder changes, and the app restarts when any other `.js` file in `app/` changes. Unsubmitted editor content is lost on reload. |

Examples:

```sh
./run --project /Users/me/www/my-app
./run --project /Users/me/www/my-app --dev
```

## Code layout

Each step of the product loop is a module in `app/modules/<name>/` with a `main.js` (main process), a `renderer.js` (the window's state and actions for the module), a `components/` folder (its Preact components, one per file) and a stylesheet.

The window is built with [Preact](https://preactjs.com) components written with [htm](https://github.com/developit/htm) tagged templates instead of JSX, so there is no build step: `index.html` loads the renderer files as ES modules through an import map. State lives in small stores (`createStore` in `app/ui/shell.js`) and the components render from it.

| Path | What it holds |
|---|---|
| `app/main.js` | Starts the app and registers the modules |
| `app/shared/` | Project and task folders and the project configuration (`project.js`), spec files (`spec.js`), the Claude agents (`agents.js`), git in the task cycle: branches, commits, rollbacks and the pull request (`git.js`), a reviewer's pending rework for the Implement step (`rework.js`), git snapshots to put back test files the implementer changed (`snapshot.js`) and the isolated `claude` CLI runs behind them (`claude.js`), the prompt for chat questions (`chat.js`, `prompts/0-chat-question.md`) |
| `prompts/agents/` | One system prompt per agent: its role and standing rules |
| `app/renderer.js` | Window entry point: renders `App` and loads the project name and task list |
| `app/ui/components/` | Window shell components, one per file: `App` (layout and content-area views; a ready or completed task gets the commit history sidebar at the right), `Sidebar`, `TaskList`, `Chat`, `Message`, `Thinking`, `ChatInput`, `Thumbnails`, `Markdown` |
| `app/styles.css` | Window shell styles: layout, task list, chat, buttons, Markdown |
| `app/ui/shell.js` | What the shell shares with the modules: the `html` tag, `createStore`, and the shell's state and actions (busy flag, chat messages, current view, task list) |
| `app/modules/writing/` | Writing task specifications: in the chat the `writer` agent answers questions and changes the spec in the editor when asked (`prompts/1-1-specification-chat.md`); it reviews a submitted spec (`prompts/1-2-specification-review.md`), asks its questions one at a time in the chat, then merges the answers into the spec (`prompts/1-3-specification-merge.md`). When the writer is done, the `spec-verifier` agent re-reads the spec and the agreed answers in a new conversation, looking for contradictions and ambiguities (`prompts/1-4-specification-verification.md`). Its questions are asked in the chat the same way, and it merges the answers into the spec (`prompts/1-5-specification-clarification-merge.md`). The task stays in drafts until the verifier is done. Until the answers are submitted, the user can change them (the pencil), add images to them, and edit the spec: a changed spec goes along with the last answer, or with Submit, which merges the answers so far, drops the other questions and has the writer review the spec again |
| `app/modules/setup/` | The project setup wizard, opened by itself when `.product-loop/config.json` does not exist yet. Page "Test configuration": the `tester` agent scans for the project's test suites (`prompts/2-0-find-tests.md`); the user edits the list and saves it in `config.json`. Page "Services": the `tester` agent suggests the services the suites need (`prompts/2-0-3-find-services.md`), the user edits them, and they are saved with the suites. Without suites, "Create test suite": the `test-builder` agent suggests suites (`prompts/2-0-1-suggest-test-suites.md`) and creates the accepted ones in the project (`prompts/2-0-2-create-test-suites.md`) |
| `app/modules/testing/` | Running tests: a `tester` run runs exactly the suites configured in the wizard (`prompts/2-1-run-tests.md`); it does not look for others |
| `app/modules/test-writing/` | Writing failing tests, the step after a green test run: the `test-writer` agent reads the spec, first updates (or deletes) the existing tests that check behaviour the task changes, since the implementer may not change tests, then writes new tests only for what those do not cover, in the configured suites (`prompts/3-1-write-failing-tests.md`). A `tester` run then checks that each new and updated test fails because the behaviour is missing and that no other test fails (`prompts/3-2-verify-failing-tests.md`). On success the tests are listed in the task's `2-failing-tests.md`. A purely visual task (styling, layout, icons, or a display-only change such as hiding an element in UI that no suite renders) needs no new tests: when the writer writes none and marks the task visual only, the step succeeds without the check, with an empty list. The same holds when the configured suites cannot test the task (for example, code whose only suite is a linter): the writer lists each untested behaviour with the reason, and the list is saved under "Not tested" in `2-failing-tests.md`, so the implementer, UA Testing and Code Review check it with extra care. A task without tests that is neither is not ready |
| `app/modules/implementation/` | Building the task, the step after the failing tests are written: the `implementer` agent reads the spec and the failing tests and writes the source code (`prompts/4-1-implement.md`), then a `tester` run runs all suites (`prompts/4-2-run-tests.md`). While tests fail, the implementer fixes them (`prompts/4-3-fix-failing-tests.md`) and the tests run again, up to 10 rounds; then the step fails. Test files the implementer changes are put back before each test run. Each fix round that changed files is committed once its test run is done (`Implement - Fix tests`), and the step commits `Implement` when all tests pass. When a reviewer sent the task back, a new implementer conversation builds the reviewer's pending rework instead (`prompts/6-4-address-review.md` after Code Review, `prompts/5-4-fix-bugs.md` after UA Testing), its commits start with the reviewer's name (`Code Review: Implement`, `UA Testing: Implement - Fix tests`), and the step shows "Sent back by Code Review" (or UA Testing), with the earlier passes listed above. Stopping the step resets the branch to the commit it started on: its commits and uncommitted changes are undone, the task folder is kept. When all tests pass, the implementer's summary and the source files changed for the task are saved in the task's `3-implementation.md` (a rework adds to it), and the pending rework is cleared. The step's logic is in `implement.js`, without Electron, so `test/integration/implementation.test.js` can run it against the fake `claude` |
| `app/modules/uat/` | UA Testing, the step after Implement (Code Review follows): it checks that the task does what its spec says, and nothing else. A fresh `uat` agent makes a test plan from the behaviours the spec states (and the edge cases it lists), then reads the code changes (diffed against the base commit), tests each item with realistic input, and only then reads the tests (`prompts/5-1-uat.md`). Each bug must quote, word for word, the sentence of the spec it breaks; a bug without a quote, or with one that is not in the spec, is rejected: it is listed in the report but does not send the task back. The hunt is read-only like Code Review: it may run the code to reproduce a bug, and everything outside the task folder is put back to `HEAD` afterwards. For each bug it writes a bug specification (problem, how to reproduce, expected behaviour, acceptance criteria). Then, with the same guidelines as the failing-tests step, the `test-writer` agent writes a failing test for each bug (`prompts/5-2-write-bug-tests.md`, shared logic in `app/modules/test-writing/finding-tests.js`), except for purely visual bugs or bugs the suites cannot test, and a `tester` run checks that each one fails because of its bug and that nothing else fails (`prompts/5-3-verify-bug-tests.md`); otherwise the tests are put back and the bugs go back without them. Kept tests are added to the task's `2-failing-tests.md` (under "Added by UA Testing"), so the implementer must make them pass and may not change them, and each bug specification lists its tests. The specifications are saved as pending rework, the step commits `UA Testing: Write failing tests`, and the task goes back to Implement, then UA Testing and Code Review run again, within the same limit of 3 go-backs. Each hunt, with every bug specification and its tests, is added to the task's `4-uat.md`. Stopping the step puts all files back to `HEAD`. The logic is in `uat.js`, tested in `test/integration/uat.test.js` |
| `app/modules/review/` | Code Review, the step after UA Testing and the last before the pull request: all tests pass and no bugs were found, and a fresh `reviewer` agent does a code review. It reads the plan (the spec), then the code changes (diffed against the task's base commit, `git diff <base>..HEAD`), then the tests written for the task, and looks for bugs, code that needs a refactoring or does not follow the best practices in its role, code written to satisfy the tests, test tampering, weak mutation adequacy, and coverage gaps in property-based and oracle tests (`prompts/6-1-review.md`). The review is read-only: it may try mutations and run the suites, but afterwards every file outside the task folder is put back to `HEAD` (if that fails, the step fails, listing the files). When it finds issues, each logic issue (every kind but code quality and test tampering) is proven by a failing test, the same way UA Testing proves its bugs: the `test-writer` writes it (`prompts/6-2-write-issue-tests.md`) and a `tester` run checks that it fails because of the issue (`prompts/6-3-verify-issue-tests.md`); kept tests are added to `2-failing-tests.md` (under "Added by Code Review"), each issue lists its tests, and the step commits `Code Review: Write failing tests`. Its issues and instructions are saved as pending rework in the task folder (`rework.json`) and the task goes back to Implement; UA Testing and Code Review then run again with fresh agents, which get the findings of every earlier go-back. A task goes back to Implement at most 3 times, counting both reviewers; after that, issues fail the step. Weak tests behind correct code are reported as test gaps, not sent back, since the implementer may not change tests. Each review is added to the task's `5-review.md`. Stopping the step puts all files back to `HEAD`. The logic is in `review.js`, tested in `test/integration/review.test.js` |
| `app/modules/services/` | Starting services, the mini step after Git: Verifying clean branch: checks the services set in the wizard and starts those that are down (see [Services](#services)). The work is done by `app/shared/services.js`, tested in `test/unit/services.test.js` (and the loop in `test/integration/loop-git.test.js`) |
| `app/modules/costs/` | The time, tokens and estimated cost of each phase: a line above **+ Log details** in its step, and the **Summary** of the whole task below the commits. The work is done by `app/shared/costs.js`, which adds each run to `logs/<phase>.costs.json` in the task folder; tested in `test/integration/costs.test.js` |
| `app/modules/git/` | The git mini steps of the loop (half the height of a step) and the commit history sidebar: the task's commits since its branch left product-loop, then its squash commit on product-loop (or, for a task merged by an earlier version of the app, its squash commit on main), each by its short message. The work is done by `app/shared/git.js`, tested in `test/integration/git.test.js` (and the loop in `test/integration/loop-git.test.js`) |
| `app/modules/loop/` | The play button just right of a ready task's title: runs the task's steps in order, starting at the first one that is not done (so it continues after a failed or paused step). While it runs it is a pause button, which stops the running step. When a reviewer sends the task back, it marks Implement, its commit, UA Testing and Code Review as not done and continues at Implement. Left of it, on a task that has been started, the revert button (`components/RevertButton.js`) resets all its progress after a confirmation, keeping only the task specification (see [Git in the task cycle](#git-in-the-task-cycle)). The play button right of the Ready title (`queue.js`) runs every ready task's loop, one at a time from the top of Ready, in the background; a task that does not complete stops it. A task that is not open is read the same way opening it would (`loadTask` in `app/modules/testing/renderer.js`) and runs parked |

## Git in the task cycle

Git is required: tasks are collected on one branch, `product-loop`, with one pull request into main; every ready task runs on its own branch made from it, and only the app commits (the agents never do). The steps of a task, with the git mini steps between them:

```
Git: Verifying clean branch        the project is a git repository, on main or product-loop, without uncommitted changes
Starting services                  every time the loop starts: the services the tests need are checked, and started when down
Run test suite
Git: Checking out task branch      only if all tests are green: product-loop up to date with main, then task/<short-name> from it
Write failing tests
Git: Committing                    "Write failing tests"
Implement                          its fix-test rounds commit as they go ("Implement - Fix tests")
Git: Committing                    "Implement" (usually nothing is left, and it is skipped)
UA Testing                         ──┐ bugs     → "UA Testing: Write failing tests", back to Implement
Code Review                        ──┘ issues   → "Code Review: Write failing tests", back to Implement
Git: Opening pull request          "Complete task", squashed into product-loop as "Complete task/<short-name>", push, the pull request
Handover                           notes for the release, under the link to the pull request
```

- Checking out the task branch first checks out `product-loop`, up to date with the latest main. With a remote named `origin`, it fetches, checks out main and fast-forwards it to `origin/main` (it stops when main has commits origin does not). When `product-loop` does not exist, here or on origin, it is made from main. When it exists, it takes the commits on `origin/product-loop` and then merges main into it, when it does not have main's commits yet. A merge with conflicts is aborted and the step fails: merge by hand, then start the task again.
- The task branch is made from `product-loop`, named after the task folder without its number (`11-git-task-branches` → `task/git-task-branches`). Its base commit on product-loop is kept in the task folder (`.git-base`), for the reviewers' diffs and the commit list. If the branch already exists when a task starts, it stops with an error.
- A commit takes every change (`git add -A`), the `.product-loop` folder included. A commit with nothing in it is skipped; log files alone are no reason for a commit but go into the next one.
- After UA Testing or Code Review sends the task back, Implement's commits start with the reviewer's name: `UA Testing: Implement - Fix tests`, `Code Review: Implement`.
- The app never merges into main: you review and merge the pull request for `product-loop` on GitHub. The last git step moves the task to Completed and commits that on the task branch, with everything still uncommitted in the task folder (`Complete task`). Then it checks out `product-loop` and squashes the task branch into it (`Complete task/<short-name>`, the body naming the task and listing its commits, with a `Task-Branch-Tip` trailer for the commit list). It pushes `product-loop` to `origin` (the branch there is updated when it exists) and makes sure a pull request for it into main is open: one already open is reused, otherwise `gh pr create` opens one (titled `Product Loop`, its body listing the tasks on the branch). The pull request's URL goes in the task folder's `.pull-request` (`Pull request for task/<short-name>`, pushed too). `product-loop` stays checked out, so the task list and the Ready queue see the task as done, and the task branch is kept. When the merge, the push or `gh` fails, the step fails and can be run again: what was done is skipped. A merge with conflicts leaves `product-loop` as it was, with the task branch checked out.
- Handover, the step after it, shows the link to the pull request above its notes (it opens in the browser). Its commit on `product-loop` is pushed by the next task's pull request step.
- Pausing Implement resets the branch to the commit the step started on; pausing a reviewer puts all files back to `HEAD`. Rollbacks never touch the task folder or ignored files. A failed step leaves git as it is.
- Reverting a task (the button left of the play button, after a confirmation) resets all its progress: if the task branch is checked out, its uncommitted changes are thrown away and `product-loop` (or main, when there is none) is checked out; the branch `task/<short-name>` is deleted with all its commits; and the task folder keeps only `1-specification.md`, its `images/` and the writer's `.session` (logs, reports, `rework.json` and `.git-base` are deleted). Ignored files are kept. The task then starts from scratch.
- A halted task continues on its branch (checked out again if needed), without the clean check.

## Services

A project's tests may need something running first, such as the Docker daemon and an API container (`docker exec social_rider_api pytest`). Without it, the suite cannot run and the task would stop at a "failed" test run. So the services are set in the Project setup wizard and kept in `.product-loop/config.json`:

```json
"services": [
  {
    "name": "API (Docker)",
    "check": "docker inspect -f '{{.State.Running}}' social_rider_api 2>/dev/null | grep -q true",
    "start": "(docker info >/dev/null 2>&1 || (open -a Docker && until docker info >/dev/null 2>&1; do sleep 2; done)) && docker compose -f api/docker-compose.yaml up -d --wait"
  }
]
```

- The app runs the commands itself (`/bin/sh -c`, from the project folder), not an agent: the tester stays read-only.
- **Starting services**, a mini step, runs every time the loop starts (also when a halted task continues), before Run test suite. For each service, in order, it runs `check`; when that fails, it runs `start`, then `check` every 2 seconds until it passes. A check may take 30 seconds, and starting a service, until its check passes, 5 minutes.
- A loop can take hours, so the services are checked again before Write failing tests, Implement, UA Testing and Code Review; one that stopped is started again.
- A service that cannot be started fails the step with the end of the command's output, and the loop stops before the tests run. Like a git step, it does not block the loop: the play button tries again.
- A service without a start command is only checked. Services are left running when the task is done.

## Agents

Every call to Claude goes through an agent from `app/shared/agents.js`. An agent is a system prompt (`prompts/agents/<name>.md`) and the built-in tools it may use:

| Agent | Role | Tools |
|---|---|---|
| `writer` | Reviews task specifications and merges the user's answers into them | Read, Glob, Grep |
| `spec-verifier` | Re-reads a spec the writer finished for contradictions and ambiguities, and merges the user's clarifications into it | Read, Glob, Grep |
| `bug-hunter` | Fix a bug: hunts for the bug the user describes in the chat, asks follow-up questions until it finds it, and writes a bug report (`templates/bug-template.md`) that becomes the task's spec. Its own changes are thrown away before it answers; the user's uncommitted changes are kept | Bash, Read, Glob, Grep |
| `tester` | Finds the project's test suites (setup) and runs the configured ones | Bash, Read, Glob, Grep |
| `test-builder` | Suggests test suites for a project without tests and creates the accepted ones in the project code | Bash, Edit, Write, Read, Glob, Grep |
| `test-writer` | Writes failing tests for a ready task before it is built, and updates existing tests that check behaviour the task changes; in UA Testing and Code Review, writes a failing test for each bug or logic issue found. Changes test files only | Bash, Edit, Write, Read, Glob, Grep |
| `implementer` | Builds a ready task once its failing tests are written, until all tests pass. When a reviewer sends the task back, it addresses the reviewer's findings or fixes the UAT agent's bug specifications, as the Implement step. Changes source code only | Bash, Edit, Write, Read, Glob, Grep |
| `uat` | UA tests a built task against its spec only (no requirements beyond it), and writes a bug specification for each bug, quoting the spec sentence it breaks; the `test-writer` turns them into failing tests, and they send the task back to Implement. Its own changes (reproductions) are thrown away | Bash, Read, Glob, Grep |
| `reviewer` | Code reviews a built task: bugs, code that needs a refactoring, best practices, and tests that could pass while the behaviour is wrong. Writes instructions for the implementer, which send the task back to Implement; the `test-writer` proves its logic issues with failing tests first. Its own changes (mutation experiments) are thrown away | Bash, Read, Glob, Grep |

Each call runs its own `claude` process. It does not load CLAUDE.md files, auto memory, settings, skills, plugins, hooks or MCP servers. So an agent knows only its system prompt, the prompt the module sends, the files it reads, and its earlier conversation when the module passes back a `sessionId`. A session belongs to the agent that started it: another agent cannot continue it. A call can narrow an agent's tools (`tools: [...]`) but not add to them.

Every agent also gets the project's own `AGENTS.md`, `CLAUDE.md` and `.claude/CLAUDE.md`, which the app reads and adds to its system prompt, so it can follow the project's instructions that apply to its job. Your personal `~/.claude/CLAUDE.md` is never added, and `@file` imports in those files are not followed.

To add an agent, write `prompts/agents/<name>.md` and add `<name>: { tools: [...] }` to `definitions` in `agents.js`. Then use it from a module:

```js
const { agent } = require("../../shared/agents");
const reviewer = agent("reviewer");
const { result, sessionId } = await reviewer.ask(prompt, { schema });  // one answer
const run = reviewer.start(prompt, { onEvent });                       // progress events; run.done, run.stop()
```

## Install as a command (optional)

```sh
./init
```

This links `run` to `~/.local/bin/product-loop`, so you can run `product-loop` from any project folder:

```sh
cd /Users/me/www/my-app
product-loop --dev
```
