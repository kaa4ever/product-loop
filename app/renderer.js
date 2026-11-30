// Shared window shell: the task list, chat messages, and which view fills the content area.
// Each module adds itself to `productLoop` in its own renderer.js (productLoop.writing, productLoop.testing).
const productLoop = {
  busy: false, // Claude or an agent is working; blocks switching tasks and the chat input. Set with setBusy.
  active: null, // task highlighted in the list ("status/name")
  messages: document.getElementById("messages"),
  content: document.getElementById("content"),
  // Answers a question typed in the chat, per view ("empty", "editor", "tests"):
  // async (question) => { result } or { error }. Each module adds its own.
  askers: {
    empty: (question) => window.work.ask(question),
  },
  inputMode: null, // { placeholder, send(text), skip() } while a module uses the chat input for something else

  // Modules listen for the "product-loop:busy" event to lock their own controls.
  setBusy(on) {
    productLoop.busy = on;
    updateChatInput();
    document.dispatchEvent(new CustomEvent("product-loop:busy", { detail: on }));
  },

  // Lets a module take over the chat input (e.g. for answers), or gives it back with null.
  setInputMode(mode) {
    productLoop.inputMode = mode;
    chatInput.value = "";
    updateChatInput();
    if (mode) chatInput.focus();
  },

  // "Thinking." -> "Thinking.." -> "Thinking..." -> "Thinking.." and round again.
  startThinking() {
    const frames = ["Thinking.", "Thinking..", "Thinking...", "Thinking.."];
    let i = 0;
    const el = productLoop.add("thinking", frames[0]);
    const timer = setInterval(() => (el.textContent = frames[(i = (i + 1) % frames.length)]), 400);
    return { stop: () => { clearInterval(timer); el.remove(); } };
  },

  renderMarkdown(text) {
    return DOMPurify.sanitize(marked.parse(text));
  },

  // Adds a chat message. kind: assistant (Markdown), user, note, error, thinking.
  add(kind, text) {
    const el = document.createElement("div");
    el.className = "msg " + kind;
    if (kind === "assistant") {
      el.classList.add("md");
      el.innerHTML = productLoop.renderMarkdown(text);
    } else {
      el.textContent = text;
    }
    productLoop.messages.appendChild(el);
    productLoop.messages.scrollTop = productLoop.messages.scrollHeight;
    return el;
  },

  // Adds a ready-made element to the chat.
  append(el) {
    productLoop.messages.appendChild(el);
    productLoop.messages.scrollTop = productLoop.messages.scrollHeight;
    return el;
  },

  clearMessages() {
    productLoop.messages.innerHTML = "";
  },

  // "3-dark-mode-toggle" -> "Dark mode toggle"
  prettyName(name) {
    const words = name.replace(/^\d+-/, "").replace(/-/g, " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
  },

  // Shows one view in the content area: "empty", "editor" or "tests".
  // Modules listen for the "product-loop:view" event to know when they lose the content area.
  show(view) {
    for (const el of productLoop.content.querySelectorAll(":scope > .view")) el.hidden = el.dataset.view !== view;
    productLoop.content.dataset.view = view;
    document.dispatchEvent(new CustomEvent("product-loop:view", { detail: view }));
  },

  async refreshTasks() {
    const list = await window.work.listTasks();
    renderList(document.getElementById("drafts"), "drafts", list.drafts);
    renderList(document.getElementById("ready"), "ready", list.ready);
  },
};

// --- Chat input ------------------------------------------------------------------
// Sends a question to Claude about what is open, unless a module took over the input.
// Disabled while Claude or an agent is working.
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatSkip = document.getElementById("chat-skip");

function updateChatInput() {
  const mode = productLoop.inputMode;
  chatInput.disabled = chatSend.disabled = productLoop.busy;
  chatSkip.hidden = !mode?.skip;
  chatSkip.disabled = productLoop.busy;
  chatInput.placeholder = productLoop.busy ? "Wait for the agent to finish" : mode?.placeholder || "Ask a question";
}

async function sendChat() {
  const text = chatInput.value.trim();
  if (!text || productLoop.busy) return;
  chatInput.value = "";
  if (productLoop.inputMode) return productLoop.inputMode.send(text);
  const ask = productLoop.askers[productLoop.content.dataset.view];
  if (!ask) return;
  productLoop.add("user", text);
  productLoop.setBusy(true);
  const thinking = productLoop.startThinking();
  try {
    const data = await ask(text);
    thinking.stop();
    if (data.error) productLoop.add("error", "Error: " + data.error);
    else productLoop.add("assistant", data.result || "(No answer.)");
  } catch (e) {
    thinking.stop();
    productLoop.add("error", "Error: " + e.message);
  } finally {
    productLoop.setBusy(false);
    chatInput.focus();
  }
}

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  sendChat();
});
chatSkip.addEventListener("click", () => {
  if (!productLoop.busy) productLoop.inputMode?.skip();
});
// Enter sends, Shift+Enter adds a new line.
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    chatForm.requestSubmit();
  }
});

// Clicking a draft opens it in the editor; clicking a ready task runs it.
function renderList(el, status, names) {
  el.innerHTML = "";
  if (!names.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "None";
    el.appendChild(li);
    return;
  }
  for (const name of names) {
    const li = document.createElement("li");
    const value = `${status}/${name}`;
    li.textContent = productLoop.prettyName(name);
    li.title = name;
    li.dataset.task = value;
    li.classList.toggle("active", value === productLoop.active);
    li.addEventListener("click", () => (status === "ready" ? productLoop.testing.open(value) : productLoop.writing.open(value)));
    el.appendChild(li);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  updateChatInput();
  productLoop.show("empty");
  window.work.project().then((p) => (document.getElementById("title").textContent = p.name));
  productLoop.refreshTasks();
});
