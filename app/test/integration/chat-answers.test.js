// Integration tests for answering the agent's questions about a submitted spec in the Agent Chat (modules/writing):
// changing an earlier answer, images in answers, and editing the spec while the questions are open.
// The real window (ui/components/App.js) is rendered into a domino DOM and talks through the real preload.js to the
// real IPC handlers of modules/writing/main.js, in a temporary project with a fake `claude` CLI. `electron` is
// replaced by a stand-in that connects the two. So the tests check what the user sees and what the agent is told,
// not how the window and the main process pass it on.
const { test, before, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const domino = require("@mixmark-io/domino");
const { marked } = require("marked");
const TurndownService = require("turndown");
const { installFakeClaude, flag } = require("./fake-claude");

const fake = installFakeClaude();

const task = "drafts/greet-by-name";
const spec = "## 1. High-Level Description\n\nThe greeting says the user's name.";
const mergedSpec = "## 1. High-Level Description\n\nThe greeting is merged with the answers.";
const nameQuestion = "What if the name is empty?";
const toneQuestion = "Which tone does the greeting have?";
const languageQuestion = "Which languages are supported?";
const threeQuestions = [nameQuestion, toneQuestion, languageQuestion];

// --- The main process ---------------------------------------------------------------
const handlers = {};
let held = null; // while set, calls to the main process's handlers wait for this promise
let release = () => {}; // lets the held calls go on
let picked = []; // the files the user picks in the next file dialog
let dialogs = 0; // how many file dialogs were opened

// Like the real dialog, it only lets the user pick files that match its filters.
async function showOpenDialog(...args) {
  dialogs++;
  const { filters = [] } = args[args.length - 1] || {};
  const extensions = filters.flatMap((f) => f.extensions).map((e) => e.toLowerCase());
  const allowed = (file) => !extensions.length || extensions.includes("*") || extensions.includes(path.extname(file).slice(1).toLowerCase());
  const filePaths = picked.filter(allowed);
  return { canceled: !filePaths.length, filePaths };
}

// Calls a handler the way the window does: what goes in and comes out is copied.
async function invoke(channel, ...args) {
  if (channel === "project") return { name: "demo" };
  if (channel === "list-tasks") return project.listTasks();
  if (channel === "setup:config") return { result: { testSuites: [{ name: "Unit", command: "npm test" }] } };
  if (!handlers[channel]) return {};
  const copies = structuredClone(args);
  if (held) await held;
  return structuredClone(await handlers[channel]({ sender: { isDestroyed: () => false, send() {} } }, ...copies));
}

let work; // what preload.js gives the window
const electronPath = require.resolve("electron");
require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: {
    ipcMain: { handle: (channel, fn) => (handlers[channel] = fn), on() {}, removeHandler: (channel) => delete handlers[channel] },
    dialog: { showOpenDialog },
    BrowserWindow: { fromWebContents: () => null },
    contextBridge: { exposeInMainWorld: (_name, api) => (work = api) },
    ipcRenderer: { invoke, on() {} },
    webUtils: { getPathForFile: () => "" },
  },
};
const project = require("../../shared/project");
require("../../modules/writing/main").register();
require("../../preload");

// --- The window ---------------------------------------------------------------------
let window;
let document;
let shell;
let writingModule;
let dir;

before(async () => {
  window = domino.createWindow('<!doctype html><html><body><div id="app"></div></body></html>');
  document = window.document;
  window.getSelection = () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {}, toString: () => "" });
  window.work = work;
  globalThis.window = window;
  globalThis.document = document;
  globalThis.marked = marked;
  globalThis.DOMPurify = { sanitize: (s) => s };
  globalThis.TurndownService = TurndownService;
  // Preact runs effects on the next frame (or only after 100 ms without one).
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  addMissingDom();

  const preact = await import("preact");
  const shellModule = await import("../../ui/shell.js");
  shell = shellModule.shell;
  const { App } = await import("../../ui/components/App.js");
  writingModule = await import("../../modules/writing/renderer.js");
  preact.render(shellModule.html`<${App} />`, document.getElementById("app"));
  await settle();
});

