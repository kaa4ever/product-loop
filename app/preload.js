const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("work", {
  project: () => ipcRenderer.invoke("project"),
  listTasks: () => ipcRenderer.invoke("list-tasks"),
  // Moves a ready task whose last step passed to the completed folder. Resolves with { task: "completed/name" }.
  completeTask: (task) => ipcRenderer.invoke("complete-task", task),
  // Asks for confirmation, then deletes a draft or ready task ("status/name").
  deleteTask: (task) => ipcRenderer.invoke("delete-task", task),
  // A question typed in the chat while no task is open.
  ask: (message) => ipcRenderer.invoke("ask", message),
  writing: {
    openTask: (name) => ipcRenderer.invoke("writing:open-task", name),
    newTask: () => ipcRenderer.invoke("writing:new-task"),
    ask: (message, markdown) => ipcRenderer.invoke("writing:ask", message, markdown),
    submitSpec: (markdown) => ipcRenderer.invoke("writing:submit-spec", markdown),
    // Saves the spec as it is in the editor to the open task, without asking Claude.
    saveSpec: (markdown) => ipcRenderer.invoke("writing:save-spec", markdown),
    mergeAnswers: (items) => ipcRenderer.invoke("writing:merge-answers", items),
    // The spec-verifier checks the saved spec for contradictions and ambiguities.
    verifySpec: (items) => ipcRenderer.invoke("writing:verify-spec", items),
    mergeClarifications: (items) => ipcRenderer.invoke("writing:merge-clarifications", items),
    saveImage: (bytes, type) => ipcRenderer.invoke("writing:save-image", bytes, type),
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
    // The step's agent log for a task ("status/name"), resolves with { result: text }.
    log: (task) => ipcRenderer.invoke("testing:log", task),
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
    // The step's agent log for a task ("status/name"), resolves with { result: text }.
    log: (task) => ipcRenderer.invoke("test-writing:log", task),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("test-writing:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("test-writing:save-items", task, data),
  },
  implementation: {
    // Implements a ready task until all tests pass. Stopping rolls back the code written so far.
    run: (task) => ipcRenderer.invoke("implementation:run", task),
    stop: () => ipcRenderer.invoke("implementation:stop"),
    // Calls fn with each progress event of the implementer and the tester that checks its work.
    onProgress: (fn) => ipcRenderer.on("implementation:progress", (_event, progress) => fn(progress)),
    // The step's agent log for a task ("status/name"), resolves with { result: text }.
    log: (task) => ipcRenderer.invoke("implementation:log", task),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("implementation:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("implementation:save-items", task, data),
  },
  review: {
    // Reviews an implemented task and has the implementer address what it finds. Stopping rolls back the
    // changes made since the review started.
    run: (task) => ipcRenderer.invoke("review:run", task),
    stop: () => ipcRenderer.invoke("review:stop"),
    // Calls fn with each progress event of the reviewer, the implementer and the tester.
    onProgress: (fn) => ipcRenderer.on("review:progress", (_event, progress) => fn(progress)),
    // The step's agent log for a task ("status/name"), resolves with { result: text }.
    log: (task) => ipcRenderer.invoke("review:log", task),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("review:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("review:save-items", task, data),
  },
  correctness: {
    // Hunts for bugs in a reviewed task, writes a specification for each and has the implementer fix them.
    // Stopping rolls back the changes made since the step started.
    run: (task) => ipcRenderer.invoke("correctness:run", task),
    stop: () => ipcRenderer.invoke("correctness:stop"),
    // Calls fn with each progress event of the bug hunter, the implementer and the tester.
    onProgress: (fn) => ipcRenderer.on("correctness:progress", (_event, progress) => fn(progress)),
    // The step's agent log for a task ("status/name"), resolves with { result: text }.
    log: (task) => ipcRenderer.invoke("correctness:log", task),
    // The step's saved items for a task: { result: { runs } | null }; saveItems saves them.
    items: (task) => ipcRenderer.invoke("correctness:items", task),
    saveItems: (task, data) => ipcRenderer.invoke("correctness:save-items", task, data),
  },
  setup: {
    // The saved project configuration ({ testSuites }), or null before the wizard was saved.
    config: () => ipcRenderer.invoke("setup:config"),
    // Scans the project for test suites, [{ name, command }], without running them.
    scanTests: () => ipcRenderer.invoke("setup:scan-tests"),
    save: (config) => ipcRenderer.invoke("setup:save", config),
    // The test-builder agent, for a project without tests. suggestSuites() reads the project and
    // resolves with { summary, suites: [{ name, framework, command, covers }] }; createSuites(suites)
    // creates the accepted ones in the project code and resolves with { summary, suites: [{ name, command, passed }] }.
    suggestSuites: () => ipcRenderer.invoke("setup:suggest-suites"),
    createSuites: (suites) => ipcRenderer.invoke("setup:create-suites", suites),
    stopBuilder: () => ipcRenderer.invoke("setup:stop-builder"),
    // Calls fn with each progress event of the test-builder agent.
    onBuilderProgress: (fn) => ipcRenderer.on("setup:builder-progress", (_event, progress) => fn(progress)),
  },
});
