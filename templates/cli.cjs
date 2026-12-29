#!/usr/bin/env node
/**
 * cli.cjs
 *
 * Local kerf workflow CLI (owned by your repo):
 *   run | apk [--aab] | dev-apk | open | check | audit | bench | wifi | clean |
 *   stop-daemons | sync-keystore | doctor | precommit | design | skills | gradle-patch | ios | menu
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { resolveProjectConfig, readKitManifest } = require("./lib/config.cjs");
const {
  formatOsc8Link,
  shouldAutoReveal,
  revealInFileExplorer,
  saveLastArtifact,
  readLastArtifact,
} = require("./lib/reveal.cjs");
const {
  loadAppEnv,
  getApiOrigin,
  requireApiOrigin,
  extractLocalApiPort,
} = require("./lib/env.cjs");
const { detectPackageManager, spawnPackageExec } = require("./lib/pm.cjs");

function tryRequire(relPath) {
  const fullPath = path.join(__dirname, relPath);
  return fs.existsSync(fullPath) ? require(fullPath) : null;
}

function requireModule(relPath, moduleName) {
  const mod = tryRequire(relPath);
  if (!mod) {
    throw new Error(
      `${moduleName} module is not installed. Run \`npx kerf add ${moduleName}\`.`,
    );
  }
  return mod;
}

function parseArgs(rawArgs) {
  const flags = new Set();
  const values = {};
  const positionals = [];

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === "-d" || arg === "--device") {
      values.device = rawArgs[++i];
    } else if (arg === "--port") {
      values.port = Number.parseInt(rawArgs[++i], 10);
    } else if (arg.startsWith("--port=")) {
      values.port = Number.parseInt(arg.slice(7), 10);
    } else if (arg.startsWith("--device=")) {
      values.device = arg.slice(9);
    } else if (arg === "--apk") {
      values.apk = rawArgs[++i];
    } else if (arg.startsWith("--apk=")) {
      values.apk = arg.slice(6);
    } else if (arg === "--budget") {
      values.budget = rawArgs[++i];
    } else if (arg.startsWith("--budget=")) {
      values.budget = arg.slice(9);
    } else if (arg === "--write-baseline") {
      values.writeBaseline = rawArgs[++i];
    } else if (arg.startsWith("--write-baseline=")) {
      values.writeBaseline = arg.slice(17);
    } else if (arg === "--runs") {
      values.runs = Number.parseInt(rawArgs[++i], 10);
    } else if (arg.startsWith("--runs=")) {
      values.runs = Number.parseInt(arg.slice(7), 10);
    } else if (arg.startsWith("--")) {
      flags.add(arg);
    } else {
      positionals.push(arg);
    }
  }

  return { flags, values, positionals };
}

function formatBytes(bytes) {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${mb.toFixed(2)} MB`;
}

function announceAndRevealArtifact(projectRoot, label, outPath, parsed) {
  const absPath = path.resolve(outPath);
  const size = fs.existsSync(absPath) ? ` (${formatBytes(fs.statSync(absPath).size)})` : "";
  saveLastArtifact(projectRoot, absPath);

  console.log(`\n${label}: ${absPath}${size}`);
  console.log(`  Folder: ${formatOsc8Link("Open output folder", path.dirname(absPath))}`);
  console.log(`  File:   ${formatOsc8Link(path.basename(absPath), absPath)}`);

  const manifest = readKitManifest(__dirname);
  const preferences = manifest?.preferences || {};
  if (shouldAutoReveal({ flags: parsed.flags, preferences })) {
    const res = revealInFileExplorer(absPath);
    if (res.opened) {
      console.log("  [Explorer] Opened output folder and selected build artifact.");
    }
  }
  console.log("");
}

function getFolderSize(dirPath) {
  let size = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        size += getFolderSize(fullPath);
      } else if (entry.isFile()) {
        size += fs.statSync(fullPath).size;
      }
    }
  } catch {
    // Ignore permission/transient errors
  }
  return size;
}

function syncKeystoreAndServices(cfg) {
  const androidDir = path.join(cfg.projectRoot, "android");
  const sharedKeystore = tryRequire("./plugin/shared-keystore.cjs");
  if (sharedKeystore && cfg.sharedDebugKeystore) {
    const ksResult = sharedKeystore.syncSharedKeystoreFile(
      cfg.projectRoot,
      androidDir,
      cfg.sharedDebugKeystore,
    );
    if (ksResult.copied) {
      console.log(`[Keystore] Synced ${cfg.sharedDebugKeystore} -> android/app/debug.keystore`);
    }
  }

  const productFlavors = tryRequire("./plugin/product-flavors.cjs");
  if (productFlavors) {
    if (cfg.flavorsEnabled) {
      productFlavors.syncFlavorResources(cfg.projectRoot, androidDir, {
        baseName: cfg.appName,
        environments: cfg.options.flavors.environments,
      });
    } else {
      const src = path.join(cfg.projectRoot, "google-services.json");
      const dst = path.join(androidDir, "app", "google-services.json");
      if (productFlavors.copyFileIfChanged(src, dst)) {
        console.log("[Keystore] Synced google-services.json -> android/app/google-services.json");
      }
    }
  }
}

const ALLOWED_TRACE_FIELDS = [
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
];

const NOOP_TRACE = Object.freeze({
  event() {},
  finish() {},
});

let activeTrace = null;
let bundlerActive = false;

function createBuildTrace(projectRoot, command) {
  const buildLog = tryRequire("./lib/build-log.cjs");
  if (!buildLog || typeof buildLog.startBuild !== "function") {
    return NOOP_TRACE;
  }
  try {
    const trace = buildLog.startBuild(projectRoot, command);
    if (!trace || typeof trace.event !== "function" || typeof trace.finish !== "function") {
      return NOOP_TRACE;
    }
    return trace;
  } catch {
    return NOOP_TRACE;
  }
}

function emitTrace(trace, stage, fields = {}) {
  if (!trace || typeof trace.event !== "function") return;
  const sanitized = {};
  for (const key of ALLOWED_TRACE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(fields, key) || fields[key] === undefined) {
      continue;
    }
    if (key === "changed") {
      if (Array.isArray(fields.changed)) {
        sanitized.changed = fields.changed
          .filter((item) => typeof item === "string" && item.trim())
          .map((item) => item.trim().slice(0, 80))
          .slice(0, 50);
      }
      continue;
    }
    if (key === "profile" && typeof fields.profile === "boolean") {
      sanitized.profile = fields.profile ? "enabled" : "disabled";
      continue;
    }
    sanitized[key] = fields[key];
  }
  try {
    trace.event(stage, sanitized);
  } catch {
    // Tracing must never break builds.
  }
}

function isKnownFingerprint(fingerprint) {
  return (
    typeof fingerprint === "string" &&
    fingerprint.trim().length > 0 &&
    fingerprint.trim().toLowerCase() !== "unknown"
  );
}

function resolveExpectedSigningIdentity(cfg, cache) {
  if (!cache || typeof cache.getSigningIdentity !== "function") return null;
  if (cfg.sharedDebugKeystore) {
    const sharedPath = path.resolve(cfg.projectRoot, cfg.sharedDebugKeystore);
    const id = cache.getSigningIdentity(sharedPath);
    if (id) return id;
  }
  const appKeystore = path.join(cfg.projectRoot, "android", "app", "debug.keystore");
  return cache.getSigningIdentity(appKeystore);
}

function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

function printExplainReport(report) {
  console.log(`\n=== kerf ${report.command} --explain (read-only) ===`);
  console.log("  No installs, tool downloads, prebuild, cache touches, or app launches performed.");
  console.log(`  Action:           ${report.action}`);
  console.log(`  Reason:           ${report.reason}`);
  console.log(`  Flavor:           ${report.flavor || "default"}`);
  console.log(`  Package (appId):  ${report.appId}`);
  console.log(`  Build variant:    ${report.buildType}`);
  console.log(`  ABI:              ${report.abi}${report.abiAssumed ? " (assumed)" : ""}`);
  console.log(`  Fingerprint:      ${report.fingerprint}`);
  console.log(`  Signing identity: ${report.signingIdentity || "unavailable"}`);
  console.log(`  Force flags:      ${report.forceFlags.length ? report.forceFlags.join(", ") : "none"}`);
  if (report.device !== undefined) {
    console.log(`  Device:           ${report.device}`);
  }
  if (report.installedCheck) {
    console.log(`  Installed check:  ${report.installedCheck}`);
  }
  if (report.apkCacheCheck) {
    console.log(`  APK cache check:  ${report.apkCacheCheck}`);
  }
  console.log(`  Tools check:      ${report.toolsCheck}`);
  console.log(`  Prebuild:         ${report.prebuild}`);
  if (report.bundleRerun) {
    console.log(`  JS bundle rerun:  ${report.bundleRerun}`);
  }
  if (report.changed && report.changed.length > 0) {
    console.log(`  Changed sources:  ${report.changed.join(", ")}`);
  }
  console.log("  Timings:");
  for (const [label, ms] of Object.entries(report.timings)) {
    console.log(`    - ${label}: ${formatMs(ms)}`);
  }
  console.log("");
}

function runGradle(androidDir, args, env, { trace = null, profile = false } = {}) {
  const tools = requireModule("./lib/tools.cjs", "android-cli");
  if (typeof tools.runGradleWithDiagnostics !== "function") {
    throw new Error(
      "tools.runGradleWithDiagnostics is unavailable. Run `npx kerf update` to update android-cli.",
    );
  }
  const result = tools.runGradleWithDiagnostics({
    androidDir,
    args,
    env,
    trace,
    profile: Boolean(profile),
  });

  if (!result || result.error || result.signal || result.status !== 0) {
    if (result?.signal === "SIGINT" || result?.signal === "SIGTERM") {
      emitTrace(trace, "gradle", {
        status: "interrupted",
        reason: result.signal === "SIGINT" ? "sigint" : "sigterm",
        profile: Boolean(profile),
      });
      trace?.finish("interrupted");
      const err = new Error(`Gradle interrupted by ${result.signal}`);
      err.exitCode = result.signal === "SIGINT" ? 130 : 143;
      err.traceFinished = true;
      throw err;
    }
    const reason = result?.error
      ? "spawn-error"
      : result?.signal
        ? "signal"
        : "nonzero-exit";
    emitTrace(trace, "gradle", { status: "failed", reason, profile: Boolean(profile) });
    const msg = result?.error
      ? `Gradle failed to spawn: ${result.error.message}`
      : result?.signal
        ? `Gradle terminated by signal ${result.signal}`
        : `Gradle exited with status ${result?.status ?? 1}`;
    const err = new Error(msg);
    err.exitCode = result?.status || 1;
    throw err;
  }
}

function resolveBuildEnv(baseEnv, cmakeVersion, launcher) {
  return {
    ...baseEnv,
    CMAKE_VERSION: cmakeVersion,
    ...(launcher ? { ANDROID_COMPILER_LAUNCHER: launcher.path, ...launcher.env } : {}),
  };
}

function checkMetroStatus(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${port}/status`, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        resolve(res.statusCode === 200 && body.includes("packager-status:running"));
      });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

async function waitForMetroReady(
  port,
  { timeoutMs = 60000, intervalMs = 250, isCancelled = () => false } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isCancelled()) return false;
    if (await checkMetroStatus(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

function hasDevClient(projectRoot) {
  return fs.existsSync(path.join(projectRoot, "node_modules", "expo-dev-client"));
}

function startBundler(projectRoot, env, port, { onReady, onInterrupted } = {}) {
  const pm = detectPackageManager(projectRoot);
  console.log(`[Metro] Starting Expo Dev Client bundler on port ${port} (${pm.name})...`);
  bundlerActive = true;
  let exited = false;
  const child = spawnPackageExec(
    projectRoot,
    "expo",
    ["start", "--dev-client", "--port", String(port)],
    { env, stdio: "inherit", sync: false },
  );

  if (typeof onReady === "function") {
    waitForMetroReady(port, { isCancelled: () => exited }).then((ready) => {
      if (!exited) {
        onReady(ready);
      }
    });
  }

  child.on("exit", (code) => {
    exited = true;
    bundlerActive = false;
    if (typeof onInterrupted === "function") {
      onInterrupted();
    }
    process.exit(code ?? 0);
  });
  process.on("SIGINT", () => {
    exited = true;
    if (typeof onInterrupted === "function") {
      onInterrupted();
    }
    child.kill("SIGINT");
  });
  process.on("SIGTERM", () => {
    exited = true;
    if (typeof onInterrupted === "function") {
      onInterrupted();
    }
    child.kill("SIGTERM");
  });
}

async function computeFingerprintSafe(fpMod, projectRoot) {
  try {
    return await fpMod.computeAndroidFingerprint(projectRoot);
  } catch (error) {
    console.warn(`[Prebuild] Fingerprint computation failed (${error.message}).`);
    return null;
  }
}

async function cmdRun(parsed) {
  const tools = requireModule("./lib/tools.cjs", "android-cli");
  const fpMod = requireModule("./lib/fingerprint.cjs", "android-cli");
  const cache = requireModule("./lib/cache.cjs", "android-cli");
  const adb = requireModule("./lib/adb.cjs", "android-cli");

  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const { env } = loadAppEnv(projectRoot, appEnv);

  const explain = parsed.flags.has("--explain");
  const profile = parsed.flags.has("--profile");
  const forceBuild = parsed.flags.has("--force-build");
  const forceInstall = parsed.flags.has("--force-install");
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches");
  const noBundler = parsed.flags.has("--no-bundler");
  const usbMode =
    parsed.flags.has("--usb") || process.env.REACT_NATIVE_PACKAGER_HOSTNAME === "localhost";
  const port =
    parsed.values.port || Number.parseInt(process.env.RCT_METRO_PORT || "8081", 10) || 8081;

  const forceFlags = [
    forceBuild ? "--force-build" : null,
    forceInstall ? "--force-install" : null,
    forcePrebuild ? "--prebuild" : null,
  ].filter(Boolean);

  if (explain) {
    const totalStart = performance.now();
    const timings = {};

    let t = performance.now();
    const fp = await computeFingerprintSafe(fpMod, projectRoot);
    timings.fingerprint = performance.now() - t;

    const fingerprint = fp?.hash || "unknown";
    const knownFp = isKnownFingerprint(fingerprint);
    const shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    const stamp = fpMod.readStamp(projectRoot);
    const hasAndroid = fpMod.hasAndroidProject(projectRoot);
    const signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

    t = performance.now();
    let device = null;
    let deviceError = null;
    try {
      device = adb.selectDevice(adb.listDevices(), parsed.values.device || null);
    } catch (error) {
      deviceError = error.message;
    }
    const abiAssumed = !device && !allArch;
    const abi = allArch
      ? "armeabi-v7a,arm64-v8a,x86,x86_64"
      : device
        ? adb.getDeviceAbi(device.serial)
        : "arm64-v8a";
    const cacheAbi = allArch ? "all" : abi;
    timings.device = performance.now() - t;

    t = performance.now();
    let installedCheck = { matched: false, reason: device ? "skipped-force" : "no-device" };
    if (device && !forceBuild && !forceInstall && !forcePrebuild && knownFp) {
      installedCheck = adb.checkInstalledApp(device.serial, cfg.appId, {
        fingerprint,
        flavor: cfg.flavor,
        buildType: "debug",
        abi: cacheAbi,
        signingIdentity,
      });
    } else if (device && !knownFp) {
      installedCheck = { matched: false, reason: "unknown-fingerprint" };
    } else if (device && forceFlags.length > 0) {
      installedCheck = { matched: false, reason: `forced (${forceFlags.join(", ")})` };
    }
    timings["installed-check"] = performance.now() - t;

    t = performance.now();
    const cacheMeta = {
      slug: cfg.slug,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType: "debug",
      abi: cacheAbi,
      fingerprint,
      signingIdentity,
    };
    const cacheCheck =
      !installedCheck.matched && !forceBuild && !forcePrebuild && knownFp
        ? cache.inspectCachedApk(cacheMeta, { verifyHash: true })
        : {
            hit: false,
            reason: installedCheck.matched
              ? "skipped-installed-hit"
              : !knownFp
                ? "unknown-fingerprint"
                : `forced (${forceFlags.join(", ")})`,
          };
    timings["apk-cache-check"] = performance.now() - t;
    timings.total = performance.now() - totalStart;

    let action;
    let reason;
    let toolsCheck;
    let prebuildStatus;
    if (installedCheck.matched) {
      action = "skip-all (installed-hit)";
      reason = `verified installed app matches fingerprint, package, flavor, ABI, debug variant${signingIdentity ? ", and signing identity" : ""}`;
      toolsCheck = "bypassed";
      prebuildStatus = "bypassed";
    } else if (cacheCheck.hit) {
      action = "install-cached (apk-cache-hit)";
      reason = `cached debug APK verified (${cacheCheck.reason}); skipping Gradle, tools check, and prebuild`;
      toolsCheck = "bypassed";
      prebuildStatus = "bypassed";
    } else {
      action = "build-and-install";
      reason = !knownFp
        ? "fingerprint is unknown; safe fallback forbids reuse"
        : forceFlags.length > 0
          ? `forced rebuild requested (${forceFlags.join(", ")})`
          : `installed=${installedCheck.reason}, cache=${cacheCheck.reason}`;
      toolsCheck = "would-run";
      prebuildStatus = forcePrebuild
        ? "would-run (forced)"
        : !hasAndroid
          ? "would-run (android/ missing)"
          : !knownFp
            ? "would-run (unknown-fingerprint)"
            : stamp === fingerprint
              ? "skip (stamp match)"
              : "would-run (fingerprint changed)";
    }

    printExplainReport({
      command: "run",
      action,
      reason,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType: cfg.debugVariant,
      abi,
      abiAssumed,
      fingerprint: shortFp,
      signingIdentity,
      forceFlags,
      device: device
        ? `${device.transport}${device.model ? `/${device.model}` : ""} [ready]`
        : deviceError
          ? `error (${deviceError})`
          : "none",
      installedCheck: installedCheck.matched
        ? `hit (${installedCheck.reason})`
        : `miss (${installedCheck.reason})`,
      apkCacheCheck: cacheCheck.hit ? `hit (${cacheCheck.reason})` : `miss (${cacheCheck.reason})`,
      toolsCheck,
      prebuild: prebuildStatus,
      changed: fp?.changed || [],
      timings,
    });
    return;
  }

  const trace = activeTrace;
  let traceFinished = false;
  const finishTrace = (status) => {
    if (traceFinished) return;
    traceFinished = true;
    trace.finish(status);
    if (activeTrace === trace) activeTrace = null;
  };

  try {
    emitTrace(trace, "start", {
      status: "ok",
      flavor: cfg.flavor || "default",
      buildType: cfg.debugVariant,
      profile,
    });

    let fp = await computeFingerprintSafe(fpMod, projectRoot);
    let fingerprint = fp?.hash || "unknown";
    let knownFp = isKnownFingerprint(fingerprint);
    let shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    const changed = fp?.changed || [];

    emitTrace(trace, "fingerprint", {
      status: knownFp ? (changed.length > 0 ? "changed" : "ok") : "unknown",
      reason: knownFp ? undefined : "unknown-fingerprint",
      flavor: cfg.flavor || "default",
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
      changed,
    });

    const device = adb.selectDevice(adb.listDevices(), parsed.values.device || null);
    if (!device) {
      throw new Error(
        "No connected Android device or emulator found. Connect via USB, run the `wifi` command, or start an emulator.",
      );
    }

    const abi = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : adb.getDeviceAbi(device.serial);
    const cacheAbi = allArch ? "all" : abi;
    let signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

    const installedCheck =
      !forceBuild && !forceInstall && !forcePrebuild && knownFp
        ? adb.checkInstalledApp(device.serial, cfg.appId, {
            fingerprint,
            flavor: cfg.flavor,
            buildType: "debug",
            abi: cacheAbi,
            signingIdentity,
          })
        : {
            matched: false,
            reason: !knownFp ? "unknown-fingerprint" : "forced",
          };

    if (installedCheck.matched) {
      console.log(
        `[Android] env=${cfg.appEnv} flavor=${cfg.flavor || "default"} appId=${cfg.appId} abi=${abi} fp=${shortFp}`,
      );
      console.log(
        `[Android] Verified native fingerprint ${shortFp} already installed. Skipping tools, prebuild, build & install!`,
      );
      emitTrace(trace, "reuse", {
        status: "hit",
        reason: "installed-hit",
        flavor: cfg.flavor || "default",
        abi: cacheAbi,
        buildType: cfg.debugVariant,
        fingerprint: shortFp,
        cache: "device",
      });
    } else {
      const cacheMeta = {
        slug: cfg.slug,
        flavor: cfg.flavor,
        appId: cfg.appId,
        buildType: "debug",
        abi: cacheAbi,
        fingerprint,
        signingIdentity,
      };
      const cachedApk =
        !forceBuild && !forcePrebuild && knownFp ? cache.findCachedApk(cacheMeta) : null;

      if (cachedApk) {
        console.log(
          `[Android] env=${cfg.appEnv} flavor=${cfg.flavor || "default"} appId=${cfg.appId} abi=${abi} fp=${shortFp}`,
        );
        console.log(
          `[Android] Verified APK cache hit: ${path.basename(cachedApk)}. Skipping tools, prebuild & Gradle build!`,
        );
        emitTrace(trace, "apk-cache", {
          status: "hit",
          reason: "apk-cache-hit",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
          cache: "hit",
        });
        adb.installApk(device.serial, cachedApk, {
          appId: cfg.appId,
          fingerprint,
          flavor: cfg.flavor,
          buildType: "debug",
          abi: cacheAbi,
          signingIdentity,
        });
        emitTrace(trace, "install", {
          status: "ok",
          reason: "apk-cache-hit",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
          cache: "apk",
        });
      } else {
        const reason = !knownFp ? "unknown-fingerprint" : installedCheck.reason;
        console.log(`[Android] Building debug APK (${reason}, no reusable APK selected).`);
        emitTrace(trace, "reuse", { status: "miss", reason, abi: cacheAbi, cache: "apk" });
        await tools.ensureAndroidTools();
        emitTrace(trace, "tools", { status: "ok" });
        const prebuildRes = await fpMod.ensureAndroidPrebuilt({
          projectRoot,
          env,
          force: forcePrebuild,
          initialFingerprint: fp,
        });
        fingerprint = prebuildRes.fingerprint || "unknown";
        knownFp = isKnownFingerprint(fingerprint);
        shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";

        emitTrace(trace, "prebuild", {
          status: prebuildRes.skipped ? "skipped" : "ok",
          reason: prebuildRes.recomputed ? "recomputed" : prebuildRes.skipped ? "stamp-match" : "ran",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
          changed: prebuildRes.changed || changed,
        });

        syncKeystoreAndServices(cfg);
        signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

        const cmakeVersion = tools.resolveCmakeVersion();
        const launcher = await tools.resolveCompilerCacheLauncher({
          autoInstall: true,
          projectRoot,
        });
        const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
        buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

        console.log(
          `[Android] env=${cfg.appEnv} flavor=${cfg.flavor || "default"} appId=${cfg.appId} abi=${abi} fp=${shortFp}${launcher ? ` cache=${launcher.name}` : ""}`,
        );

        const androidDir = path.join(projectRoot, "android");
        const task = cfg.flavorsEnabled
          ? `:app:assemble${cfg.capFlavor}Debug`
          : ":app:assembleDebug";
        const gradleArgs = [
          task,
          "-x",
          "lint",
          "-x",
          "test",
          "--configure-on-demand",
          "--build-cache",
          `-PreactNativeDevServerPort=${port}`,
          `-PreactNativeArchitectures=${abi}`,
          `-PeakNativeFingerprint=${shortFp}`,
          ...tools.getCompilerLauncherGradleArgs(launcher),
        ];

        emitTrace(trace, "gradle", {
          status: "start",
          reason: !knownFp ? "unknown-fingerprint" : installedCheck.reason,
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
          cache: launcher ? launcher.name : "none",
          profile,
        });
        runGradle(androidDir, gradleArgs, buildEnv, { trace, profile });
        emitTrace(trace, "gradle", {
          status: "ok",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
          cache: launcher ? launcher.name : "none",
          profile,
        });

        const apkPath = cfg.flavorsEnabled
          ? path.join(
              androidDir,
              "app",
              "build",
              "outputs",
              "apk",
              cfg.flavor,
              "debug",
              `app-${cfg.flavor}-debug.apk`,
            )
          : path.join(androidDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");

        if (!fs.existsSync(apkPath)) {
          throw new Error(`Expected debug APK not found at ${apkPath}`);
        }
        if (knownFp) {
          const finalCacheMeta = {
            slug: cfg.slug,
            flavor: cfg.flavor,
            appId: cfg.appId,
            buildType: "debug",
            abi: cacheAbi,
            fingerprint,
            signingIdentity,
          };
          const saved = cache.saveApkToCache(apkPath, finalCacheMeta);
          if (saved) {
            console.log(`[Cache] Saved debug APK -> ${saved}`);
          }
        } else {
          console.log("[Cache] Fingerprint unknown; skipping APK cache save.");
        }
        adb.installApk(device.serial, apkPath, {
          appId: cfg.appId,
          fingerprint: knownFp ? fingerprint : null,
          flavor: cfg.flavor,
          buildType: "debug",
          abi: cacheAbi,
          signingIdentity,
        });
        emitTrace(trace, "install", {
          status: "ok",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
        });
      }
    }

    if (usbMode) {
      const reversePorts = [port];
      if (cfg.appEnv === "local") {
        const apiPort = extractLocalApiPort(env);
        if (apiPort) reversePorts.push(apiPort);
      }
      adb.setupReversePorts(device.serial, reversePorts);
      env.REACT_NATIVE_PACKAGER_HOSTNAME = "localhost";
    } else {
      if (device.transport === "usb" && cfg.appEnv === "local") {
        const apiPort = extractLocalApiPort(env);
        if (apiPort) adb.setupReversePorts(device.serial, [apiPort]);
      }
      if (!env.REACT_NATIVE_PACKAGER_HOSTNAME) {
        const lanIp = adb.detectLanIp();
        if (lanIp) {
          env.REACT_NATIVE_PACKAGER_HOSTNAME = lanIp;
          console.log(`[Network] Using LAN packager IP: ${lanIp}`);
        }
      }
    }

    const metroHost = usbMode ? "localhost" : env.REACT_NATIVE_PACKAGER_HOSTNAME || null;
    const metroUrl = metroHost ? `http://${metroHost}:${port}` : null;
    const devClientUrl = hasDevClient(projectRoot)
      ? adb.buildDevClientUrl(cfg.scheme, metroUrl)
      : null;

    if (noBundler) {
      const metroRunning = metroUrl ? await checkMetroStatus(port) : false;
      adb.launchApp(device.serial, cfg.appId, cfg.namespace, {
        url: metroRunning ? devClientUrl : null,
      });
      emitTrace(trace, "launch", {
        status: "ok",
        reason: "no-bundler",
        flavor: cfg.flavor || "default",
        abi: cacheAbi,
        buildType: cfg.debugVariant,
        fingerprint: shortFp,
      });
      finishTrace("success");
      return;
    }

    if (devClientUrl) {
      console.log(`[Metro] Will auto-open app at ${metroUrl} once Metro is ready...`);
      const alreadyRunning = await checkMetroStatus(port, 400);
      if (alreadyRunning) {
        console.log(
          `[Metro] Existing bundler detected on port ${port}; opening app directly without starting a duplicate server.`,
        );
        adb.launchApp(device.serial, cfg.appId, cfg.namespace, { url: devClientUrl });
        emitTrace(trace, "launch", {
          status: "ok",
          reason: "metro-reused",
          flavor: cfg.flavor || "default",
          abi: cacheAbi,
          buildType: cfg.debugVariant,
          fingerprint: shortFp,
        });
        finishTrace("success");
      } else {
        startBundler(projectRoot, env, port, {
          onReady: (ready) => {
            if (ready) {
              adb.launchApp(device.serial, cfg.appId, cfg.namespace, { url: devClientUrl });
              emitTrace(trace, "launch", {
                status: "ok",
                reason: "metro-ready",
                flavor: cfg.flavor || "default",
                abi: cacheAbi,
                buildType: cfg.debugVariant,
                fingerprint: shortFp,
              });
            } else {
              console.warn(
                `[Metro] Timed out waiting for http://localhost:${port}/status; launching app without deep link.`,
              );
              adb.launchApp(device.serial, cfg.appId, cfg.namespace);
              emitTrace(trace, "launch", {
                status: "warn",
                reason: "metro-timeout",
                flavor: cfg.flavor || "default",
                abi: cacheAbi,
                buildType: cfg.debugVariant,
                fingerprint: shortFp,
              });
            }
            finishTrace("success");
          },
          onInterrupted: () => finishTrace("interrupted"),
        });
      }
      return;
    }

    adb.launchApp(device.serial, cfg.appId, cfg.namespace);
    emitTrace(trace, "launch", {
      status: "ok",
      reason: "metro-started",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
    });
    finishTrace("success");
    startBundler(projectRoot, env, port);
  } catch (error) {
    finishTrace(error?.traceFinished ? "interrupted" : "failed");
    throw error;
  }
}

async function cmdApk(parsed) {
  const tools = requireModule("./lib/tools.cjs", "android-cli");
  const fpMod = requireModule("./lib/fingerprint.cjs", "android-cli");
  const cache = requireModule("./lib/cache.cjs", "android-cli");

  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const requireEnv = parsed.flags.has("--require-env");
  const buildAab = parsed.flags.has("--aab");
  const explain = parsed.flags.has("--explain");
  const profile = parsed.flags.has("--profile");
  const { env, envFilePath } = loadAppEnv(projectRoot, appEnv, { requireEnvFile: requireEnv });
  const apiOrigin = requireEnv ? requireApiOrigin(env, envFilePath) : getApiOrigin(env);

  const forceBundle = parsed.flags.has("--force-bundle") || process.env.FORCE_BUNDLE === "1";
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches") || buildAab;
  const minify = parsed.flags.has("--minify") || cfg.appEnv === "prod" || buildAab;
  const archs = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : "arm64-v8a";
  const buildType = buildAab ? "release-aab" : "release-apk";
  const commandName = buildAab ? "aab" : "apk";
  const androidDir = path.join(projectRoot, "android");
  const stampFile = path.join(
    androidDir,
    "app",
    "build",
    `.last-bundle-app-env-${cfg.flavor || "default"}`,
  );
  const lastBundleEnv = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, "utf8").trim() : null;
  const mustRerunBundle = forceBundle || lastBundleEnv !== cfg.appEnv;

  if (explain) {
    const totalStart = performance.now();
    const timings = {};

    let t = performance.now();
    const fp = await computeFingerprintSafe(fpMod, projectRoot);
    timings.fingerprint = performance.now() - t;

    const fingerprint = fp?.hash || "unknown";
    const knownFp = isKnownFingerprint(fingerprint);
    const shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    const stamp = fpMod.readStamp(projectRoot);
    const hasAndroid = fpMod.hasAndroidProject(projectRoot);
    const signingIdentity = resolveExpectedSigningIdentity(cfg, cache);
    timings.total = performance.now() - totalStart;

    const forceFlags = [
      forceBundle ? "--force-bundle" : null,
      forcePrebuild ? "--prebuild" : null,
    ].filter(Boolean);

    printExplainReport({
      command: commandName,
      action: buildAab ? "build-aab" : "build-apk",
      reason: `release ${buildAab ? "AAB" : "APK"} builds always execute Gradle (minify=${minify})`,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType,
      abi: allArch ? "all" : archs,
      abiAssumed: false,
      fingerprint,
      signingIdentity,
      forceFlags,
      toolsCheck: "would-run",
      prebuild: forcePrebuild
        ? "would-run (forced)"
        : !hasAndroid
          ? "would-run (android/ missing)"
          : !knownFp
            ? "would-run (unknown-fingerprint)"
            : stamp === fingerprint
              ? "skip (stamp match)"
              : "would-run (fingerprint changed)",
      bundleRerun: mustRerunBundle
        ? `yes (${forceBundle ? "forced" : `${lastBundleEnv || "none"} -> ${cfg.appEnv}`})`
        : `no (matches ${cfg.appEnv})`,
      changed: fp?.changed || [],
      timings,
    });
    return;
  }

  const trace = activeTrace;
  let traceFinished = false;
  const finishTrace = (status) => {
    if (traceFinished) return;
    traceFinished = true;
    trace.finish(status);
    if (activeTrace === trace) activeTrace = null;
  };

  try {
    emitTrace(trace, "start", {
      status: "ok",
      flavor: cfg.flavor || "default",
      abi: allArch ? "all" : archs,
      buildType,
      profile,
    });

    env.NODE_ENV = env.NODE_ENV || "production";
    env.BABEL_ENV = env.BABEL_ENV || "production";
    env.EXPO_NO_DOTENV = "1";

    const initialFingerprint = await computeFingerprintSafe(fpMod, projectRoot);
    emitTrace(trace, "fingerprint", {
      status: initialFingerprint ? "ok" : "unknown",
      fingerprint: initialFingerprint?.shortHash,
      changed: initialFingerprint?.changed,
    });
    await tools.ensureAndroidTools();
    emitTrace(trace, "tools", { status: "ok" });
    const prebuildRes = await fpMod.ensureAndroidPrebuilt({
      projectRoot,
      env,
      force: forcePrebuild,
      initialFingerprint,
    });
    syncKeystoreAndServices(cfg);

    const fingerprint = prebuildRes.fingerprint || "unknown";
    const knownFp = isKnownFingerprint(fingerprint);
    const shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    emitTrace(trace, "prebuild", {
      status: prebuildRes.skipped ? "skipped" : "ok",
      reason: prebuildRes.recomputed ? "recomputed" : prebuildRes.skipped ? "stamp-match" : "ran",
      flavor: cfg.flavor || "default",
      abi: allArch ? "all" : archs,
      buildType,
      fingerprint: shortFp,
      changed: prebuildRes.changed || [],
    });

    const cmakeVersion = tools.resolveCmakeVersion();
    const launcher = await tools.resolveCompilerCacheLauncher({ autoInstall: true, projectRoot });
    const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
    buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

    const flavorSuffix = cfg.flavorsEnabled ? cfg.capFlavor : "";
    const artifactLabel = buildAab ? "AAB" : "APK";
    console.log(
      `[Build] ${cfg.appEnv.toUpperCase()} ${artifactLabel} (flavor=${cfg.flavor || "default"}, minify=${minify}, arch=${archs}${apiOrigin ? `, API=${apiOrigin}` : ""}, CMake=${cmakeVersion}${launcher ? `, Cache=${launcher.name}` : ""})`,
    );

    const bundleTask = `:app:createBundle${flavorSuffix}ReleaseJsAndAssets`;
    const assembleTask = buildAab
      ? `:app:bundle${flavorSuffix}Release`
      : `:app:assemble${flavorSuffix}Release`;
    const tasks = mustRerunBundle ? [bundleTask, "--rerun", assembleTask] : [assembleTask];

    if (mustRerunBundle) {
      console.log(
        `[Build] Refreshing JS bundle (${lastBundleEnv || "none"} -> ${cfg.appEnv}) with per-task --rerun in single Gradle call.`,
      );
    }

    const gradleArgs = [
      ...tasks,
      "--configure-on-demand",
      "--build-cache",
      `-PreactNativeArchitectures=${archs}`,
      `-PeakNativeFingerprint=${shortFp}`,
      ...tools.getCompilerLauncherGradleArgs(launcher),
    ];

    if (minify) {
      gradleArgs.push(
        "-Pandroid.enableMinifyInReleaseBuilds=true",
        "-Pandroid.enableShrinkResourcesInReleaseBuilds=true",
        "-Pandroid.enablePngCrunchInReleaseBuilds=true",
      );
    } else {
      gradleArgs.push(
        "-Pandroid.enableMinifyInReleaseBuilds=false",
        "-Pandroid.enableShrinkResourcesInReleaseBuilds=false",
        "-Pandroid.enablePngCrunchInReleaseBuilds=false",
        "-x",
        "lint",
      );
    }

    emitTrace(trace, "gradle", {
      status: "start",
      reason: mustRerunBundle ? "bundle-refresh" : "release-build",
      flavor: cfg.flavor || "default",
      abi: allArch ? "all" : archs,
      buildType,
      fingerprint: shortFp,
      cache: launcher ? launcher.name : "none",
      profile,
    });
    runGradle(androidDir, gradleArgs, buildEnv, { trace, profile });
    emitTrace(trace, "gradle", {
      status: "ok",
      flavor: cfg.flavor || "default",
      abi: allArch ? "all" : archs,
      buildType,
      fingerprint: shortFp,
      cache: launcher ? launcher.name : "none",
      profile,
    });

    fs.mkdirSync(path.dirname(stampFile), { recursive: true });
    fs.writeFileSync(stampFile, `${cfg.appEnv}\n`, "utf8");

    const compactName = cfg.appName.replace(/\s+/g, "");
    if (buildAab) {
      const aabDir = cfg.flavorsEnabled
        ? path.join(androidDir, "app", "build", "outputs", "bundle", `${cfg.flavor}Release`)
        : path.join(androidDir, "app", "build", "outputs", "bundle", "release");
      const originalAab = path.join(
        aabDir,
        cfg.flavorsEnabled ? `app-${cfg.flavor}-release.aab` : "app-release.aab",
      );
      const outPath = path.join(
        aabDir,
        `${compactName}_${cfg.version}_${cfg.appEnv}_release.aab`.toLowerCase(),
      );
      if (fs.existsSync(originalAab)) {
        fs.copyFileSync(originalAab, outPath);
        announceAndRevealArtifact(projectRoot, "Build successful", outPath, parsed);
      } else {
        throw new Error(`Expected AAB not found at ${originalAab}`);
      }
      finishTrace("success");
      return;
    }

    const apkDir = cfg.flavorsEnabled
      ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "release")
      : path.join(androidDir, "app", "build", "outputs", "apk", "release");
    const originalApk = path.join(
      apkDir,
      cfg.flavorsEnabled ? `app-${cfg.flavor}-release.apk` : "app-release.apk",
    );
    const outName = `${compactName}_${cfg.version}_${cfg.appEnv}_release.apk`.toLowerCase();
    const outPath = path.join(apkDir, outName);

    if (fs.existsSync(originalApk)) {
      fs.copyFileSync(originalApk, outPath);
      announceAndRevealArtifact(projectRoot, "Build successful", outPath, parsed);
    } else {
      throw new Error(`Expected APK not found at ${originalApk}`);
    }
    finishTrace("success");
  } catch (error) {
    finishTrace(error?.traceFinished ? "interrupted" : "failed");
    throw error;
  }
}

async function cmdDevApk(parsed) {
  const tools = requireModule("./lib/tools.cjs", "android-cli");
  const fpMod = requireModule("./lib/fingerprint.cjs", "android-cli");
  const cache = requireModule("./lib/cache.cjs", "android-cli");

  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const { env } = loadAppEnv(projectRoot, appEnv);

  const explain = parsed.flags.has("--explain");
  const profile = parsed.flags.has("--profile");
  const forceBuild = parsed.flags.has("--force-build");
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches");
  const archs = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : "arm64-v8a";
  const cacheAbi = allArch ? "all" : "arm64-v8a";

  const androidDir = path.join(projectRoot, "android");
  const apkDir = cfg.flavorsEnabled
    ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "debug")
    : path.join(androidDir, "app", "build", "outputs", "apk", "debug");
  const compactName = cfg.appName.replace(/\s+/g, "");
  const outName = `${compactName}_${cfg.version}_dev_client.apk`.toLowerCase();
  const outPath = path.join(apkDir, outName);
  const forceFlags = [
    forceBuild ? "--force-build" : null,
    forcePrebuild ? "--prebuild" : null,
  ].filter(Boolean);

  if (explain) {
    const totalStart = performance.now();
    const timings = {};

    let t = performance.now();
    const fp = await computeFingerprintSafe(fpMod, projectRoot);
    timings.fingerprint = performance.now() - t;

    const fingerprint = fp?.hash || "unknown";
    const knownFp = isKnownFingerprint(fingerprint);
    const shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    const stamp = fpMod.readStamp(projectRoot);
    const hasAndroid = fpMod.hasAndroidProject(projectRoot);
    const signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

    t = performance.now();
    const cacheMeta = {
      slug: cfg.slug,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType: "debug",
      abi: cacheAbi,
      fingerprint: shortFp,
      signingIdentity,
    };
    const cacheCheck =
      !forceBuild && !forcePrebuild && knownFp
        ? cache.inspectCachedApk(cacheMeta, { verifyHash: true })
        : {
            hit: false,
            reason: !knownFp ? "unknown-fingerprint" : `forced (${forceFlags.join(", ")})`,
          };
    timings["apk-cache-check"] = performance.now() - t;
    timings.total = performance.now() - totalStart;

    printExplainReport({
      command: "dev-apk",
      action: cacheCheck.hit ? "reuse-cached (apk-cache-hit)" : "build-dev-apk",
      reason: cacheCheck.hit
        ? `cached Dev Client APK verified (${cacheCheck.reason}); bypassing tools check, prebuild, and Gradle`
        : !knownFp
          ? "fingerprint is unknown; safe fallback forbids reuse"
          : forceFlags.length > 0
            ? `forced rebuild requested (${forceFlags.join(", ")})`
            : `cache miss (${cacheCheck.reason})`,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType: cfg.debugVariant,
      abi: cacheAbi,
      abiAssumed: false,
      fingerprint,
      signingIdentity,
      forceFlags,
      apkCacheCheck: cacheCheck.hit ? `hit (${cacheCheck.reason})` : `miss (${cacheCheck.reason})`,
      toolsCheck: cacheCheck.hit ? "bypassed" : "would-run",
      prebuild: cacheCheck.hit
        ? "bypassed"
        : forcePrebuild
          ? "would-run (forced)"
          : !hasAndroid
            ? "would-run (android/ missing)"
            : !knownFp
              ? "would-run (unknown-fingerprint)"
              : stamp === fingerprint
                ? "skip (stamp match)"
                : "would-run (fingerprint changed)",
      changed: fp?.changed || [],
      timings,
    });
    return;
  }

  const trace = activeTrace;
  let traceFinished = false;
  const finishTrace = (status) => {
    if (traceFinished) return;
    traceFinished = true;
    trace.finish(status);
    if (activeTrace === trace) activeTrace = null;
  };

  try {
    emitTrace(trace, "start", {
      status: "ok",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      profile,
    });

    let fp = await computeFingerprintSafe(fpMod, projectRoot);
    let fingerprint = fp?.hash || "unknown";
    let knownFp = isKnownFingerprint(fingerprint);
    let shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    const changed = fp?.changed || [];
    let signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

    emitTrace(trace, "fingerprint", {
      status: knownFp ? (changed.length > 0 ? "changed" : "ok") : "unknown",
      reason: knownFp ? undefined : "unknown-fingerprint",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
      changed,
    });

    const cacheMeta = {
      slug: cfg.slug,
      flavor: cfg.flavor,
      appId: cfg.appId,
      buildType: "debug",
      abi: cacheAbi,
      fingerprint: shortFp,
      signingIdentity,
    };
    const cachedApk =
      !forceBuild && !forcePrebuild && knownFp ? cache.findCachedApk(cacheMeta) : null;

    if (cachedApk) {
      fs.mkdirSync(apkDir, { recursive: true });
      fs.copyFileSync(cachedApk, outPath);
      emitTrace(trace, "apk-cache", {
        status: "hit",
        reason: "apk-cache-hit",
        flavor: cfg.flavor || "default",
        abi: cacheAbi,
        buildType: cfg.debugVariant,
        fingerprint: shortFp,
        cache: "hit",
      });
      announceAndRevealArtifact(projectRoot, "Dev Client APK cache hit (< 1s)", outPath, parsed);
      finishTrace("success");
      return;
    }

    const reason = !knownFp ? "unknown-fingerprint" : forceBuild || forcePrebuild ? "forced" : "apk-cache-miss";
    console.log(`[Android] Building dev client (${reason}).`);
    emitTrace(trace, "reuse", { status: "miss", reason, abi: cacheAbi, cache: "apk" });
    await tools.ensureAndroidTools();
    emitTrace(trace, "tools", { status: "ok" });
    const prebuildRes = await fpMod.ensureAndroidPrebuilt({
      projectRoot,
      env,
      force: forcePrebuild,
      initialFingerprint: fp,
    });
    fingerprint = prebuildRes.fingerprint || "unknown";
    knownFp = isKnownFingerprint(fingerprint);
    shortFp = knownFp ? fingerprint.slice(0, 16) : "unknown";
    emitTrace(trace, "prebuild", {
      status: prebuildRes.skipped ? "skipped" : "ok",
      reason: prebuildRes.recomputed ? "recomputed" : prebuildRes.skipped ? "stamp-match" : "ran",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
      changed: prebuildRes.changed || changed,
    });

    syncKeystoreAndServices(cfg);
    signingIdentity = resolveExpectedSigningIdentity(cfg, cache);

    const cmakeVersion = tools.resolveCmakeVersion();
    const launcher = await tools.resolveCompilerCacheLauncher({ autoInstall: true, projectRoot });
    const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
    buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

    console.log(
      `[Build] Building ${cfg.appEnv.toUpperCase()} Dev Client APK (flavor=${cfg.flavor || "default"}, arch=${archs}, CMake=${cmakeVersion}${launcher ? `, Cache=${launcher.name}` : ""})...`,
    );

    const task = cfg.flavorsEnabled ? `:app:assemble${cfg.capFlavor}Debug` : ":app:assembleDebug";
    emitTrace(trace, "gradle", {
      status: "start",
      reason: !knownFp ? "unknown-fingerprint" : "cache-miss",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
      cache: launcher ? launcher.name : "none",
      profile,
    });
    runGradle(
      androidDir,
      [
        task,
        "-x",
        "lint",
        "-x",
        "test",
        "--configure-on-demand",
        "--build-cache",
        `-PreactNativeArchitectures=${archs}`,
        `-PeakNativeFingerprint=${shortFp}`,
        ...tools.getCompilerLauncherGradleArgs(launcher),
      ],
      buildEnv,
      { trace, profile },
    );
    emitTrace(trace, "gradle", {
      status: "ok",
      flavor: cfg.flavor || "default",
      abi: cacheAbi,
      buildType: cfg.debugVariant,
      fingerprint: shortFp,
      cache: launcher ? launcher.name : "none",
      profile,
    });

    const originalApk = path.join(
      apkDir,
      cfg.flavorsEnabled ? `app-${cfg.flavor}-debug.apk` : "app-debug.apk",
    );
    if (fs.existsSync(originalApk)) {
      if (knownFp) {
        cache.saveApkToCache(originalApk, {
          slug: cfg.slug,
          flavor: cfg.flavor,
          appId: cfg.appId,
          buildType: "debug",
          abi: cacheAbi,
          fingerprint,
          signingIdentity,
        });
      } else {
        console.log("[Cache] Fingerprint unknown; skipping APK cache save.");
      }
      fs.copyFileSync(originalApk, outPath);
      announceAndRevealArtifact(projectRoot, "Dev Client APK ready", outPath, parsed);
    } else {
      throw new Error(`Expected APK not found at ${originalApk}`);
    }
    finishTrace("success");
  } catch (error) {
    finishTrace(error?.traceFinished ? "interrupted" : "failed");
    throw error;
  }
}

async function cmdOpen() {
  const projectRoot = process.cwd();
  let target = readLastArtifact(projectRoot);
  if (!target) {
    const cfg = resolveProjectConfig(projectRoot, process.env.APP_ENV || "dev");
    const androidDir = path.join(projectRoot, "android");
    const fallbackDir = cfg.flavorsEnabled
      ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "release")
      : path.join(androidDir, "app", "build", "outputs", "apk", "release");
    if (fs.existsSync(fallbackDir)) {
      const latest = fs
        .readdirSync(fallbackDir)
        .filter((f) => f.endsWith(".apk") || f.endsWith(".aab"))
        .map((f) => {
          const full = path.join(fallbackDir, f);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime)[0];
      target = latest ? latest.full : fallbackDir;
    }
  }
  if (!target) {
    throw new Error("No built APK/AAB found yet. Run `build:apk` first.");
  }
  const res = revealInFileExplorer(target);
  if (!res.opened) {
    throw new Error(`Could not open file explorer for ${target}: ${res.reason}`);
  }
  console.log(`[Explorer] Revealed: ${target}`);
}

async function cmdCheck(parsed) {
  const hygiene = tryRequire("./lib/hygiene.cjs");
  if (!hygiene) {
    console.error("[kerf] hygiene module is not installed. Run `npx kerf add hygiene`.");
    process.exit(1);
  }
  const strict = parsed.flags.has("--strict");
  const report = hygiene.runHygieneCheck(process.cwd(), { strict });
  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    hygiene.printHygieneReport(report);
  }
  if (!report.passed) {
    process.exit(1);
  }
}

async function cmdAudit(parsed) {
  const audit = tryRequire("./lib/audit.cjs");
  if (!audit) {
    console.error("[kerf] audit module is not installed. Run `npx kerf add audit`.");
    process.exit(1);
  }
  const projectRoot = process.cwd();
  const report = audit.runAudit(projectRoot, {
    appEnv: process.env.APP_ENV || "dev",
    apkPath: parsed.values.apk || null,
    budgetPath: parsed.values.budget || null,
  });

  if (parsed.values.writeBaseline) {
    const outPath = path.resolve(projectRoot, parsed.values.writeBaseline);
    const snapshot = audit.buildBaselineSnapshot(report);
    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
    console.log(`[Audit] Wrote size baseline -> ${outPath}`);
  }

  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    audit.printAuditReport(report);
  }

  if (report.budget && !report.budget.passed) {
    process.exit(1);
  }
}

async function cmdBench(parsed) {
  const bench = tryRequire("./lib/bench.cjs");
  if (!bench) {
    console.error("[kerf] bench module is not installed. Run `npx kerf add bench`.");
    process.exit(1);
  }
  const report = await bench.runBench(process.cwd(), {
    appEnv: process.env.APP_ENV || "dev",
    runs: parsed.values.runs || 5,
    deviceSerial: parsed.values.device || null,
    skipGfx: parsed.flags.has("--skip-gfx"),
  });
  if (parsed.flags.has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    bench.printBenchReport(report);
  }
}

async function cmdWifi(parsed) {
  const adb = requireModule("./lib/adb.cjs", "android-cli");
  const res = adb.connectWifi();
  if (parsed.flags.has("--run")) {
    if (!res.connected) {
      process.exit(1);
    }
    await cmdRun(parsed);
  }
}

async function cmdClean(parsed) {
  const tools = requireModule("./lib/tools.cjs", "android-cli");
  const cache = requireModule("./lib/cache.cjs", "android-cli");

  const projectRoot = process.cwd();
  const removeAll = parsed.flags.has("--all");
  const purgeCache = parsed.flags.has("--purge-cache");

  const preservePath = path.resolve(
    projectRoot,
    "node_modules",
    "expo-modules-core",
    "android",
    "build",
    "expo-prebuilt-natives",
  );
  let preservedBytes = 0;
  let reclaimedBytes = 0;
  let removedDirs = 0;

  function deleteBuildDir(dirPath) {
    const resolved = path.resolve(dirPath);
    if (!removeAll && resolved === path.dirname(preservePath) && fs.existsSync(preservePath)) {
      preservedBytes += getFolderSize(preservePath);
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === "expo-prebuilt-natives") continue;
        const childPath = path.join(resolved, entry.name);
        reclaimedBytes += entry.isDirectory()
          ? getFolderSize(childPath)
          : fs.statSync(childPath).size;
        fs.rmSync(childPath, { recursive: true, force: true });
        removedDirs += 1;
      }
      return;
    }

    const size = getFolderSize(resolved);
    if (size > 0) {
      reclaimedBytes += size;
      fs.rmSync(resolved, { recursive: true, force: true });
      removedDirs += 1;
    }
  }

  function traverse(currentDir, depth) {
    if (depth > 6 || !fs.existsSync(currentDir)) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    const parentName = path.basename(currentDir);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === ".git" || entry.name === ".pnpm-store") continue;
      const fullPath = path.join(currentDir, entry.name);
      if (
        entry.name === ".cxx" ||
        (entry.name === "build" && (parentName === "android" || parentName === "app"))
      ) {
        deleteBuildDir(fullPath);
      } else {
        traverse(fullPath, depth + 1);
      }
    }
  }

  traverse(path.join(projectRoot, "node_modules"), 0);
  traverse(path.join(projectRoot, "android"), 0);

  if (purgeCache) {
    const purged = cache.purgeApkCache();
    reclaimedBytes += purged.totalBytes;
    console.log(
      `[Clean] Purged APK disk cache (${purged.count} files, ${formatBytes(purged.totalBytes)}).`,
    );
  }

  const launcher = await tools.resolveCompilerCacheLauncher({ projectRoot });
  console.log(`\n[Clean Native] Removed ${removedDirs} build directories/entries.`);
  console.log(`[Clean Native] Reclaimed: ${formatBytes(reclaimedBytes)}`);
  if (preservedBytes > 0) {
    console.log(`[Clean Native] Preserved expo-prebuilt-natives: ${formatBytes(preservedBytes)}`);
  }
  console.log(
    `[Clean Native] Compiler cache: ${launcher ? `${launcher.name} (${launcher.path}) preserved` : "none"}\n`,
  );
}

async function cmdStopDaemons(parsed) {
  const projectRoot = process.cwd();
  const androidDir = path.join(projectRoot, "android");
  const gradlewName = process.platform === "win32" ? "gradlew.bat" : "gradlew";
  const gradlewPath = path.join(androidDir, gradlewName);
  const stopAll = parsed.flags.has("--all");

  if (fs.existsSync(gradlewPath)) {
    console.log(`[Daemons] Running ${gradlewName} --stop in ${androidDir}...`);
    const tools = tryRequire("./lib/tools.cjs");
    const stopArgs = ["--stop"];
    if (process.platform === "win32" && tools?.isDevDrivePath(androidDir)) {
      stopArgs.push("--no-watch-fs");
    }
    const res =
      process.platform === "win32"
        ? spawnSync(
            process.env.ComSpec || "cmd.exe",
            ["/d", "/s", "/c", gradlewPath, ...stopArgs],
            { cwd: androidDir, env: process.env, stdio: "inherit" },
          )
        : spawnSync("./gradlew", stopArgs, {
            cwd: androidDir,
            env: process.env,
            stdio: "inherit",
          });
    if (res.status !== 0) {
      console.warn(
        `[Daemons] ${gradlewName} --stop exited with status ${res.status ?? "unknown"}.`,
      );
    }
  } else {
    console.log(
      `[Daemons] No ${gradlewName} found at ${androidDir}; skipping Gradle wrapper --stop.`,
    );
  }

  if (!stopAll) {
    console.log(
      "[Daemons] Tip: lingering KotlinCompileDaemon / GradleDaemon processes can be stopped with `--all` (only targets GradleDaemon and KotlinCompileDaemon, never Android Studio).",
    );
    return;
  }

  const targets = [
    "org.jetbrains.kotlin.daemon.KotlinCompileDaemon",
    "org.gradle.launcher.daemon.bootstrap.GradleDaemon",
  ];

  if (process.platform === "win32") {
    const psScript = [
      "$targets = @('org.jetbrains.kotlin.daemon.KotlinCompileDaemon','org.gradle.launcher.daemon.bootstrap.GradleDaemon')",
      "$procs = Get-CimInstance Win32_Process | Where-Object { if ($_.ProcessId -eq $PID) { return $false }; if ($_.Name -notmatch '^javaw?\\.exe$') { return $false }; $cmd = $_.CommandLine; if (-not $cmd) { return $false }; ($targets | Where-Object { $cmd -like \"*$_*\" }).Count -gt 0 }",
      "if (-not $procs) { Write-Output 'NONE'; exit 0 }",
      "foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; Write-Output (\"STOPPED \" + $p.ProcessId + \" \" + $p.Name) } catch { Write-Output (\"FAILED \" + $p.ProcessId + \" \" + $_.Exception.Message) } }",
    ].join("; ");
    const res = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { encoding: "utf8" },
    );
    const out = (res.stdout || "").trim();
    if (res.status !== 0) {
      console.warn(
        `[Daemons] Failed to query/stop Windows daemons: ${(res.stderr || "").trim() || `exit ${res.status}`}`,
      );
    } else if (!out || out === "NONE") {
      console.log("[Daemons] No matching GradleDaemon or KotlinCompileDaemon processes found.");
    } else {
      for (const line of out.split(/\r?\n/)) {
        console.log(`[Daemons] ${line}`);
      }
    }
    return;
  }

  const ps = spawnSync("ps", ["-ax", "-o", "pid=,command="], { encoding: "utf8" });
  if (ps.status !== 0) {
    console.warn(
      `[Daemons] Failed to list processes via ps: ${(ps.stderr || "").trim() || `exit ${ps.status}`}`,
    );
    return;
  }
  const matched = [];
  for (const line of (ps.stdout || "").split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number.parseInt(match[1], 10);
    const cmd = match[2];
    const exe = cmd.split(/\s+/)[0] || "";
    if (pid === process.pid || !/(?:^|\/)java$/.test(exe)) continue;
    if (targets.some((t) => cmd.includes(t))) {
      matched.push(pid);
    }
  }
  if (matched.length === 0) {
    console.log("[Daemons] No matching GradleDaemon or KotlinCompileDaemon processes found.");
    return;
  }
  for (const pid of matched) {
    try {
      process.kill(pid, "SIGTERM");
      console.log(`[Daemons] STOPPED ${pid}`);
    } catch (error) {
      console.warn(`[Daemons] FAILED ${pid} ${error.message}`);
    }
  }
}

async function cmdSyncKeystore() {
  const fpMod = requireModule("./lib/fingerprint.cjs", "android-cli");
  const projectRoot = process.cwd();
  const cfg = resolveProjectConfig(projectRoot, process.env.APP_ENV || "dev");
  syncKeystoreAndServices(cfg);
  if (fpMod.hasAndroidProject(projectRoot) && !fpMod.readStamp(projectRoot)) {
    try {
      const fp = await fpMod.computeAndroidFingerprint(projectRoot);
      fpMod.writeStamp(projectRoot, fp.hash);
      console.log(`[Prebuild] Primed native fingerprint stamp (${fp.shortHash}).`);
    } catch {
      // Non-blocking
    }
  }
  console.log("[Keystore] Sync complete.");
}

function formatFsTag(tools, targetPath) {
  if (!tools || process.platform !== "win32" || !targetPath) return "";
  const fsName = tools.getVolumeFileSystem(targetPath);
  if (!fsName) return "";
  return tools.isDevDrivePath(targetPath) ? " [ReFS Dev Drive]" : ` [${fsName}]`;
}

async function cmdDoctor(parsed) {
  const projectRoot = process.cwd();
  const pm = detectPackageManager(projectRoot);
  const tools = tryRequire("./lib/tools.cjs");

  console.log("\n=== kerf doctor ===");
  console.log(
    `  Platform:          ${process.platform} (${process.arch}) | runtime: ${typeof Bun !== "undefined" ? `bun ${Bun.version}` : `node ${process.version}`}`,
  );
  console.log(`  Package manager:   ${pm.name} (from ${pm.source})`);
  console.log(`  Project root:      ${projectRoot}${formatFsTag(tools, projectRoot)}`);

  if (tools) {
    const cache = tryRequire("./lib/cache.cjs");
    const adb = tryRequire("./lib/adb.cjs");

    if (parsed.flags.has("--install-ccache") || parsed.flags.has("--upgrade-ccache")) {
      const installRes = await tools.installPortableCcache({
        latest: parsed.flags.has("--upgrade-ccache"),
      });
      if (!installRes.installed && installRes.message) {
        console.log(`[Android Tools] ${installRes.message}`);
      }
    }

    await tools.ensureAndroidTools();
    const sdkPath = tools.findAndroidSdk();
    const cmakeVersions = tools.listInstalledCmakeVersions(sdkPath);
    const selectedCmake = tools.resolveCmakeVersion(sdkPath);
    const launcher = await tools.resolveCompilerCacheLauncher({ projectRoot });
    const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");
    const toolsRoot = tools.getToolsCacheRoot();

    console.log(`  Tools cache root:  ${toolsRoot}${formatFsTag(tools, toolsRoot)}`);
    console.log(
      `  Android SDK:       ${sdkPath ? `${sdkPath}${formatFsTag(tools, sdkPath)}` : "not found"}`,
    );
    console.log(`  GRADLE_USER_HOME:  ${gradleHome}${formatFsTag(tools, gradleHome)}`);
    console.log(`  Active CMake:      ${selectedCmake}`);
    if (cmakeVersions.length === 0) {
      console.log("  Installed CMake:   (none)");
    } else {
      console.log("  Installed CMake:");
      for (const ver of cmakeVersions) {
        const exe = path.join(
          sdkPath,
          "cmake",
          ver,
          "bin",
          process.platform === "win32" ? "ninja.exe" : "ninja",
        );
        const ninjaVer = fs.existsSync(exe) ? tools.getNinjaVersion(exe) : "missing";
        const marker = ver === selectedCmake ? " <- selected" : "";
        console.log(`    - ${ver} (ninja ${ninjaVer || "unknown"})${marker}`);
      }
    }
    console.log(
      `  Compiler cache:    ${launcher ? `${launcher.name} (${launcher.path})` : "none (run with --install-ccache)"}`,
    );
    if (launcher?.name === "ccache") {
      const ccacheDir = launcher.env.CCACHE_DIR || tools.getDefaultCcacheDir();
      console.log(`  CCACHE_DIR:        ${ccacheDir}${formatFsTag(tools, ccacheDir)}`);
      console.log(
        `  CCACHE_NOHASHDIR:  ${launcher.env.CCACHE_NOHASHDIR || "false"} (cross-repo sharing)`,
      );
      const stats = tools.getCcacheStats(launcher);
      if (stats) {
        console.log("  ccache stats:");
        for (const line of stats.split(/\r?\n/)) {
          console.log(`    ${line}`);
        }
      }
    }
    if (cache) {
      const apkCache = cache.getApkCacheStats();
      console.log(
        `  APK disk cache:    ${apkCache.count} file(s), ${formatBytes(apkCache.totalBytes)} / ${formatBytes(apkCache.maxTotalBytes)} cap (${apkCache.dir})`,
      );
    }
    if (adb) {
      const devices = adb.listDevices();
      const lanIp = adb.detectLanIp();
      console.log(`  Detected LAN IPv4: ${lanIp || "none"}`);
      console.log(
        `  ADB devices:       ${devices.length === 0 ? "none" : devices.map((d) => `${d.serial} [${d.state}/${d.transport}${d.model ? `/${d.model}` : ""}]`).join(", ")}`,
      );
    }

    if (process.platform === "win32") {
      const snippet = tools.getDefenderExclusionSnippet(projectRoot);
      if (snippet) {
        console.log(
          "\n  Windows Defender exclusion for non-Dev-Drive paths (run in Admin PowerShell):",
        );
        console.log(`    ${snippet}`);
      } else {
        console.log(
          "\n  Windows Defender:  All build/cache paths are on a ReFS Dev Drive (async AV mode active).",
        );
      }
    }
  }

  const ios = tryRequire("./lib/ios.cjs");
  if (ios) {
    const info = ios.inspectIosEnvironment();
    if (!info.supported) {
      console.log(`  iOS:               ${info.message}`);
    } else {
      const xcode = info.xcode.installed
        ? `Xcode ${info.xcode.version} (${info.xcode.build})`
        : "Xcode not installed";
      console.log(
        `  iOS:               ${xcode} | simulators: ${info.simulators.count} | DerivedData: ${info.derivedData.exists ? info.derivedData.formattedSize : "none"}`,
      );
    }
  }

  const skillsSync = tryRequire("./skills/sync.cjs");
  if (skillsSync && fs.existsSync(path.join(projectRoot, "skills-lock.json"))) {
    const report = skillsSync.verifySkills(projectRoot);
    const badCount = report.results.filter((r) => r.status !== "ok").length;
    const summary = report.ok
      ? `${report.results.length} skill(s) verified (${report.skillsDir})`
      : `${badCount}/${report.results.length} skill(s) missing or modified (${report.skillsDir})`;
    console.log(`  Skills lock:       ${summary}`);
  }

  console.log("");
}

function printHelp() {
  console.log(`
kerf local CLI

Usage: node ${path.relative(process.cwd(), __filename)} <command> [options]

Commands:
  run             Build/cache-hit/skip, install, launch & start Metro (--usb, --all-arch, --force-build, --force-install, --prebuild, --no-bundler, --profile, --explain, --port <n>, -d <serial>)
  apk             Build release APK or Play Store AAB (--aab, --force-bundle, --prebuild, --minify, --all-arch, --require-env, --profile, --explain, --open, --no-open)
  dev-apk         Build or retrieve cached Dev Client APK (--force-build, --prebuild, --all-arch, --profile, --explain, --open, --no-open)
  history         Show recent builds or one summary (history [ID | --last] [--json])
  metro           Start Expo Dev Client with the same APP_ENV as run (--port <n>)
  open            Reveal the most recently built APK/AAB in your OS file explorer
  check           Run Layer 2 static hygiene invariants (--strict for precommit/CI, --json)
  audit           Inspect APK/AAB, Metro sourcemap, R8 mapping & aapt2 locales (--apk <path>, --budget <file>, --write-baseline <file>, --json)
  bench           Run physical-device cold-start TTID, gfxinfo & meminfo benchmarks (--runs <n>, -d <serial>, --skip-gfx, --json)
  wifi            Connect Android device over Wi-Fi mDNS or USB tcpip 5555 (--run)
  clean           Purge .cxx and android/build intermediates preserving expo-prebuilt-natives (--all, --purge-cache)
  stop-daemons    Stop Gradle daemons via gradlew --stop (--all also stops lingering GradleDaemon / KotlinCompileDaemon Java processes)
  sync-keystore   Byte-compared sync of shared debug.keystore & google-services.json
  precommit       Run multi-PM parallelized pre-commit checks (--dry-run, --skip, --only)
  design          Compile & contrast-check DESIGN.md tokens (--target, --check, --json)
  skills          Verify local skills against skills-lock.json (status | list | verify)
  gradle-patch    Patch Android Gradle/CMake files directly (--dry-run, --android-dir)
  ios             iOS/Xcode diagnostics, simulators & DerivedData cleanup (doctor | --simulators | --clean)
  doctor          Show platform, runtime, PM, and installed module diagnostics (--install-ccache, --upgrade-ccache)
  menu            Interactive TUI task runner & script manager (aliases: task, s; supports --list, --sync, --completion [shell], <task>)
`);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0];

  if (command === "menu" || command === "task" || command === "s") {
    const runner = tryRequire("./task-runner/index.cjs");
    if (!runner) {
      console.error("[kerf] task-runner module is not installed. Run `npx kerf add task-runner`.");
      process.exit(1);
    }
    runner.runTaskRunner(rawArgs.slice(1), { projectRoot: process.cwd(), cliPath: __filename });
    return;
  }

  if (command === "precommit") {
    const mod = requireModule("./lib/precommit.cjs", "precommit");
    const code = await mod.runPrecommitCli(rawArgs.slice(1));
    if (code) process.exit(code);
    return;
  }

  if (command === "design") {
    const mod = requireModule("./design-tokens/index.cjs", "design-tokens");
    const code = mod.runDesignTokensCli(rawArgs.slice(1), process.cwd());
    if (code) process.exit(code);
    return;
  }

  if (command === "skills") {
    const mod = requireModule("./skills/sync.cjs", "skills");
    const code = mod.runSkillsSyncCli(rawArgs.slice(1));
    if (code) process.exit(code);
    return;
  }

  if (command === "gradle-patch") {
    const mod = requireModule("./adapter/gradle-native.cjs", "gradle-native");
    const code = mod.runGradleNativeCli(rawArgs.slice(1));
    if (code) process.exit(code);
    return;
  }

  if (command === "ios") {
    const mod = requireModule("./lib/ios.cjs", "ios-cli");
    const iosArgs = rawArgs[1] === "doctor" ? rawArgs.slice(2) : rawArgs.slice(1);
    const code = mod.runIosCli(iosArgs);
    if (code) process.exit(code);
    return;
  }

  const parsed = parseArgs(rawArgs);

  if (["run", "apk", "dev-apk"].includes(command) && !parsed.flags.has("--explain")) {
    const label = command === "apk" && parsed.flags.has("--aab") ? "aab" : command;
    activeTrace = createBuildTrace(process.cwd(), label);
  }
  switch (command) {
    case "metro": {
      const { env } = loadAppEnv(process.cwd());
      const port = parsed.values.port ?? Number(env.RCT_METRO_PORT || 8081);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Metro port");
      startBundler(process.cwd(), env, port);
      break;
    }
    case "run":
      await cmdRun(parsed);
      break;
    case "apk":
      await cmdApk(parsed);
      break;
    case "dev-apk":
      await cmdDevApk(parsed);
      break;
    case "history": {
      const buildLog = requireModule("./lib/build-log.cjs", "android-cli");
      buildLog.printHistory(process.cwd(), parsed);
      break;
    }
    case "open":
      await cmdOpen();
      break;
    case "check":
      await cmdCheck(parsed);
      break;
    case "audit":
      await cmdAudit(parsed);
      break;
    case "bench":
      await cmdBench(parsed);
      break;
    case "wifi":
      await cmdWifi(parsed);
      break;
    case "clean":
      await cmdClean(parsed);
      break;
    case "stop-daemons":
      await cmdStopDaemons(parsed);
      break;
    case "sync-keystore":
      await cmdSyncKeystore();
      break;
    case "doctor":
      await cmdDoctor(parsed);
      break;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exit(1);
  }
}

process.on("SIGINT", () => {
  if (bundlerActive) return;
  if (activeTrace) {
    try {
      activeTrace.finish("interrupted");
    } catch {
      // ignore
    }
    activeTrace = null;
  }
  process.exit(130);
});
process.on("SIGTERM", () => {
  if (bundlerActive) return;
  if (activeTrace) {
    try {
      activeTrace.finish("interrupted");
    } catch {
      // ignore
    }
    activeTrace = null;
  }
  process.exit(143);
});

main().catch((error) => {
  if (activeTrace) {
    try {
      activeTrace.finish(error?.traceFinished ? "interrupted" : "failed");
    } catch {
      // ignore
    }
    activeTrace = null;
  }
  console.error(`[kerf] Error: ${error.message}`);
  process.exit(error?.exitCode || 1);
});
