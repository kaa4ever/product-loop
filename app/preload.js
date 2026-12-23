const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("work", {
  project: () => ipcRenderer.invoke("project"),
  listTasks: () => ipcRenderer.invoke("list-tasks"),
  // Saves the order of the ready tasks: their folder names, top to bottom.
  saveReadyOrder: (names) => ipcRenderer.invoke("save-ready-order", names),
  // Moves a ready task whose steps all passed to the completed folder, commits it on the task branch and opens a
  // pull request into main. Resolves with { task: "completed/name", pullRequest } or { error } (with task once moved).
  completeTask: (task) => ipcRenderer.invoke("complete-task", task),
  // Asks for confirmation, then deletes a draft or ready task ("status/name").
  deleteTask: (task) => ipcRenderer.invoke("delete-task", task),
  // Asks for confirmation, then reverts a ready task to before it was started: its branch is deleted and
  // only its spec is kept. Resolves with { reverted: true, branch }, { cancelled: true } or { error }.
  revertTask: (task) => ipcRenderer.invoke("revert-task", task),
  // Puts a ready task back in drafts. With reset, it first asks for confirmation and reverts the task's progress.
  // Resolves with { task: "drafts/name" }, { cancelled: true } or { error }.
  editTask: (task, reset) => ipcRenderer.invoke("edit-task", task, reset),
  writing: {
    openTask: (name) => ipcRenderer.invoke("writing:open-task", name),
    newTask: (followUpOf) => ipcRenderer.invoke("writing:new-task", followUpOf),
    ask: (message, markdown) => ipcRenderer.invoke("writing:ask", message, markdown),
    submitSpec: (markdown) => ipcRenderer.invoke("writing:submit-spec", markdown),
    // Saves the spec as it is in the editor to the open task, without asking Claude.
    saveSpec: (markdown) => ipcRenderer.invoke("writing:save-spec", markdown),
    // Saves the editor's text as it is, without Claude: to the open task, or as a new draft.
    saveDraft: (markdown) => ipcRenderer.invoke("writing:save-draft", markdown),
    // Fetches the Sentry issue a link points to, with the project's saved token: { result } (the issue data)
    // or { error, kind }, kind "no-token", "auth", "not-found" or "network".
    sentryIssue: (url) => ipcRenderer.invoke("writing:sentry-issue", url),
    // The writer writes a bug-fix spec from the issue data and the user's extra context:
    // { result: { specification, message } } or { error }.
    writeSentrySpec: (issue, context) => ipcRenderer.invoke("writing:write-sentry-spec", issue, context),
    // Merges the user's answers into the spec: the saved one, or markdown (the editor's text) when the user changed it.
    mergeAnswers: (items, markdown) => ipcRenderer.invoke("writing:merge-answers", items, markdown),
    // The spec-verifier checks the saved spec for contradictions and ambiguities.
    verifySpec: (items) => ipcRenderer.invoke("writing:verify-spec", items),
    mergeClarifications: (items, markdown) => ipcRenderer.invoke("writing:merge-clarifications", items, markdown),
    // Fix a bug: starts a new bug task, and sends the bug-hunter a chat message with the bug report as it is in the
    // editor: { result: { message, specification }, task, file } or { error }.
    newBug: () => ipcRenderer.invoke("writing:new-bug"),
    huntBug: (message, markdown) => ipcRenderer.invoke("writing:hunt-bug", message, markdown),
    saveImage: (bytes, type) => ipcRenderer.invoke("writing:save-image", bytes, type),
    // Saves an image of an answer, in any image format: { path, url } or { error }. The url is one the window can show.
    saveAnswerImage: (bytes, type, name) => ipcRenderer.invoke("writing:save-answer-image", bytes, type, name),
    pickImages: () => ipcRenderer.invoke("writing:pick-images"),
  },
  testing: {
    openTask: (name) => ipcRenderer.invoke("testing:open-task", name),
    // The project's configured test suites, [{ name, command }] (see setup).
    suites: () => ipcRenderer.invoke("testing:suites"),
    ask: (message) => ipcRenderer.invoke("testing:ask", message),
    // Runs the suites for a ready task ("ready/name").
    run: (task) => ipcRenderer.invoke("testing:run", task),
    stop: () => ipcRenderer.invoke("testing:stop"),
    // Calls fn with each progress event of the running test agent.
    onProgress: (fn) => ipcRenderer.on("testing:progress", (_event, progress) => fn(progress)),
    // The step's agent runs for a task ("status/name"), made readable: { result: [run] } (see parseRun in shared/logs.js).
    log: (task) => ipcRenderer.invoke("testing:log", task),
    // Opens one agent's raw log file ("tester", "implementer", …) for a task.
    openLog: (task, agent) => ipcRenderer.invoke("testing:open-log", task, agent),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("testing:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("testing:save-items", task, data),
  },
  testWriting: {
    // Writes failing tests for a ready task, then checks that they fail.
    run: (task) => ipcRenderer.invoke("test-writing:run", task),
    stop: () => ipcRenderer.invoke("test-writing:stop"),
    // Calls fn with each progress event of the test writer and the tester that checks its tests.
    onProgress: (fn) => ipcRenderer.on("test-writing:progress", (_event, progress) => fn(progress)),
    // The step's agent runs for a task ("status/name"), made readable: { result: [run] } (see parseRun in shared/logs.js).
    log: (task) => ipcRenderer.invoke("test-writing:log", task),
    // Opens one agent's raw log file ("tester", "implementer", …) for a task.
    openLog: (task, agent) => ipcRenderer.invoke("test-writing:open-log", task, agent),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("test-writing:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("test-writing:save-items", task, data),
  },
  implementation: {
    // Implements a ready task (or a reviewer's pending rework) until all tests pass, committing as it goes.
    // Stopping resets the branch to the commit the step started on.
    run: (task) => ipcRenderer.invoke("implementation:run", task),
    stop: () => ipcRenderer.invoke("implementation:stop"),
    // Calls fn with each progress event of the implementer and the tester that checks its work.
    onProgress: (fn) => ipcRenderer.on("implementation:progress", (_event, progress) => fn(progress)),
    // The step's agent runs for a task ("status/name"), made readable: { result: [run] } (see parseRun in shared/logs.js).
    log: (task) => ipcRenderer.invoke("implementation:log", task),
    // Opens one agent's raw log file ("tester", "implementer", …) for a task.
    openLog: (task, agent) => ipcRenderer.invoke("implementation:open-log", task, agent),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("implementation:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("implementation:save-items", task, data),
  },
  review: {
    // Code Review: reviews an implemented task; what it finds is sent back to Implement. Stopping puts all files back to HEAD.
    run: (task) => ipcRenderer.invoke("review:run", task),
    stop: () => ipcRenderer.invoke("review:stop"),
    // Calls fn with each progress event of the reviewer.
    onProgress: (fn) => ipcRenderer.on("review:progress", (_event, progress) => fn(progress)),
    // The step's agent runs for a task ("status/name"), made readable: { result: [run] } (see parseRun in shared/logs.js).
    log: (task) => ipcRenderer.invoke("review:log", task),
    // Opens one agent's raw log file ("tester", "implementer", …) for a task.
    openLog: (task, agent) => ipcRenderer.invoke("review:open-log", task, agent),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("review:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("review:save-items", task, data),
  },
  uat: {
    // Hunts for bugs in a reviewed task and writes a specification for each, sent back to Implement.
    // Stopping puts all files back to HEAD.
    run: (task) => ipcRenderer.invoke("uat:run", task),
    stop: () => ipcRenderer.invoke("uat:stop"),
    // Calls fn with each progress event of the UAT agent.
    onProgress: (fn) => ipcRenderer.on("uat:progress", (_event, progress) => fn(progress)),
    // The step's agent runs for a task ("status/name"), made readable: { result: [run] } (see parseRun in shared/logs.js).
    log: (task) => ipcRenderer.invoke("uat:log", task),
    // Opens one agent's raw log file ("tester", "implementer", …) for a task.
    openLog: (task, agent) => ipcRenderer.invoke("uat:open-log", task, agent),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("uat:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("uat:save-items", task, data),
  },
  handover: {
    // Leaves handover notes for a task that was just completed ("completed/name"), once: { result: { notes, pullRequest } }
    // or { error, pullRequest }. The notes are saved in the task folder either way (none when it failed).
    run: (task) => ipcRenderer.invoke("handover:run", task),
    // The handover saved for a task: { result: { notes, pullRequest } }, or { result: null } for a task completed before it existed.
    items: (task) => ipcRenderer.invoke("handover:items", task),
  },
  git: {
    // The git mini steps of the loop. Each resolves with {} (or the values below) or { error }.
    verify: () => ipcRenderer.invoke("git:verify"),
    checkout: (task) => ipcRenderer.invoke("git:checkout", task),
    // Checks out a halted task's branch: { branch } when it has one, {} when it has not started on one.
    resume: (task) => ipcRenderer.invoke("git:resume", task),
    // Commits every change with the message: { sha }, sha null when there was nothing to commit.
    commit: (message) => ipcRenderer.invoke("git:commit", message),
    // The task's commits, oldest first: { result: [{ sha, subject }] }.
    commits: (task) => ipcRenderer.invoke("git:commits", task),
    // Calls fn after each commit the app makes.
    onChanged: (fn) => ipcRenderer.on("git:changed", () => fn()),
  },
  services: {
    // Checks the services the tests need and starts those that are down:
    // { result: { checked, started: [names] } }, { stopped: true } or { error }.
    ensure: () => ipcRenderer.invoke("services:ensure"),
    stop: () => ipcRenderer.invoke("services:stop"),
    // Calls fn with { kind: "checking" | "starting" | "up", name } while they are checked.
    onProgress: (fn) => ipcRenderer.on("services:progress", (_event, progress) => fn(progress)),
  },
  costs: {
    // Measure a phase the loop runs ("test", "write-tests", "implement", "uat" or "review"), one at a time.
    startPhase: (task, phase) => ipcRenderer.invoke("costs:start-phase", task, phase),
    finishPhase: () => ipcRenderer.invoke("costs:finish-phase"),
    // The time, tokens and estimated cost of a task ("status/name"): { result: { phases: { <phase>: costs }, total: costs } },
    // costs: { timeMs, input, output, cached, cost }.
    read: (task) => ipcRenderer.invoke("costs:read", task),
  },
  setup: {
    // The saved project configuration ({ testSuites, services }), or null before the wizard was saved.
    config: () => ipcRenderer.invoke("setup:config"),
    // Scans the project for test suites, [{ name, command }], without running them.
    scanTests: () => ipcRenderer.invoke("setup:scan-tests"),
    // Looks for the services the configured suites need, [{ name, check, start }], without running anything.
    scanServices: (suites) => ipcRenderer.invoke("setup:scan-services", suites),
    save: (config) => ipcRenderer.invoke("setup:save", config),
    // The test-builder agent, for a project without tests. suggestSuites() reads the project and
    // resolves with { summary, suites: [{ name, framework, command, covers }] }; createSuites(suites)
    // creates the accepted ones in the project code and resolves with { summary, suites: [{ name, command, passed }] }.
    suggestSuites: () => ipcRenderer.invoke("setup:suggest-suites"),
    createSuites: (suites) => ipcRenderer.invoke("setup:create-suites", suites),
    stopBuilder: () => ipcRenderer.invoke("setup:stop-builder"),
    // Calls fn with each progress event of the test-builder agent.
    onBuilderProgress: (fn) => ipcRenderer.on("setup:builder-progress", (_event, progress) => fn(progress)),
    // The project's Sentry token, kept encrypted on this computer. sentryTokenSaved() resolves with
    // { result: true | false }; testSentryToken(token) with { result: { organization } } or { error, kind }.
    sentryTokenSaved: () => ipcRenderer.invoke("setup:sentry-token-saved"),
    testSentryToken: (token) => ipcRenderer.invoke("setup:test-sentry-token", token),
    saveSentryToken: (token) => ipcRenderer.invoke("setup:save-sentry-token", token),
    removeSentryToken: () => ipcRenderer.invoke("setup:remove-sentry-token"),
  },
});
