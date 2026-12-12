// A fake GitHub CLI (`gh`) for the integration tests. installFakeGh() puts a `gh` script first on PATH. It keeps
// the pull requests it "opened" in <dir>/prs.json ({ branch: url }) and records each run's arguments in
// <dir>/calls.json. It knows two commands:
//   gh pr list --head <branch> ... --jq .[0].url   prints the URL of the open pull request for the branch, if any
//   gh pr create --head <branch> ...               opens one: prints https://github.com/acme/app/pull/<n>
// fail(message) makes every later run print message and exit 1.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const script = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = process.env.FAKE_GH_DIR;
const args = process.argv.slice(2);
const read = (name, fallback) => (fs.existsSync(path.join(dir, name)) ? JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) : fallback);
fs.writeFileSync(path.join(dir, "calls.json"), JSON.stringify([...read("calls.json", []), args]));
const failure = read("fail.json", null);
if (failure) {
  process.stderr.write(failure + "\\n");
  process.exit(1);
}
const flag = (name) => args[args.indexOf(name) + 1];
const prs = read("prs.json", {});
if (args[0] === "pr" && args[1] === "list") {
  if (prs[flag("--head")]) process.stdout.write(prs[flag("--head")] + "\\n");
} else if (args[0] === "pr" && args[1] === "create") {
  const url = "https://github.com/acme/app/pull/" + (Object.keys(prs).length + 1);
  prs[flag("--head")] = url;
  fs.writeFileSync(path.join(dir, "prs.json"), JSON.stringify(prs));
  process.stdout.write("Creating pull request\\n" + url + "\\n");
} else {
  process.stderr.write("unknown command\\n");
  process.exit(1);
}
`;

function installFakeGh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "product-loop-fake-gh-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), script, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.FAKE_GH_DIR = dir;
  const read = (name, fallback) => (fs.existsSync(path.join(dir, name)) ? JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) : fallback);

  return {
    dir,
    // Every run's arguments, oldest first.
    calls: () => read("calls.json", []),
    // The pull requests opened: { branch: url }.
    pullRequests: () => read("prs.json", {}),
    fail(message) {
      fs.writeFileSync(path.join(dir, "fail.json"), JSON.stringify(message));
    },
    // Forgets the calls, the pull requests and a failure.
    reset() {
      for (const name of ["calls.json", "prs.json", "fail.json"]) fs.rmSync(path.join(dir, name), { force: true });
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { installFakeGh };
