// Secrets kept on this computer only, never in .product-loop/ (that folder is committed to git), so each team
// member adds their own. They are encrypted with the operating system's keychain (Electron's safeStorage) and
// saved per project folder in the app's own data folder.
//   The Sentry token: lets the app fetch Sentry issues (shared/sentry.js).
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { projectDir } = require("./project");

// { "<project folder>": { sentryToken: "<encrypted, base64>" } }
function secretsFile() {
  return path.join(app.getPath("userData"), "project-secrets.json");
}

function readAll() {
  try {
    const all = JSON.parse(fs.readFileSync(secretsFile(), "utf8"));
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  fs.mkdirSync(path.dirname(secretsFile()), { recursive: true });
  fs.writeFileSync(secretsFile(), JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
}

// Sets (or, with "", removes) one secret of the open project.
function saveSecret(name, value) {
  const all = readAll();
  const secrets = { ...all[projectDir()] };
  if (value) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Encryption is not available on this computer.");
    secrets[name] = safeStorage.encryptString(value).toString("base64");
  } else {
    delete secrets[name];
  }
  all[projectDir()] = secrets;
  writeAll(all);
}

// One secret of the open project, or "" when it is not saved or cannot be decrypted.
function readSecret(name) {
  const encrypted = readAll()[projectDir()]?.[name];
  if (!encrypted) return "";
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch {
    return "";
  }
}

module.exports = {
  readSentryToken: () => readSecret("sentryToken"),
  saveSentryToken: (token) => saveSecret("sentryToken", String(token || "").trim()),
  removeSentryToken: () => saveSecret("sentryToken", ""),
};
