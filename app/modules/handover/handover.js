// Handover: the last step of the loop, right after "Git: Opening pull request". It runs once, on its own, for the
// task that was just completed ("completed/name"), and cannot be run again:
//   1. A fresh "handover" agent reads the task's code diff (its base commit to its branch, shared/git.js) and,
//      when in doubt, the other agents' reports and logs in the task folder (prompts/7-1-handover.md).
//   2. It answers with a short list of notes for the user, e.g. env vars to set before rolling out.
//   3. Every file outside the task folder is put back to HEAD: the agent changes nothing.
//   4. The notes are saved in <task folder>/6-handover.json ({ notes, pullRequest }), also when the agent fails
//      (no notes), with the URL of the task's pull request (shared/git.js), and committed on main ("Handover"),
//      so main stays clean for the next task.
// A task completed before this step existed has no saved handover (readHandover gives null).
// No Electron here, so it can be tested on its own; main.js connects it to the window.
const fs = require("node:fs");
const path = require("node:path");
const { agent } = require("../../shared/agents");
const { taskExists, taskPath, dataDir } = require("../../shared/project");
const { readSpec, handoverFileName } = require("../../shared/spec");
const gitRepo = require("../../shared/git");
const { startPhase, finishPhase } = require("../../shared/costs");
const { fill, bullets } = require("../implementation/implement");

const promptsDir = path.join(__dirname, "..", "..", "..", "prompts");
const handoverPromptFile = path.join(promptsDir, "7-1-handover.md");
const handoverAgent = agent("handover");
const commitMessage = "Handover";

const handoverSchema = {
  type: "object",
  properties: { notes: { type: "array", items: { type: "string" } } },
  required: ["notes"],
};

const handoverFile = (task) => path.join(taskPath(task), handoverFileName);

// The handover saved for a task ("completed/name"): { notes, pullRequest } (pullRequest: its URL, or null for a
// task merged into main by an earlier version of the app), or null when it has none.
function readHandover(task) {
  if (!taskExists(task)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(handoverFile(task), "utf8"));
    return Array.isArray(data?.notes) ? { notes: data.notes, pullRequest: typeof data.pullRequest === "string" ? data.pullRequest : null } : null;
  } catch {
    return null;
  }
}

function saveHandover(task, notes, pullRequest) {
  fs.writeFileSync(handoverFile(task), JSON.stringify({ notes, pullRequest }, null, 2) + "\n");
}

// The notes as the agent gave them, trimmed, without empty ones.
const cleanNotes = (notes) => (Array.isArray(notes) ? notes.map((note) => String(note).trim()).filter(Boolean) : []);

// Asks the handover agent for the notes of a completed task. Resolves with [string]; throws when the agent fails.
async function askForNotes(task) {
  const base = gitRepo.readBase(task);
  if (!base) throw new Error("The task's base commit is not recorded, so its code diff cannot be read.");
  const files = bullets(gitRepo.changedOnBranch(task).map((file) => `\`${file}\``)) || "- (none)";
  const prompt = fill(handoverPromptFile, {
    spec: readSpec(task).trim() || "(none)",
    base,
    branch: gitRepo.branchName(task),
    files,
    folder: path.relative(dataDir(), taskPath(task)),
  });
  try {
    const answer = await handoverAgent.start(prompt, { schema: handoverSchema, log: { task, step: "handover" } }).done;
    return cleanNotes(answer.result?.notes);
  } finally {
    gitRepo.restoreToHead(task);
  }
}

// Commits the saved handover (and the agent's log) on product-loop, so it stays clean. The commit is pushed with the
// next task's pull request step. A failed commit is not an
// error: the notes are saved either way.
function commitHandover() {
  try {
    if (gitRepo.isRepo()) gitRepo.commit(commitMessage);
  } catch {
    // The notes stay saved in the task folder, uncommitted.
  }
}

// Runs the handover for a completed task ("completed/name"). Resolves with { result: { notes, pullRequest } } or
// { error, pullRequest }; the notes are saved either way (none when the agent failed), with the pull request.
async function runHandover(task) {
  if (!String(task).startsWith("completed/") || !taskExists(task)) return { error: `No completed task named ${task}` };
  startPhase(task, "handover");
  const pullRequest = gitRepo.readPullRequest(task);
  let outcome;
  try {
    outcome = { result: { notes: await askForNotes(task), pullRequest } };
  } catch (e) {
    outcome = { error: e.message, pullRequest };
  }
  saveHandover(task, outcome.result?.notes || [], pullRequest);
  finishPhase(); // before the commit, so its numbers are committed too
  commitHandover();
  return outcome;
}

module.exports = { runHandover, readHandover };
