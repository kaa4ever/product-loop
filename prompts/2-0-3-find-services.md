Find the services this project's test suites need to be running before they can run, such as a Docker daemon, a container, a database or a local API server. Do not run anything: only read files.

These are the configured test suites (name: command):
{{suites}}

Look at each suite's command and at what it runs: a command such as `docker exec <container> ...` or `docker compose exec <service> ...` needs the Docker daemon and that container; tests that connect to a database or an API need that to be up. Check docker-compose / compose files, Makefiles, package scripts, test configuration (for example pytest, jest or phpunit settings and their environment), CI workflows (for example .github/workflows, which often start services before the tests) and the README. Skip dependency folders such as node_modules and vendor.

The app runs, for each service, a check command and, when the check fails, a start command, from the project folder, on macOS, without a terminal (no input can be typed). For each service:
- "name": a short name, for example "API (Docker)" or "Database".
- "check": a shell command that exits 0 only when the service is up and ready for the tests, and quickly (in a few seconds) otherwise. For a container: `docker inspect -f '{{.State.Running}}' <container> 2>/dev/null | grep -q true`. For a port: `nc -z localhost <port>`.
- "start": a shell command that starts it and returns once it has started (do not run anything in the foreground that never ends; use detached or background modes). It must also start what the service depends on. For Docker on macOS, start Docker Desktop and wait for the daemon first, for example: `(docker info >/dev/null 2>&1 || (open -a Docker && until docker info >/dev/null 2>&1; do sleep 2; done)) && docker compose -f <compose file> up -d --wait`. Use the project's own scripts or compose files where they exist, with paths from the project folder.

List the services in the order they must start. Prefer one service per thing a suite needs directly (the container a command runs in, with its start command bringing up what it depends on) over a long list.

If the suites need nothing to be running, leave "services" empty.
