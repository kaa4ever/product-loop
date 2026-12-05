// The loop trace: <task folder>/logs/loop.log, one entry per step outcome in the rework loop
// (Implement, UA Testing, Code Review), oldest first. It is there to find out, after the fact, why a task went
// round in circles between Implement and the reviewers: do the reviewers find the same bugs again (the
// fixes are weak, or the implementer chose not to fix them), new bugs each time (a harsh or drifting
// reviewer, or fixes that break things), or bugs the task specification does not ask for (too harsh)?
// Each entry: a line "<ISO time>  <title>", then indented detail lines. Writing never throws.
// No Electron here.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath } = require("./project");

const traceFileName = "loop.log";
const traceFile = (task) => path.join(taskPath(task), "logs", traceFileName);

// Adds an entry: a title line and detail lines (strings; multi-line strings are indented too).
function trace(task, title, details = []) {
  const body = details
    .filter((d) => d !== undefined && d !== null && d !== "")
    .flatMap((d) => String(d).trimEnd().split("\n"))
    .map((l) => "    " + l)
    .join("\n");
  try {
    fs.mkdirSync(path.dirname(traceFile(task)), { recursive: true });
    fs.appendFileSync(traceFile(task), `${new Date().toISOString()}  ${title}\n${body ? body + "\n" : ""}\n`);
  } catch {
    // The trace could not be written: go on without it.
  }
}

// The first lines of a text, for a detail line.
const brief = (text = "", lines = 6) => {
  const all = String(text).trim().split("\n");
  return all.slice(0, lines).join("\n") + (all.length > lines ? "\n…" : "");
};

module.exports = { trace, brief, traceFileName };
