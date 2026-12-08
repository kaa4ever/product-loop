// Follow-up tasks: a new task created from a completed task, its parent. The link goes one way only, from the
// follow-up task to its parent, and is kept in a file in the follow-up task's folder (<task folder>/.follow-up-of,
// holding "completed/name"), so it moves with the task from drafts to ready to completed.
// A follow-up task can itself be the parent of a follow-up task: the parents form a chain. When a parent is
// deleted, the chain just breaks there.
// No Electron here, so it can be tested on its own.
const fs = require("node:fs");
const path = require("node:path");
const { taskPath, taskExists } = require("./project");

const linkFileName = ".follow-up-of";

const linkFile = (task) => path.join(taskPath(task), linkFileName);
// True when "status/name" is an existing completed task, which can have follow-up tasks.
const isCompletedTask = (task) => String(task || "").startsWith("completed/") && taskExists(task);

// Records that `task` ("status/name") is a follow-up of the completed task `parent` ("completed/name").
function setFollowUpOf(task, parent) {
  if (!isCompletedTask(parent)) throw new Error(`No completed task named ${parent}`);
  fs.writeFileSync(linkFile(task), parent + "\n");
}

// The parent of a task ("completed/name"), or null when the task is not a follow-up or its parent was deleted.
function followUpOf(task) {
  if (!taskExists(task)) return null;
  let parent;
  try {
    parent = fs.readFileSync(linkFile(task), "utf8").trim();
  } catch {
    return null;
  }
  return isCompletedTask(parent) ? parent : null;
}

// A completed task ("completed/name") and every task up its chain, nearest first; [] when it does not exist.
function chainFrom(parent) {
  const chain = [];
  for (let next = isCompletedTask(parent) ? parent : null; next && !chain.includes(next); next = followUpOf(next)) {
    chain.push(next);
  }
  return chain;
}

// The parent of a task, its parent, and so on, nearest first. It stops where the chain breaks (a deleted task).
function followUpChain(task) {
  return chainFrom(followUpOf(task));
}

// Tells an agent where to find the specs and logs of the tasks a follow-up task builds on; "" for a chain of none.
function followUpContext(chain) {
  if (!chain.length) return "";
  const folders = chain.map((task) => `- ${path.join(".product-loop", "tasks", task)}`).join("\n");
  return [
    "This task is a follow-up of an earlier, completed task. The folders below hold that task and every task before it in the chain, nearest first:",
    "its specification (1-specification.md), what was built (3-implementation.md) and the agents' logs (logs/).",
    "Read them when you need to know what was specified and built before.",
    folders,
  ].join("\n");
}

// Adds the follow-up context of a chain to the end of an agent's prompt.
function withFollowUpContext(prompt, chain) {
  const context = followUpContext(chain);
  return context ? `${prompt.trimEnd()}\n\n${context}\n` : prompt;
}

module.exports = { linkFileName, isCompletedTask, setFollowUpOf, followUpOf, followUpChain, chainFrom, withFollowUpContext };
