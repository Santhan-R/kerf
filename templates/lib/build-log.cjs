/**
 * lib/build-log.cjs
 *
 * Zero-dependency persistent JSONL build history logger for kerf Android builds.
 * Stores bounded per-project logs outside the repo under:
 *   <getToolsCacheRoot()>/build-logs/<project-identifier>/<timestamp>-<pid>-<rand>.jsonl
 *
 * Strictly privacy-safe & best-effort: never writes hostnames, env vars, raw paths,
 * device IDs, or raw error text, and never throws or interferes with builds.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getToolsCacheRoot, listInstalledCmakeVersions } = require("./tools.cjs");

const SCHEMA_VERSION = 1;
const DEFAULT_MAX_LOGS = 100;
const MAX_CHANGED_ITEMS = 50;
const MAX_SLOW_STAGES = 5;
const MAX_SLOW_TASKS = 5;
const MAX_LIST_ENTRIES = 20;

const VALID_OUTCOMES = new Set(["success", "failed", "interrupted"]);

const ALLOWED_FIELDS = new Set([
  "status",
  "reason",
  "flavor",
  "abi",
  "buildType",
  "fingerprint",
  "changed",
  "cache",
  "profile",
  "workers",
  "nativeConcurrency",
  "ninjaJobs",
  "ninjaLinkJobs",
  "task",
  "executed",
  "fromCache",
  "upToDate",
  "total",
  "ccacheHits",
  "ccacheMisses",
  "ccacheUncacheable",
  "watchFs",
  "configurationCache",
  "durationMs",
]);

const NON_NEGATIVE_INT_FIELDS = new Set([
  "workers",
  "nativeConcurrency",
  "ninjaJobs",
  "ninjaLinkJobs",
  "executed",
  "fromCache",
  "upToDate",
  "total",
  "ccacheHits",
  "ccacheMisses",
  "ccacheUncacheable",
  "durationMs",
]);

const TOKEN_MAX_LENGTHS = {
  status: 32,
  reason: 64,
  flavor: 32,
  buildType: 32,
  cache: 32,
  profile: 32,
  configurationCache: 32,
};

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/;
const EMULATOR_ID_RE = /^emulator-\d+$/i;
const VERSION_RE = /^[0-9]+(?:\.[0-9]+){0,3}(?:[-+][a-zA-Z0-9._-]{1,24})?$/;
const GRADLE_TASK_RE = /^:?[a-zA-Z0-9][a-zA-Z0-9_.-]*(?::[a-zA-Z0-9][a-zA-Z0-9_.-]*)*(?:\[[a-zA-Z0-9_.-]+\])?$/;
const ABI_RE = /^[a-zA-Z0-9_-]+(?:,[a-zA-Z0-9_-]+)*$/;
const HEX_FP_RE = /^[a-fA-F0-9]{4,64}$/;
const SCOPED_PKG_RE = /^@[a-zA-Z0-9][a-zA-Z0-9._-]{0,40}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SOURCE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,119}$/;

function getRetentionLimit() {
  const raw = Number.parseInt(process.env.EAK_BUILD_LOG_RETENTION || "", 10);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(raw, 10000);
  }
  return DEFAULT_MAX_LOGS;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function slugifyName(raw, maxLen = 40) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .replace(/-{2,}/g, "-");
  if (!cleaned) return "project";
  return cleaned.slice(0, maxLen).replace(/[-._]+$/g, "") || "project";
}

function getProjectId(projectRoot = process.cwd()) {
  const resolved = path.resolve(projectRoot || process.cwd());
  const normalizedForHash =
    process.platform === "win32"
      ? resolved.replace(/\\/g, "/").toLowerCase()
      : resolved.replace(/\\/g, "/");
  const hash = crypto.createHash("sha256").update(normalizedForHash).digest("hex").slice(0, 8);

  let rawName = null;
  const pkg = readJsonSafe(path.join(resolved, "package.json"));
  if (pkg && typeof pkg.name === "string" && pkg.name.trim()) {
    rawName = pkg.name.trim();
  }
  if (!rawName) {
    const appJson = readJsonSafe(path.join(resolved, "app.json"));
    const candidate = appJson?.expo?.slug || appJson?.expo?.name || appJson?.name;
    if (typeof candidate === "string" && candidate.trim()) {
      rawName = candidate.trim();
    }
  }
  if (!rawName) {
    rawName = path.basename(resolved) || "project";
  }

  return `${slugifyName(rawName)}-${hash}`;
}

function getBuildLogsDir(projectRoot = process.cwd()) {
  return path.join(getToolsCacheRoot(), "build-logs", getProjectId(projectRoot));
}

function sanitizeVersion(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^v/i, "");
  if (!trimmed || trimmed.length > 48) return null;
  if (VERSION_RE.test(trimmed)) return trimmed;
  const match = trimmed.match(/(\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9.]{1,20})?)/);
  if (match && VERSION_RE.test(match[1])) return match[1];
  return null;
}

function sanitizeToken(value, maxLen = 64) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (/^[a-zA-Z]:/.test(trimmed)) return null;
  if (IPV4_RE.test(trimmed) || EMULATOR_ID_RE.test(trimmed)) return null;
  const re = new RegExp(`^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,${maxLen - 1}}$`);
  if (!re.test(trimmed)) return null;
  return trimmed;
}

function sanitizeStage(stage) {
  return sanitizeToken(typeof stage === "string" ? stage : "", 64) || "unknown";
}

const FLAGS_WITH_VALUE = new Set([
  "-d",
  "--device",
  "--apk",
  "--budget",
  "--write-baseline",
  "--port",
  "--runs",
  "--cwd",
]);

function sanitizeCommand(command) {
  if (typeof command !== "string") return "unknown";
  const tokens = command
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const safe = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (safe.length >= 8) break;
    // Skip separate value argument following value-bearing flags (e.g. `-d <serial>`, `--device <id>`).
    if (FLAGS_WITH_VALUE.has(token)) {
      if (token.startsWith("--")) safe.push(token);
      i += 1;
      continue;
    }
    // Strip value part from flags like --device=emulator-5554 or --apk=/path/to.apk
    if (/^--[a-z][a-z0-9-]{0,31}$/.test(token)) {
      safe.push(token);
      continue;
    }
    if (/^--[a-z][a-z0-9-]{0,31}=/.test(token)) {
      const flag = token.slice(0, token.indexOf("="));
      safe.push(flag);
      continue;
    }
    // Reject paths, URLs, IPv4, emulator serials, secrets, and arbitrary values
    if (
      token.includes("/") ||
      token.includes("\\") ||
      token.includes("=") ||
      token.includes("@") ||
      IPV4_RE.test(token) ||
      EMULATOR_ID_RE.test(token)
    ) {
      continue;
    }
    if (/^[a-zA-Z][a-zA-Z0-9:_-]{0,31}$/.test(token)) {
      safe.push(token);
    }
  }
  return safe.length > 0 ? safe.join(" ") : "unknown";
}

function sanitizeTask(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (/^[a-zA-Z]:/.test(trimmed)) return null;
  if (IPV4_RE.test(trimmed) || EMULATOR_ID_RE.test(trimmed)) return null;
  if (!GRADLE_TASK_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeAbi(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (!ABI_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeFingerprint(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "unknown") return "unknown";
  if (HEX_FP_RE.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

function sanitizeSourceIdentifier(item) {
  if (typeof item !== "string") return null;
  const normalized = item.trim().replace(/\\/g, "/");
  if (!normalized || normalized.length > 120 || /[^/]@/.test(normalized)) return null;
  // Reject absolute paths, drive letters, UNC paths, traversal, URLs, or double slashes
  if (
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.startsWith("/") ||
    normalized.startsWith("~") ||
    normalized.includes("..") ||
    normalized.includes("//") ||
    normalized.includes(":/")
  ) {
    return null;
  }
  if (IPV4_RE.test(normalized) || EMULATOR_ID_RE.test(normalized)) return null;
  if (SCOPED_PKG_RE.test(normalized)) return normalized;
  if (SOURCE_ID_RE.test(normalized)) return normalized;
  return null;
}

function sanitizeChanged(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const out = [];
  for (const rawItem of value) {
    if (out.length >= MAX_CHANGED_ITEMS) break;
    const cleaned = sanitizeSourceIdentifier(rawItem);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function sanitizeFields(fields) {
  const out = {};
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    return out;
  }

  for (const key of Object.keys(fields)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    const val = fields[key];
    if (val === undefined || val === null) continue;

    if (NON_NEGATIVE_INT_FIELDS.has(key)) {
      if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
        out[key] = Math.round(val);
      }
      continue;
    }

    if (key === "watchFs") {
      if (typeof val === "boolean") out.watchFs = val;
      continue;
    }

    if (key === "configurationCache") {
      if (typeof val === "boolean") {
        out.configurationCache = val;
      } else {
        const tok = sanitizeToken(val, TOKEN_MAX_LENGTHS.configurationCache);
        if (tok) out.configurationCache = tok;
      }
      continue;
    }

    if (key === "cache") {
      if (typeof val === "boolean") {
        out.cache = val;
      } else {
        const tok = sanitizeToken(val, TOKEN_MAX_LENGTHS.cache);
        if (tok) out.cache = tok;
      }
      continue;
    }

    if (key === "abi") {
      const abi = sanitizeAbi(val);
      if (abi) out.abi = abi;
      continue;
    }

    if (key === "fingerprint") {
      const fp = sanitizeFingerprint(val);
      if (fp) out.fingerprint = fp;
      continue;
    }

    if (key === "task") {
      const task = sanitizeTask(val);
      if (task) out.task = task;
      continue;
    }

    if (key === "changed") {
      const changed = sanitizeChanged(val);
      if (changed) out.changed = changed;
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(TOKEN_MAX_LENGTHS, key)) {
      const tok = sanitizeToken(val, TOKEN_MAX_LENGTHS[key]);
      if (tok) out[key] = tok;
    }
  }

  return out;
}

function readPackageVersion(projectRoot, pkgName) {
  // Bun can resolve missing packages from its global cache or the network.
  // Diagnostics must only describe packages installed in this checkout.
  let dir = path.resolve(projectRoot);
  while (true) {
    const pkg = readJsonSafe(path.join(dir, "node_modules", pkgName, "package.json"));
    if (pkg) return sanitizeVersion(pkg.version);
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function readGradleWrapperVersion(projectRoot) {
  try {
    const propsPath = path.join(projectRoot, "android", "gradle", "wrapper", "gradle-wrapper.properties");
    if (!fs.existsSync(propsPath)) return null;
    const text = fs.readFileSync(propsPath, "utf8");
    const match = text.match(/gradle-([0-9]+\.[0-9]+(?:\.[0-9]+)?(?:-[a-zA-Z0-9.]+)?)-(?:bin|all)\.zip/);
    return match ? sanitizeVersion(match[1]) : null;
  } catch {
    return null;
  }
}

function readFileSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  } catch {
    return null;
  }
}

function readGradlePluginVersions(projectRoot) {
  let agp = null;
  let kotlin = null;

  const toml = readFileSafe(path.join(projectRoot, "gradle", "libs.versions.toml")) ||
    readFileSafe(path.join(projectRoot, "android", "gradle", "libs.versions.toml"));
  if (toml) {
    const agpMatch = toml.match(/^\s*(?:agp|androidGradlePlugin)\s*=\s*["']([^"']+)["']/m);
    if (agpMatch) agp = sanitizeVersion(agpMatch[1]);
    const kotlinMatch = toml.match(/^\s*kotlin\s*=\s*["']([^"']+)["']/m);
    if (kotlinMatch) kotlin = sanitizeVersion(kotlinMatch[1]);
  }

  const rootGradle =
    readFileSafe(path.join(projectRoot, "android", "build.gradle")) ||
    readFileSafe(path.join(projectRoot, "android", "build.gradle.kts")) ||
    readFileSafe(path.join(projectRoot, "build.gradle")) ||
    readFileSafe(path.join(projectRoot, "build.gradle.kts"));

  if (rootGradle) {
    if (!agp) {
      const m =
        rootGradle.match(/com\.android\.tools\.build:gradle:([0-9][^"'\s)]+)/) ||
        rootGradle.match(/id\s*\(?["']com\.android\.application["']\)?\s+version\s+["']([^"']+)["']/);
      if (m) agp = sanitizeVersion(m[1]);
    }
    if (!kotlin) {
      const m =
        rootGradle.match(/org\.jetbrains\.kotlin:kotlin-gradle-plugin:([0-9][^"'\s)]+)/) ||
        rootGradle.match(/kotlinVersion\s*=\s*["']([^"']+)["']/) ||
        rootGradle.match(/org\.jetbrains\.kotlin\.android["']\)?\s+version\s+["']([^"']+)["']/);
      if (m) kotlin = sanitizeVersion(m[1]);
    }
  }

  return { agp, kotlin };
}

function readPortableCcacheVersion() {
  try {
    const meta = readJsonSafe(path.join(getToolsCacheRoot(), "bin", "ccache.meta.json"));
    if (!meta) return null;
    return sanitizeVersion(meta.version || meta.verifiedVersion || null);
  } catch {
    return null;
  }
}

function collectMetadata(projectRoot) {
  const versions = {};
  const expo = readPackageVersion(projectRoot, "expo");
  const reactNative = readPackageVersion(projectRoot, "react-native");
  const react = readPackageVersion(projectRoot, "react");
  const gradle = readGradleWrapperVersion(projectRoot);
  const { agp, kotlin } = readGradlePluginVersions(projectRoot);
  let cmake = null;
  try {
    const installedCmake = listInstalledCmakeVersions();
    if (installedCmake.length > 0) {
      cmake = sanitizeVersion(installedCmake[0]);
    }
  } catch {
    cmake = null;
  }
  const ccache = readPortableCcacheVersion();

  if (expo) versions.expo = expo;
  if (reactNative) versions.reactNative = reactNative;
  if (react) versions.react = react;
  if (gradle) versions.gradle = gradle;
  if (agp) versions.agp = agp;
  if (kotlin) versions.kotlin = kotlin;
  if (cmake) versions.cmake = cmake;
  if (ccache) versions.ccache = ccache;

  const isBun = Boolean(process.versions && process.versions.bun);
  const runtime = {
    name: isBun ? "bun" : "node",
    version: sanitizeVersion(isBun ? process.versions.bun : process.versions.node) || "unknown",
  };
  if (isBun && process.versions.node) {
    const nodeVer = sanitizeVersion(process.versions.node);
    if (nodeVer) runtime.node = nodeVer;
  }

  return {
    os: {
      platform: process.platform,
      arch: process.arch,
      release: sanitizeVersion(os.release()) || "unknown",
    },
    runtime,
    versions,
  };
}

function formatCompactUtcTimestamp(date = new Date()) {
  return date.toISOString().replace(/[-:.]/g, "");
}

function createUniqueLogFile(dir, startRecord) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = formatCompactUtcTimestamp(new Date(startRecord.ts));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const rand = crypto.randomBytes(4).toString("hex");
    const runId = `${stamp}-${process.pid}-${rand}`;
    const filePath = path.join(dir, `${runId}.jsonl`);
    let fd = null;
    try {
      fd = fs.openSync(filePath, "ax");
      const line = `${JSON.stringify({ ...startRecord, runId })}\n`;
      fs.writeSync(fd, line, undefined, "utf8");
      fs.closeSync(fd);
      fd = null;
      return { filePath, runId };
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close error
        }
      }
      if (err && err.code === "EEXIST") {
        continue;
      }
      throw err;
    }
  }
  throw new Error("Could not allocate unique build log filename");
}

function pruneOldLogs(dir, maxLogs, keepPath) {
  try {
    const resolvedKeep = keepPath ? path.resolve(keepPath) : null;
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
      .map((entry) => path.join(dir, entry.name))
      .sort((a, b) => path.basename(b).localeCompare(path.basename(a)));

    let kept = 0;
    for (const fullPath of files) {
      if (resolvedKeep && path.resolve(fullPath) === resolvedKeep) {
        kept += 1;
        continue;
      }
      if (kept < maxLogs) {
        kept += 1;
      } else {
        try {
          fs.rmSync(fullPath, { force: true });
        } catch {
          // Best-effort cleanup
        }
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

function appendJsonLine(filePath, record) {
  try {
    fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    // Best-effort logging: never disrupt builds
  }
}

function normalizeOutcome(outcome) {
  if (VALID_OUTCOMES.has(outcome)) return outcome;
  return "failed";
}

function startBuild(projectRoot = process.cwd(), command = "unknown") {
  const resolvedRoot = path.resolve(projectRoot || process.cwd());
  const projectId = getProjectId(resolvedRoot);
  const logsDir = path.join(getToolsCacheRoot(), "build-logs", projectId);
  const safeCommand = sanitizeCommand(command);
  const startNs = process.hrtime.bigint();
  let prevNs = startNs;
  let finished = false;
  let writable = false;
  let filePath = path.join(
    logsDir,
    `${formatCompactUtcTimestamp()}-${process.pid}-${crypto.randomBytes(4).toString("hex")}.jsonl`,
  );

  const meta = collectMetadata(resolvedRoot);
  const startRecord = {
    v: SCHEMA_VERSION,
    type: "start",
    ts: new Date().toISOString(),
    projectId,
    command: safeCommand,
    os: meta.os,
    runtime: meta.runtime,
    versions: meta.versions,
  };

  try {
    const created = createUniqueLogFile(logsDir, startRecord);
    filePath = created.filePath;
    writable = true;
    pruneOldLogs(logsDir, getRetentionLimit(), filePath);
    console.log(`[Build Log] ${filePath}`);
  } catch {
    writable = false;
    console.warn("[Build Log] Cannot write history. Check EAK_CACHE_DIR and available disk space.");
  }

  let onExit = null;
  let onSigint = null;
  let onSigterm = null;

  function detachListeners() {
    try {
      if (onExit) {
        process.removeListener("exit", onExit);
        onExit = null;
      }
      if (onSigint) {
        process.removeListener("SIGINT", onSigint);
        onSigint = null;
      }
      if (onSigterm) {
        process.removeListener("SIGTERM", onSigterm);
        onSigterm = null;
      }
    } catch {
      // Ignore cleanup issues
    }
  }

  function writeFinish(outcome, extra = null) {
    if (finished) return;
    finished = true;
    detachListeners();

    if (!writable) return;

    const nowNs = process.hrtime.bigint();
    const elapsedMs = Math.max(0, Math.round(Number(nowNs - startNs) / 1e6));
    const deltaMs = Math.max(0, Math.round(Number(nowNs - prevNs) / 1e6));
    prevNs = nowNs;

    const record = {
      v: SCHEMA_VERSION,
      type: "finish",
      ts: new Date().toISOString(),
      outcome: normalizeOutcome(outcome),
      elapsedMs,
      deltaMs,
    };

    if (extra && typeof extra === "object") {
      if (typeof extra.exitCode === "number" && Number.isFinite(extra.exitCode)) {
        record.exitCode = Math.trunc(extra.exitCode);
      }
      const reason = sanitizeToken(extra.reason, TOKEN_MAX_LENGTHS.reason);
      if (reason) record.reason = reason;
    }

    appendJsonLine(filePath, record);
  }

  function event(stage, fields = {}) {
    if (finished || !writable) return;
    try {
      const nowNs = process.hrtime.bigint();
      const elapsedMs = Math.max(0, Math.round(Number(nowNs - startNs) / 1e6));
      const deltaMs = Math.max(0, Math.round(Number(nowNs - prevNs) / 1e6));
      prevNs = nowNs;

      const safeFields = sanitizeFields(fields);
      const record = {
        v: SCHEMA_VERSION,
        type: "event",
        ts: new Date().toISOString(),
        stage: sanitizeStage(stage),
        elapsedMs,
        deltaMs,
        ...safeFields,
      };
      appendJsonLine(filePath, record);
    } catch {
      // Best-effort logging
    }
  }

  function finish(outcome = "success") {
    writeFinish(outcome);
  }

  if (writable) {
    onExit = (code) => {
      if (finished) return;
      const numericCode = typeof code === "number" ? code : process.exitCode || 0;
      let outcome = "failed";
      if (numericCode === 0) outcome = "success";
      else if (numericCode === 130 || numericCode === 143) outcome = "interrupted";
      writeFinish(outcome, { exitCode: numericCode, reason: "process-exit" });
    };

    const makeSignalHandler = (signal, exitCode) => () => {
      writeFinish("interrupted", { exitCode, reason: signal });
      // Respect any other registered listener (e.g. dev bundler cleanup); otherwise terminate cleanly.
      try {
        if (process.listenerCount(signal) === 0) {
          if (process.platform === "win32") {
            process.exit(exitCode);
          } else {
            process.kill(process.pid, signal);
          }
        }
      } catch {
        // Ignore signal forwarding issues
      }
    };

    onSigint = makeSignalHandler("SIGINT", 130);
    onSigterm = makeSignalHandler("SIGTERM", 143);

    try {
      process.on("exit", onExit);
      process.on("SIGINT", onSigint);
      process.on("SIGTERM", onSigterm);
    } catch {
      detachListeners();
    }
  }

  return {
    file: filePath,
    startedAtMs: Date.parse(startRecord.ts),
    event,
    finish,
  };
}

function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "n/a";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec - mins * 60;
  if (mins < 60) return `${mins}m ${secs.toFixed(1)}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m ${Math.round(secs)}s`;
}

function parseLogFile(filePath) {
  let raw = "";
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  let start = null;
  let finish = null;
  const events = [];
  let malformedLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      malformedLines += 1;
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      malformedLines += 1;
      continue;
    }
    if (parsed.type === "start" && !start) {
      start = parsed;
    } else if (parsed.type === "finish") {
      finish = parsed;
    } else if (parsed.type === "event") {
      events.push(parsed);
    }
  }

  if (!start && !finish && events.length === 0) {
    return null;
  }

  const lastEvent = events.length > 0 ? events[events.length - 1] : null;
  const wallTimeMs = finish && typeof finish.elapsedMs === "number" && finish.elapsedMs >= 0
    ? Math.round(finish.elapsedMs)
    : lastEvent && typeof lastEvent.elapsedMs === "number" && lastEvent.elapsedMs >= 0
      ? Math.round(lastEvent.elapsedMs)
      : 0;

  const outcome = finish
    ? normalizeOutcome(finish.outcome)
    : "incomplete";

  let flavor = null;
  let abi = null;
  let buildType = null;
  let fingerprint = null;
  const changedSet = new Set();
  const changed = [];
  const cache = {
    apk: null,
    compiler: null,
    ccacheHits: null,
    ccacheMisses: null,
    ccacheUncacheable: null,
    watchFs: null,
    configurationCache: null,
  };

  const stageCandidates = [];
  const gradleTaskEntries = [];
  let gradleCounts = {
    total: 0,
    executed: 0,
    fromCache: 0,
    upToDate: 0,
    failed: 0,
  };
  let hasExplicitTaskSummary = false;
  let lastTask = null;
  let failedTask = null;
  let workers = null;
  let nativeConcurrency = null;
  let ninjaJobs = null;
  let ninjaLinkJobs = null;
  let profile = null;

  for (const rawEv of events) {
    const stage = sanitizeStage(rawEv.stage);
    const ev = sanitizeFields(rawEv);
    if (ev.workers !== undefined) workers = ev.workers;
    if (ev.nativeConcurrency !== undefined) nativeConcurrency = ev.nativeConcurrency;
    if (ev.ninjaJobs !== undefined) ninjaJobs = ev.ninjaJobs;
    if (ev.ninjaLinkJobs !== undefined) ninjaLinkJobs = ev.ninjaLinkJobs;
    if (ev.profile) profile = ev.profile;
    const elapsedMs = typeof rawEv.elapsedMs === "number" && Number.isFinite(rawEv.elapsedMs) && rawEv.elapsedMs >= 0
      ? Math.round(rawEv.elapsedMs)
      : null;
    const deltaMs = typeof rawEv.deltaMs === "number" && Number.isFinite(rawEv.deltaMs) && rawEv.deltaMs >= 0
      ? Math.round(rawEv.deltaMs)
      : null;

    if (ev.flavor && !flavor) flavor = ev.flavor;
    if (ev.abi && !abi) abi = ev.abi;
    if (ev.buildType && !buildType) buildType = ev.buildType;
    if (ev.fingerprint) fingerprint = ev.fingerprint;
    if (Array.isArray(ev.changed)) {
      for (const item of ev.changed) {
        if (!changedSet.has(item)) {
          changedSet.add(item);
          changed.push(item);
        }
      }
    }

    if (stage === "apk-cache" && typeof ev.status === "string") {
      cache.apk = ev.status;
    }
    if (ev.cache !== undefined) {
      if (stage === "apk-cache") cache.apk = String(ev.cache);
      else if (stage === "reuse") cache.apk = ev.reason || ev.status;
      else if (ev.cache !== "apk" && ev.cache !== "device") cache.compiler = ev.cache;
    }
    if (ev.ccacheHits !== undefined) cache.ccacheHits = ev.ccacheHits;
    if (ev.ccacheMisses !== undefined) cache.ccacheMisses = ev.ccacheMisses;
    if (ev.ccacheUncacheable !== undefined) cache.ccacheUncacheable = ev.ccacheUncacheable;
    if (ev.watchFs !== undefined) cache.watchFs = ev.watchFs;
    if (ev.configurationCache !== undefined) cache.configurationCache = ev.configurationCache;

    if (stage === "gradle-task-profile") {
      if (ev.task && ev.durationMs) gradleTaskEntries.push({ task: ev.task, durationMs: ev.durationMs });
      continue;
    }
    if (stage === "gradle-task") {
      if (ev.task) lastTask = ev.task;
      if (ev.status === "failed") failedTask = ev.task;
      const taskDuration = ev.durationMs !== undefined ? ev.durationMs : null;
      gradleTaskEntries.push({
        task: ev.task || "unknown",
        status: ev.status || null,
        durationMs: taskDuration,
      });
      if (!hasExplicitTaskSummary) {
        gradleCounts.total += 1;
        if (ev.status === "executed") gradleCounts.executed += 1;
        else if (ev.status === "from-cache" || ev.status === "fromCache") gradleCounts.fromCache += 1;
        else if (ev.status === "up-to-date" || ev.status === "upToDate") gradleCounts.upToDate += 1;
        else if (ev.status === "failed" || ev.status === "error") gradleCounts.failed += 1;
      }
      if (taskDuration !== null && taskDuration > 0) {
        stageCandidates.push({
          stage,
          task: ev.task || null,
          status: ev.status || null,
          reason: ev.reason || null,
          durationMs: taskDuration,
        });
      }
      continue;
    }

    if (
      ev.total !== undefined ||
      ev.executed !== undefined ||
      ev.fromCache !== undefined ||
      ev.upToDate !== undefined
    ) {
      hasExplicitTaskSummary = true;
      if (ev.total !== undefined) gradleCounts.total = ev.total;
      if (ev.executed !== undefined) gradleCounts.executed = ev.executed;
      if (ev.fromCache !== undefined) gradleCounts.fromCache = ev.fromCache;
      if (ev.upToDate !== undefined) gradleCounts.upToDate = ev.upToDate;
    }

    const duration = ev.durationMs !== undefined ? ev.durationMs : deltaMs;
    if (ev.status !== "start" && typeof duration === "number" && duration > 0) {
      stageCandidates.push({
        stage,
        task: ev.task || null,
        status: ev.status || null,
        reason: ev.reason || null,
        durationMs: duration,
        elapsedMs,
        deltaMs,
      });
    }
  }

  const slowStages = stageCandidates
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, MAX_SLOW_STAGES)
    .map((entry) => {
      const sharePct =
        wallTimeMs > 0
          ? Math.min(100, Math.round((entry.durationMs / wallTimeMs) * 1000) / 10)
          : null;
      return {
        stage: entry.stage,
        ...(entry.task ? { task: entry.task } : {}),
        ...(entry.status ? { status: entry.status } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
        durationMs: entry.durationMs,
        sharePct,
      };
    });

  const slowestTasks = gradleTaskEntries
    .filter((t) => typeof t.durationMs === "number" && t.durationMs > 0)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, MAX_SLOW_TASKS);

  const safeVersions = {};
  if (start && start.versions && typeof start.versions === "object" && !Array.isArray(start.versions)) {
    for (const [k, v] of Object.entries(start.versions)) {
      if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(k)) continue;
      const sv = sanitizeVersion(v);
      if (sv) safeVersions[k] = sv;
    }
  }

  return {
    file: path.resolve(filePath),
    runId: start && typeof start.runId === "string"
      ? sanitizeToken(start.runId, 64)
      : path.basename(filePath, ".jsonl"),
    projectId: start && typeof start.projectId === "string"
      ? sanitizeToken(start.projectId, 64)
      : null,
    command: start ? sanitizeCommand(start.command) : "unknown",
    startedAt: start && typeof start.ts === "string" ? start.ts : null,
    finishedAt: finish && typeof finish.ts === "string" ? finish.ts : null,
    outcome,
    exitCode: finish && typeof finish.exitCode === "number" && Number.isFinite(finish.exitCode)
      ? Math.trunc(finish.exitCode)
      : null,
    finishReason: finish ? sanitizeToken(finish.reason, TOKEN_MAX_LENGTHS.reason) : null,
    wallTimeMs,
    profile,
    workers,
    nativeConcurrency,
    ninjaJobs,
    ninjaLinkJobs,
    lastStage: lastEvent ? sanitizeStage(lastEvent.stage) : null,
    lastTask,
    failedTask,
    os:
      start && start.os && typeof start.os === "object"
        ? {
            platform: sanitizeToken(start.os.platform, 24) || "unknown",
            arch: sanitizeToken(start.os.arch, 24) || "unknown",
            release: sanitizeVersion(start.os.release) || "unknown",
          }
        : null,
    runtime:
      start && start.runtime && typeof start.runtime === "object"
        ? {
            name: sanitizeToken(start.runtime.name, 16) || "unknown",
            version: sanitizeVersion(start.runtime.version) || "unknown",
            ...(sanitizeVersion(start.runtime.node) ? { node: sanitizeVersion(start.runtime.node) } : {}),
          }
        : null,
    versions: safeVersions,
    flavor,
    abi,
    buildType,
    fingerprint,
    changed,
    cache,
    gradleTasks: {
      ...gradleCounts,
      slowest: slowestTasks,
    },
    slowStages,
    eventCount: events.length,
    malformedLines,
  };
}

function readBuildLogs(projectRoot = process.cwd()) {
  const dir = getBuildLogsDir(projectRoot);
  if (!fs.existsSync(dir)) return [];

  let entries = [];
  try {
    entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
      .map((entry) => path.join(dir, entry.name))
      .sort((a, b) => path.basename(b).localeCompare(path.basename(a)));
  } catch {
    return [];
  }

  const summaries = [];
  for (const filePath of entries) {
    const summary = parseLogFile(filePath);
    if (summary) summaries.push(summary);
  }

  // Ensure chronological order (newest first) even if synthetic test files use non-timestamp names.
  summaries.sort((a, b) => {
    const ta = a.startedAt || "";
    const tb = b.startedAt || "";
    if (ta !== tb) return tb.localeCompare(ta);
    return path.basename(b.file).localeCompare(path.basename(a.file));
  });

  return summaries;
}

function formatLastSummary(summary, label = "last") {
  const lines = [];
  const outcomePart =
    summary.exitCode !== null
      ? `${summary.outcome} (exit ${summary.exitCode})`
      : summary.outcome;

  lines.push(`Build Summary (${label})`);
  lines.push(`- Project: ${summary.projectId} | Run: ${summary.runId}`);
  lines.push(`- Outcome: ${outcomePart} | Wall time: ${formatDuration(summary.wallTimeMs)}`);
  if (summary.outcome !== "success") {
    if (summary.lastStage) lines.push(`- Last stage: ${summary.lastStage}`);
    if (summary.failedTask) lines.push(`- Failed task: ${summary.failedTask}`);
    else if (summary.lastTask) lines.push(`- Last reported task: ${summary.lastTask}`);
  }
  lines.push(
    `- Command: ${summary.command}${summary.startedAt ? ` | Started: ${summary.startedAt}` : ""}`,
  );

  const variantParts = [];
  if (summary.flavor) variantParts.push(`flavor=${summary.flavor}`);
  if (summary.buildType) variantParts.push(`buildType=${summary.buildType}`);
  if (summary.abi) variantParts.push(`abi=${summary.abi}`);
  if (summary.fingerprint) variantParts.push(`fp=${summary.fingerprint}`);
  if (variantParts.length > 0) {
    lines.push(`- Variant: ${variantParts.join(" ")}`);
  }

  const envParts = [];
  if (summary.os) envParts.push(`${summary.os.platform}/${summary.os.arch}`);
  if (summary.runtime) envParts.push(`${summary.runtime.name} ${summary.runtime.version}`);
  for (const key of ["gradle", "reactNative", "expo", "agp", "kotlin", "cmake", "ccache"]) {
    if (summary.versions && summary.versions[key]) {
      envParts.push(`${key} ${summary.versions[key]}`);
    }
  }
  if (envParts.length > 0) {
    lines.push(`- Env: ${envParts.join(" | ")}`);
  }

  const cacheParts = [];
  if (summary.workers) cacheParts.push(`workers=${summary.workers}`);
  if (summary.nativeConcurrency) cacheParts.push(`native=${summary.nativeConcurrency}`);
  if (summary.ninjaJobs) {
    cacheParts.push(
      summary.ninjaLinkJobs
        ? `ninja=${summary.ninjaJobs}/${summary.ninjaLinkJobs}`
        : `ninja=${summary.ninjaJobs}`,
    );
  } else if (summary.ninjaLinkJobs) {
    cacheParts.push(`ninjaLink=${summary.ninjaLinkJobs}`);
  }
  if (summary.profile) cacheParts.push(`profile=${summary.profile}`);
  if (summary.cache.apk) cacheParts.push(`apk=${summary.cache.apk}`);
  if (summary.cache.compiler !== null) {
    let compilerText = String(summary.cache.compiler);
    const stats = [];
    if (summary.cache.ccacheHits !== null) stats.push(`hits=${summary.cache.ccacheHits}`);
    if (summary.cache.ccacheMisses !== null) stats.push(`misses=${summary.cache.ccacheMisses}`);
    if (summary.cache.ccacheUncacheable !== null) {
      stats.push(`uncacheable=${summary.cache.ccacheUncacheable}`);
    }
    if (stats.length > 0) compilerText += ` (${stats.join(" ")})`;
    cacheParts.push(compilerText);
  } else if (
    summary.cache.ccacheHits !== null ||
    summary.cache.ccacheMisses !== null ||
    summary.cache.ccacheUncacheable !== null
  ) {
    const stats = [];
    if (summary.cache.ccacheHits !== null) stats.push(`hits=${summary.cache.ccacheHits}`);
    if (summary.cache.ccacheMisses !== null) stats.push(`misses=${summary.cache.ccacheMisses}`);
    if (summary.cache.ccacheUncacheable !== null) {
      stats.push(`uncacheable=${summary.cache.ccacheUncacheable}`);
    }
    cacheParts.push(`ccache (${stats.join(" ")})`);
  }
  if (summary.cache.configurationCache !== null) {
    cacheParts.push(`configCache=${summary.cache.configurationCache}`);
  }
  if (summary.cache.watchFs !== null) {
    cacheParts.push(`watchFs=${summary.cache.watchFs}`);
  }
  if (cacheParts.length > 0) {
    lines.push(`- Cache: ${cacheParts.join(" | ")}`);
  }

  if (summary.changed && summary.changed.length > 0) {
    lines.push(`- Changed: ${summary.changed.slice(0, 12).join(", ")}${summary.changed.length > 12 ? ` (+${summary.changed.length - 12} more)` : ""}`);
  }

  if (summary.slowStages && summary.slowStages.length > 0) {
    lines.push("- Slow stages:");
    summary.slowStages.forEach((s, idx) => {
      const label = s.task ? `${s.stage} (${s.task})` : s.stage;
      const pct = s.sharePct !== null ? ` (${s.sharePct}%)` : "";
      const meta = [s.status, s.reason].filter(Boolean).join(", ");
      lines.push(`  ${idx + 1}. ${label}: ${formatDuration(s.durationMs)}${pct}${meta ? ` [${meta}]` : ""}`);
    });
  }

  const gt = summary.gradleTasks;
  if (gt && (gt.total > 0 || gt.executed > 0 || gt.fromCache > 0 || gt.upToDate > 0 || gt.slowest.length > 0)) {
    const counts = [];
    if (gt.total > 0) counts.push(`total=${gt.total}`);
    if (gt.executed > 0) counts.push(`executed=${gt.executed}`);
    if (gt.fromCache > 0) counts.push(`fromCache=${gt.fromCache}`);
    if (gt.upToDate > 0) counts.push(`upToDate=${gt.upToDate}`);
    if (gt.failed > 0) counts.push(`failed=${gt.failed}`);
    lines.push(`- Gradle tasks: ${counts.join(" ")}`);
    for (const t of gt.slowest) {
      lines.push(`  - ${t.task}: ${formatDuration(t.durationMs)}${t.status ? ` [${t.status}]` : ""}`);
    }
  }

  if (summary.malformedLines > 0) {
    lines.push(`- Note: ${summary.malformedLines} truncated/malformed line(s) skipped`);
  }

  lines.push(`- Log: ${path.basename(summary.file)}`);
  return lines.join("\n");
}

function formatHistoryList(projectId, logsDir, summaries) {
  const lines = [`Build History — ${projectId} (${summaries.length} run${summaries.length === 1 ? "" : "s"})`];
  lines.push(`Dir: ${logsDir}`);
  lines.push("");

  const visible = summaries.slice(0, MAX_LIST_ENTRIES);
  for (const s of visible) {
    const when = s.startedAt ? s.startedAt.replace("T", " ").replace(/\.\d+Z$/, "Z") : "unknown-time";
    const slow = s.slowStages && s.slowStages[0]
      ? ` | slow: ${s.slowStages[0].task || s.slowStages[0].stage} ${formatDuration(s.slowStages[0].durationMs)}`
      : "";
    lines.push(
      `  ${s.runId.slice(-8)}  ${when}  ${s.outcome.padEnd(11)}  ${formatDuration(s.wallTimeMs).padStart(8)}  ${s.command}${slow}`,
    );
  }

  if (summaries.length > visible.length) {
    lines.push(`  ... and ${summaries.length - visible.length} older run(s)`);
  }
  lines.push("");
  lines.push("Tip: run `history --last` for a concise agent summary, or `history --json` for machine-readable output.");
  return lines.join("\n");
}

function printHistory(projectRoot = process.cwd(), parsed = {}) {
  const resolvedRoot = path.resolve(projectRoot || process.cwd());
  const flags = parsed && parsed.flags instanceof Set ? parsed.flags : new Set();
  const isJson = flags.has("--json");
  const id = parsed.positionals?.[1];
  const isLast = flags.has("--last") || Boolean(id);
  const projectId = getProjectId(resolvedRoot);
  const logDir = path.join(getToolsCacheRoot(), "build-logs", projectId);
  let summaries = readBuildLogs(resolvedRoot);
  if (id) {
    summaries = summaries.filter((s) => s.runId === id || s.runId.slice(-8) === id);
    if (summaries.length !== 1) throw new Error("Choose one build ID from history.");
  }

  if (isJson) {
    if (isLast) {
      const payload = {
        projectId,
        logDir,
        build: summaries[0] || null,
      };
      console.log(JSON.stringify(payload, null, 2));
      return payload;
    }
    const payload = {
      projectId,
      logDir,
      count: summaries.length,
      builds: summaries,
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  }

  if (summaries.length === 0) {
    console.log(`No build logs found for ${projectId} (${logDir}).`);
    return null;
  }

  if (isLast) {
    const text = formatLastSummary(summaries[0], id || "last");
    console.log(text);
    return summaries[0];
  }

  console.log(formatHistoryList(projectId, logDir, summaries));
  return summaries;
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_MAX_LOGS,
  ALLOWED_FIELDS,
  getProjectId,
  getBuildLogsDir,
  getRetentionLimit,
  sanitizeCommand,
  sanitizeFields,
  sanitizeSourceIdentifier,
  sanitizeTask,
  sanitizeVersion,
  collectMetadata,
  readBuildLogs,
  parseLogFile,
  formatDuration,
  formatLastSummary,
  startBuild,
  printHistory,
};
