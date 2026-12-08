// Snapshots of a project's uncommitted work, so the changes an agent makes can be undone.
// A snapshot keeps the content of every file that differs from the last commit (changed, added or
// deleted) when it is taken. Restoring puts files back as they were then: a file changed since gets
// its snapshot content back (or its committed content, if it was clean then), and a file added since
// is deleted.
// The .product-loop folder is left alone: the app writes there itself. The git index (staged changes)
// is never touched. Needs a git repository. Everything is synchronous, so it also works while the app quits.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const appFolder = ".product-loop/";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

// Paths that differ from the last commit, relative to the repository root, under `prefix`
// (the project folder inside the repository, "" or "sub/dir/"), outside the .product-loop folder.
function dirtyPaths(root, prefix) {
  const parts = git(root, ["status", "--porcelain=v1", "-z", "-uall", "--", prefix || "."]).toString().split("\0");
  const paths = new Set();
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    paths.add(entry.slice(3));
    // A rename or copy is followed by the path it came from.
    if (/[RC]/.test(entry.slice(0, 2)) && parts[i + 1]) paths.add(parts[++i]);
  }
  return [...paths].filter((p) => !p.startsWith(prefix + appFolder));
}

// A file's committed content, or null when it is not in the last commit.
function committed(root, file) {
  try {
    return git(root, ["cat-file", "blob", `HEAD:${file}`]);
  } catch {
    return null;
  }
}

function read(root, file) {
  try {
    return fs.readFileSync(path.join(root, file));
  } catch {
    return null;
  }
}

const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));

// Takes a snapshot of the project folder dir. Throws when dir is not in a git repository.
function takeSnapshot(dir) {
  let root, prefix;
  try {
    root = git(dir, ["rev-parse", "--show-toplevel"]).toString().trim();
    prefix = git(dir, ["rev-parse", "--show-prefix"]).toString().trim();
  } catch {
    throw new Error("The project is not a git repository, so the changes made to it could not be rolled back.");
  }
  return { root, prefix, files: new Map(dirtyPaths(root, prefix).map((f) => [f, read(root, f)])) };
}

// What a file should be when restored: its snapshot content, else its committed content (null: no file).
function wanted(snap, file) {
  return snap.files.has(file) ? snap.files.get(file) : committed(snap.root, file);
}

// The files that differ from the snapshot now, relative to the project folder.
function changedSince(snap) {
  const candidates = new Set([...dirtyPaths(snap.root, snap.prefix), ...snap.files.keys()]);
  return [...candidates].filter((f) => !same(read(snap.root, f), wanted(snap, f))).map((f) => f.slice(snap.prefix.length));
}

// Puts files (relative to the project folder; all changed ones when omitted) back as they were in the
// snapshot. Returns the files it put back.
function restore(snap, files = changedSince(snap)) {
  for (const file of files) {
    const rel = snap.prefix + file;
    const abs = path.join(snap.root, rel);
    const content = wanted(snap, rel);
    if (content === null) {
      fs.rmSync(abs, { recursive: true, force: true });
      removeEmptyFolders(path.dirname(abs), snap.root);
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
  return files;
}

// Takes files (relative to the project folder) into the snapshot as they are now, so restoring keeps
// them: for changes that are allowed, e.g. tests the test writer updated while the implementer works.
function accept(snap, files) {
  for (const file of files) snap.files.set(snap.prefix + file, read(snap.root, snap.prefix + file));
}

// Removes dir and its parents while they are empty, up to (not including) root.
function removeEmptyFolders(dir, root) {
  while (dir.startsWith(root + path.sep)) {
    try {
      if (fs.readdirSync(dir).length) return;
      fs.rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

// True for paths that look like test code: files in a test folder (test, tests, __tests__, spec, e2e,
// fixtures, __mocks__, ...) and files named like tests (x.test.js, x.spec.ts, x_test.go, test_x.py, ...).
function isTestFile(file) {
  const p = file.split(path.sep).join("/");
  if (/(^|\/)(tests?|__tests__|specs?|e2e|cypress|playwright|__mocks__|__snapshots__|fixtures?|testdata)\//i.test(p)) return true;
  const name = p.split("/").pop();
  // A document is never a test by its name alone: e.g. prompts/1-1-sentry-bug-spec.md is a prompt.
  if (/\.(md|mdx|markdown|txt|rst|adoc)$/i.test(name)) return false;
  return /[._-](test|spec)s?\.[^/]+$/i.test(name) || /^test_.+\.py$/i.test(name) || /^conftest\.py$/i.test(name) || /Tests?\.(java|kt|cs|swift|php)$/.test(name);
}

module.exports = { takeSnapshot, changedSince, restore, accept, isTestFile };
