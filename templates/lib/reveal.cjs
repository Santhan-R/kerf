/**
 * lib/reveal.cjs
 *
 * Cross-platform OS file explorer reveal (highlights the built APK/AAB)
 * and clickable OSC 8 terminal hyperlinks for build artifacts.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const LAST_ARTIFACT_REL = path.join("android", "app", "build", ".eak-last-artifact");

function toFileUrl(targetPath) {
  return pathToFileURL(path.resolve(targetPath)).href;
}

function supportsOsc8() {
  if (!process.stdout.isTTY) return false;
  if (process.env.CI || process.env.NO_COLOR || process.env.TERM === "dumb") return false;
  return true;
}

function formatOsc8Link(label, targetPath) {
  const abs = path.resolve(targetPath);
  if (!supportsOsc8()) {
    return `${label}: ${abs}`;
  }
  const url = toFileUrl(abs);
  return `\x1b]8;;${url}\x1b\\${label}\x1b]8;;\x1b\\`;
}

function shouldAutoReveal({ flags = new Set(), preferences = {} } = {}) {
  if (flags.has("--open")) return true;
  if (flags.has("--no-open")) return false;
  if (process.env.EAK_NO_OPEN === "1" || process.env.CI) return false;
  if (preferences.openOutput === false) return false;
  return Boolean(process.stdout.isTTY);
}

function revealInFileExplorer(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    return { opened: false, reason: "missing-path", target: resolved };
  }

  const isDir = fs.statSync(resolved).isDirectory();
  try {
    if (process.platform === "win32") {
      const args = isDir ? [resolved] : [`/select,${resolved}`];
      const child = spawn("explorer.exe", args, {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      child.unref();
      return { opened: true, platform: "win32", target: resolved };
    }

    if (process.platform === "darwin") {
      const args = isDir ? [resolved] : ["-R", resolved];
      const child = spawn("open", args, {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return { opened: true, platform: "darwin", target: resolved };
    }

    const dirToOpen = isDir ? resolved : path.dirname(resolved);
    const child = spawn("xdg-open", [dirToOpen], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return { opened: true, platform: process.platform, target: dirToOpen };
  } catch (error) {
    return { opened: false, reason: error.message, target: resolved };
  }
}

function saveLastArtifact(projectRoot, artifactPath) {
  try {
    const abs = path.resolve(artifactPath);
    const stampPath = path.join(projectRoot, LAST_ARTIFACT_REL);
    fs.mkdirSync(path.dirname(stampPath), { recursive: true });
    fs.writeFileSync(stampPath, `${abs}\n`, "utf8");
    return stampPath;
  } catch {
    return null;
  }
}

function readLastArtifact(projectRoot) {
  const stampPath = path.join(projectRoot, LAST_ARTIFACT_REL);
  if (!fs.existsSync(stampPath)) return null;
  const saved = fs.readFileSync(stampPath, "utf8").trim();
  if (!saved || !fs.existsSync(saved)) return null;
  return saved;
}

module.exports = {
  LAST_ARTIFACT_REL,
  toFileUrl,
  supportsOsc8,
  formatOsc8Link,
  shouldAutoReveal,
  revealInFileExplorer,
  saveLastArtifact,
  readLastArtifact,
};
