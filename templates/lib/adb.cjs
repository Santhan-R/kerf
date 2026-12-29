/**
 * lib/adb.cjs
 *
 * Connected device & ABI detection, wireless debugging mDNS/tcpip helper,
 * real LAN IPv4 detection (filtering virtual/VPN NICs), installed app verification
 * (package, flavor, ABI, debuggable variant, signing identity, native fingerprint
 * via dumpsys + lastUpdateTime-verified local ledger), --fastdeploy APK install
 * with automatic fallback, reverse port forwarding, and `am start` launch.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getToolsCacheRoot } = require("./tools.cjs");

const VALID_ABIS = new Set(["armeabi-v7a", "arm64-v8a", "x86", "x86_64"]);

const VIRTUAL_IFACE_PATTERN =
  /vethernet|wsl|hyper-v|docker|br-|veth|tailscale|zerotier|virtualbox|vmware|utun|^tun|^tap|loopback/i;
const PREFERRED_IFACE_PATTERN = /wi-?fi|wlan|ethernet|^en\d+|^eth\d+/i;

function isKnownFingerprint(fingerprint) {
  if (typeof fingerprint !== "string") return false;
  const trimmed = fingerprint.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "unknown") return false;
  return true;
}

function fingerprintsMatch(expectedFp, actualFp) {
  if (!isKnownFingerprint(expectedFp) || !isKnownFingerprint(actualFp)) {
    return false;
  }
  const exp = expectedFp.trim();
  const act = actualFp.trim();
  if (exp === act) return true;
  if (exp.length >= 16 && act.length >= 16 && exp.slice(0, 16) === act.slice(0, 16)) {
    return !(exp.length > 16 && act.length > 16);
  }
  return false;
}

function runAdb(args, { timeout = 30000, inherit = false } = {}) {
  return spawnSync("adb", args, {
    encoding: inherit ? undefined : "utf8",
    timeout,
    stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
  });
}

function parseAdbDevices(output) {
  const devices = [];
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("List of devices") || line.startsWith("*")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const state = parts[1];
    const modelMatch = line.match(/model:(\S+)/);
    const productMatch = line.match(/product:(\S+)/);
    const isWifi = /:\d+$/.test(serial) || serial.includes("_adb-tls-connect");
    devices.push({
      serial,
      state,
      model: modelMatch ? modelMatch[1] : null,
      product: productMatch ? productMatch[1] : null,
      transport: isWifi ? "wifi" : serial.startsWith("emulator-") ? "emulator" : "usb",
    });
  }
  return devices;
}

function listDevices() {
  const result = runAdb(["devices", "-l"], { timeout: 10000 });
  if (result.status !== 0) {
    return [];
  }
  return parseAdbDevices(result.stdout);
}

function selectDevice(devices = listDevices(), requestedSerial = null) {
  const ready = devices.filter((d) => d.state === "device");
  if (requestedSerial) {
    const match = ready.find((d) => d.serial === requestedSerial);
    if (!match) {
      throw new Error(
        `Requested ADB device "${requestedSerial}" not found or not ready. Connected: ${ready.map((d) => d.serial).join(", ") || "none"}`,
      );
    }
    return match;
  }
  if (ready.length === 0) return null;
  if (ready.length === 1) return ready[0];
  return (
    ready.find((d) => d.transport === "usb") ||
    ready.find((d) => d.transport === "wifi") ||
    ready[0]
  );
}

function getDeviceAbi(serial) {
  const result = runAdb(["-s", serial, "shell", "getprop", "ro.product.cpu.abi"], { timeout: 5000 });
  if (result.status !== 0) return "arm64-v8a";
  const abi = (result.stdout || "").trim();
  return VALID_ABIS.has(abi) ? abi : "arm64-v8a";
}

function getDeviceStatePath() {
  return path.join(getToolsCacheRoot(), "device-state.json");
}

function readDeviceState() {
  try {
    const raw = fs.readFileSync(getDeviceStatePath(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDeviceState(state) {
  try {
    const statePath = getDeviceStatePath();
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");
  } catch (error) {
    console.warn(`[ADB] Could not update device state ledger: ${error.message}`);
  }
}

function parsePackageInfo(dumpsysOutput) {
  const stdout = String(dumpsysOutput || "");
  if (
    !stdout ||
    /Unable to find package:/i.test(stdout) ||
    (!/versionCode=/.test(stdout) && !/codePath=/.test(stdout))
  ) {
    return {
      installed: false,
      packageName: null,
      lastUpdateTime: null,
      versionCode: null,
      metaFingerprint: null,
      debuggable: null,
      primaryCpuAbi: null,
      signature: null,
    };
  }

  const pkgMatch = stdout.match(/^\s*Package\s+\[([^\]]+)\]/m);
  const updateMatch = stdout.match(/lastUpdateTime=([^\r\n]+)/);
  const versionMatch = stdout.match(/versionCode=(\d+)/);
  const metaMatch = stdout.match(
    /(?:kerf|expo_android_kit|sbkm)\.native_fingerprint\s*=\s*([^\s,}\]]+)/,
  );
  const rawMetaFp = metaMatch ? metaMatch[1].trim() : null;
  const metaFingerprint = isKnownFingerprint(rawMetaFp) ? rawMetaFp : null;

  const abiMatch = stdout.match(/primaryCpuAbi=([^\s\r\n]+)/);
  const rawAbi = abiMatch ? abiMatch[1].trim() : null;
  const primaryCpuAbi = rawAbi && rawAbi !== "null" ? rawAbi : null;

  let debuggable = null;
  const flagsMatches = [...stdout.matchAll(/\b(?:pkgF|f)lags=\[([^\]]*)\]/g)];
  if (flagsMatches.length > 0) {
    const combinedFlags = flagsMatches.map((m) => m[1]).join(" ");
    debuggable = /\bDEBUGGABLE\b/.test(combinedFlags);
  }

  // Modern Android emits `signatures=[PackageSignatures{... signatures:[abcdef01], ...}]`
  let signature = null;
  const modernSig = stdout.match(/PackageSignatures\{[^}]*?\bsignatures:\[([^\]]*)\]/);
  if (modernSig && modernSig[1].trim()) {
    signature = modernSig[1].trim();
  } else {
    const legacySig = stdout.match(/\bsignatures=\[([^\]]*)\]/);
    if (legacySig && legacySig[1].trim() && !legacySig[1].includes("PackageSignatures")) {
      signature = legacySig[1].trim();
    }
  }

  return {
    installed: true,
    packageName: pkgMatch ? pkgMatch[1].trim() : null,
    lastUpdateTime: updateMatch ? updateMatch[1].trim() : null,
    versionCode: versionMatch ? versionMatch[1].trim() : null,
    metaFingerprint,
    debuggable,
    primaryCpuAbi,
    signature,
  };
}

function getPackageInfo(serial, appId) {
  const pathCheck = runAdb(["-s", serial, "shell", "pm", "path", appId], { timeout: 5000 });
  if (pathCheck.status !== 0 || !String(pathCheck.stdout || "").includes("package:")) {
    return parsePackageInfo("");
  }

  const result = runAdb(["-s", serial, "shell", "dumpsys", "package", appId], { timeout: 10000 });
  if (result.status !== 0) {
    return parsePackageInfo("");
  }
  return parsePackageInfo(result.stdout);
}

function getVerifiedLedgerEntry(serial, appId, info) {
  const key = `${serial}:${appId}`;
  const entry = readDeviceState()[key];
  if (!entry || !entry.lastUpdateTime || !info?.lastUpdateTime) {
    return null;
  }
  return entry.lastUpdateTime === info.lastUpdateTime ? entry : null;
}

function evaluateInstalledApp(info, entry, appId, expected = {}) {
  if (expected.fingerprint !== undefined && !isKnownFingerprint(expected.fingerprint)) {
    return { matched: false, reason: "unknown-fingerprint", fingerprint: null, info, entry };
  }
  if (!info || !info.installed) {
    return { matched: false, reason: "not-installed", fingerprint: null, info, entry };
  }
  if (info.packageName && appId && info.packageName !== appId) {
    return { matched: false, reason: "package-mismatch", fingerprint: null, info, entry };
  }

  const installedFp = isKnownFingerprint(info.metaFingerprint)
    ? info.metaFingerprint
    : isKnownFingerprint(entry?.fingerprint)
      ? entry.fingerprint
      : null;

  if (!installedFp) {
    return { matched: false, reason: "no-installed-fingerprint", fingerprint: null, info, entry };
  }

  if (expected.fingerprint !== undefined && !fingerprintsMatch(expected.fingerprint, installedFp)) {
    return { matched: false, reason: "fingerprint-mismatch", fingerprint: installedFp, info, entry };
  }

  if (expected.buildType === "debug" && info.debuggable === false) {
    return { matched: false, reason: "not-debuggable", fingerprint: installedFp, info, entry };
  }
  if (expected.buildType && entry?.buildType && entry.buildType !== expected.buildType) {
    return { matched: false, reason: "build-type-mismatch", fingerprint: installedFp, info, entry };
  }

  if (
    expected.flavor !== undefined &&
    entry?.flavor !== undefined &&
    (entry.flavor || "") !== (expected.flavor || "")
  ) {
    return { matched: false, reason: "flavor-mismatch", fingerprint: installedFp, info, entry };
  }

  if (expected.abi) {
    const isMultiArch = expected.abi === "all" || expected.abi.includes(",");
    if (isMultiArch) {
      if (entry?.abi && entry.abi !== "all") {
        return { matched: false, reason: "abi-mismatch", fingerprint: installedFp, info, entry };
      }
    } else {
      if (
        info.primaryCpuAbi &&
        VALID_ABIS.has(info.primaryCpuAbi) &&
        info.primaryCpuAbi !== expected.abi
      ) {
        return { matched: false, reason: "abi-mismatch", fingerprint: installedFp, info, entry };
      }
      if (entry?.abi && entry.abi !== "all" && entry.abi !== expected.abi) {
        return { matched: false, reason: "abi-mismatch", fingerprint: installedFp, info, entry };
      }
    }
  }

  if (entry?.packageSignature && info.signature && entry.packageSignature !== info.signature) {
    return { matched: false, reason: "signing-mismatch", fingerprint: installedFp, info, entry };
  }
  if (expected.signingIdentity) {
    if (!entry?.signingIdentity) {
      return { matched: false, reason: "signing-unverified", fingerprint: installedFp, info, entry };
    }
    if (entry.signingIdentity !== expected.signingIdentity) {
      return { matched: false, reason: "signing-mismatch", fingerprint: installedFp, info, entry };
    }
  }

  return { matched: true, reason: "verified-installed-hit", fingerprint: installedFp, info, entry };
}

function checkInstalledApp(serial, appId, expected = {}) {
  const info = getPackageInfo(serial, appId);
  const entry = info.installed ? getVerifiedLedgerEntry(serial, appId, info) : null;
  return evaluateInstalledApp(info, entry, appId, expected);
}

function getInstalledFingerprint(serial, appId) {
  const info = getPackageInfo(serial, appId);
  if (!info.installed) return null;
  if (isKnownFingerprint(info.metaFingerprint)) return info.metaFingerprint;

  const entry = getVerifiedLedgerEntry(serial, appId, info);
  return isKnownFingerprint(entry?.fingerprint) ? entry.fingerprint : null;
}

function recordInstalledFingerprint(serial, appId, fingerprint, meta = {}) {
  if (!serial || !appId || !isKnownFingerprint(fingerprint)) return;
  const info = getPackageInfo(serial, appId);
  if (!info.installed || !info.lastUpdateTime) return;
  const state = readDeviceState();
  state[`${serial}:${appId}`] = {
    fingerprint: fingerprint.trim(),
    lastUpdateTime: info.lastUpdateTime,
    versionCode: info.versionCode,
    appId,
    flavor: meta.flavor !== undefined ? meta.flavor || "" : undefined,
    buildType: meta.buildType || "debug",
    abi: meta.abi || info.primaryCpuAbi || null,
    signingIdentity: meta.signingIdentity || null,
    packageSignature: info.signature || null,
    debuggable: info.debuggable,
    installedAt: new Date().toISOString(),
  };
  writeDeviceState(state);
}

function installApk(
  serial,
  apkPath,
  { appId, fingerprint, flavor, buildType = "debug", abi = null, signingIdentity = null } = {},
) {
  console.log(`[ADB] Installing ${path.basename(apkPath)} on ${serial} (--fastdeploy)...`);
  const fastResult = runAdb(["-s", serial, "install", "--fastdeploy", "-r", "-d", apkPath], {
    timeout: 180000,
    inherit: true,
  });

  if (fastResult.status !== 0) {
    console.warn("[ADB] --fastdeploy failed or unsupported; retrying standard install...");
    const fallbackResult = runAdb(["-s", serial, "install", "-r", "-d", apkPath], {
      timeout: 180000,
      inherit: true,
    });
    if (fallbackResult.status !== 0) {
      throw new Error(`adb install failed with exit code ${fallbackResult.status ?? 1}`);
    }
  }

  if (appId && isKnownFingerprint(fingerprint)) {
    recordInstalledFingerprint(serial, appId, fingerprint, {
      flavor,
      buildType,
      abi,
      signingIdentity,
    });
  }
}

function isLinkLocalOrCgnat(ip) {
  if (ip.startsWith("169.254.")) return true;
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

function isDockerPrivate172(ip) {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

function detectLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    if (VIRTUAL_IFACE_PATTERN.test(name)) continue;

    for (const addr of addrs) {
      if (addr.internal || addr.family !== "IPv4") continue;
      if (isLinkLocalOrCgnat(addr.address)) continue;

      const isPrimaryLan = addr.address.startsWith("192.168.") || addr.address.startsWith("10.");
      const isPreferredName = PREFERRED_IFACE_PATTERN.test(name);
      candidates.push({
        name,
        address: addr.address,
        isPrimaryLan,
        isPreferredName,
        is172: isDockerPrivate172(addr.address),
      });
    }
  }

  if (candidates.length === 0) return null;

  const hasPrimary = candidates.some((c) => c.isPrimaryLan);
  const filtered = hasPrimary ? candidates.filter((c) => !c.is172) : candidates;

  filtered.sort((a, b) => {
    const score = (c) => (c.isPreferredName ? 4 : 0) + (c.isPrimaryLan ? 2 : 0);
    return score(b) - score(a);
  });

  return filtered[0].address;
}

function getDeviceWifiIp(serial) {
  const routeResult = runAdb(["-s", serial, "shell", "ip", "route"], { timeout: 5000 });
  const routeOut = String(routeResult.stdout || "");
  const routeMatch = routeOut.match(/wlan0\s+.*?\bsrc\s+(\d+\.\d+\.\d+\.\d+)/);
  if (routeMatch) return routeMatch[1];

  const addrResult = runAdb(["-s", serial, "shell", "ip", "-f", "inet", "addr", "show", "wlan0"], {
    timeout: 5000,
  });
  const addrMatch = String(addrResult.stdout || "").match(/inet\s+(\d+\.\d+\.\d+\.\d+)\//);
  return addrMatch ? addrMatch[1] : null;
}

function connectWifi() {
  const devices = listDevices();
  const existingWifi = devices.find((d) => d.state === "device" && d.transport === "wifi");
  if (existingWifi) {
    console.log(`[ADB Wi-Fi] Already connected: ${existingWifi.serial} (${existingWifi.model || "device"})`);
    return { connected: true, device: existingWifi, method: "existing" };
  }

  const mdns = runAdb(["mdns", "services"], { timeout: 8000 });
  if (mdns.status === 0 && mdns.stdout) {
    const tlsLines = String(mdns.stdout)
      .split(/\r?\n/)
      .filter((line) => line.includes("_adb-tls-connect"));
    for (const line of tlsLines) {
      const endpointMatch = line.match(/(\d+\.\d+\.\d+\.\d+:\d+)/);
      if (!endpointMatch) continue;
      const endpoint = endpointMatch[1];
      console.log(`[ADB Wi-Fi] Found wireless debugging device via mDNS: ${endpoint}`);
      const conn = runAdb(["connect", endpoint], { timeout: 10000 });
      if (conn.status === 0 && /connected to/i.test(String(conn.stdout || ""))) {
        const refreshed = listDevices().find((d) => d.serial === endpoint && d.state === "device");
        console.log(`[ADB Wi-Fi] Connected to ${endpoint}`);
        return { connected: true, device: refreshed || { serial: endpoint, transport: "wifi" }, method: "mdns" };
      }
    }
  }

  const usbDevice = devices.find((d) => d.state === "device" && d.transport === "usb");
  if (usbDevice) {
    const ip = getDeviceWifiIp(usbDevice.serial);
    if (!ip) {
      console.warn(
        `[ADB Wi-Fi] USB device ${usbDevice.serial} found, but could not determine its wlan0 IP. Is Wi-Fi enabled?`,
      );
      return { connected: false, reason: "no-wlan-ip" };
    }
    console.log(`[ADB Wi-Fi] Switching ${usbDevice.serial} to TCP/IP mode on port 5555...`);
    runAdb(["-s", usbDevice.serial, "tcpip", "5555"], { timeout: 10000 });
    const endpoint = `${ip}:5555`;
    const conn = runAdb(["connect", endpoint], { timeout: 10000 });
    const out = String(conn.stdout || "").trim();
    if (conn.status === 0 && /connected to/i.test(out)) {
      console.log(`[ADB Wi-Fi] Connected to ${endpoint}. You can now unplug USB.`);
      const refreshed = listDevices().find((d) => d.serial === endpoint && d.state === "device");
      return { connected: true, device: refreshed || { serial: endpoint, transport: "wifi" }, method: "tcpip" };
    }
    console.warn(`[ADB Wi-Fi] Failed to connect to ${endpoint}: ${out || conn.stderr}`);
    return { connected: false, reason: "connect-failed", endpoint };
  }

  console.log(
    "[ADB Wi-Fi] No wireless or USB device found. Enable Wireless Debugging on your phone and pair via `adb pair <ip>:<port>`, or plug in via USB once.",
  );
  return { connected: false, reason: "no-device" };
}

function setupReversePorts(serial, ports) {
  for (const port of [...new Set(ports.filter((p) => Number.isInteger(p) && p > 0))]) {
    const result = runAdb(["-s", serial, "reverse", `tcp:${port}`, `tcp:${port}`], { timeout: 5000 });
    if (result.status === 0) {
      console.log(`[ADB] Reverse forwarded tcp:${port} -> localhost:${port}`);
    } else {
      console.warn(`[ADB] Warning: could not reverse port ${port}: ${String(result.stderr || "").trim()}`);
    }
  }
}

function buildDevClientUrl(scheme, metroUrl) {
  if (!scheme || !metroUrl) return null;
  const normalizedScheme = String(scheme).trim();
  if (!normalizedScheme || /^https?$/i.test(normalizedScheme) || normalizedScheme.includes("_")) {
    return null;
  }
  return `${normalizedScheme}://?__expo_url=${encodeURIComponent(metroUrl)}`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function launchApp(serial, appId, namespace, { url = null } = {}) {
  const component = `${appId}/${namespace}.MainActivity`;
  if (url) {
    console.log(`[ADB] Launching ${component} -> ${url}`);
  } else {
    console.log(`[ADB] Launching ${component}...`);
  }
  const args = url
    ? [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-a",
        "android.intent.action.VIEW",
        "-f",
        "0x20000000",
        "-n",
        component,
        "-d",
        shellQuote(url),
      ]
    : [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-a",
        "android.intent.action.MAIN",
        "-c",
        "android.intent.category.LAUNCHER",
        "-n",
        component,
      ];
  const result = runAdb(args, { timeout: 10000 });
  if (result.status !== 0) {
    console.warn(`[ADB] Launch warning: ${String(result.stderr || result.stdout || "").trim()}`);
  }
}

module.exports = {
  isKnownFingerprint,
  runAdb,
  parseAdbDevices,
  listDevices,
  selectDevice,
  getDeviceAbi,
  parsePackageInfo,
  getPackageInfo,
  evaluateInstalledApp,
  checkInstalledApp,
  getInstalledFingerprint,
  recordInstalledFingerprint,
  installApk,
  detectLanIp,
  connectWifi,
  setupReversePorts,
  buildDevClientUrl,
  launchApp,
  getDeviceStatePath,
};