// What inserting an image in the editor needs and domino leaves out: dataset, and a range (which here only
// knows the element it is in, and inserts at its end).
function addMissingDom() {
  const { prototype } = require("@mixmark-io/domino/lib/htmlelts").elements.HTMLElement;
  if (!("dataset" in prototype)) {
    const attribute = (key) => "data-" + String(key).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    Object.defineProperty(prototype, "dataset", {
      configurable: true,
      get() {
        return new Proxy({}, {
          get: (_target, key) => this.getAttribute(attribute(key)) ?? undefined,
          set: (_target, key, value) => {
            this.setAttribute(attribute(key), String(value));
            return true;
          },
        });
      },
    });
  }
  document.createRange = () => ({
    startContainer: null,
    selectNodeContents(el) {
      this.startContainer = el;
    },
    collapse() {},
    deleteContents() {},
    setStartAfter() {},
    insertNode(node) {
      this.startContainer.appendChild(node);
    },
    cloneRange() {
      return { ...this };
    },
  });
}

beforeEach(async () => {
  held = null;
  picked = [];
  dialogs = 0;
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-chat-answers-")));
  project.setProject(dir);
  const taskDir = path.join(dir, ".product-loop", "tasks", task);
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, "1-specification.md"), spec + "\n");
  // Back to the empty window, as when the app has just opened.
  writingModule.endQA();
  writingModule.store.set({ current: null });
  shell.set({ view: "empty", active: null, messages: [], busy: false, inputMode: null });
  await settle();
});

afterEach(async () => {
  release(); // also when a test failed while it held a call
  await idle();
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

// Lets Preact render and effects run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function until(condition, what) {
  for (const end = Date.now() + 10000; Date.now() < end; await settle()) if (condition()) return;
  assert.fail(`timed out waiting until ${what}`);
}

// Waits until the agents are done, also when one agent follows another.
async function idle() {
  await settle();
  await until(() => !shell.get().busy, "the agents are done");
  await settle();
}

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const chatInput = () => $("#chat-input");
const chatText = () => $("#messages").textContent;
const buttonNamed = (name) => $$(".chat button").find((b) => b.textContent.trim() === name);
const submitButton = () => $("#submit");

function click(el, what = "the element to click") {
  assert.ok(el, `${what} is in the window`);
  assert.ok(!el.disabled, `${what} is enabled`);
  el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
}

function typeInEditor(html) {
  const el = $("#editor");
  el.innerHTML = html;
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
}

async function typeInChat(text) {
  chatInput().value = text;
  chatInput().dispatchEvent(new window.Event("input", { bubbles: true }));
  await settle();
}

async function send() {
  $(".chat-foot").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}

async function answer(text) {
  await typeInChat(text);
  await send();
}

async function skip() {
  click(buttonNamed("Skip"), "Skip");
  await settle();
}

// --- Answers in the chat --------------------------------------------------------------
const answers = () => $$("#messages .msg.user");
const pencilOf = (message) => {
  const buttons = [...message.querySelectorAll("button")];
  const named = (b) => /edit|change/i.test(`${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""}`);
  return buttons.find(named) || buttons[buttons.length - 1];
};
const pencils = () => answers().map(pencilOf).filter(Boolean);

// Clicks the pencil on the answer with this text.
async function edit(text) {
  const message = answers().find((m) => m.textContent.includes(text));
  assert.ok(message, `the answer "${text}" is in the chat`);
  click(pencilOf(message), `the pencil on "${text}"`);
  await settle();
}

// --- Images in the chat ---------------------------------------------------------------
const thumbnails = () => $$(".chat img").filter((img) => !$("#messages").contains(img));

const photo = (name, type) => ({ name, type, content: `the bytes of ${name}` });

// Image formats that Electron does not know: it gives their files an empty type.
const untypedFormats = ["exr", "hdr", "icns", "ppm", "pbm", "pgm", "pnm", "pcx", "dds", "xcf", "qoi", "emf", "wmf"];
const untypedPhotos = [...untypedFormats.map((format) => photo(`photo.${format}`, "")), photo("SCAN.EXR", "")];

const thumbnailNames = () => thumbnails().map((img) => img.getAttribute("alt"));

// Makes every image added from now on wait to be saved, until release() is called.
function holdSaving() {
  held = new Promise((resolve) => (release = resolve));
}

async function finishSaving() {
  release();
  held = null;
  await until(() => !buttonNamed("Send").disabled, "the images are saved");
  await settle();
}

// Adds images with Add image, from the file dialog of the main process or from a file input in the window.
async function addImages(...photos) {
  const folder = path.join(dir, "photos");
  fs.mkdirSync(folder, { recursive: true });
  picked = photos.map(({ name, content }) => {
    fs.writeFileSync(path.join(folder, name), content);
    return path.join(folder, name);
  });
  const dialogsBefore = dialogs;
  click(buttonNamed("Add image"), "Add image");
  await settle();
  const input = $('.chat input[type="file"]');
  if (dialogs === dialogsBefore && input) {
    Object.defineProperty(input, "files", { value: photos.map(asFile), configurable: true });
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  }
  await settle();
}

const asFile = ({ name, type, content }) => new File([content], name, { type });

// Drops files on the text input.
async function drop(...photos) {
  const files = photos.map(asFile);
  const items = files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file }));
  for (const type of ["dragenter", "dragover", "drop"]) {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    event.dataTransfer = { files, items, types: ["Files"], dropEffect: "none" };
    chatInput().dispatchEvent(event);
  }
  await settle();
}

