// The app's Claude agents. Each agent has a role, set by its system prompt
// (prompts/agents/<name>.md), and the built-in tools it may use.
//
// Every call runs a separate, isolated `claude` process (see shared/claude.js). An agent
// knows only:
//   - its system prompt,
//   - the prompt the module sends it (so give it everything it needs to know),
//   - the conversation so far, when the module passes back a sessionId from that same agent,
//   - the files it reads with its tools.
// Agents share no memory with each other or with your own Claude Code setup.
//
// To add an agent: write prompts/agents/<name>.md and add an entry below.
const fs = require("node:fs");
const path = require("node:path");
const { askClaude, startClaude } = require("./claude");
const { projectDir } = require("./project");
const { startAgentLog } = require("./logs");

const systemPromptsDir = path.join(__dirname, "..", "..", "prompts", "agents");
const readOnly = ["Read", "Glob", "Grep"];
// Tools to look things up on the web, e.g. documentation. An agent with web: true may use them,
// but only in a call that asks for them (the chat does): its other runs stay offline.
const webTools = ["WebSearch", "WebFetch"];

// tools: the built-in tools the agent may use.
// projectInstructions: true adds the project's own CLAUDE.md files (see projectInstructionFiles)
// to the agent's system prompt. Your personal ~/.claude/CLAUDE.md is never added.
// web: true lets a call add webTools (see above).
const definitions = {
  // Reviews task specifications and merges the user's answers into them. Answers the chat in the editor.
  writer: { tools: readOnly, projectInstructions: false, web: true },
  // Re-reads a specification the writer finished, looks for contradictions and ambiguities,
  // and merges the user's clarifications into it.
  "spec-verifier": { tools: readOnly, projectInstructions: false },
  // Finds and runs the project's test suites, and answers questions about the run in the chat.
  tester: { tools: ["Bash", ...readOnly], projectInstructions: true, web: true },
  // Suggests test suites for a project that has none and, once the user accepts, creates them
  // in the project code.
  "test-builder": { tools: ["Bash", "Edit", "Write", ...readOnly], projectInstructions: true },
  // Writes failing tests for a ready task, before it is built, and for the bugs UA Testing and the logic issues Code Review find. Changes test files only.
  "test-writer": { tools: ["Bash", "Edit", "Write", ...readOnly], projectInstructions: true },
  // Builds a ready task once its failing tests are written. Changes source code only.
  implementer: { tools: ["Bash", "Edit", "Write", ...readOnly], projectInstructions: true },
  // UA tests a built task: hunts for bugs that survive a green test suite, and writes a bug specification
  // for each one, for the test writer (a failing test) and the implementer. Bash lets it run the code to
  // reproduce bugs; the app undoes its changes.
  uat: { tools: ["Bash", ...readOnly], projectInstructions: true },
  // Code Review of a built task: could its tests pass while the behaviour is wrong? Its logic issues are proven
  // by failing tests from the test writer. Writes instructions for
  // the implementer. Bash lets it read diffs, run the suites and try mutations, which the app undoes.
  reviewer: { tools: ["Bash", ...readOnly], projectInstructions: true },
  // Handover of a completed task, once its pull request into main is open: reads the task's code diff and leaves the user
  // a short list of notes (e.g. env vars to set before rolling out). Bash lets it read the diff; the app undoes its changes.
  handover: { tools: ["Bash", ...readOnly], projectInstructions: true },
};

// The project's instruction files, relative to the project folder.
const projectInstructionFiles = ["CLAUDE.md", path.join(".claude", "CLAUDE.md")];

// Which agent each session belongs to, so one agent never continues another's conversation.
// Only sessions started while the app runs are known; saved ones (e.g. a task's .session) are trusted.
const sessionOwners = new Map();

// The system prompt is read on each call, so edits apply to the next new conversation.
// (A conversation keeps the system prompt it started with.)
function systemPrompt(name) {
  const text = fs.readFileSync(path.join(systemPromptsDir, `${name}.md`), "utf8").trim();
  let prompt = `${text}\n\nThe project folder, your working directory, is ${projectDir()}`;
  if (definitions[name].projectInstructions) prompt += projectInstructions();
  return prompt;
}

// The project's CLAUDE.md files that exist, each under its own heading. "" if there are none.
function projectInstructions() {
  const parts = [];
  for (const file of projectInstructionFiles) {
    try {
      const text = fs.readFileSync(path.join(projectDir(), file), "utf8").trim();
      if (text) parts.push(`<project-instructions file="${file}">\n${text}\n</project-instructions>`);
    } catch {
      // The file does not exist or cannot be read: skip it.
    }
  }
  if (!parts.length) return "";
  return `\n\nThe project's own instructions for working in it. Follow them where they apply to your job; your role and rules above come first.\n\n${parts.join("\n\n")}`;
}

function options(name, { sessionId = "", tools, ...rest }) {
  const { tools: defaults, web } = definitions[name];
  const allowed = web ? [...defaults, ...webTools] : defaults;
  const narrowed = tools || defaults;
  const extra = narrowed.filter((t) => !allowed.includes(t));
  if (extra.length) throw new Error(`The ${name} agent may not use ${extra.join(", ")}.`);
  const owner = sessionId && sessionOwners.get(sessionId);
  if (owner && owner !== name) throw new Error(`Session ${sessionId} belongs to the ${owner} agent, not ${name}.`);
  return { ...rest, sessionId, tools: narrowed, systemPrompt: systemPrompt(name), cwd: projectDir() };
}

function remember(name, answer) {
  if (answer.sessionId) sessionOwners.set(answer.sessionId, name);
  return answer;
}

// Returns the agent called name:
//   ask(prompt, { sessionId, schema, tools })            resolves with { result, sessionId }
//   start(prompt, { sessionId, schema, tools, onEvent, log }) returns { done, stop }, with progress events
// tools sets the agent's tools for one call: fewer than its own, plus webTools if it has web: true.
// log: { task, step } adds the run's raw input and output to this agent's log in the task folder (shared/logs.js).
function agent(name) {
  if (!definitions[name]) throw new Error(`No agent named ${name}.`);
  return {
    name,
    ask: async (prompt, opts = {}) => remember(name, await askClaude(prompt, options(name, opts))),
    start(prompt, { log, ...opts } = {}) {
      const append = log ? startAgentLog(log.task, log.step, name, prompt) : null;
      const run = startClaude(prompt, { ...options(name, opts), ...(append && { onRaw: append }) });
      return { ...run, done: run.done.then((answer) => remember(name, answer)) };
    },
  };
}

module.exports = { agent, agentNames: Object.keys(definitions), webTools };
