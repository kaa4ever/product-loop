// A task's specification file, <task folder>/1-specification.md, shared by all modules,
// the name of the list of failing tests written for it, <task folder>/2-failing-tests.md,
// what the Implement step built, <task folder>/3-implementation.md, the UA Testing step's report
// with the bug specifications it wrote, <task folder>/4-uat.md, and the Code Review step's report,
// <task folder>/5-review.md, and the handover notes left once the task was merged, <task folder>/6-handover.json.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath } = require("./project");

const specFileName = "1-specification.md";
const failingTestsFileName = "2-failing-tests.md";
const implementationFileName = "3-implementation.md";
const uatFileName = "4-uat.md";
const reviewFileName = "5-review.md";
const handoverFileName = "6-handover.json";

// Links to images/<file> in the task folder become absolute paths, for the window and Claude.
function toAbsoluteImages(markdown, dir) {
  return markdown.replace(/!\[([^\]]*)\]\((images\/[^)\s]+)\)/g, (_match, alt, src) => `![${alt}](${path.join(dir, src)})`);
}

// The spec of a task ("status/name") with absolute image paths, or "" when it has none.
function readSpec(task) {
  const dir = taskPath(task);
  const file = path.join(dir, specFileName);
  return fs.existsSync(file) ? toAbsoluteImages(fs.readFileSync(file, "utf8"), dir) : "";
}

// Saves what was built for a task: the implementer's summary and the source files it changed
// (relative to the project folder).
function writeImplementation(task, summary, files) {
  const list = files.length ? files.map((f) => `- \`${f}\``).join("\n") : "- (none)";
  const text = `# Implementation\n\n${summary.trim()}\n\n## Changed files\n\n${list}\n`;
  fs.writeFileSync(path.join(taskPath(task), implementationFileName), text);
}

// The source files the Implement step changed, as saved by writeImplementation.
// null when the task has no 3-implementation.md (it was not built yet, or built by an older version).
function readImplementedFiles(task) {
  let text;
  try {
    text = fs.readFileSync(path.join(taskPath(task), implementationFileName), "utf8");
  } catch {
    return null;
  }
  const section = text.split(/^## Changed files$/m)[1] || "";
  return [...section.matchAll(/^- `([^`]+)`/gm)].map((m) => m[1]);
}

// Adds what a later step changed to the task's 3-implementation.md: the implementer's summaries under
// `heading`, below what was there, and the full list of source files changed for the task.
function addToImplementation(task, heading, summaries, files) {
  let text = "";
  try {
    text = fs.readFileSync(path.join(taskPath(task), implementationFileName), "utf8");
  } catch {
    // No summary from the Implement step.
  }
  const built = text.replace(/^# Implementation\s*/, "").split(/^## Changed files$/m)[0].trim();
  writeImplementation(task, [built, `## ${heading}\n\n${summaries.join("\n\n")}`].filter(Boolean).join("\n\n"), files);
}

module.exports = {
  specFileName,
  failingTestsFileName,
  implementationFileName,
  reviewFileName,
  uatFileName,
  handoverFileName,
  toAbsoluteImages,
  readSpec,
  writeImplementation,
  readImplementedFiles,
  addToImplementation,
};
