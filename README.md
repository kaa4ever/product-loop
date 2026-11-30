# product-loop

A desktop app for writing task specifications with Claude Code. Tasks are saved in the project under `.product-loop/tasks/{drafts,ready,completed}/`.

## Requirements

- macOS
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
| `app/shared/` | Project and task folders (`project.js`), spec files (`spec.js`), the `claude` CLI (`claude.js`), the prompt for chat questions (`chat.js`, `prompts/0-chat-question.md`) |
| `app/renderer.js` | Window entry point: renders `App` and loads the project name and task list |
| `app/ui/components/` | Window shell components, one per file: `App` (layout and content-area views), `Sidebar`, `TaskList`, `Chat`, `Message`, `Thinking`, `ChatInput`, `Markdown` |
| `app/styles.css` | Window shell styles: layout, task list, chat, buttons, Markdown |
| `app/ui/shell.js` | What the shell shares with the modules: the `html` tag, `createStore`, and the shell's state and actions (busy flag, chat messages, current view, task list) |
| `app/modules/writing/` | Writing task specifications: Claude reviews a submitted spec (`prompts/1-2-specification-review.md`), asks its questions one at a time in the chat, then merges the answers into the spec (`prompts/1-3-specification-merge.md`) |
| `app/modules/testing/` | Running tests: when the app starts, an agent finds the project's test suites (`prompts/2-0-find-tests.md`) and saves them in `.product-loop/test-suites.json`; a separate agent runs them (`prompts/2-1-run-tests.md`) |

## Install as a command (optional)

```sh
./init
```

This links `run` to `~/.local/bin/product-loop`, so you can run `product-loop` from any project folder:

```sh
cd /Users/me/www/my-app
product-loop --dev
```
