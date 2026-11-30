// Writing tasks: the specification editor with its Submit row in the content area,
// and the question-and-answer session with Claude in the chat.
(() => {
  const api = window.work.writing;
  const editor = document.getElementById("editor");
  const submit = document.getElementById("submit");
  const taskTitle = document.getElementById("task-title");

  let current = null; // "status/name", "" for a new unsaved task, null when the editor is not shown
  let qa = null; // { questions, answers } while the user answers Claude's questions

  // The editor and Submit are locked while Claude works and while questions are being answered.
  function updateSubmit() {
    const locked = productLoop.busy || qa !== null;
    submit.disabled = locked || current === null;
    editor.contentEditable = locked ? "false" : "true";
  }

  function setBusy(on) {
    productLoop.setBusy(on);
  }

  // Also when the chat is waiting on an answer to a question.
  document.addEventListener("product-loop:busy", updateSubmit);

  // Another module took over the content area.
  document.addEventListener("product-loop:view", (e) => {
    if (e.detail === "editor") return;
    current = null;
    endQA();
    updateSubmit();
  });

  function showInEditor(title, markdown) {
    endQA();
    taskTitle.textContent = title;
    editor.innerHTML = productLoop.renderMarkdown(markdown || "");
    productLoop.clearMessages();
    productLoop.show("editor");
    updateSubmit();
    editor.focus();
  }

  // Opens a task ("status/name") in the editor.
  async function open(value) {
    if (productLoop.busy || value === current) return;
    const data = await api.openTask(value);
    if (data.error) return productLoop.add("error", "Error: " + data.error);
    showInEditor(productLoop.prettyName(value.split("/")[1]), data.result);
    current = productLoop.active = data.task;
    updateSubmit();
    productLoop.refreshTasks();
  }

  document.getElementById("new-task").addEventListener("click", async () => {
    if (productLoop.busy) return;
    const data = await api.newTask();
    if (data.error) return productLoop.add("error", "Error: " + data.error);
    showInEditor("New task", data.result);
    current = "";
    productLoop.active = null;
    updateSubmit();
    productLoop.add("note", "Fill out the template and click Submit when ready.");
    productLoop.refreshTasks();
  });

  // --- Images in the editor -------------------------------------------------
  // Each image is saved to <project>/.product-loop/images and shown inline. The <img> keeps
  // the file's path in data-path, so Submit can later hand Claude the path.
  let savedRange = null;
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (sel.rangeCount && editor.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
  });

  function insertImage(image, range) {
    if (image.error) return productLoop.add("error", "Error: " + image.error);
    const img = document.createElement("img");
    img.src = image.url;
    img.dataset.path = image.path;
    img.alt = "";
    if (!range || !editor.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    range.deleteContents();
    range.insertNode(img);
    range.setStartAfter(img);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
  }

  async function insertFiles(files, range) {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      insertImage(await api.saveImage(await file.arrayBuffer(), file.type), range);
      range = savedRange;
    }
  }

  editor.addEventListener("paste", (e) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    insertFiles(files, window.getSelection().getRangeAt(0));
  });

  // Stop Electron from opening a dropped file in place of the app.
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => e.preventDefault());
  editor.addEventListener("drop", (e) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    insertFiles(files, document.caretRangeFromPoint(e.clientX, e.clientY));
  });

  document.getElementById("insert-image").addEventListener("click", async () => {
    for (const image of await api.pickImages()) insertImage(image, savedRange);
    editor.focus();
  });

  // --- Submit -----------------------------------------------------------------
  // Turns the editor back into Markdown. Images become ![](/path/on/disk) so Claude can open them.
  const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });
  turndown.addRule("image", {
    filter: "img",
    replacement: (_content, node) => (node.dataset.path || node.getAttribute("src")) ? `![](${node.dataset.path || node.getAttribute("src")})` : "",
  });

  // Sends the editor to Claude. If Claude has questions, they are asked one at a time
  // in the chat (task in drafts); a complete spec moves the task to Ready.
  submit.addEventListener("click", async () => {
    const markdown = turndown.turndown(editor.innerHTML).trim();
    if (!markdown || productLoop.busy || qa || current === null) return;
    productLoop.add("note", "Specification submitted.");
    setBusy(true);
    const thinking = productLoop.startThinking();
    try {
      const data = await api.submitSpec(markdown);
      thinking.stop();
      if (data.error) return productLoop.add("error", "Error: " + data.error);
      const review = data.result;
      current = productLoop.active = data.task;
      taskTitle.textContent = productLoop.prettyName(current.split("/")[1]);
      if (review.needs_more_info) {
        productLoop.add("note", "Draft saved to " + data.file);
        if (review.message) productLoop.add("assistant", review.message);
        startQA(review.questions);
      } else {
        productLoop.add("assistant", review.message || "The specification is complete.");
        productLoop.add("note", "Ready: saved to " + data.file);
      }
    } catch (e) {
      thinking.stop();
      productLoop.add("error", "Error: " + e.message);
    } finally {
      setBusy(false);
      productLoop.refreshTasks();
    }
  });

  // --- Questions and answers ---------------------------------------------------
  // Claude's questions are asked one at a time in the chat, and the chat input takes
  // the answers. When the last one is answered (or skipped), Claude merges the
  // answers into the spec.
  function startQA(questions) {
    qa = { questions, answers: [] };
    productLoop.setInputMode({ placeholder: "Your answer", send: answer, skip: () => answer("") });
    updateSubmit();
    askNext();
  }

  function endQA() {
    if (!qa) return;
    qa = null;
    productLoop.setInputMode(null);
    updateSubmit();
  }

  function askNext() {
    const n = qa.answers.length;
    const q = qa.questions[n];
    const el = productLoop.add("assistant", q.question);
    const meta = document.createElement("span");
    meta.className = "qa-meta";
    meta.textContent = `Question ${n + 1} of ${qa.questions.length}` + (q.section ? ` · ${q.section}` : "");
    el.prepend(meta);
  }

  function answer(text) {
    if (!qa || productLoop.busy) return;
    const el = productLoop.add("user", text || "Skipped");
    el.classList.toggle("skipped", !text);
    qa.answers.push(text);
    if (qa.answers.length < qa.questions.length) {
      askNext();
    } else {
      const items = qa.questions.map((q, i) => ({ section: q.section, question: q.question, answer: qa.answers[i] }));
      endQA();
      merge(items);
    }
  }

  // Sends all answers to Claude, which merges them into the spec. The updated spec
  // replaces the editor content and the task moves to Ready.
  async function merge(items) {
    productLoop.add("note", "All questions answered. Claude is updating the specification.");
    setBusy(true);
    const thinking = productLoop.startThinking();
    try {
      const data = await api.mergeAnswers(items);
      thinking.stop();
      if (data.error) return mergeFailed(items, data.error);
      current = productLoop.active = data.task;
      taskTitle.textContent = productLoop.prettyName(current.split("/")[1]);
      editor.innerHTML = productLoop.renderMarkdown(data.result.specification);
      editor.scrollTop = 0;
      productLoop.add("assistant", data.result.message || "The specification is updated.");
      productLoop.add("note", "Ready: saved to " + data.file);
    } catch (e) {
      thinking.stop();
      mergeFailed(items, e.message);
    } finally {
      setBusy(false);
      productLoop.refreshTasks();
    }
  }

  // Keeps the answers so the merge can be tried again without answering everything anew.
  function mergeFailed(items, message) {
    productLoop.add("error", "Error: " + message);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "secondary msg";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      if (productLoop.busy) return;
      retry.remove();
      merge(items);
    });
    productLoop.append(retry);
  }

  // A question in the chat goes to the task's Claude conversation, with the editor's spec.
  productLoop.askers.editor = (question) => api.ask(question, turndown.turndown(editor.innerHTML).trim());

  productLoop.writing = { open };
})();
