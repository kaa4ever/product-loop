// A task's specification file, <task folder>/1-specification.md, shared by all modules.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath } = require("./project");

const specFileName = "1-specification.md";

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

module.exports = { specFileName, toAbsoluteImages, readSpec };
