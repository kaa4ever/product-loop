// Unit tests for shared/snapshot.js, run against a temporary git repository.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { takeSnapshot, changedSince, restore, isTestFile } = require("../../shared/snapshot");

let dir;
const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
const exists = (file) => fs.existsSync(path.join(dir, file));

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-snapshot-")));
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  write("src/app.js", "committed\n");
  write("src/old.js", "old\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test("restoring puts the project back as it was when the snapshot was taken", () => {
  // Uncommitted work from before the snapshot stays.
  write("src/app.js", "before\n");
  write("test/new.test.js", "a new test\n");
  const snap = takeSnapshot(dir);

  write("src/app.js", "agent\n");
  write("test/new.test.js", "changed test\n");
  write("src/added/deep.js", "added\n");
  fs.rmSync(path.join(dir, "src/old.js"));

  assert.deepEqual(changedSince(snap).sort(), ["src/added/deep.js", "src/app.js", "src/old.js", "test/new.test.js"]);
  restore(snap);
  assert.equal(read("src/app.js"), "before\n");
  assert.equal(read("test/new.test.js"), "a new test\n");
  assert.equal(read("src/old.js"), "old\n");
  assert.equal(exists("src/added"), false);
  assert.deepEqual(changedSince(snap), []);
});

test("restore can put back only some files", () => {
  const snap = takeSnapshot(dir);
  write("src/app.js", "agent\n");
  write("test/app.test.js", "changed\n");
  assert.deepEqual(restore(snap, ["test/app.test.js"]), ["test/app.test.js"]);
  assert.equal(exists("test/app.test.js"), false);
  assert.equal(read("src/app.js"), "agent\n");
});

test("the .product-loop folder is left alone", () => {
  const snap = takeSnapshot(dir);
  write(".product-loop/tasks/ready/1-a/2-failing-tests.md", "list\n");
  assert.deepEqual(changedSince(snap), []);
  restore(snap);
  assert.equal(read(".product-loop/tasks/ready/1-a/2-failing-tests.md"), "list\n");
});

test("a project in a subfolder of the repository uses paths relative to the project", () => {
  write("web/src/a.js", "a\n");
  git("add", ".");
  git("commit", "-q", "-m", "web");
  const snap = takeSnapshot(path.join(dir, "web"));
  write("web/src/a.js", "changed\n");
  write("src/app.js", "outside the project\n");
  assert.deepEqual(changedSince(snap), ["src/a.js"]);
  restore(snap);
  assert.equal(read("web/src/a.js"), "a\n");
  assert.equal(read("src/app.js"), "outside the project\n");
});

test("a folder that is not a git repository cannot be snapshotted", () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-plain-"));
  try {
    assert.throws(() => takeSnapshot(plain), /not a git repository/);
  } finally {
    fs.rmSync(plain, { recursive: true, force: true });
  }
});

test("isTestFile knows test files from source files", () => {
  for (const file of ["test/unit/a.test.js", "src/__tests__/b.js", "src/c.spec.ts", "pkg/d_test.go", "tests/test_e.py", "app/test/f.js", "src/FooTest.java"]) {
    assert.equal(isTestFile(file), true, file);
  }
  for (const file of ["src/app.js", "shared/testing.js", "modules/test-writing/main.js", "src/latest.js", "README.md", "prompts/1-1-sentry-bug-spec.md", "docs/api-spec.md"]) {
    assert.equal(isTestFile(file), false, file);
  }
});
