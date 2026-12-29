/**
 * lib/tools.cjs
 *
 * Android SDK, Ninja long-path check (>= 1.12.1), cross-repo compiler cache
 * resolution (ccache with CCACHE_NOHASHDIR + CCACHE_BASEDIR preferred over sccache),
 * Dev Drive (ReFS) detection, and portable ccache installer using built-in fetch()
 * (works natively in both Node 18+ and Bun).
 */

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");

const MIN_NINJA_VERSION = "1.12.1";
const TARGET_NINJA_VERSION = process.env.NINJA_VERSION?.trim() || "1.13.2";
const DEFAULT_CCACHE_VERSION = process.env.CCACHE_VERSION?.trim() || "4.14.4";
const PRIVATE_WRAPPER_FLAG = "--__kerf-gradle-wrapper__";
const MAX_TASK_NAME_LEN = 120;
const MAX_LINE_LEN = 2048;
const MAX_SIDE_EVENTS = 2500;

const volumeFsCache = new Map();

function getToolsCacheRoot() {
  const explicit =
    process.env.EAK_CACHE_DIR?.trim() || process.env.EXPO_ANDROID_KIT_CACHE_DIR?.trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  if (process.env.XDG_CACHE_HOME?.trim()) {
    return path.join(path.resolve(process.env.XDG_CACHE_HOME.trim()), "expo-android-kit");
  }
  return path.join(os.homedir(), ".cache", "expo-android-kit");
}

function getDefaultCcacheDir() {
  if (process.env.CCACHE_DIR?.trim()) {
    return path.resolve(process.env.CCACHE_DIR.trim());
  }
  return path.join(getToolsCacheRoot(), "ccache");
}

function getPortableCcachePath() {
  const exe = process.platform === "win32" ? "ccache.exe" : "ccache";
  return path.join(getToolsCacheRoot(), "bin", exe);
}