// Clicks the X of a thumbnail: the button next to (or around) its image.
async function removeThumbnail(img) {
  let el = img;
  while (el && el.tagName !== "BUTTON" && !el.querySelector("button")) el = el.parentNode;
  const remove = el?.tagName === "BUTTON" ? el : el?.querySelector("button");
  assert.ok(remove && !["Send", "Skip", "Add image"].includes(remove.textContent.trim()), "the thumbnail has a button to remove it");
  click(remove, "the thumbnail's remove button");
  await settle();
}

// --- The agents -------------------------------------------------------------------------
// What every next agent run answers. It fits each step (review, merge and verification), so it does not matter
// which steps the app takes. by: who has the questions, the "writer" (its review) or the "verifier" (its check).
function agentsAnswer(questions = [], by = "writer") {
  fake.queue([]); // forgets the earlier calls
  fake.respondJson({
    structured_output: {
      needs_more_info: by === "writer" && questions.length > 0,
      has_issues: by === "verifier" && questions.length > 0,
      questions: questions.map((question) => ({ section: "5. Edge Cases", question })),
      message: "The agent is done.",
      short_name: "greet-by-name",
      specification: mergedSpec,
    },
    session_id: "{{session}}", // the writer and the verifier each have their own conversation
  });
}

// The prompts the agents got since agentsAnswer was last called.
const prompts = () => fake.calls().map((call) => flag(call.args, "-p"));

// The first prompt that has this question in it.
function promptWith(question) {
  const prompt = prompts().find((p) => p.includes(question));
  assert.ok(prompt, `an agent is told about "${question}"`);
  return prompt;
}

// What a prompt says after a question, up to the next question.
function answerIn(prompt, question) {
  const rest = prompt.slice(prompt.indexOf(question) + question.length);
  const next = threeQuestions.map((q) => rest.indexOf(q)).filter((i) => i >= 0);
  return next.length ? rest.slice(0, Math.min(...next)) : rest;
}

