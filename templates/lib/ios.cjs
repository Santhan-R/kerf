/**
 * lib/ios.cjs
 *
 * Cross-platform-safe iOS / Xcode diagnostic and maintenance helper.
 * Gracefully reports unsupported status on Windows and Linux without throwing.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const UNSUPPORTED_MESSAGE = "iOS Xcode tooling requires macOS (darwin).";

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${unitIdx === 0 ? value : value.toFixed(2)} ${units[unitIdx]}`;
}

function getDirectorySizeBytes(targetDir) {
  if (!fs.existsSync(targetDir)) return 0;
  let total = 0;
  const stack = [targetDir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(fullPath).size;
        } catch {
          // Ignore transient files or permission errors.
        }
      }
    }
  }
  return total;
}

function resolveDerivedDataDir(options = {}) {
  if (options.derivedDataDir) return path.resolve(options.derivedDataDir);
  const homeDir = options.homeDir || os.homedir();
  return path.join(homeDir, "Library", "Developer", "Xcode", "DerivedData");
}

function parseXcodeVersion(stdout) {
  const text = String(stdout || "").trim();
  const versionMatch = text.match(/Xcode\s+([^\s]+)/i);
  const buildMatch = text.match(/Build version\s+([^\s]+)/i);
  return {
    version: versionMatch ? versionMatch[1] : null,
    build: buildMatch ? buildMatch[1] : null,
    raw: text,
  };
}

function formatRuntimeName(runtimeId) {
  const str = String(runtimeId || "");
  const suffix = str.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, "");
  return suffix.replace(/^([A-Za-z]+)-(\d+)-(\d+)/, "$1 $2.$3").replace(/-/g, " ");
}

function parseSimctlDevicesJson(stdout) {
  const parsed = JSON.parse(String(stdout || "{}"));
  const devicesMap = parsed && typeof parsed.devices === "object" ? parsed.devices : {};
  const simulators = [];
  for (const [runtimeId, list] of Object.entries(devicesMap)) {
    if (!Array.isArray(list)) continue;
    const runtime = formatRuntimeName(runtimeId);
    for (const device of list) {
      if (!device || device.isAvailable === false) continue;
      simulators.push({
        udid: device.udid || "",
        name: device.name || "",
        state: device.state || "Unknown",
        runtime,
        runtimeId,
        isAvailable: true,
      });
    }
  }
  return simulators;
}

function listIosSimulators(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "darwin") {
    return {
      supported: false,
      platform,
      simulators: [],
      message: UNSUPPORTED_MESSAGE,
    };
  }

  const spawnImpl = options.spawnImpl || spawnSync;
  const result = spawnImpl("xcrun", ["simctl", "list", "devices", "available", "--json"], {
    encoding: "utf8",
  });

  if (!result || result.status !== 0) {
    return {
      supported: true,
      platform,
      simulators: [],
      error: (result?.stderr || result?.error?.message || "xcrun simctl failed").trim(),
    };
  }

  try {
    const simulators = parseSimctlDevicesJson(result.stdout);
    return { supported: true, platform, simulators };
  } catch (error) {
    return {
      supported: true,
      platform,
      simulators: [],
      error: `Failed to parse simctl JSON: ${error.message}`,
    };
  }
}

function inspectIosEnvironment(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "darwin") {
    return {
      supported: false,
      platform,
      message: UNSUPPORTED_MESSAGE,
    };
  }

  const spawnImpl = options.spawnImpl || spawnSync;
  const derivedDataPath = resolveDerivedDataDir(options);

  const xcodeRes = spawnImpl("xcodebuild", ["-version"], { encoding: "utf8" });
  const xcodeInstalled = Boolean(xcodeRes && xcodeRes.status === 0);
  const xcodeParsed = xcodeInstalled
    ? parseXcodeVersion(xcodeRes.stdout)
    : { version: null, build: null, raw: "" };

  const simRes = listIosSimulators({ platform, spawnImpl });

  const derivedExists = fs.existsSync(derivedDataPath);
  const derivedBytes = derivedExists ? getDirectorySizeBytes(derivedDataPath) : 0;

  const ccacheRes = spawnImpl("ccache", ["--version"], { encoding: "utf8" });
  const ccacheAvailable = Boolean(ccacheRes && ccacheRes.status === 0);
  const ccacheVersionMatch = ccacheAvailable
    ? String(ccacheRes.stdout || "").match(/ccache\s+version\s+([^\s]+)/i)
    : null;

  return {
    supported: true,
    platform,
    xcode: {
      installed: xcodeInstalled,
      ...xcodeParsed,
    },
    simulators: {
      count: simRes.simulators.length,
      items: simRes.simulators,
      error: simRes.error || null,
    },
    derivedData: {
      path: derivedDataPath,
      exists: derivedExists,
      bytes: derivedBytes,
      formattedSize: formatBytes(derivedBytes),
    },
    ccache: {
      available: ccacheAvailable,
      version: ccacheVersionMatch ? ccacheVersionMatch[1] : null,
    },
  };
}

function cleanDerivedData(options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "darwin") {
    return {
      supported: false,
      platform,
      cleaned: false,
      path: null,
      bytesFreed: 0,
      message: UNSUPPORTED_MESSAGE,
    };
  }

  const derivedDataPath = resolveDerivedDataDir(options);
  const dryRun = Boolean(options.dryRun);
  if (!fs.existsSync(derivedDataPath)) {
    return {
      supported: true,
      platform,
      cleaned: false,
      dryRun,
      path: derivedDataPath,
      bytesFreed: 0,
      message: "DerivedData directory does not exist.",
    };
  }

  if (path.basename(derivedDataPath) !== "DerivedData" && !options.allowCustomPath) {
    throw new Error(`Refusing to remove non-DerivedData path: ${derivedDataPath}`);
  }

  const bytesFreed = getDirectorySizeBytes(derivedDataPath);
  if (dryRun) {
    return {
      supported: true,
      platform,
      cleaned: false,
      dryRun: true,
      path: derivedDataPath,
      bytesFreed,
      message: `Would remove ${formatBytes(bytesFreed)} from ${derivedDataPath}.`,
    };
  }

  fs.rmSync(derivedDataPath, { recursive: true, force: true });
  return {
    supported: true,
    platform,
    cleaned: true,
    dryRun: false,
    path: derivedDataPath,
    bytesFreed,
    message: `Removed ${formatBytes(bytesFreed)} from ${derivedDataPath}.`,
  };
}

function runIosCli(argv = process.argv.slice(2), options = {}) {
  const flags = new Set(argv);
  if (flags.has("--help") || flags.has("-h")) {
    console.log(
      [
        "Usage: node ios.cjs [options]",
        "",
        "Options:",
        "  --simulators   List available iOS simulators",
        "  --clean        Clean Xcode DerivedData directory",
        "  --dry-run      Preview DerivedData cleanup without deleting",
        "  --json         Emit JSON output",
        "  -h, --help     Show this help message",
      ].join("\n"),
    );
    return 0;
  }

  const asJson = flags.has("--json");
  const wantClean = flags.has("--clean");
  const wantSimulators = flags.has("--simulators");
  const dryRun = flags.has("--dry-run");

  if (wantClean) {
    const res = cleanDerivedData({ ...options, dryRun });
    console.log(asJson ? JSON.stringify(res, null, 2) : `[ios] ${res.message}`);
    return 0;
  }

  if (wantSimulators) {
    const res = listIosSimulators(options);
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    if (!res.supported) {
      console.log(`[ios] ${res.message}`);
      return 0;
    }
    if (res.error) {
      console.log(`[ios] Error listing simulators: ${res.error}`);
      return 1;
    }
    console.log(`[ios] Available simulators (${res.simulators.length}):`);
    for (const sim of res.simulators) {
      console.log(`  - ${sim.name} (${sim.runtime}) [${sim.state}] ${sim.udid}`);
    }
    return 0;
  }

  const info = inspectIosEnvironment(options);
  if (asJson) {
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }
  if (!info.supported) {
    console.log(`[ios] ${info.message}`);
    return 0;
  }

  console.log(
    `[ios] Xcode: ${info.xcode.installed ? `${info.xcode.version} (${info.xcode.build})` : "not installed"}`,
  );
  console.log(`[ios] Simulators: ${info.simulators.count} available`);
  console.log(
    `[ios] DerivedData: ${info.derivedData.exists ? info.derivedData.formattedSize : "not found"} (${info.derivedData.path})`,
  );
  console.log(
    `[ios] ccache: ${info.ccache.available ? `available (${info.ccache.version || "unknown"})` : "not found"}`,
  );
  return 0;
}

if (require.main === module) {
  process.exit(runIosCli());
}

module.exports = {
  inspectIosEnvironment,
  listIosSimulators,
  cleanDerivedData,
  runIosCli,
};