function resolveExistingRealPath(targetPath) {
  const resolved = path.resolve(targetPath);
  let cursor = resolved;
  while (true) {
    if (fs.existsSync(cursor)) {
      try {
        return fs.realpathSync(cursor);
      } catch {
        return cursor;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return resolved;
    cursor = parent;
  }
}

function getVolumeFileSystem(targetPath) {
  if (process.platform !== "win32" || !targetPath) return null;
  const resolved = resolveExistingRealPath(targetPath);
  const driveMatch = resolved.match(/^([A-Za-z]):/);
  if (!driveMatch) return null;
  const driveLetter = driveMatch[1].toUpperCase();
  if (volumeFsCache.has(driveLetter)) return volumeFsCache.get(driveLetter);

  let fsName = null;
  try {
    // Fast non-elevated .NET DriveInfo check (~300ms vs ~4.7s for CIM Get-Volume).
    const driveRes = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `[System.IO.DriveInfo]::new('${driveLetter}').DriveFormat`,
      ],
      {
        encoding: "utf8",
        timeout: 5000,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const driveOut = String(driveRes.stdout || "").trim();
    if (driveRes.status === 0 && driveOut && /^[A-Za-z0-9]+$/.test(driveOut)) {
      fsName = driveOut;
    }
  } catch {
    fsName = null;
  }

  if (!fsName) {
    try {
      // Fallback to Get-Volume with generous timeout for virtual/Dev Drive setups.
      const res = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(Get-Volume -DriveLetter '${driveLetter}').FileSystemType`,
        ],
        {
          encoding: "utf8",
          timeout: 8000,
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      const out = String(res.stdout || "").trim();
      if (res.status === 0 && out && /^[A-Za-z0-9]+$/.test(out)) {
        fsName = out;
      }
    } catch {
      fsName = null;
    }
  }

  if (fsName) {
    volumeFsCache.set(driveLetter, fsName);
  }
  return fsName;
}

function isDevDrivePath(targetPath) {
  const fsName = getVolumeFileSystem(targetPath);
  return Boolean(fsName && fsName.toUpperCase() === "REFS");
}

function findAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Android", "Sdk") : null,
    path.join(os.homedir(), "Android", "Sdk"),
    path.join(os.homedir(), "Library", "Android", "sdk"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.existsSync(path.join(candidate, "platform-tools"))) {
      return candidate;
    }
  }
  return null;
}

function parseSemver(version) {
  const match = String(version || "").match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10) || 0,
    Number.parseInt(match[2], 10) || 0,
    Number.parseInt(match[3], 10) || 0,
  ];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return String(a).localeCompare(String(b));
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function listInstalledCmakeVersions(sdkPath = findAndroidSdk()) {
  if (!sdkPath) return [];
  const cmakeRoot = path.join(sdkPath, "cmake");
  if (!fs.existsSync(cmakeRoot)) return [];

  const exe = process.platform === "win32" ? "cmake.exe" : "cmake";
  return fs
    .readdirSync(cmakeRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(cmakeRoot, name, "bin", exe)))
    .sort((a, b) => compareSemver(b, a));
}

function resolveCmakeVersion(sdkPath = findAndroidSdk()) {
  const requested = process.env.CMAKE_VERSION?.trim();
  const installed = listInstalledCmakeVersions(sdkPath);
  if (requested && installed.includes(requested)) {
    return requested;
  }
  return installed[0] || requested || "3.22.1";
}

function getExecutableVersion(exePath, args = ["--version"]) {
  try {
    const result = spawnSync(exePath, args, {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = (result.stdout || result.stderr || "").trim();
    return out.split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

function getNinjaVersion(ninjaPath) {
  const line = getExecutableVersion(ninjaPath, ["--version"]);
  return line ? line.trim() : null;
}

function findExecutableOnPath(name) {
  const cmd = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(cmd, [name], {
    encoding: "utf8",
    timeout: 3000,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0 || !result.stdout) {
    return null;
  }
  return (
    result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || null
  );
}

function buildCcacheEnv(baseEnv = process.env, { projectRoot = null } = {}) {
  const ccacheDir = baseEnv.CCACHE_DIR?.trim() || getDefaultCcacheDir();
  const env = {
    CCACHE_SLOPPINESS:
      baseEnv.CCACHE_SLOPPINESS || "pch_defines,time_macros,include_file_mtime,include_file_ctime",
    CCACHE_COMPRESS: baseEnv.CCACHE_COMPRESS || "true",
    CCACHE_COMPRESSLEVEL: baseEnv.CCACHE_COMPRESSLEVEL || "6",
    CCACHE_MAXSIZE: baseEnv.CCACHE_MAXSIZE || "5G",
    CCACHE_NOHASHDIR: baseEnv.CCACHE_NOHASHDIR || "true",
    CCACHE_DIR: ccacheDir,
  };
  if (projectRoot && !baseEnv.CCACHE_BASEDIR) {
    env.CCACHE_BASEDIR = path.resolve(projectRoot);
  }
  return env;
}

function makeLauncher(name, launcherPath, { projectRoot = null } = {}) {
  if (name === "ccache") {
    return {
      name: "ccache",
      path: launcherPath,
      version: getExecutableVersion(launcherPath, ["--version"]),
      env: buildCcacheEnv(process.env, { projectRoot }),
    };
  }
  return {
    name: "sccache",
    path: launcherPath,
    version: getExecutableVersion(launcherPath, ["--version"]),
    env: {},
  };
}

function resolveCcacheReleaseAsset(version) {
  const { platform, arch } = process;
  if (platform === "win32") {
    if (arch === "x64") return { asset: `ccache-${version}-windows-x86_64.zip`, format: "zip", exe: "ccache.exe" };
    if (arch === "arm64") return { asset: `ccache-${version}-windows-aarch64.zip`, format: "zip", exe: "ccache.exe" };
    return null;
  }
  if (platform === "darwin") {
    return { asset: `ccache-${version}-darwin.tar.gz`, format: "tar.gz", exe: "ccache" };
  }
  if (platform === "linux") {
    if (arch === "x64") return { asset: `ccache-${version}-linux-x86_64-musl-static.tar.gz`, format: "tar.gz", exe: "ccache" };
    if (arch === "arm64") return { asset: `ccache-${version}-linux-aarch64-musl-static.tar.gz`, format: "tar.gz", exe: "ccache" };
    return null;
  }
  return null;
}

function getPortableCcacheMetaPath() {
  return path.join(getToolsCacheRoot(), "bin", "ccache.meta.json");
}

async function downloadFile(url, destPath, timeoutMs = 90000) {
  if (!url.startsWith("https://")) {
    throw new Error(`Refusing non-HTTPS download: ${url}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "expo-android-kit" },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${url}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestCcacheVersion() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch("https://api.github.com/repos/ccache/ccache/releases/latest", {
      signal: controller.signal,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "expo-android-kit",
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const match = String(data?.tag_name || "").match(/^v?(\d+\.\d+\.\d+)$/);
    return match ? match[1] : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractArchive(archivePath, extractDir, format) {
  fs.mkdirSync(extractDir, { recursive: true });
  if (format === "zip") {
    // Windows 10/11 ships bsdtar (`tar.exe`) which extracts .zip natively without PowerShell interpolation.
    const tarRes = spawnSync("tar", ["-xf", archivePath, "-C", extractDir], {
      encoding: "utf8",
      timeout: 60000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (tarRes.status === 0) return;

    if (process.platform === "win32") {
      const psRes = spawnSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "Expand-Archive -LiteralPath $env:EAK_ARC_SRC -DestinationPath $env:EAK_ARC_DST -Force",
        ],
        {
          encoding: "utf8",
          timeout: 60000,
          env: { ...process.env, EAK_ARC_SRC: archivePath, EAK_ARC_DST: extractDir },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      if (psRes.status === 0) return;
      throw new Error(psRes.stderr?.trim() || "Failed to extract zip archive");
    }
    throw new Error(tarRes.stderr?.trim() || "Failed to extract zip archive");
  }

  const tarRes = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
    encoding: "utf8",
    timeout: 60000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (tarRes.status !== 0) {
    throw new Error(tarRes.stderr?.trim() || "Failed to extract tar.gz archive");
  }
}

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
      return fullPath;
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursive(fullPath, targetName);
      if (nested) return nested;
    }
  }
  return null;
}

async function installPortableCcache({ version = DEFAULT_CCACHE_VERSION, latest = false } = {}) {
  let targetVersion = version;
  if (latest) {
    const fetched = await fetchLatestCcacheVersion();
    if (fetched) {
      targetVersion = fetched;
    }
  }

  const release = resolveCcacheReleaseAsset(targetVersion);
  if (!release) {
    const hint =
      process.platform === "darwin"
        ? "Install ccache via Homebrew: brew install ccache"
        : "Install ccache via your package manager (e.g. apt/dnf/pacman)";
    return { installed: false, reason: "unsupported-arch", message: hint };
  }

  const binDir = path.join(getToolsCacheRoot(), "bin");
  const targetExe = path.join(binDir, release.exe);
  const tempRoot = path.join(getToolsCacheRoot(), "tmp-ccache");
  const archivePath = path.join(tempRoot, release.asset);
  const extractDir = path.join(tempRoot, "extracted");
  const url = `https://github.com/ccache/ccache/releases/download/v${targetVersion}/${release.asset}`;

  fs.mkdirSync(binDir, { recursive: true });
  fs.rmSync(tempRoot, { recursive: true, force: true });

  try {
    console.log(`[Android Tools] Downloading portable ccache v${targetVersion} (${release.asset})...`);
    await downloadFile(url, archivePath, 120000);
    extractArchive(archivePath, extractDir, release.format);

    const extractedExe = findFileRecursive(extractDir, release.exe);
    if (!extractedExe) {
      throw new Error(`${release.exe} was not found inside downloaded archive`);
    }

    fs.copyFileSync(extractedExe, targetExe);
    if (process.platform !== "win32") {
      fs.chmodSync(targetExe, 0o755);
    }

    const verifiedVersion = getExecutableVersion(targetExe, ["--version"]);
    if (!verifiedVersion) {
      throw new Error(`Downloaded ${release.exe} failed --version check`);
    }

    const ccacheDir = getDefaultCcacheDir();
    fs.mkdirSync(ccacheDir, { recursive: true });
    fs.writeFileSync(
      getPortableCcacheMetaPath(),
      JSON.stringify({ version: targetVersion, verifiedVersion, installedAt: new Date().toISOString() }, null, 2) + "\n",
      "utf8",
    );

    console.log(`[Android Tools] Installed portable ${verifiedVersion} -> ${targetExe}`);
    return { installed: true, path: targetExe, version: verifiedVersion, targetVersion };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function resolveCompilerCacheLauncher({ autoInstall = false, projectRoot = null } = {}) {
  const forced = process.env.ANDROID_CMAKE_CACHE?.trim().toLowerCase();
  if (forced === "none" || forced === "off" || forced === "0" || forced === "false") {
    return null;
  }

  if (forced === "sccache") {
    const found = findExecutableOnPath("sccache");
    if (!found) {
      console.warn("[Android Tools] ANDROID_CMAKE_CACHE=sccache requested, but sccache was not found on PATH.");
      return null;
    }
    return makeLauncher("sccache", found, { projectRoot });
  }

  const allowAuto =
    autoInstall &&
    process.env.EAK_NO_AUTO_CCACHE !== "1" &&
    process.env.EXPO_ANDROID_KIT_NO_AUTO_CCACHE !== "1" &&
    process.env.CI !== "true";

  // 1. System ccache on PATH takes priority.
  const onPath = findExecutableOnPath("ccache");
  if (onPath) {
    return makeLauncher("ccache", onPath, { projectRoot });
  }

  // 2. Portable ccache in tools cache dir (auto-upgrades if kit bumps DEFAULT_CCACHE_VERSION).
  const portable = getPortableCcachePath();
  if (fs.existsSync(portable)) {
    if (allowAuto) {
      const currentVer = getExecutableVersion(portable, ["--version"]);
      if (currentVer && compareSemver(currentVer, DEFAULT_CCACHE_VERSION) < 0) {
        try {
          await installPortableCcache({ version: DEFAULT_CCACHE_VERSION });
        } catch (err) {
          console.warn(
            `[Android Tools] Could not auto-upgrade portable ccache (${err.message}). Keeping existing binary.`,
          );
        }
      }
    }
    return makeLauncher("ccache", portable, { projectRoot });
  }

  // 3. Zero-setup cross-platform auto-bootstrap on first build.
  if (allowAuto && resolveCcacheReleaseAsset(DEFAULT_CCACHE_VERSION)) {
    try {
      const installed = await installPortableCcache({ version: DEFAULT_CCACHE_VERSION });
      if (installed.installed && installed.path) {
        return makeLauncher("ccache", installed.path, { projectRoot });
      }
    } catch (err) {
      console.warn(
        `[Android Tools] Portable ccache auto-install skipped (${err.message}). Continuing without it...`,
      );
    }
  }

  if (forced === "ccache") {
    console.warn(
      "[Android Tools] ANDROID_CMAKE_CACHE=ccache requested, but ccache was not found. Run `doctor --install-ccache`.",
    );
    return null;
  }

  // 4. Fallback to sccache on PATH if ccache is unavailable.
  const sccachePath = findExecutableOnPath("sccache");
  if (sccachePath) {
    return makeLauncher("sccache", sccachePath, { projectRoot });
  }
  return null;
}

function getCompilerLauncherGradleArgs(launcher) {
  if (!launcher) return [];
  if (process.platform === "win32" && /\s/.test(launcher.path)) {
    return [];
  }
  return [`-PandroidCompilerLauncher=${launcher.path}`];
}

function getCcacheStats(launcher) {
  if (!launcher || launcher.name !== "ccache") return null;
  try {
    const result = spawnSync(launcher.path, ["-s"], {
      env: { ...process.env, ...launcher.env },
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.status !== 0) return null;
    return (result.stdout || "").trim();
  } catch {
    return null;
  }
}

async function downloadAndInstallNinjaWin(ninjaPath, targetVersion) {
  const dir = path.dirname(ninjaPath);
  const zipPath = path.join(dir, `ninja-${targetVersion}-temp.zip`);
  const url = `https://github.com/ninja-build/ninja/releases/download/v${targetVersion}/ninja-win.zip`;
  try {
    await downloadFile(url, zipPath, 60000);
    const backupPath = `${ninjaPath}.bak`;
    if (fs.existsSync(ninjaPath) && !fs.existsSync(backupPath)) {
      fs.copyFileSync(ninjaPath, backupPath);
    }
    extractArchive(zipPath, dir, "zip");
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
}

async function ensureAndroidTools() {
  if (process.platform !== "win32") {
    return { ok: true };
  }

  try {
    const sdkPath = findAndroidSdk();
    if (!sdkPath) {
      return { ok: false, reason: "sdk-not-found" };
    }

    const cmake322Ninja = path.join(sdkPath, "cmake", "3.22.1", "bin", "ninja.exe");
    if (!fs.existsSync(cmake322Ninja)) {
      return { ok: true, sdkPath };
    }

    const currentVersion = getNinjaVersion(cmake322Ninja);
    if (currentVersion && compareSemver(currentVersion, MIN_NINJA_VERSION) >= 0) {
      return { ok: true, sdkPath, ninjaVersion: currentVersion };
    }

    const newerVersions = listInstalledCmakeVersions(sdkPath).filter((v) => v !== "3.22.1");
    for (const ver of newerVersions) {
      const candidate = path.join(sdkPath, "cmake", ver, "bin", "ninja.exe");
      if (!fs.existsSync(candidate)) continue;
      const candVer = getNinjaVersion(candidate);
      if (candVer && compareSemver(candVer, MIN_NINJA_VERSION) >= 0) {
        const backupPath = `${cmake322Ninja}.bak`;
        if (!fs.existsSync(backupPath)) {
          fs.copyFileSync(cmake322Ninja, backupPath);
        }
        fs.copyFileSync(candidate, cmake322Ninja);
        console.log(
          `[Android Tools] Upgraded CMake 3.22.1 Ninja to ${candVer} from CMake ${ver} (long-path aware).`,
        );
        return { ok: true, sdkPath, ninjaVersion: candVer, upgraded: true };
      }
    }

    console.log(
      `[Android Tools] Older Ninja detected (${currentVersion || "unknown"}). Installing Ninja v${TARGET_NINJA_VERSION}...`,
    );
    await downloadAndInstallNinjaWin(cmake322Ninja, TARGET_NINJA_VERSION);
    const updatedVersion = getNinjaVersion(cmake322Ninja);
    console.log(`[Android Tools] Installed Ninja ${updatedVersion || TARGET_NINJA_VERSION} for CMake 3.22.1.`);
    return { ok: true, sdkPath, ninjaVersion: updatedVersion, upgraded: true };
  } catch (error) {
    console.warn(`[Android Tools] Could not auto-patch ninja.exe (${error.message}). Continuing...`);
    return { ok: false, error: error.message };
  }
}

function getDefenderExclusionSnippet(projectRoot) {
  const sdkPath =
    findAndroidSdk() ||
    path.join(process.env.LOCALAPPDATA || "C:\\Users\\<you>\\AppData\\Local", "Android", "Sdk");
  const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");
  const ccacheDir = getDefaultCcacheDir();
  const candidates = [...new Set([projectRoot, sdkPath, gradleHome, ccacheDir].filter(Boolean))];
  const nonDevDrive = candidates.filter((p) => !isDevDrivePath(p));
  if (nonDevDrive.length === 0) {
    return null;
  }
  return `Add-MpPreference -ExclusionPath ${nonDevDrive.map((p) => `"${p}"`).join(", ")}`;
}

const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const TASK_NAME_RE = /^:?[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*(?:\[[A-Za-z0-9_,.-]+\])?$/;
const TASK_LINE_RE =
  /^> Task\s+(:?[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*(?:\[[A-Za-z0-9_,.-]+\])?)(?:\s+(UP-TO-DATE|FROM-CACHE|FAILED|SKIPPED|NO-SOURCE))?\s*$/;
const SUMMARY_LINE_RE = /(\d+)\s+actionable tasks?:\s*(.+)$/i;
const WATCH_FS_ERROR_RE =
  /couldn't add watch|error_invalid_function|unable to watch the file system/i;
const CCACHE_UNCACHEABLE_IDS = new Set([
  "autoconf_test",
  "bad_compiler_arguments",
  "called_for_link",
  "called_for_preprocessing",
  "compile_failed",
  "compiler_produced_no_output",
  "compiler_produced_empty_output",
  "compiler_produced_stdout",
  "could_not_use_modules",
  "could_not_use_precompiled_header",
  "disabled",
  "multiple_source_files",
  "no_input_file",
  "output_to_stdout",
  "preprocessor_error",
  "recache",
  "unsupported_code_directive",
  "unsupported_compiler_option",
  "unsupported_environment_variable",
  "unsupported_source_encoding",
  "unsupported_source_language",
]);
const ALLOWED_STATUS_VALUES = new Set([
  "start",
  "progress",
  "ok",
  "error",
  "retry",
  "executed",
  "from-cache",
  "up-to-date",
  "failed",
  "skipped",
  "no-source",
]);
const ALLOWED_REASON_VALUES = new Set([
  "exit-nonzero",
  "signal",
  "spawn-error",
  "watch-fs-error",
  "watch-fs-fallback",
  "task-failed",
  "build-failed",
]);
const ALLOWED_CACHE_VALUES = new Set(["ccache", "sccache", "none"]);
const ALLOWED_STAGE_VALUES = new Set(["gradle", "gradle-task"]);
const ALLOWED_PROFILE_VALUES = new Set(["enabled", "disabled"]);
const ALLOWED_CONFIG_CACHE_VALUES = new Set([
  "reused",
  "stored",
  "updated",
  "discarded",
  "disabled",
  "incompatible",
]);

function stripAnsi(text) {
  return String(text || "").replace(ANSI_ESCAPE_RE, "");
}

function sanitizeTaskName(raw) {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TASK_NAME_LEN) return undefined;
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("@")) return undefined;
  if (!TASK_NAME_RE.test(trimmed)) return undefined;
  return trimmed;
}

function toNonNegInt(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

function sanitizeTraceFields(fields) {
  if (!fields || typeof fields !== "object") return {};
  const out = {};
  if (ALLOWED_STATUS_VALUES.has(fields.status)) out.status = fields.status;
  if (ALLOWED_REASON_VALUES.has(fields.reason)) out.reason = fields.reason;
  if (ALLOWED_CACHE_VALUES.has(fields.cache)) out.cache = fields.cache;
  if (ALLOWED_PROFILE_VALUES.has(fields.profile)) out.profile = fields.profile;
  else if (typeof fields.profile === "boolean") out.profile = fields.profile ? "enabled" : "disabled";
  const workers = toNonNegInt(fields.workers);
  if (workers !== undefined && workers > 0) out.workers = workers;
  const task = sanitizeTaskName(fields.task);
  if (task) out.task = task;
  for (const key of [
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
  ]) {
    const val = toNonNegInt(fields[key]);
    if (val !== undefined) out[key] = val;
  }
  if (typeof fields.watchFs === "boolean") out.watchFs = fields.watchFs;
  if (ALLOWED_CONFIG_CACHE_VALUES.has(fields.configurationCache)) {
    out.configurationCache = fields.configurationCache;
  }
  return out;
}

function appendJsonlEvent(filePath, stage, fields, timing = null) {
  if (!filePath || typeof filePath !== "string" || !path.isAbsolute(filePath)) return;
  try {
    const safeStage = ALLOWED_STAGE_VALUES.has(stage) ? stage : "gradle";
    const sanitized = sanitizeTraceFields(fields);
    const payload = {
      v: 1,
      type: "event",
      ts: new Date().toISOString(),
      stage: safeStage,
      ...(timing && typeof timing.elapsedMs === "number" ? { elapsedMs: timing.elapsedMs } : {}),
      ...(timing && typeof timing.deltaMs === "number" ? { deltaMs: timing.deltaMs } : {}),
      ...sanitized,
    };
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch {
    // Logging must never break Gradle execution.
  }
}

function parsePositiveIntString(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function isDisabledConcurrencyValue(raw) {
  const trimmed = String(raw ?? "").trim().toLowerCase();
  return trimmed === "0" || trimmed === "off" || trimmed === "false" || trimmed === "disabled";
}

function computeAdaptiveConcurrency(env = process.env, host = null) {
  const availCpus =
    typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus()?.length;
  const logicalCpus = Math.max(1, Math.trunc(Number(host?.logicalCpus) || availCpus || 4));
  const totalMemBytes = Number(host?.totalMemBytes) || os.totalmem() || 8 * 1024 ** 3;
  const totalMemGiB = totalMemBytes / (1024 ** 3);
  const arch = String(host?.arch || process.arch || "x64").toLowerCase();
  const isArm = arch.includes("arm") || arch.includes("aarch");

  // Keep these formulas aligned with the Groovy fallback in plugin/cmake-cache.cjs.
  const cpuWorkersCap = logicalCpus <= 4 ? Math.max(2, logicalCpus) : Math.max(4, logicalCpus - 2);
  const ramWorkersCap = Math.max(2, Math.floor((totalMemGiB - 4) / 3));
  const autoGradleWorkers = Math.max(2, Math.min(12, Math.min(cpuWorkersCap, ramWorkersCap)));

  const autoNativeConcurrency =
    logicalCpus >= 24 && totalMemGiB >= 48
      ? 3
      : logicalCpus >= 13 && totalMemGiB >= 28
        ? 2
        : 1;

  const cppCpuBudget = isArm
    ? Math.max(2, logicalCpus - (logicalCpus >= 8 ? 2 : 1))
    : Math.max(2, Math.round(logicalCpus * 0.75));
  const cppRamBudget = Math.max(2, Math.floor((totalMemGiB - 4) / 1.5));
  const totalCompileBudget = Math.max(2, Math.min(cppCpuBudget, cppRamBudget));

  const globalOff = isDisabledConcurrencyValue(env?.EAK_CONCURRENCY);
  const resolveKnob = (raw, autoVal) => {
    if (isDisabledConcurrencyValue(raw)) return { value: null, disabled: true };
    const parsed = parsePositiveIntString(raw);
    if (parsed !== null) return { value: parsed, disabled: false };
    if (globalOff) return { value: null, disabled: true };
    return { value: autoVal, disabled: false };
  };

  const gradleWorkersKnob = resolveKnob(env?.EAK_GRADLE_WORKERS, autoGradleWorkers);
  const nativeKnob = resolveKnob(env?.EAK_NATIVE_CONCURRENCY, autoNativeConcurrency);

  const effectiveNativeForNinja = nativeKnob.value !== null ? nativeKnob.value : autoNativeConcurrency;
  const derivedCompileJobs = Math.max(2, Math.floor(totalCompileBudget / effectiveNativeForNinja));
  const derivedLinkJobs = totalMemGiB >= 16 && derivedCompileJobs >= 5 ? 2 : 1;

  const ninjaCompileKnob = resolveKnob(env?.EAK_NINJA_JOBS, derivedCompileJobs);
  const ninjaLinkKnob = resolveKnob(env?.EAK_NINJA_LINK_JOBS, derivedLinkJobs);

  return {
    gradleWorkers: gradleWorkersKnob.value,
    nativeConcurrency: nativeKnob.value,
    ninjaCompileJobs: ninjaCompileKnob.value,
    ninjaLinkJobs: ninjaLinkKnob.value,
    disabled: {
      gradleWorkers: gradleWorkersKnob.disabled,
      nativeConcurrency: nativeKnob.disabled,
      ninjaCompileJobs: ninjaCompileKnob.disabled,
      ninjaLinkJobs: ninjaLinkKnob.disabled,
    },
    host: {
      logicalCpus,
      totalMemGiB: Math.round(totalMemGiB * 10) / 10,
      arch,
    },
  };
}

function detectCompilerCacheKind(args, env) {
  const launcherCandidates = [];
  if (env && typeof env.ANDROID_COMPILER_LAUNCHER === "string" && env.ANDROID_COMPILER_LAUNCHER.trim()) {
    launcherCandidates.push(env.ANDROID_COMPILER_LAUNCHER.trim());
  }
  if (Array.isArray(args)) {
    for (const arg of args) {
      if (typeof arg === "string" && arg.startsWith("-PandroidCompilerLauncher=")) {
        launcherCandidates.push(arg.slice("-PandroidCompilerLauncher=".length).trim());
      }
    }
  }
  for (const candidate of launcherCandidates) {
    const base = path.basename(candidate.replace(/\\/g, "/")).toLowerCase();
    if (base.includes("ccache")) return "ccache";
    if (base.includes("sccache")) return "sccache";
  }
  return "none";
}

function inspectGradleArgs(args) {
  let hasWatchFsFlag = false;
  let watchFs = null;
  let explicitWatchFsTrue = false;
  let hasWorkersFlag = false;
  let workers = undefined;
  let hasProfileFlag = false;
  let hasNativeConcurrencyProp = false;
  let nativeConcurrency = undefined;
  let hasCmakeCompileJobsProp = false;
  let ninjaJobs = undefined;
  let hasCmakeLinkJobsProp = false;
  let ninjaLinkJobs = undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? "");
    if (arg === "--watch-fs") {
      hasWatchFsFlag = true;
      watchFs = true;
      explicitWatchFsTrue = true;
    } else if (arg === "--no-watch-fs") {
      hasWatchFsFlag = true;
      watchFs = false;
      explicitWatchFsTrue = false;
    } else if (arg === "-Dorg.gradle.vfs.watch=true") {
      hasWatchFsFlag = true;
      watchFs = true;
      explicitWatchFsTrue = true;
    } else if (arg === "-Dorg.gradle.vfs.watch=false") {
      hasWatchFsFlag = true;
      watchFs = false;
      explicitWatchFsTrue = false;
    } else if (arg === "--profile") {
      hasProfileFlag = true;
    } else if (arg === "--max-workers") {
      hasWorkersFlag = true;
      const next = parsePositiveIntString(args[i + 1]);
      if (next !== null) workers = next;
    } else if (arg.startsWith("--max-workers=")) {
      hasWorkersFlag = true;
      const parsed = parsePositiveIntString(arg.slice("--max-workers=".length));
      if (parsed !== null) workers = parsed;
    } else if (arg.startsWith("-Dorg.gradle.workers.max=")) {
      hasWorkersFlag = true;
      const parsed = parsePositiveIntString(arg.slice("-Dorg.gradle.workers.max=".length));
      if (parsed !== null) workers = parsed;
    } else if (arg.startsWith("-PandroidNativeBuildConcurrency=")) {
      hasNativeConcurrencyProp = true;
      const parsed = parsePositiveIntString(arg.slice("-PandroidNativeBuildConcurrency=".length));
      if (parsed !== null) nativeConcurrency = parsed;
    } else if (arg.startsWith("-PandroidCmakeCompileJobs=")) {
      hasCmakeCompileJobsProp = true;
      const parsed = parsePositiveIntString(arg.slice("-PandroidCmakeCompileJobs=".length));
      if (parsed !== null) ninjaJobs = parsed;
    } else if (arg.startsWith("-PandroidCmakeLinkJobs=")) {
      hasCmakeLinkJobsProp = true;
      const parsed = parsePositiveIntString(arg.slice("-PandroidCmakeLinkJobs=".length));
      if (parsed !== null) ninjaLinkJobs = parsed;
    }
  }

  return {
    hasWatchFsFlag,
    watchFs,
    explicitWatchFsTrue,
    hasWorkersFlag,
    workers,
    hasProfileFlag,
    hasNativeConcurrencyProp,
    nativeConcurrency,
    hasCmakeCompileJobsProp,
    ninjaJobs,
    hasCmakeLinkJobsProp,
    ninjaLinkJobs,
  };
}

function parseCcacheStatsLog(statsLogPath) {
  if (!statsLogPath || !fs.existsSync(statsLogPath)) return null;
  try {
    const raw = fs.readFileSync(statsLogPath, "utf8");
    const lines = raw.split(/\r?\n/);
    let hits = 0;
    let misses = 0;
    let uncacheable = 0;
    let matchedAny = false;

    for (const line of lines) {
      const trimmed = line.trim();
      // Comment lines (`# <input_file>`) carry source paths and must be ignored.
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (trimmed === "direct_cache_hit" || trimmed === "preprocessed_cache_hit") {
        hits += 1;
        matchedAny = true;
      } else if (trimmed === "cache_miss") {
        misses += 1;
        matchedAny = true;
      } else if (CCACHE_UNCACHEABLE_IDS.has(trimmed)) {
        uncacheable += 1;
        matchedAny = true;
      }
    }

    if (!matchedAny) return null;
    return {
      ccacheHits: hits,
      ccacheMisses: misses,
      ccacheUncacheable: uncacheable,
    };
  } catch {
    return null;
  }
}

function quoteCmdBatchArg(arg) {
  const str = String(arg);
  if (/[\0\r\n"%]/.test(str)) {
    throw new Error("Unsafe Windows Gradle argument");
  }
  if (!str) return '""';
  // Neutralize spaces and cmd.exe metacharacters when invoking gradlew.bat via cmd /d /s /c.
  if (/[\s"&|<>()^;]/.test(str)) {
    return `"${str}"`;
  }
  return str;
}

function createBoundedLineSplitter(onLine, maxLineLen = MAX_LINE_LEN) {
  let buffer = "";
  let dropping = false;
  let pendingCr = false;

  function emit() {
    if (buffer.length > 0 || dropping) {
      onLine(buffer);
      buffer = "";
      dropping = false;
    }
  }

  return {
    push(chunk) {
      for (let i = 0; i < chunk.length; i += 1) {
        const ch = chunk[i];
        if (pendingCr) {
          pendingCr = false;
          if (ch === "\n") continue;
        }
        if (ch === "\r") {
          emit();
          pendingCr = true;
        } else if (ch === "\n") {
          emit();
        } else if (!dropping) {
          if (buffer.length < maxLineLen) {
            buffer += ch;
          } else {
            dropping = true;
          }
        }
      }
    },
    flush() {
      pendingCr = false;
      emit();
    },
  };
}

function createGradleOutputParser({ onTaskEvent } = {}) {
  const state = {
    executed: 0,
    fromCache: 0,
    upToDate: 0,
    total: 0,
    failed: 0,
    summarySeen: false,
    summaryExecuted: 0,
    summaryFromCache: 0,
    summaryUpToDate: 0,
    summaryTotal: 0,
    sawWatchFsError: false,
    watchFs: undefined,
    configurationCache: undefined,
    lastStartedTask: null,
  };

  function handleLine(rawLine) {
    const line = stripAnsi(rawLine).trim();
    if (!line) return;

    if (WATCH_FS_ERROR_RE.test(line)) {
      state.sawWatchFsError = true;
      state.watchFs = false;
    } else if (/watching the file system is disabled/i.test(line)) {
      state.watchFs = false;
    } else if (/watching the file system is configured to be enabled/i.test(line)) {
      if (!state.sawWatchFsError) state.watchFs = true;
    }

    if (/reusing configuration cache/i.test(line)) {
      state.configurationCache = "reused";
    } else if (/configuration cache entry stored/i.test(line)) {
      state.configurationCache = "stored";
    } else if (/configuration cache entry updated/i.test(line)) {
      state.configurationCache = "updated";
    } else if (/configuration cache entry discarded/i.test(line)) {
      state.configurationCache = "discarded";
    } else if (/configuration cache problems? found/i.test(line)) {
      if (!state.configurationCache) state.configurationCache = "incompatible";
    } else if (/consider enabling configuration cache/i.test(line)) {
      if (!state.configurationCache) state.configurationCache = "disabled";
    }

    const taskMatch = line.match(TASK_LINE_RE);
    if (taskMatch) {
      const task = sanitizeTaskName(taskMatch[1]);
      if (!task) return;
      const suffix = taskMatch[2] || "";
      let status = "executed";
      if (suffix === "UP-TO-DATE") {
        status = "up-to-date";
        state.upToDate += 1;
        state.total += 1;
        state.lastStartedTask = null;
      } else if (suffix === "FROM-CACHE") {
        status = "from-cache";
        state.fromCache += 1;
        state.total += 1;
        state.lastStartedTask = null;
      } else if (suffix === "FAILED") {
        status = "failed";
        state.failed += 1;
        if (state.lastStartedTask !== task) {
          state.total += 1;
        }
        state.lastStartedTask = null;
      } else if (suffix === "SKIPPED") {
        status = "skipped";
        state.total += 1;
        state.lastStartedTask = null;
      } else if (suffix === "NO-SOURCE") {
        status = "no-source";
        state.total += 1;
        state.lastStartedTask = null;
      } else {
        status = "executed";
        state.executed += 1;
        state.total += 1;
        state.lastStartedTask = task;
      }
      if (typeof onTaskEvent === "function") {
        onTaskEvent({ status, task });
      }
      return;
    }

    const summaryMatch = line.match(SUMMARY_LINE_RE);
    if (summaryMatch) {
      const total = Number.parseInt(summaryMatch[1], 10);
      const clause = summaryMatch[2];
      const execMatch = clause.match(/(\d+)\s+executed/i);
      const cacheMatch = clause.match(/(\d+)\s+from cache/i);
      const upToDateMatch = clause.match(/(\d+)\s+up-to-date/i);
      state.summarySeen = true;
      state.summaryTotal = Number.isFinite(total) ? total : 0;
      state.summaryExecuted = execMatch ? Number.parseInt(execMatch[1], 10) : 0;
      state.summaryFromCache = cacheMatch ? Number.parseInt(cacheMatch[1], 10) : 0;
      state.summaryUpToDate = upToDateMatch ? Number.parseInt(upToDateMatch[1], 10) : 0;
    }
  }

  function getSummary() {
    const executed = state.summarySeen ? state.summaryExecuted : state.executed;
    const fromCache = state.summarySeen ? state.summaryFromCache : state.fromCache;
    const upToDate = state.summarySeen ? state.summaryUpToDate : state.upToDate;
    const total = state.summarySeen ? state.summaryTotal : state.total;
    return {
      executed,
      fromCache,
      upToDate,
      total,
      sawTaskFailure: state.failed > 0,
      sawWatchFsError: state.sawWatchFsError,
      watchFs: state.watchFs,
      configurationCache: state.configurationCache,
    };
  }

  return { handleLine, getSummary };
}

function writeWrapperSidecar(sidecarPath, data) {
  if (!sidecarPath) return;
  try {
    fs.mkdirSync(path.dirname(sidecarPath), { recursive: true });
    fs.writeFileSync(sidecarPath, JSON.stringify(data), "utf8");
  } catch {
    // Never let diagnostics write failures mask Gradle exit status.
  }
}

function runPrivateGradleWrapper(gradleArgs) {
  const traceFileRaw = process.env.KERF_PRIVATE_TRACE_FILE || "";
  const traceFile = traceFileRaw && path.isAbsolute(traceFileRaw) ? traceFileRaw : null;
  const sidecarFile = process.env.KERF_PRIVATE_SIDECAR_FILE || "";
  const collectSidecarEvents = process.env.KERF_PRIVATE_SIDECAR_EVENTS === "1";
  const parsedStartMs = Number.parseInt(process.env.KERF_PRIVATE_START_MS || "", 10);
  const startMs = Number.isFinite(parsedStartMs) && parsedStartMs > 0 ? parsedStartMs : Date.now();
  let prevEventMs = startMs;

  const gradleEnv = { ...process.env };
  delete gradleEnv.KERF_PRIVATE_TRACE_FILE;
  delete gradleEnv.KERF_PRIVATE_SIDECAR_FILE;
  delete gradleEnv.KERF_PRIVATE_SIDECAR_EVENTS;
  delete gradleEnv.KERF_PRIVATE_START_MS;

  const sidecarEvents = [];
  const parser = createGradleOutputParser({
    onTaskEvent: (ev) => {
      if (traceFile) {
        const now = Date.now();
        const timing = {
          elapsedMs: Math.max(0, now - startMs),
          deltaMs: Math.max(0, now - prevEventMs),
        };
        prevEventMs = now;
        appendJsonlEvent(traceFile, "gradle-task", ev, timing);
      } else if (collectSidecarEvents && sidecarEvents.length < MAX_SIDE_EVENTS) {
        sidecarEvents.push({ stage: "gradle-task", fields: sanitizeTraceFields(ev) });
      }
    },
  });

  const stdoutDecoder = new StringDecoder("utf8");
  const stderrDecoder = new StringDecoder("utf8");
  const stdoutSplitter = createBoundedLineSplitter((line) => parser.handleLine(line));
  const stderrSplitter = createBoundedLineSplitter((line) => parser.handleLine(line));

  const safeWrite = (stream, chunk) => {
    try {
      if (stream && !stream.destroyed) stream.write(chunk);
    } catch {
      // Ignore EPIPE / broken stdout/stderr pipes.
    }
  };

  if (process.stdout && typeof process.stdout.on === "function") {
    process.stdout.on("error", () => {});
  }
  if (process.stderr && typeof process.stderr.on === "function") {
    process.stderr.on("error", () => {});
  }

  let child;
  try {
    if (process.platform === "win32") {
      const gradlewBat = path.join(process.cwd(), "gradlew.bat");
      const comspec = gradleEnv.ComSpec || process.env.ComSpec || "cmd.exe";
      const commandLine = `"${[gradlewBat, ...gradleArgs].map(quoteCmdBatchArg).join(" ")}"`;
      child = spawn(comspec, ["/d", "/s", "/c", commandLine], {
        cwd: process.cwd(),
        env: gradleEnv,
        stdio: ["inherit", "pipe", "pipe"],
        windowsVerbatimArguments: true,
      });
    } else {
      const gradlew = path.join(process.cwd(), "gradlew");
      const cmd = fs.existsSync(gradlew) ? gradlew : "./gradlew";
      child = spawn(cmd, gradleArgs, {
        cwd: process.cwd(),
        env: gradleEnv,
        stdio: ["inherit", "pipe", "pipe"],
      });
    }
  } catch (err) {
    const summary = {
      ...parser.getSummary(),
      spawnError: true,
      errorCode: typeof err?.code === "string" ? err.code : undefined,
      events: collectSidecarEvents ? sidecarEvents : undefined,
    };
    writeWrapperSidecar(sidecarFile, summary);
    process.exitCode = 1;
    return;
  }

  const forwardSignal = (sig) => {
    try {
      if (child && !child.killed) child.kill(sig);
    } catch {
      // Ignore errors forwarding signals to exited child.
    }
  };
  const onSigint = () => forwardSignal("SIGINT");
  const onSigterm = () => forwardSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  child.stdout.on("data", (chunk) => {
    safeWrite(process.stdout, chunk);
    stdoutSplitter.push(stdoutDecoder.write(chunk));
  });
  child.stderr.on("data", (chunk) => {
    safeWrite(process.stderr, chunk);
    stderrSplitter.push(stderrDecoder.write(chunk));
  });

  let finished = false;
  const finish = (code, signal, spawnError) => {
    if (finished) return;
    finished = true;
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);

    stdoutSplitter.push(stdoutDecoder.end());
    stdoutSplitter.flush();
    stderrSplitter.push(stderrDecoder.end());
    stderrSplitter.flush();

    const summary = {
      ...parser.getSummary(),
      spawnError: Boolean(spawnError),
      errorCode: typeof spawnError?.code === "string" ? spawnError.code : undefined,
      signal: typeof signal === "string" ? signal : null,
      events: collectSidecarEvents ? sidecarEvents : undefined,
    };
    writeWrapperSidecar(sidecarFile, summary);

    if (signal) {
      try {
        process.kill(process.pid, signal);
        return;
      } catch {
        process.exitCode = 1;
        return;
      }
    }
    process.exitCode = typeof code === "number" ? code : 1;
  };

  child.on("error", (err) => finish(null, null, err));
  child.on("close", (code, signal) => finish(code, signal, null));
}

function readWrapperSidecar(sidecarPath) {
  if (!sidecarPath || !fs.existsSync(sidecarPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
  } catch {
    return null;
  }
}

function emitTraceEvent(trace, traceFile, fields, stage = "gradle", timing = null) {
  const safeStage = ALLOWED_STAGE_VALUES.has(stage) ? stage : "gradle";
  const sanitized = sanitizeTraceFields(fields);
  if (trace && typeof trace.event === "function") {
    try {
      trace.event(safeStage, sanitized);
    } catch {
      // Never let trace callbacks break Gradle invocation.
    }
    return;
  }
  if (traceFile) {
    appendJsonlEvent(traceFile, safeStage, sanitized, timing);
  }
}

// Task output is interleaved during parallel builds. Only report task durations
// from Gradle's profile, never from gaps between terminal lines.
function recordGradleProfile(androidDir, startMs, trace) {
  if (!trace?.event) return;
  try {
    const dir = path.join(androidDir, "build", "reports", "profile");
    const reports = fs.readdirSync(dir)
      .filter((name) => /^profile-[\d-]+\.html$/.test(name))
      .map((name) => path.join(dir, name))
      .filter((file) => fs.statSync(file).mtimeMs >= startMs);
    if (reports.length !== 1) return;
    const html = fs.readFileSync(reports[0], "utf8");
    const stages = new Map([
      ["Startup", "gradle-startup"], ["Settings and buildSrc", "gradle-settings"],
      ["Loading Projects", "gradle-loading"], ["Configuring Projects", "gradle-configuration"],
      ["Artifact Transforms", "gradle-transforms"], ["Task Execution", "gradle-execution"],
    ]);
    const tasks = [];
    const rows = /<td( class="indentPath")?>([^<]+)<\/td>\s*<td class="numeric">([^<]+)<\/td>/g;
    for (const [, taskRow, name, time] of html.matchAll(rows)) {
      const parts = time.trim().match(/^(?:(\d+)h\s*)?(?:(\d+)m\s*)?([\d.]+)s$/);
      if (!parts) continue;
      const durationMs = Math.round(((+parts[1] || 0) * 3600 + (+parts[2] || 0) * 60 + Number(parts[3])) * 1000);
      if (!Number.isFinite(durationMs) || durationMs <= 0) continue;
      if (taskRow && sanitizeTaskName(name)) tasks.push({ task: name, durationMs });
      else if (stages.has(name)) trace.event(stages.get(name), { durationMs });
    }
    for (const item of tasks.sort((a, b) => b.durationMs - a.durationMs).slice(0, 10)) {
      trace.event("gradle-task-profile", item);
    }
  } catch {
    // Report layout and destination vary by Gradle version and project.
  }
}

function collectAutolinkingPaths(config) {
  const paths = [];
  if (typeof config?.reactNativePath === "string") {
    paths.push(config.reactNativePath);
  }
  const dependencies = config?.dependencies;
  if (dependencies && typeof dependencies === "object") {
    for (const dependency of Object.values(dependencies)) {
      if (!dependency || typeof dependency !== "object") continue;
      if (typeof dependency.root === "string") {
        paths.push(dependency.root);
      }
      const android = dependency.platforms?.android;
      if (typeof android?.sourceDir === "string") {
        paths.push(android.sourceDir);
      }
    }
  }
  return paths;
}

// React Native's Gradle settings plugin caches build/generated/autolinking/autolinking.json
// keyed only on package.json/lockfile hashes. Switching package managers (e.g. pnpm -> bun)
// can leave that cache pointing at deleted node_modules layouts, which fails project configuration.
function invalidateStaleAutolinkingCache(androidDir, { logger = console } = {}) {
  const resolvedAndroidDir = path.resolve(androidDir || process.cwd());
  const cacheDir = path.join(resolvedAndroidDir, "build", "generated", "autolinking");
  const cacheFile = path.join(cacheDir, "autolinking.json");

  let config;
  try {
    if (!fs.existsSync(cacheFile)) {
      return { invalidated: false, reason: "missing", missing: [] };
    }
    config = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  } catch {
    return { invalidated: false, reason: "unreadable", missing: [] };
  }

  const missing = [
    ...new Set(
      collectAutolinkingPaths(config)
        .map((entry) => entry.trim())
        .filter((entry) => entry && !fs.existsSync(entry)),
    ),
  ];
  if (missing.length === 0) {
    return { invalidated: false, reason: "fresh", missing: [] };
  }

  try {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  } catch (error) {
    return { invalidated: false, reason: "cleanup-failed", missing, error: error.message };
  }
  if (logger && typeof logger.warn === "function") {
    logger.warn(
      `[Autolinking] Cleared stale autolinking cache (${missing.length} missing path${missing.length === 1 ? "" : "s"}; node_modules layout changed?).`,
    );
  }
  return { invalidated: true, reason: "stale-paths", missing };
}

function runGradleWithDiagnostics({
  androidDir,
  args = [],
  env = process.env,
  trace = null,
  profile = false,
} = {}) {
  const resolvedAndroidDir = path.resolve(androidDir || process.cwd());
  invalidateStaleAutolinkingCache(resolvedAndroidDir);
  const baseEnv = env && typeof env === "object" ? { ...env } : { ...process.env };
  const effectiveArgs = Array.isArray(args) ? args.map((a) => String(a)) : [];

  const argInfo = inspectGradleArgs(effectiveArgs);
  let watchFs = argInfo.watchFs;
  let injectedNoWatchFs = false;

  if (!argInfo.hasWatchFsFlag && process.platform === "win32") {
    const parentDir = path.dirname(resolvedAndroidDir);
    if (isDevDrivePath(resolvedAndroidDir) || (parentDir !== resolvedAndroidDir && isDevDrivePath(parentDir))) {
      // Gradle's native file watcher throws ERROR_INVALID_FUNCTION (error = 1) on Windows ReFS Dev Drives.
      effectiveArgs.push("--no-watch-fs");
      watchFs = false;
      injectedNoWatchFs = true;
    }
  }

  const profileEnabled = Boolean(profile) || argInfo.hasProfileFlag;
  if (profileEnabled && !argInfo.hasProfileFlag) {
    effectiveArgs.push("--profile");
  }

  const concurrency = computeAdaptiveConcurrency(baseEnv);

  let workers = argInfo.workers;
  if (!argInfo.hasWorkersFlag && concurrency.gradleWorkers !== null) {
    effectiveArgs.push(`--max-workers=${concurrency.gradleWorkers}`);
    workers = concurrency.gradleWorkers;
  }

  let nativeConcurrency = argInfo.nativeConcurrency;
  if (!argInfo.hasNativeConcurrencyProp) {
    if (concurrency.disabled.nativeConcurrency) {
      effectiveArgs.push("-PandroidNativeBuildConcurrency=0");
    } else if (concurrency.nativeConcurrency !== null) {
      effectiveArgs.push(`-PandroidNativeBuildConcurrency=${concurrency.nativeConcurrency}`);
      nativeConcurrency = concurrency.nativeConcurrency;
    }
  }

  let ninjaJobs = argInfo.ninjaJobs;
  if (!argInfo.hasCmakeCompileJobsProp) {
    if (concurrency.disabled.ninjaCompileJobs) {
      effectiveArgs.push("-PandroidCmakeCompileJobs=0");
    } else if (concurrency.ninjaCompileJobs !== null) {
      effectiveArgs.push(`-PandroidCmakeCompileJobs=${concurrency.ninjaCompileJobs}`);
      ninjaJobs = concurrency.ninjaCompileJobs;
    }
  }

  let ninjaLinkJobs = argInfo.ninjaLinkJobs;
  if (!argInfo.hasCmakeLinkJobsProp) {
    if (concurrency.disabled.ninjaLinkJobs) {
      effectiveArgs.push("-PandroidCmakeLinkJobs=0");
    } else if (concurrency.ninjaLinkJobs !== null) {
      effectiveArgs.push(`-PandroidCmakeLinkJobs=${concurrency.ninjaLinkJobs}`);
      ninjaLinkJobs = concurrency.ninjaLinkJobs;
    }
  }

  const cache = detectCompilerCacheKind(effectiveArgs, baseEnv);
  const traceFile =
    trace && typeof trace.file === "string" && path.isAbsolute(trace.file) ? trace.file : null;
  const hasTraceEventFn = Boolean(trace && typeof trace.event === "function");

  const profileToken = profileEnabled ? "enabled" : "disabled";
  const startMs = Date.now();
  let lastEmitMs = startMs;
  const nextTiming = () => {
    const now = Date.now();
    const timing = {
      elapsedMs: Math.max(0, now - startMs),
      deltaMs: Math.max(0, now - lastEmitMs),
    };
    lastEmitMs = now;
    return timing;
  };

  emitTraceEvent(
    trace,
    traceFile,
    {
      status: "start",
      cache,
      profile: profileToken,
      workers,
      ...(nativeConcurrency !== undefined ? { nativeConcurrency } : {}),
      ...(ninjaJobs !== undefined ? { ninjaJobs } : {}),
      ...(ninjaLinkJobs !== undefined ? { ninjaLinkJobs } : {}),
      ...(typeof watchFs === "boolean" ? { watchFs } : {}),
    },
    "gradle",
    nextTiming(),
  );

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "kerf-gradle-diag-"));
  const sidecarPath = path.join(tempDir, "summary.json");
  const ownsStatsLog = cache === "ccache" && !String(baseEnv.CCACHE_STATSLOG || "").trim();
  const statsLogPath = ownsStatsLog
    ? path.join(tempDir, "ccache-stats.log")
    : String(baseEnv.CCACHE_STATSLOG || "").trim() || null;

  const isBun = Boolean(process.versions && process.versions.bun);
  const runOnce = (runArgs) => {
    try {
      fs.rmSync(sidecarPath, { force: true });
    } catch {
      // Ignore cleanup error before attempt.
    }
    const wrapperEnv = {
      ...baseEnv,
      ...(ownsStatsLog && statsLogPath ? { CCACHE_STATSLOG: statsLogPath } : {}),
      ...(traceFile ? { KERF_PRIVATE_TRACE_FILE: traceFile, KERF_PRIVATE_START_MS: String(trace.startedAtMs || startMs) } : {}),
      KERF_PRIVATE_SIDECAR_FILE: sidecarPath,
      ...(hasTraceEventFn && !traceFile ? { KERF_PRIVATE_SIDECAR_EVENTS: "1" } : {}),
    };
    const nodeArgs = isBun
      ? ["--no-env-file", __filename, PRIVATE_WRAPPER_FLAG, ...runArgs]
      : [__filename, PRIVATE_WRAPPER_FLAG, ...runArgs];
    const res = spawnSync(process.execPath, nodeArgs, {
      cwd: resolvedAndroidDir,
      env: wrapperEnv,
      stdio: "inherit",
    });
    const sidecar = readWrapperSidecar(sidecarPath);
    return { res, sidecar };
  };

  let finalRes = null;
  let finalSidecar = null;
  let ccacheStats = null;

  try {
    let attempt = runOnce(effectiveArgs);
    finalRes = attempt.res;
    finalSidecar = attempt.sidecar;

    if (finalSidecar && Array.isArray(finalSidecar.events) && hasTraceEventFn && !traceFile) {
      for (const ev of finalSidecar.events) {
        if (ev && typeof ev === "object" && ev.fields) {
          emitTraceEvent(trace, null, ev.fields, ev.stage || "gradle-task");
        } else {
          emitTraceEvent(trace, null, ev, "gradle-task");
        }
      }
    }

    // Fallback: if ReFS detection missed a watcher failure and user did not force --watch-fs,
    // retry once with --no-watch-fs so Gradle overrides project/user gradle.properties.
    const shouldRetryNoWatchFs =
      finalRes.status !== 0 &&
      !finalRes.signal &&
      !finalRes.error &&
      !injectedNoWatchFs &&
      !argInfo.explicitWatchFsTrue &&
      !effectiveArgs.includes("--no-watch-fs") &&
      Boolean(finalSidecar?.sawWatchFsError);

    if (shouldRetryNoWatchFs) {
      watchFs = false;
      emitTraceEvent(
        trace,
        traceFile,
        {
          status: "retry",
          reason: "watch-fs-fallback",
          watchFs: false,
        },
        "gradle",
        nextTiming(),
      );
      attempt = runOnce([...effectiveArgs, "--no-watch-fs"]);
      finalRes = attempt.res;
      finalSidecar = attempt.sidecar;
      if (finalSidecar && Array.isArray(finalSidecar.events) && hasTraceEventFn && !traceFile) {
        for (const ev of finalSidecar.events) {
          if (ev && typeof ev === "object" && ev.fields) {
            emitTraceEvent(trace, null, ev.fields, ev.stage || "gradle-task");
          } else {
            emitTraceEvent(trace, null, ev, "gradle-task");
          }
        }
      }
    }

    if (ownsStatsLog && statsLogPath) {
      ccacheStats = parseCcacheStatsLog(statsLogPath);
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of temp diagnostics & raw ccache statslog.
    }
  }

  const durationMs = Math.max(0, Math.round(Date.now() - startMs));
  const ok = !finalRes?.error && !finalRes?.signal && finalRes?.status === 0;
  let reason;
  if (!ok) {
    if (finalRes?.error || finalSidecar?.spawnError) reason = "spawn-error";
    else if (finalRes?.signal || finalSidecar?.signal) reason = "signal";
    else if (finalSidecar?.sawWatchFsError) reason = "watch-fs-error";
    else if (finalSidecar?.sawTaskFailure) reason = "task-failed";
    else reason = "exit-nonzero";
  }

  const effectiveWatchFs =
    typeof watchFs === "boolean"
      ? watchFs
      : typeof finalSidecar?.watchFs === "boolean"
        ? finalSidecar.watchFs
        : undefined;

  emitTraceEvent(
    trace,
    traceFile,
    {
      status: ok ? "ok" : "error",
      ...(reason ? { reason } : {}),
      cache,
      profile: profileToken,
      ...(workers !== undefined ? { workers } : {}),
      ...(nativeConcurrency !== undefined ? { nativeConcurrency } : {}),
      ...(ninjaJobs !== undefined ? { ninjaJobs } : {}),
      ...(ninjaLinkJobs !== undefined ? { ninjaLinkJobs } : {}),
      ...(finalSidecar
        ? {
            executed: finalSidecar.executed,
            fromCache: finalSidecar.fromCache,
            upToDate: finalSidecar.upToDate,
            total: finalSidecar.total,
          }
        : {}),
      ...(ccacheStats || {}),
      ...(typeof effectiveWatchFs === "boolean" ? { watchFs: effectiveWatchFs } : {}),
      ...(finalSidecar?.configurationCache
        ? { configurationCache: finalSidecar.configurationCache }
        : {}),
      durationMs,
    },
    "gradle",
    nextTiming(),
  );

  if (ok && profileEnabled) recordGradleProfile(resolvedAndroidDir, startMs, trace);
  return {
    status: finalRes?.status ?? null,
    error: finalRes?.error,
    signal: finalRes?.signal ?? null,
  };
}

if (require.main === module && process.argv[2] === PRIVATE_WRAPPER_FLAG) {
  runPrivateGradleWrapper(process.argv.slice(3));
}

module.exports = {
  MIN_NINJA_VERSION,
  TARGET_NINJA_VERSION,
  DEFAULT_CCACHE_VERSION,
  getToolsCacheRoot,
  getDefaultCcacheDir,
  getPortableCcachePath,
  getVolumeFileSystem,
  isDevDrivePath,
  findAndroidSdk,
  compareSemver,
  listInstalledCmakeVersions,
  resolveCmakeVersion,
  getNinjaVersion,
  getExecutableVersion,
  buildCcacheEnv,
  computeAdaptiveConcurrency,
  resolveCompilerCacheLauncher,
  getCompilerLauncherGradleArgs,
  installPortableCcache,
  getCcacheStats,
  ensureAndroidTools,
  getDefenderExclusionSnippet,
  invalidateStaleAutolinkingCache,
  runGradleWithDiagnostics,
};