// The contents of the image files a text refers to.
function imagesIn(text) {
  const formats = ["png", "bmp", "svg", "jpe?g", "gif", "webp", ...untypedFormats].join("|");
  const files = text.match(new RegExp(`[^\\s()<>"'\`]+\\.(${formats})`, "gi")) || [];
  return [...new Set(files)].map((f) => path.resolve(dir, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8"));
}

// The id of the writer's conversation, as saved with the open task.
const savedSession = () =>
  fs.readFileSync(path.join(dir, ".product-loop", "tasks", writingModule.store.get().current, ".session"), "utf8").trim();

// Opens the draft and submits it; the agent comes back with questions.
async function getQuestions(questions, by) {
  await writingModule.open(task);
  await settle();
  agentsAnswer(questions, by);
  click(submitButton(), "Submit");
  await idle();
  assert.ok(chatText().includes(questions[0]), "the first question is asked");
  agentsAnswer();
}

// --- Changing an earlier answer -----------------------------------------------------------

test("the pencil on an earlier answer brings it back to the input, and re-sending it goes straight back to the current question", async () => {
  await getQuestions(threeQuestions);
  await answer("Say hello.");
  await answer("Formal.");

  await edit("Say hello.");
  assert.equal(chatInput().value, "Say hello.", "the answer is in the input");
  await answer("Say good morning.");

  assert.deepEqual(prompts(), [], "nothing is submitted yet");
  assert.ok(chatText().includes("Say good morning."), "the chat shows the changed answer");
  assert.ok(!chatText().includes("Say hello."), "the old answer is gone");
  assert.ok(chatText().includes("Formal."), "the answer in between stays");

  await answer("Danish.");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.ok(answerIn(prompt, nameQuestion).includes("Say good morning."), "the first question has the changed answer");
  assert.ok(answerIn(prompt, toneQuestion).includes("Formal."), "the second keeps its answer");
  assert.ok(answerIn(prompt, languageQuestion).includes("Danish."), "the next message answers the question the user was on");
  assert.ok(!prompt.includes("Say hello."), "the old answer is not sent");
});

test("Skip while editing an earlier answer changes that answer to skipped and goes back to the current question", async () => {
  await getQuestions(threeQuestions);
  await answer("Say hello.");
  await answer("Formal.");
  await typeInChat("Danish and");

  await edit("Say hello.");
  await skip();

  assert.deepEqual(prompts(), [], "nothing is submitted yet");
  assert.ok(!chatText().includes("Say hello."), "the old answer is gone");
  assert.ok(chatText().includes("Skipped"), "the answer is shown as skipped");
  assert.equal(chatInput().value, "Danish and", "what the user was writing is back");

  await answer("Danish.");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.ok(!prompt.includes("Say hello."), "the skipped answer is not sent");
  assert.ok(answerIn(prompt, toneQuestion).includes("Formal."), "the answer in between is kept");
  assert.ok(answerIn(prompt, languageQuestion).includes("Danish."), "the current question is not skipped");
});

test("a skipped question can be answered after all with its pencil", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await skip();

  await edit("Skipped");
  assert.equal(chatInput().value, "", "there is no answer to change");
  await answer("Say hello.");
  assert.ok(!chatText().includes("Skipped"), "the question is no longer skipped");

  await answer("Formal.");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.ok(answerIn(prompt, nameQuestion).includes("Say hello."));
  assert.ok(answerIn(prompt, toneQuestion).includes("Formal."));
});

test("text and images already in the input are set aside while an earlier answer is edited, and come back afterwards", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  await typeInChat("Formal, like this");
  await addImages(photo("tone.png", "image/png"));
  assert.equal(thumbnails().length, 1);

  await edit("Say hello.");
  assert.equal(chatInput().value, "Say hello.");
  assert.equal(thumbnails().length, 0, "the image of the other answer is set aside");
  await answer("Say good morning.");

  assert.equal(chatInput().value, "Formal, like this", "the text is back");
  assert.equal(thumbnails().length, 1, "the image is back");
  await send();
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.deepEqual(imagesIn(answerIn(prompt, nameQuestion)), [], "the edited answer has no image");
  assert.ok(answerIn(prompt, toneQuestion).includes("Formal, like this"));
  assert.deepEqual(imagesIn(answerIn(prompt, toneQuestion)), ["the bytes of tone.png"]);
});

test("an image that is still being saved when the pencil is clicked is set aside with its own answer, and comes back afterwards", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  await typeInChat("Formal");
  holdSaving();
  await addImages(photo("tone.png", "image/png"));

  await edit("Say hello.");
  await finishSaving();
  assert.equal(chatInput().value, "Say hello.");
  assert.deepEqual(thumbnailNames(), [], "the image is not added to the answer that is being edited");
  await answer("Say good morning.");

  assert.equal(chatInput().value, "Formal", "the text is back");
  assert.deepEqual(thumbnailNames(), ["tone.png"], "the image is back");
  await send();
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.deepEqual(imagesIn(answerIn(prompt, nameQuestion)), [], "the edited answer has no image");
  assert.deepEqual(imagesIn(answerIn(prompt, toneQuestion)), ["the bytes of tone.png"]);
});

