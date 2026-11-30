// Running tests: the content area for a ready task. Shows the finished spec (click to
// expand or collapse) and the "Run test" step. Clicking that step starts a separate test
// agent; its progress is shown in the Agent Chat, and the test suites it finds are listed
// in the step, each with an icon for its state.
(() => {
  const api = window.work.testing;
  const title = document.getElementById("test-task-title");
  const specStep = document.getElementById("spec-step");
  const specBody = document.getElementById("spec-body");
  const testStep = document.getElementById("test-step");
  const testTitle = document.getElementById("test-step-title");
  const suiteList = document.getElementById("suite-list");

  // --- Task specification step ------------------------------------------------
  function setSpecOpen(open) {
    specBody.hidden = !open;
    specStep.setAttribute("aria-expanded", String(open));
  }

  // Clicking the card toggles the spec, unless the click ends a text selection inside it.
  specStep.addEventListener("click", () => {
    if (String(window.getSelection()).trim() && !specBody.hidden) return;
    setSpecOpen(specBody.hidden);
  });
  specStep.addEventListener("keydown", (e) => {
    if (e.target !== specStep || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    setSpecOpen(specBody.hidden);
  });

  // --- Run test step ------------------------------------------------------------
  const titles = { idle: "Run test", running: "Running tests", passed: "Test completed", failed: "Test failed" };

  function setTestState(state) {
    testStep.dataset.state = state;
    testTitle.textContent = titles[state];
    testTitle.classList.toggle("dots", state === "running");
    testStep.title = state === "running" ? "Stop tests" : "Run tests";
  }

  // --- Test suites in the step ---------------------------------------------------
  const suiteIcons = `
    <svg class="i-pending" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4"/></svg>
    <svg class="i-running" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 1.5a4.5 4.5 0 1 1-4.5 4.5"/></svg>
    <svg class="i-passed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3l2.4 2.4 4.6-5"/></svg>
    <svg class="i-failed" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>`;

  function clearSuites() {
    suiteList.innerHTML = "";
    suiteList.hidden = true;
  }

  // A muted line in the list instead of suites, e.g. while they are being found.
  function suiteNote(text) {
    clearSuites();
    const li = document.createElement("li");
    li.className = "suite-note";
    li.textContent = text;
    suiteList.appendChild(li);
    suiteList.hidden = false;
  }

  // Lists the project's suites, all waiting to run. The first time, an agent finds them.
  async function loadSuites(task) {
    suiteNote("Looking for tests…");
    const data = await api.suites();
    // Ignore the answer if another task is open or a run has started meanwhile.
    if (productLoop.active !== task || testStep.dataset.state !== "idle") return;
    if (data.error) return suiteNote("Could not find the tests: " + data.error);
    if (!data.result.length) return suiteNote("No tests found yet. Run the tests to look again.");
    clearSuites();
    for (const s of data.result) setSuite(s.name, "pending");
  }

  // Before a run: every suite is waiting again.
  function resetSuites() {
    suiteList.querySelector(".suite-note")?.remove();
    for (const li of suiteList.querySelectorAll(".suite")) setSuite(li.lastChild.textContent, "pending");
    suiteList.hidden = !suiteList.children.length;
  }

  // The suite's row, added at the end of the list if it is not there yet.
  function suiteRow(name) {
    const key = name.trim().toLowerCase();
    let li = [...suiteList.querySelectorAll(".suite")].find((el) => el.dataset.key === key);
    if (!li) {
      li = document.createElement("li");
      li.className = "suite";
      li.dataset.key = key;
      li.dataset.state = "pending";
      const icon = document.createElement("span");
      icon.className = "suite-icon";
      icon.innerHTML = suiteIcons;
      const label = document.createElement("span");
      label.textContent = name.trim();
      li.append(icon, label);
      suiteList.appendChild(li);
      suiteList.hidden = false;
    }
    return li;
  }

  function setSuite(name, state) {
    const li = suiteRow(name);
    li.dataset.state = state;
    li.title = { pending: "Not run", running: "Running", passed: "Passed", failed: "Failed" }[state];
  }

  // A suite that was running when the agent stopped did not finish.
  function resetRunningSuites() {
    for (const li of suiteList.querySelectorAll('[data-state="running"]')) setSuite(li.lastChild.textContent, "pending");
  }

  // Clicks on the list should not stop or restart the tests.
  suiteList.addEventListener("click", (e) => e.stopPropagation());

  // Shows the test agent's progress in the step and in the Agent Chat.
  api.onProgress((p) => {
    if (testStep.dataset.state !== "running") return;
    if (p.kind === "suites") {
      for (const name of p.names) suiteRow(name);
      return;
    }
    if (p.kind === "suite") return setSuite(p.name, p.state);
    if (p.kind === "text") return productLoop.add("assistant", p.text);
    if (p.kind === "tool") {
      const el = document.createElement("div");
      el.className = "msg tool";
      const name = document.createElement("span");
      name.className = "tool-name";
      name.textContent = p.name;
      const detail = document.createElement("code");
      detail.textContent = p.detail;
      el.append(name, detail);
      return productLoop.append(el);
    }
    if (p.kind === "output" && p.text.trim()) {
      const el = document.createElement("details");
      el.className = "msg output" + (p.isError ? " error" : "");
      const summary = document.createElement("summary");
      summary.textContent = p.isError ? "Error output" : "Output";
      const pre = document.createElement("pre");
      pre.textContent = p.text;
      el.append(summary, pre);
      productLoop.append(el);
    }
  });

  async function runTests() {
    if (productLoop.busy) return;
    productLoop.setBusy(true);
    setTestState("running");
    resetSuites();
    productLoop.clearMessages();
    productLoop.add("note", "Test agent started. It looks for the project's tests and runs them. Click the card again to stop it.");
    try {
      const data = await api.run();
      resetRunningSuites();
      if (data.stopped) {
        productLoop.add("note", "Test agent stopped.");
        return setTestState("idle");
      }
      if (data.error) {
        productLoop.add("error", "Error: " + data.error);
        return setTestState("failed");
      }
      // The final answer has the last word on each suite.
      for (const s of data.result.suites || []) setSuite(s.name, s.passed ? "passed" : "failed");
      productLoop.add("assistant", data.result.summary);
      setTestState(data.result.passed ? "passed" : "failed");
    } catch (e) {
      resetRunningSuites();
      productLoop.add("error", "Error: " + e.message);
      setTestState("failed");
    } finally {
      productLoop.setBusy(false);
    }
  }

  // Clicking the card runs the tests, or stops them while they run.
  function toggleTests() {
    if (testStep.dataset.state === "running") api.stop();
    else runTests();
  }

  testStep.addEventListener("click", toggleTests);
  testStep.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggleTests();
  });

  // --- Opening a ready task -----------------------------------------------------
  // Called when a ready task ("ready/name") is clicked in the task list.
  async function open(value) {
    if (productLoop.busy || (productLoop.content.dataset.view === "tests" && value === productLoop.active)) return;
    const data = await api.openTask(value);
    if (data.error) return productLoop.add("error", "Error: " + data.error);
    productLoop.active = value;
    title.textContent = productLoop.prettyName(value.split("/")[1]);
    specBody.innerHTML = productLoop.renderMarkdown(data.result || "*This task has no specification.*");
    setSpecOpen(false);
    setTestState("idle");
    productLoop.clearMessages();
    productLoop.show("tests");
    productLoop.refreshTasks();
    loadSuites(value);
  }

  // Runs all ready tasks. Not wired up yet.
  document.getElementById("run-ready").addEventListener("click", () => {});

  // Start finding the project's suites as soon as the app starts, so they are ready
  // when a task is opened.
  api.suites();

  // A question in the chat is about this task and its last test run.
  productLoop.askers.tests = (question) => api.ask(question);

  productLoop.testing = { open };
})();
