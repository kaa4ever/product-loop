// Integration tests for the thumbnails of the images in an answer to the agent (modules/writing), in the formats a
// browser window cannot decode by itself. The real app runs in Electron (electron-app.js) with a fake `claude` CLI,
// and the images are real ones, because the tests check that the window can show the picture.
// The rest of the answers is tested in chat-answers.test.js.
const { test, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installFakeClaude } = require("./fake-claude");
const { startApp } = require("./electron-app");

const fake = installFakeClaude();
const inputThumbnails = ".chat-foot .thumbnails img";
const chatThumbnails = "#messages .msg.user .thumbnails img";

let dir;
let app;

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-thumbnails-")));
  const taskDir = path.join(dir, ".product-loop", "tasks", "drafts", "greet-by-name");
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, "1-specification.md"), "## 1. High-Level Description\n\nThe greeting says the user's name.\n");
  const config = { testSuites: [{ name: "Unit", command: "npm test" }] };
  fs.writeFileSync(path.join(dir, ".product-loop", "config.json"), JSON.stringify(config));
  const questions = ["What if the name is empty?", "Which tone does the greeting have?"];
  fake.respondJson({
    structured_output: {
      needs_more_info: true,
      questions: questions.map((question) => ({ section: "5. Edge Cases", question })),
      message: "I have questions.",
      short_name: "greet-by-name",
    },
    session_id: "session-1",
  });
  app = await startApp(dir);
});

afterEach(async () => {
  await app?.close();
  app = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

after(() => fake.cleanup());

// --- The images ---------------------------------------------------------------------
// A red picture of 64 x 64 pixels as a BMP file, which `sips` (part of macOS) converts to the other formats.
function redBmp() {
  const size = 64;
  const header = Buffer.alloc(54);
  header.write("BM");
  header.writeUInt32LE(54 + size * size * 3, 2);
  header.writeUInt32LE(54, 10); // where the pixels start
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(size, 18);
  header.writeInt32LE(size, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28); // bits per pixel: blue, green, red
  return Buffer.concat([header, Buffer.alloc(size * size * 3, Buffer.from([0, 0, 255]))]);
}

function makeImage(format) {
  const source = path.join(dir, "source.bmp");
  const file = path.join(dir, `photo.${format}`);
  fs.writeFileSync(source, redBmp());
  execFileSync("sips", ["-s", "format", format, source, "--out", file], { stdio: "pipe" });
  return file;
}

// --- The window ---------------------------------------------------------------------
async function until(condition, what) {
  for (const end = Date.now() + 10000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (await condition()) return;
  }
  assert.fail(`timed out waiting until ${what}`);
}

const count = (selector) => app.run((s) => document.querySelectorAll(s).length, selector);

// Clicks the button (or task) with this selector and text, once it is there and enabled.
async function click(selector, text = "") {
  const clicked = () => app.run((s, t) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t) && !e.disabled);
    el?.click();
    return Boolean(el);
  }, selector, text);
  await until(clicked, `"${text || selector}" can be clicked`);
}

const chatSays = (text) => app.run((t) => document.querySelector("#messages").textContent.includes(t), text);

// What the window shows for each thumbnail: "the picture" when it is red like the image, else what is wrong.
function shown(selector) {
  return app.run(async (s) => {
    const results = [];
    for (const img of document.querySelectorAll(s)) {
      await img.decode().catch(() => {});
      if (!img.naturalWidth) {
        results.push("a broken image");
        continue;
      }
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      context.drawImage(img, 0, 0, 1, 1);
      const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
      results.push(red > 150 && green < 100 && blue < 100 ? "the picture" : `another picture (${red}, ${green}, ${blue})`);
    }
    return results;
  }, selector);
}

// Adds an image with the file input behind Add image, and waits for its thumbnail.
async function addImage(file) {
  const before = await count(inputThumbnails);
  await app.pickFiles('.chat-foot input[type="file"]', [file]);
  await until(async () => (await count(inputThumbnails)) === before + 1, `${path.basename(file)} is added`);
}

for (const format of ["heic", "tiff"]) {
  test(`a ${format.toUpperCase()} image in an answer is shown as a thumbnail of the picture, also when the pencil brings it back`, async () => {
    await click(".task-list .task-name", "Greet by name");
    await click("#submit");
    await until(() => chatSays("What if the name is empty?"), "the first question is asked");

    await addImage(makeImage("png"));
    assert.deepEqual(await shown(inputThumbnails), ["the picture"], "a PNG is shown");
    await addImage(makeImage(format));
    assert.deepEqual(await shown(inputThumbnails), ["the picture", "the picture"], `the ${format} image is shown like the PNG`);

    await click('.chat-foot button[type="submit"]');
    await until(() => chatSays("Which tone does the greeting have?"), "the next question is asked");
    assert.deepEqual(await shown(chatThumbnails), ["the picture", "the picture"], "the answer in the chat shows both");

    await click('#messages button[aria-label="Edit answer"]');
    await until(async () => (await count(inputThumbnails)) === 2, "the images are back above the text field");
    assert.deepEqual(await shown(inputThumbnails), ["the picture", "the picture"], "both are shown again");
  });
}