test("images still being saved while the user goes from one pencil to another only come back with the answer they were added to", async () => {
  await getQuestions(threeQuestions);
  await answer("Say hello.");
  await answer("Formal.");
  await typeInChat("Danish");
  holdSaving();
  await addImages(photo("language.png", "image/png"));
  await edit("Say hello.");
  await addImages(photo("name.png", "image/png"));

  await edit("Formal.");
  await finishSaving();
  assert.equal(chatInput().value, "Formal.");
  assert.deepEqual(thumbnailNames(), [], "no image is added to the answer that is being edited");
  await skip();

  assert.equal(chatInput().value, "Danish", "the text is back");
  assert.deepEqual(thumbnailNames(), ["language.png"], "only the image of the current question is back");
});

test("the images of an edited answer come back as thumbnails, and can be removed", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await typeInChat("Say hello, like this");
  await addImages(photo("one.png", "image/png"), photo("two.png", "image/png"));
  await send();
  assert.equal(thumbnails().length, 0, "the next question starts without images");

  await edit("Say hello, like this");
  assert.equal(chatInput().value, "Say hello, like this", "only the user's own text is in the input");
  assert.equal(thumbnails().length, 2, "both images are back");
  await removeThumbnail(thumbnails()[0]);
  assert.equal(thumbnails().length, 1);
  await send();

  await answer("Formal.");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.deepEqual(imagesIn(answerIn(prompt, nameQuestion)), ["the bytes of two.png"], "only the image that was kept is sent");
});

test("once the answers are submitted they can no longer be edited, also when the agent has new questions", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  assert.equal(pencils().length, 1, "the answer can be edited while questions are open");

  // The writer merges the answers, and then the verifier has a question.
  agentsAnswer([languageQuestion], "verifier");
  held = new Promise((resolve) => (release = resolve));
  await answer("Formal.");
  assert.equal(shell.get().busy, true, "the agent is merging the answers");
  assert.equal(pencils().length, 0, "no answer can be edited while the agent merges them");

  release();
  await idle();
  assert.ok(chatText().includes(languageQuestion), "the verifier's question is asked");
  assert.equal(pencils().length, 0, "the submitted answers still cannot be edited");
});

// --- Images in an answer --------------------------------------------------------------------

test("Add image shows the images as thumbnails, in any image format, and those not removed are sent with the answer", async () => {
  await getQuestions([nameQuestion]);
  await typeInChat("Like this.");
  await addImages(photo("one.png", "image/png"), photo("two.bmp", "image/bmp"));
  assert.equal(thumbnails().length, 2, "both images are shown");
  assert.equal(chatInput().value, "Like this.", "the text stays");

  await removeThumbnail(thumbnails()[0]);
  assert.equal(thumbnails().length, 1, "the removed image is gone");
  await send();
  await idle();

  const given = answerIn(promptWith(nameQuestion), nameQuestion);
  assert.ok(given.includes("Like this."), "the text is sent");
  assert.deepEqual(imagesIn(given), ["the bytes of two.bmp"], "the agent can open the image that was kept");
  assert.equal(thumbnails().length, 0, "the input is empty again");
});

test("images of any format dropped on the text input are added, and other files are not", async () => {
  await getQuestions([nameQuestion]);
  await typeInChat("Like this.");
  await drop(photo("one.png", "image/png"), photo("notes.txt", "text/plain"), photo("two.svg", "image/svg+xml"));
  assert.equal(thumbnails().length, 2, "only the two images are added");
  await send();
  await idle();

  const given = answerIn(promptWith(nameQuestion), nameQuestion);
  assert.deepEqual(imagesIn(given).sort(), ["the bytes of one.png", "the bytes of two.svg"]);
});

