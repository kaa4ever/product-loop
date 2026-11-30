// Unit tests for shared/spec.js, run against a temporary project folder.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const project = require("../../shared/project");
const { specFileName, toAbsoluteImages, readSpec } = require("../../shared/spec");

let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-unit-"));
  project.setProject(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the spec file is 1-specification.md", () => {
  assert.equal(specFileName, "1-specification.md");
});

test("toAbsoluteImages turns images/ links into absolute paths", () => {
  const md = "Before ![a screenshot](images/one.png) and ![](images/two.jpg) after";
  assert.equal(
    toAbsoluteImages(md, "/tasks/drafts/1-a"),
    "Before ![a screenshot](/tasks/drafts/1-a/images/one.png) and ![](/tasks/drafts/1-a/images/two.jpg) after",
  );
});

test("toAbsoluteImages leaves other links and images alone", () => {
  const md = [
    "![remote](https://example.com/x.png)",
    "![other folder](assets/x.png)",
    "![absolute](/already/images/x.png)",
    "[a link](images/x.png)",
  ].join("\n");
  assert.equal(toAbsoluteImages(md, "/task"), md);
});

test("readSpec is empty when the task has no spec file", () => {
  assert.equal(readSpec("drafts/1-missing"), "");
});

test("readSpec returns the spec with absolute image paths", () => {
  const taskDir = path.join(dir, ".product-loop", "tasks", "drafts", "1-a");
  fs.mkdirSync(taskDir, { recursive: true });
  fs.writeFileSync(path.join(taskDir, specFileName), "# Title\n\n![shot](images/a.png)\n");
  assert.equal(readSpec("drafts/1-a"), `# Title\n\n![shot](${path.join(taskDir, "images/a.png")})\n`);
});
