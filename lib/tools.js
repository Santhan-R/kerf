/**
 * lib/tools.js
 *
 * Android SDK, Ninja long-path check (>= 1.12.1), compiler cache resolution
 * (ccache preferred over sccache for Clang PCH hit rate), and zero-Scoop
 * portable ccache v4.14.4 installer.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MIN_NINJA_VERSION = "1.12.1";
const TARGET_NINJA_VERSION = process.env.NINJA_VERSION?.trim() || "1.13.2";
const DEFAULT_CCACHE_VERSION = process.env.CCACHE_VERSION?.trim() || "4.14.4";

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

function buildCcacheEnv(baseEnv = process.env) {
  const ccacheDir = baseEnv.CCACHE_DIR?.trim() || getDefaultCcacheDir();
  return {
    CCACHE_SLOPPINESS:
      baseEnv.CCACHE_SLOPPINESS || "pch_defines,time_macros,include_file_mtime,include_file_ctime",
    CCACHE_COMPRESS: baseEnv.CCACHE_COMPRESS || "true",
    CCACHE_COMPRESSLEVEL: baseEnv.CCACHE_COMPRESSLEVEL || "6",
    CCACHE_MAXSIZE: baseEnv.CCACHE_MAXSIZE || "5G",
    CCACHE_DIR: ccacheDir,
  };
}

function makeLauncher(name, launcherPath) {
  if (name === "ccache") {
    return {
      name: "ccache",
      path: launcherPath,
      version: getExecutableVersion(launcherPath, ["--version"]),
      env: buildCcacheEnv(process.env),
    };
  }
  return {
    name: "sccache",
    path: launcherPath,
    version: getExecutableVersion(launcherPath, ["--version"]),
    env: {},
  };
}

function findCcache() {
  const onPath = findExecutableOnPath("ccache");
  if (onPath) return onPath;
  const portable = getPortableCcachePath();
  if (fs.existsSync(portable)) return portable;
  return null;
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

function fetchLatestCcacheVersion() {
  try {
    const res = spawnSync(
      process.platform === "win32" ? "powershell" : "curl",
      process.platform === "win32"
        ? [
            "-NoProfile",
            "-Command",
            "(Invoke-RestMethod -Uri 'https://api.github.com/repos/ccache/ccache/releases/latest' -TimeoutSec 8).tag_name",
          ]
        : ["-fsSL", "--max-time", "8", "https://api.github.com/repos/ccache/ccache/releases/latest"],
      { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] },
    );
    if (res.status !== 0 || !res.stdout) return null;
    const raw = res.stdout.trim();
    const tagMatch = raw.match(/"tag_name"\s*:\s*"v?(\d+\.\d+\.\d+)"/) || raw.match(/^v?(\d+\.\d+\.\d+)$/);
    return tagMatch ? tagMatch[1] : null;
  } catch {
    return null;
  }
}

function resolveCompilerCacheLauncher({ autoInstall = false } = {}) {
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
    return makeLauncher("sccache", found);
  }

  const allowAuto =
    autoInstall &&
    process.env.EAK_NO_AUTO_CCACHE !== "1" &&
    process.env.EXPO_ANDROID_KIT_NO_AUTO_CCACHE !== "1" &&
    process.env.CI !== "true";

  // 1. System ccache on PATH takes priority (respects Scoop/Homebrew/apt installs).
  const onPath = findExecutableOnPath("ccache");
  if (onPath) {
    return makeLauncher("ccache", onPath);
  }

  // 2. Portable ccache in tools cache dir (auto-upgrades if kit bumps DEFAULT_CCACHE_VERSION).
  const portable = getPortableCcachePath();
  if (fs.existsSync(portable)) {
    if (allowAuto) {
      const currentVer = getExecutableVersion(portable, ["--version"]);
      if (currentVer && compareSemver(currentVer, DEFAULT_CCACHE_VERSION) < 0) {
        try {
          installPortableCcache({ version: DEFAULT_CCACHE_VERSION });
        } catch (err) {
          console.warn(
            `[Android Tools] Could not auto-upgrade portable ccache (${err.message}). Keeping existing binary.`,
          );
        }
      }
    }
    return makeLauncher("ccache", portable);
  }

  // 3. Zero-setup cross-platform auto-bootstrap on first build (Windows/macOS/Linux).
  if (allowAuto && resolveCcacheReleaseAsset(DEFAULT_CCACHE_VERSION)) {
    try {
      const installed = installPortableCcache({ version: DEFAULT_CCACHE_VERSION });
      if (installed.installed && installed.path) {
        return makeLauncher("ccache", installed.path);
      }
    } catch (err) {
      console.warn(
        `[Android Tools] Portable ccache auto-install skipped (${err.message}). Continuing without it...`,
      );
    }
  }

  if (forced === "ccache") {
    console.warn(
      "[Android Tools] ANDROID_CMAKE_CACHE=ccache requested, but ccache was not found. Run `eak doctor --install-ccache`.",
    );
    return null;
  }

  // 4. Fallback to sccache on PATH if ccache is unavailable.
  const sccachePath = findExecutableOnPath("sccache");
  if (sccachePath) {
    return makeLauncher("sccache", sccachePath);
  }
  return null;
}

function getCompilerLauncherGradleArgs(launcher = resolveCompilerCacheLauncher()) {
  if (!launcher) return [];
  // On Windows with shell:true, spaces in user paths would be split by cmd.exe;
  // ANDROID_COMPILER_LAUNCHER env var is always set and safely read by Gradle.
  if (process.platform === "win32" && /\s/.test(launcher.path)) {
    return [];
  }
  return [`-PandroidCompilerLauncher=${launcher.path}`];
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

function installPortableCcache({ version = DEFAULT_CCACHE_VERSION, latest = false } = {}) {
  let targetVersion = version;
  if (latest) {
    const fetched = fetchLatestCcacheVersion();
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
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    console.log(`[Android Tools] Downloading portable ccache v${targetVersion} (${release.asset})...`);
    if (process.platform === "win32") {
      const dlCmd = `$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${archivePath}'`;
      const dlResult = spawnSync("powershell", ["-NoProfile", "-Command", dlCmd], {
        encoding: "utf8",
        timeout: 120000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (dlResult.status !== 0 || !fs.existsSync(archivePath)) {
        throw new Error(dlResult.stderr?.trim() || `Download failed from ${url}`);
      }
      const extractCmd = `Expand-Archive -Path '${archivePath}' -DestinationPath '${extractDir}' -Force`;
      const exResult = spawnSync("powershell", ["-NoProfile", "-Command", extractCmd], {
        encoding: "utf8",
        timeout: 60000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (exResult.status !== 0) {
        throw new Error(exResult.stderr?.trim() || "Failed to extract ccache archive");
      }
    } else {
      const dlResult = spawnSync("curl", ["-fsSL", "--max-time", "90", "-o", archivePath, url], {
        encoding: "utf8",
        timeout: 100000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (dlResult.status !== 0 || !fs.existsSync(archivePath)) {
        throw new Error(dlResult.stderr?.trim() || `Download failed from ${url}`);
      }
      const exResult = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
        encoding: "utf8",
        timeout: 60000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (exResult.status !== 0) {
        throw new Error(exResult.stderr?.trim() || "Failed to extract ccache tarball");
      }
    }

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

function downloadAndInstallNinjaWin(ninjaPath, targetVersion) {
  const dir = path.dirname(ninjaPath);
  const zipPath = path.join(dir, `ninja-${targetVersion}-temp.zip`);
  const url = `https://github.com/ninja-build/ninja/releases/download/v${targetVersion}/ninja-win.zip`;
  try {
    const dlResult = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `$ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${zipPath}'`,
      ],
      { encoding: "utf8", timeout: 60000 },
    );
    if (dlResult.status !== 0 || !fs.existsSync(zipPath)) {
      throw new Error(`Failed to download Ninja v${targetVersion} from ${url}`);
    }
    const backupPath = `${ninjaPath}.bak`;
    if (fs.existsSync(ninjaPath) && !fs.existsSync(backupPath)) {
      fs.copyFileSync(ninjaPath, backupPath);
    }
    const exResult = spawnSync(
      "powershell",
      ["-NoProfile", "-Command", `Expand-Archive -Path '${zipPath}' -DestinationPath '${dir}' -Force`],
      { encoding: "utf8", timeout: 15000 },
    );
    if (exResult.status !== 0) {
      throw new Error(`Failed to extract Ninja into ${dir}`);
    }
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
}

function ensureAndroidTools() {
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

    // Try borrowing a newer Ninja from another installed SDK CMake directory first.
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
    downloadAndInstallNinjaWin(cmake322Ninja, TARGET_NINJA_VERSION);
    const updatedVersion = getNinjaVersion(cmake322Ninja);
    console.log(`[Android Tools] Installed Ninja ${updatedVersion || TARGET_NINJA_VERSION} for CMake 3.22.1.`);
    return { ok: true, sdkPath, ninjaVersion: updatedVersion, upgraded: true };
  } catch (error) {
    console.warn(`[Android Tools] Could not auto-patch ninja.exe (${error.message}). Continuing...`);
    return { ok: false, error: error.message };
  }
}

function getDefenderExclusionSnippet(projectRoot) {
  const sdkPath = findAndroidSdk() || path.join(process.env.LOCALAPPDATA || "C:\\Users\\<you>\\AppData\\Local", "Android", "Sdk");
  const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");
  const ccacheDir = getDefaultCcacheDir();
  const paths = [...new Set([projectRoot, sdkPath, gradleHome, ccacheDir].filter(Boolean))];
  return `Add-MpPreference -ExclusionPath ${paths.map((p) => `"${p}"`).join(", ")}`;
}

module.exports = {
  MIN_NINJA_VERSION,
  TARGET_NINJA_VERSION,
  DEFAULT_CCACHE_VERSION,
  getToolsCacheRoot,
  getDefaultCcacheDir,
  getPortableCcachePath,
  findAndroidSdk,
  compareSemver,
  listInstalledCmakeVersions,
  resolveCmakeVersion,
  getNinjaVersion,
  getExecutableVersion,
  resolveCompilerCacheLauncher,
  getCompilerLauncherGradleArgs,
  installPortableCcache,
  getCcacheStats,
  ensureAndroidTools,
  getDefenderExclusionSnippet,
};