for (const [way, add] of [["added with Add image", addImages], ["dropped on the text input", drop]]) {
  test(`images in formats the window does not know are accepted when ${way}, and other files are not`, async () => {
    await getQuestions([nameQuestion]);
    await typeInChat("Like this.");
    await add(...untypedPhotos, photo("notes.txt", "text/plain"), photo("LICENSE", ""));
    await until(() => !buttonNamed("Send").disabled, "the images are saved");
    await settle();
    assert.deepEqual(thumbnailNames(), untypedPhotos.map(({ name }) => name), "every image is shown, and only the images");
    await send();
    await idle();

    const given = answerIn(promptWith(nameQuestion), nameQuestion);
    assert.deepEqual(imagesIn(given), untypedPhotos.map(({ content }) => content), "every image is sent with the answer");
  });
}

// --- Editing the spec while questions are open ------------------------------------------------

const editedHtml = "<h2>1. High-Level Description</h2><p>The greeting says the user's nickname.</p>";

test("Submit sends the spec as soon as the button can be clicked after opening a task", async () => {
  agentsAnswer();
  await writingModule.open(task);
  // Not settle(): that would also wait for what the window only does after it has shown the button.
  for (const end = Date.now() + 10000; Date.now() < end && (!submitButton() || submitButton().disabled); ) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  click(submitButton(), "Submit");
  await idle();
  assert.ok(chatText().includes("Specification submitted."), "the spec is submitted");
  assert.ok(prompts()[0].includes("The greeting says the user's name."), "the agent gets the spec");
});

for (const by of ["writer", "verifier"]) {
  test(`the editor stays open during the ${by}'s questions, and Submit is available once the user changes the spec`, async () => {
    await getQuestions([nameQuestion, toneQuestion], by);

    assert.equal($("#editor").getAttribute("contenteditable"), "true", "the user can edit the spec");
    assert.equal(submitButton().disabled, true, "there is nothing to submit yet");
    await answer("Say hello.");
    assert.equal(submitButton().disabled, true, "an answer is not a change to the spec");

    typeInEditor(editedHtml);
    await settle();
    assert.equal(submitButton().disabled, false, "the changed spec can be submitted");
  });

  test(`answering the last of the ${by}'s questions submits the changed spec with all the answers`, async () => {
    await getQuestions([nameQuestion, toneQuestion], by);
    await answer("Say hello.");
    typeInEditor(editedHtml);
    await settle();
    await answer("Formal.");
    await idle();

    const prompt = promptWith(nameQuestion);
    assert.ok(prompt.includes("The greeting says the user's nickname."), "the agent gets the changed spec");
    assert.ok(!prompt.includes("The greeting says the user's name."), "and not the spec from before");
    assert.ok(answerIn(prompt, nameQuestion).includes("Say hello."));
    assert.ok(answerIn(prompt, toneQuestion).includes("Formal."));
  });

  test(`Submit during the ${by}'s questions sends the changed spec with the answers so far, drops the rest, and can lead to new questions`, async () => {
    await getQuestions([nameQuestion, toneQuestion], by);
    await answer("Say hello.");
    typeInEditor(editedHtml);
    await settle();

    agentsAnswer([languageQuestion]);
    click(submitButton(), "Submit");
    await idle();

    const prompt = promptWith(nameQuestion);
    assert.ok(prompt.includes("The greeting says the user's nickname."), "the agent gets the changed spec");
    assert.ok(answerIn(prompt, nameQuestion).includes("Say hello."), "with the answer so far");
    assert.ok(!prompts().some((p) => p.includes(toneQuestion)), "the question without an answer is dropped");

    assert.ok(chatText().includes(languageQuestion), "the new round of questions is asked");
    assert.equal(pencils().length, 0, "the submitted answer can no longer be edited");
    assert.equal(submitButton().disabled, true, "Submit waits for a new change");

    agentsAnswer();
    await answer("Danish.");
    await idle();
    const next = promptWith(languageQuestion);
    assert.ok(answerIn(next, languageQuestion).includes("Danish."), "the answer belongs to the new question");
    assert.ok(!next.includes(toneQuestion), "the dropped question does not come back");
  });
}

