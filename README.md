# ksf

A desktop app for writing task specifications with Claude Code. Tasks are saved in the project under `.ksf/tasks/{drafts,ready,completed}/`.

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
| `--dev` | Development mode: the window reloads when `app/index.html` changes, and the app restarts when `app/main.js` or `app/preload.js` changes. Unsubmitted editor content is lost on reload. |

Examples:

```sh
./run --project /Users/me/www/my-app
./run --project /Users/me/www/my-app --dev
```

## Install as a command (optional)

```sh
./init
```

This links `run` to `~/.local/bin/ksf`, so you can run `ksf` from any project folder:

```sh
cd /Users/me/www/my-app
ksf --dev
```
