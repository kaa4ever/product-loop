// Pending rework: when Review or Review correctness finds problems, it does not fix them itself. It saves its
// findings in the task folder (<task folder>/rework.json) and sends the task back to the Implement step,
// which builds from them in a new implementer conversation. Saved in the task folder, so it survives a
// pause and an app restart. The file also keeps every earlier go-back, so the limit (maxGoBacks) counts
// both reviewers together and later reviewers can check that earlier findings were really fixed.
//   { pending: { from, ...findings } | null, rounds: [{ from, ...findings }] }
// from: "review" (findings: { issues, instructions }) or "correctness" (findings: { bugs }).
// No Electron here.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath } = require("./project");

const reworkFileName = "rework.json";
// A task may go back to Implement at most this many times in total, counting both reviewers together.
const maxGoBacks = 3;

// The names the commit messages and the window use for each reviewer.
const reviewers = { review: "Review", correctness: "Correctness review" };

const file = (task) => path.join(taskPath(task), reworkFileName);

function read(task) {
  try {
    const data = JSON.parse(fs.readFileSync(file(task), "utf8"));
    return { pending: data?.pending || null, rounds: Array.isArray(data?.rounds) ? data.rounds : [] };
  } catch {
    return { pending: null, rounds: [] };
  }
}

const write = (task, data) => fs.writeFileSync(file(task), JSON.stringify(data, null, 2) + "\n");

// The rework waiting for the Implement step, or null.
const pendingRework = (task) => read(task).pending;

// Every go-back so far, oldest first.
const reworkRounds = (task) => read(task).rounds;

// How many times the task went back to Implement.
const goBacks = (task) => read(task).rounds.length;

// Saves a reviewer's findings as pending rework, and counts the go-back.
function sendBack(task, from, findings) {
  const data = read(task);
  const entry = { from, ...findings };
  write(task, { pending: entry, rounds: [...data.rounds, entry] });
}

// Clears the pending rework once Implement has built it.
function clearRework(task) {
  const data = read(task);
  if (data.pending) write(task, { ...data, pending: null });
}

// "Review: " or "Correctness review: " for commits made while building a reviewer's rework, else "".
const commitPrefix = (from) => (reviewers[from] ? `${reviewers[from]}: ` : "");

module.exports = { reworkFileName, maxGoBacks, reviewers, pendingRework, reworkRounds, goBacks, sendBack, clearRework, commitPrefix };