for (const [when, given] of [["before any answer", []], ["after one answer", ["Say hello."]]]) {
  test(`Submit during the verifier's questions, ${when}, has the writer review the changed spec in its own conversation`, async () => {
    await getQuestions([nameQuestion, toneQuestion], "verifier");
    const writerSession = savedSession();
    assert.ok(writerSession, "the writer's conversation is saved with the task");
    for (const text of given) await answer(text);
    typeInEditor(editedHtml);
    await settle();

    click(submitButton(), "Submit");
    await idle();

    const resumed = fake.calls().map((call) => flag(call.args, "--resume"));
    assert.ok(resumed.includes(writerSession), "the review continues the writer's conversation");
    assert.equal(savedSession(), writerSession, "the task keeps the writer's conversation");
  });
}

test("when submitting the last answer fails, Try again sends the changed spec and all the answers again", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  typeInEditor(editedHtml);
  await settle();
  fake.respond({ stderr: "The agent is not available.", code: 1 });
  await answer("Formal.");
  await idle();
  assert.ok(chatText().includes("The agent is not available."), "the error is shown");

  agentsAnswer();
  click(buttonNamed("Try again"), "Try again");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.ok(prompt.includes("The greeting says the user's nickname."), "the changed spec is sent again");
  assert.ok(answerIn(prompt, nameQuestion).includes("Say hello."));
  assert.ok(answerIn(prompt, toneQuestion).includes("Formal."));
});

test("Try again of an earlier step ends the questions asked since, so their answers can no longer be edited", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  fake.respond({ stderr: "The agent is not available.", code: 1 });
  await answer("Formal.");
  await idle();

  // Instead of trying again, the user submits a changed spec, and the writer has new questions.
  typeInEditor(editedHtml);
  await settle();
  agentsAnswer([languageQuestion, toneQuestion]);
  click(submitButton(), "Submit");
  await idle();
  await answer("Old round.");
  assert.equal(pencils().length, 1, "the answer can be edited while its questions are open");

  // The old Try again merges the first answers, and then the verifier has questions.
  agentsAnswer([nameQuestion, languageQuestion], "verifier");
  click(buttonNamed("Try again"), "Try again");
  await idle();
  assert.equal(pencils().length, 0, "the answer to the replaced questions can no longer be edited");

  agentsAnswer();
  await answer("Newest answer.");
  assert.ok(answers().at(-1).textContent.includes("Newest answer."), "the verifier's question can be answered");
  await answer("Danish.");
  await idle();
  const prompt = promptWith(nameQuestion);
  assert.ok(answerIn(prompt, nameQuestion).includes("Newest answer."), "the answer belongs to the verifier's question");
  assert.ok(!prompt.includes("Old round."), "the replaced answer is not sent");
});

test("Try again of an earlier step ends the questions asked since, also when it leads to no new questions", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  await answer("Say hello.");
  fake.respond({ stderr: "The agent is not available.", code: 1 });
  await answer("Formal.");
  await idle();

  typeInEditor(editedHtml);
  await settle();
  agentsAnswer([languageQuestion, toneQuestion]);
  click(submitButton(), "Submit");
  await idle();
  await answer("Old round.");
  assert.ok(buttonNamed("Skip"), "a question is open");

  agentsAnswer();
  click(buttonNamed("Try again"), "Try again");
  await idle();
  assert.ok(answerIn(promptWith(nameQuestion), nameQuestion).includes("Say hello."), "the first answers are merged");
  assert.ok($$("button").some((b) => b.textContent.trim() === "Save and close"), "the specification is accepted");
  assert.ok(!buttonNamed("Skip"), "no question is open any more");
  assert.equal(pencils().length, 0, "the answer to the ended questions can no longer be edited");
});

test("inserting an image in the editor during the questions is a change to the spec, so it can be submitted", async () => {
  await getQuestions([nameQuestion, toneQuestion]);
  assert.equal(submitButton().disabled, true, "there is nothing to submit yet");

  fs.writeFileSync(path.join(dir, "design.png"), "the bytes of design.png");
  picked = [path.join(dir, "design.png")];
  click($$(".content button").find((b) => b.textContent.trim() === "Insert image"), "Insert image");
  await settle();

  assert.ok($("#editor img"), "the image is in the editor");
  assert.equal(submitButton().disabled, false, "the changed spec can be submitted");
});
