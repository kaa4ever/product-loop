// A throwaway working copy of the project, for an agent that may change files while it looks around (the
// bug-hunter): it works in the copy, and removing the copy undoes its changes, and only its changes. Changes made
// to the project itself in the meantime, e.g. by a task loop running in the background, are never touched.
//
// The copy is a git worktree of the project's repository at its last commit, with the user's uncommitted changes
// (changed, added and deleted files) copied in. Ignored files and folders (node_modules, .env, build output...)
// and the project's .product-loop folder are linked to the project's own, so the agent can run the tests and
// the app as in the project.
// The copy has a fixed place for each project, so a Claude conversation started in it can be continued in the
// next copy. Needs a git repository with at least one commit. Everything is synchronous.
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { takeSnapshot } = require("./snapshot");

const appFolder = ".product-loop";
const copiesDir = path.join(os.tmpdir(), "product-loop-working-copies");

function git(cwd, args) {
  return execFileSync("git", args, { cwd, maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).toString();
}

// Where the copy of the repository at root goes: the same folder each time for the same repository.
function copyRootFor(root) {
  fs.mkdirSync(copiesDir, { recursive: true });
  const id = crypto.createHash("sha1").update(root).digest("hex").slice(0, 12);
  return path.join(fs.realpathSync(copiesDir), `${path.basename(root)}-${id}`);
}

// Removes a copy and git's record of it. Links in it are removed, not what they point to.
function removeCopy(root, copyRoot) {
  fs.rmSync(copyRoot, { recursive: true, force: true });
  git(root, ["worktree", "prune"]);
}

// Puts the user's uncommitted changes in the copy: the snapshot of the repository has the content of each file
// that differs from the last commit (null for a deleted file).
function copyUncommittedChanges(root, copyRoot) {
  for (const [file, content] of takeSnapshot(root).files) {
    const target = path.join(copyRoot, file);
    if (content === null) {
      fs.rmSync(target, { recursive: true, force: true });
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  }
}

// Links a file or folder of the repository (relative to its root) into the copy, in place of what is there.
function linkIntoCopy(root, copyRoot, file) {
  const target = path.join(copyRoot, file);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(path.join(root, file), target);
}

// The repository's ignored files and folders (a whole ignored folder as one entry), relative to its root.
function ignoredEntries(root) {
  return git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.replace(/\/$/, ""));
}

// Makes a fresh working copy of the project folder dir. Returns { dir, remove }: dir is the project folder in the
// copy, and remove() throws the copy away. Throws when dir is not in a git repository with a commit.
function createWorkingCopy(dir) {
  let root, prefix;
  try {
    root = git(dir, ["rev-parse", "--show-toplevel"]).trim();
    prefix = git(dir, ["rev-parse", "--show-prefix"]).trim();
    git(root, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    throw new Error("The project is not a git repository with a commit, so the changes made to it could not be undone.");
  }
  const copyRoot = copyRootFor(root);
  removeCopy(root, copyRoot); // a copy left behind, e.g. when the app quit during a run
  try {
    git(root, ["worktree", "add", "--detach", "--quiet", copyRoot, "HEAD"]);
    copyUncommittedChanges(root, copyRoot);
    const projectAppFolder = path.join(prefix, appFolder);
    const linked = ignoredEntries(root).filter((entry) => entry !== projectAppFolder);
    for (const entry of [...linked, projectAppFolder]) linkIntoCopy(root, copyRoot, entry);
  } catch (e) {
    removeCopy(root, copyRoot);
    throw new Error(`Could not make a working copy of the project: ${e.message}`);
  }
  return { dir: path.join(copyRoot, prefix), remove: () => removeCopy(root, copyRoot) };
}

module.exports = { createWorkingCopy };
