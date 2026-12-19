#!/usr/bin/env node
/**
 * bin/expo-android-kit.js
 *
 * Unified CLI for expo-android-kit (`expo-android-kit` / `eak`):
 *   run | apk | dev-apk | wifi | clean | doctor | sync-keystore | menu
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { resolveProjectConfig } = require("../lib/config");
const { loadAppEnv, getApiOrigin, requireApiOrigin, extractLocalApiPort } = require("../lib/env");
const { detectPackageManager, spawnPackageExec } = require("../lib/pm");
const {
  getToolsCacheRoot,
  getDefaultCcacheDir,
  findAndroidSdk,
  listInstalledCmakeVersions,
  resolveCmakeVersion,
  getNinjaVersion,
  resolveCompilerCacheLauncher,
  getCompilerLauncherGradleArgs,
  installPortableCcache,
  getCcacheStats,
  ensureAndroidTools,
  getDefenderExclusionSnippet,
} = require("../lib/tools");
const {
  ensureAndroidPrebuilt,
  computeAndroidFingerprint,
  hasAndroidProject,
  readStamp,
  writeStamp,
} = require("../lib/fingerprint");
const { saveApkToCache, findCachedApk, getApkCacheStats, purgeApkCache } = require("../lib/cache");
const {
  listDevices,
  selectDevice,
  getDeviceAbi,
  getInstalledFingerprint,
  installApk,
  detectLanIp,
  connectWifi,
  setupReversePorts,
  launchApp,
} = require("../lib/adb");
const { syncSharedKeystoreFile } = require("../plugin/shared-keystore");
const { syncFlavorResources, copyFileIfChanged } = require("../plugin/product-flavors");
const { runTaskRunner } = require("../lib/task-runner");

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
    } else if (arg.startsWith("--")) {
      flags.add(arg);
    } else {
      positionals.push(arg);
    }
  }

  return { flags, values, positionals };
}

function getGradlew(androidDir) {
  return process.platform === "win32" ? path.join(androidDir, "gradlew.bat") : "./gradlew";
}

function formatBytes(bytes) {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${mb.toFixed(2)} MB`;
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
  const ksResult = syncSharedKeystoreFile(cfg.projectRoot, androidDir, cfg.sharedDebugKeystore);
  if (ksResult.copied) {
    console.log(`[Keystore] Synced ${cfg.sharedDebugKeystore} -> android/app/debug.keystore`);
  }

  if (cfg.flavorsEnabled) {
    syncFlavorResources(cfg.projectRoot, androidDir, {
      baseName: cfg.appName,
      environments: cfg.options.flavors.environments,
    });
  } else {
    const src = path.join(cfg.projectRoot, "google-services.json");
    const dst = path.join(androidDir, "app", "google-services.json");
    if (copyFileIfChanged(src, dst)) {
      console.log("[Keystore] Synced google-services.json -> android/app/google-services.json");
    }
  }
}

function runGradle(androidDir, args, env) {
  const result =
    process.platform === "win32"
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", getGradlew(androidDir), ...args], {
          cwd: androidDir,
          env,
          stdio: "inherit",
        })
      : spawnSync("./gradlew", args, {
          cwd: androidDir,
          env,
          stdio: "inherit",
        });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

function resolveBuildEnv(baseEnv, cmakeVersion, launcher) {
  return {
    ...baseEnv,
    CMAKE_VERSION: cmakeVersion,
    ...(launcher ? { ANDROID_COMPILER_LAUNCHER: launcher.path, ...launcher.env } : {}),
  };
}

function startBundler(projectRoot, env, port) {
  const pm = detectPackageManager(projectRoot);
  console.log(`[Metro] Starting Expo Dev Client bundler on port ${port} (${pm.name})...`);
  const child = spawnPackageExec(
    projectRoot,
    "expo",
    ["start", "--dev-client", "--port", String(port)],
    { env, stdio: "inherit", sync: false },
  );

  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGINT", () => child.kill("SIGINT"));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
}

async function cmdRun(parsed) {
  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const { env } = loadAppEnv(projectRoot, appEnv);

  const forceBuild = parsed.flags.has("--force-build");
  const forceInstall = parsed.flags.has("--force-install");
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches");
  const noBundler = parsed.flags.has("--no-bundler");
  const usbMode =
    parsed.flags.has("--usb") || process.env.REACT_NATIVE_PACKAGER_HOSTNAME === "localhost";
  const port = parsed.values.port || Number.parseInt(process.env.RCT_METRO_PORT || "8081", 10) || 8081;

  ensureAndroidTools();
  const prebuildRes = await ensureAndroidPrebuilt({ projectRoot, env, force: forcePrebuild });
  syncKeystoreAndServices(cfg);

  const device = selectDevice(listDevices(), parsed.values.device || null);
  if (!device) {
    throw new Error(
      "No connected Android device or emulator found. Connect via USB, run `eak wifi`, or start an emulator.",
    );
  }

  const abi = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : getDeviceAbi(device.serial);
  const cacheAbi = allArch ? "all" : abi;
  const fingerprint = prebuildRes.fingerprint || "unknown";
  const shortFp = fingerprint.slice(0, 16);

  const cmakeVersion = resolveCmakeVersion();
  const launcher = resolveCompilerCacheLauncher({ autoInstall: true });
  const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
  buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

  console.log(
    `[Android] env=${cfg.appEnv} flavor=${cfg.flavor || "default"} appId=${cfg.appId} device=${device.serial} abi=${abi} fp=${shortFp}${launcher ? ` cache=${launcher.name}` : ""}`,
  );

  // Fast Path 1: matching native fingerprint already installed on device.
  const installedFp = !forceBuild && !forceInstall ? getInstalledFingerprint(device.serial, cfg.appId) : null;
  if (installedFp && (installedFp === shortFp || installedFp === fingerprint)) {
    console.log(
      `[Android] Native fingerprint ${shortFp} already installed on ${device.serial}. Skipping build & install!`,
    );
  } else {
    const cacheMeta = {
      slug: cfg.slug,
      flavor: cfg.flavor,
      buildType: "debug",
      abi: cacheAbi,
      fingerprint: shortFp,
    };
    const cachedApk = !forceBuild ? findCachedApk(cacheMeta) : null;

    if (cachedApk) {
      // Fast Path 2: local disk APK cache hit.
      console.log(`[Android] APK cache hit: ${path.basename(cachedApk)}. Skipping Gradle build!`);
      installApk(device.serial, cachedApk, { appId: cfg.appId, fingerprint: shortFp });
    } else {
      // Cache miss: run single Gradle build.
      const androidDir = path.join(projectRoot, "android");
      const task = cfg.flavorsEnabled ? `:app:assemble${cfg.capFlavor}Debug` : ":app:assembleDebug";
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
        ...getCompilerLauncherGradleArgs(launcher),
      ];
      runGradle(androidDir, gradleArgs, buildEnv);

      const apkPath = cfg.flavorsEnabled
        ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "debug", `app-${cfg.flavor}-debug.apk`)
        : path.join(androidDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");

      if (!fs.existsSync(apkPath)) {
        throw new Error(`Expected debug APK not found at ${apkPath}`);
      }
      const saved = saveApkToCache(apkPath, cacheMeta);
      if (saved) {
        console.log(`[Cache] Saved debug APK -> ${saved}`);
      }
      installApk(device.serial, apkPath, { appId: cfg.appId, fingerprint: shortFp });
    }
  }

  // Configure packager networking.
  if (usbMode) {
    const reversePorts = [port];
    if (cfg.appEnv === "local") {
      const apiPort = extractLocalApiPort(env);
      if (apiPort) reversePorts.push(apiPort);
    }
    setupReversePorts(device.serial, reversePorts);
    env.REACT_NATIVE_PACKAGER_HOSTNAME = "localhost";
  } else {
    if (device.transport === "usb" && cfg.appEnv === "local") {
      const apiPort = extractLocalApiPort(env);
      if (apiPort) setupReversePorts(device.serial, [apiPort]);
    }
    if (!env.REACT_NATIVE_PACKAGER_HOSTNAME) {
      const lanIp = detectLanIp();
      if (lanIp) {
        env.REACT_NATIVE_PACKAGER_HOSTNAME = lanIp;
        console.log(`[Network] Using LAN packager IP: ${lanIp}`);
      }
    }
  }

  launchApp(device.serial, cfg.appId, cfg.namespace);

  if (!noBundler) {
    startBundler(projectRoot, env, port);
  }
}

async function cmdApk(parsed) {
  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const requireEnv = parsed.flags.has("--require-env");
  const { env, envFilePath } = loadAppEnv(projectRoot, appEnv, { requireEnvFile: requireEnv });
  const apiOrigin = requireEnv ? requireApiOrigin(env, envFilePath) : getApiOrigin(env);

  const forceBundle =
    parsed.flags.has("--force-bundle") || process.env.FORCE_BUNDLE === "1";
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches");
  const minify = parsed.flags.has("--minify") || cfg.appEnv === "prod";
  const archs = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : "arm64-v8a";

  env.NODE_ENV = env.NODE_ENV || "production";
  env.BABEL_ENV = env.BABEL_ENV || "production";
  env.EXPO_NO_DOTENV = "1";

  ensureAndroidTools();
  const prebuildRes = await ensureAndroidPrebuilt({ projectRoot, env, force: forcePrebuild });
  syncKeystoreAndServices(cfg);

  const shortFp = (prebuildRes.fingerprint || "unknown").slice(0, 16);
  const cmakeVersion = resolveCmakeVersion();
  const launcher = resolveCompilerCacheLauncher({ autoInstall: true });
  const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
  buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

  const androidDir = path.join(projectRoot, "android");
  const flavorSuffix = cfg.flavorsEnabled ? cfg.capFlavor : "";
  const stampFile = path.join(androidDir, "app", "build", `.last-bundle-app-env-${cfg.flavor || "default"}`);
  const lastBundleEnv = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, "utf8").trim() : null;
  const mustRerunBundle = forceBundle || lastBundleEnv !== cfg.appEnv;

  console.log(
    `[Build] ${cfg.appEnv.toUpperCase()} APK (flavor=${cfg.flavor || "default"}, minify=${minify}, arch=${archs}${apiOrigin ? `, API=${apiOrigin}` : ""}, CMake=${cmakeVersion}${launcher ? `, Cache=${launcher.name}` : ""})`,
  );

  const bundleTask = `:app:createBundle${flavorSuffix}ReleaseJsAndAssets`;
  const assembleTask = `:app:assemble${flavorSuffix}Release`;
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
    ...getCompilerLauncherGradleArgs(launcher),
  ];

  if (minify) {
    gradleArgs.push(
      "-Pandroid.enableMinifyInReleaseBuilds=true",
      "-Pandroid.enablePngCrunchInReleaseBuilds=true",
    );
  } else {
    gradleArgs.push(
      "-Pandroid.enableMinifyInReleaseBuilds=false",
      "-Pandroid.enablePngCrunchInReleaseBuilds=false",
      "-x",
      `lintVitalAnalyze${flavorSuffix}Release`,
      "-x",
      `lintVitalReport${flavorSuffix}Release`,
      "-x",
      "lint",
    );
  }

  runGradle(androidDir, gradleArgs, buildEnv);

  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  fs.writeFileSync(stampFile, `${cfg.appEnv}\n`, "utf8");

  const apkDir = cfg.flavorsEnabled
    ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "release")
    : path.join(androidDir, "app", "build", "outputs", "apk", "release");
  const originalApk = path.join(
    apkDir,
    cfg.flavorsEnabled ? `app-${cfg.flavor}-release.apk` : "app-release.apk",
  );
  const compactName = cfg.appName.replace(/\s+/g, "");
  const outName = `${compactName}_${cfg.version}_${cfg.appEnv}_release.apk`.toLowerCase();
  const outPath = path.join(apkDir, outName);

  if (fs.existsSync(originalApk)) {
    // Copy (not rename) so AGP's package<Flavor>Release output stays intact for UP-TO-DATE checks.
    fs.copyFileSync(originalApk, outPath);
    console.log(`\nBuild successful: ${outPath}\n`);
  } else {
    console.warn(`\nWarning: expected APK not found at ${originalApk}\n`);
  }
}

async function cmdDevApk(parsed) {
  const projectRoot = process.cwd();
  const appEnv = process.env.APP_ENV || "dev";
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const { env } = loadAppEnv(projectRoot, appEnv);

  const forceBuild = parsed.flags.has("--force-build");
  const forcePrebuild = parsed.flags.has("--prebuild") || parsed.flags.has("--force-prebuild");
  const allArch = parsed.flags.has("--all-arch") || parsed.flags.has("--all-arches");
  const archs = allArch ? "armeabi-v7a,arm64-v8a,x86,x86_64" : "arm64-v8a";
  const cacheAbi = allArch ? "all" : "arm64-v8a";

  ensureAndroidTools();
  const prebuildRes = await ensureAndroidPrebuilt({ projectRoot, env, force: forcePrebuild });
  syncKeystoreAndServices(cfg);

  const shortFp = (prebuildRes.fingerprint || "unknown").slice(0, 16);
  const androidDir = path.join(projectRoot, "android");
  const apkDir = cfg.flavorsEnabled
    ? path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "debug")
    : path.join(androidDir, "app", "build", "outputs", "apk", "debug");
  const compactName = cfg.appName.replace(/\s+/g, "");
  const outName = `${compactName}_${cfg.version}_dev_client.apk`.toLowerCase();
  const outPath = path.join(apkDir, outName);

  const cacheMeta = {
    slug: cfg.slug,
    flavor: cfg.flavor,
    buildType: "debug",
    abi: cacheAbi,
    fingerprint: shortFp,
  };
  const cachedApk = !forceBuild ? findCachedApk(cacheMeta) : null;

  if (cachedApk) {
    fs.mkdirSync(apkDir, { recursive: true });
    fs.copyFileSync(cachedApk, outPath);
    console.log(`\nDev Client APK cache hit! Copied in < 1s -> ${outPath}\n`);
    return;
  }

  const cmakeVersion = resolveCmakeVersion();
  const launcher = resolveCompilerCacheLauncher({ autoInstall: true });
  const buildEnv = resolveBuildEnv(env, cmakeVersion, launcher);
  buildEnv.EAK_NATIVE_FINGERPRINT = shortFp;

  console.log(
    `[Build] Building ${cfg.appEnv.toUpperCase()} Dev Client APK (flavor=${cfg.flavor || "default"}, arch=${archs}, CMake=${cmakeVersion}${launcher ? `, Cache=${launcher.name}` : ""})...`,
  );

  const task = cfg.flavorsEnabled ? `:app:assemble${cfg.capFlavor}Debug` : ":app:assembleDebug";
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
      ...getCompilerLauncherGradleArgs(launcher),
    ],
    buildEnv,
  );

  const originalApk = path.join(
    apkDir,
    cfg.flavorsEnabled ? `app-${cfg.flavor}-debug.apk` : "app-debug.apk",
  );
  if (fs.existsSync(originalApk)) {
    saveApkToCache(originalApk, cacheMeta);
    fs.copyFileSync(originalApk, outPath);
    console.log(`\nDev Client APK ready: ${outPath}\n`);
  } else {
    console.warn(`\nWarning: expected APK not found at ${originalApk}\n`);
  }
}

async function cmdWifi(parsed) {
  const res = connectWifi();
  if (parsed.flags.has("--run")) {
    if (!res.connected) {
      process.exit(1);
    }
    await cmdRun(parsed);
  }
}

function cmdClean(parsed) {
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
        reclaimedBytes += entry.isDirectory() ? getFolderSize(childPath) : fs.statSync(childPath).size;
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
    const purged = purgeApkCache();
    reclaimedBytes += purged.totalBytes;
    console.log(`[Clean] Purged APK disk cache (${purged.count} files, ${formatBytes(purged.totalBytes)}).`);
  }

  const launcher = resolveCompilerCacheLauncher();
  console.log(`\n[Clean Native] Removed ${removedDirs} build directories/entries.`);
  console.log(`[Clean Native] Reclaimed: ${formatBytes(reclaimedBytes)}`);
  if (preservedBytes > 0) {
    console.log(`[Clean Native] Preserved expo-prebuilt-natives: ${formatBytes(preservedBytes)}`);
  }
  console.log(
    `[Clean Native] Compiler cache: ${launcher ? `${launcher.name} (${launcher.path}) preserved` : "none"}\n`,
  );
}

async function cmdSyncKeystore() {
  const projectRoot = process.cwd();
  const cfg = resolveProjectConfig(projectRoot, process.env.APP_ENV || "dev");
  syncKeystoreAndServices(cfg);
  if (hasAndroidProject(projectRoot) && !readStamp(projectRoot)) {
    try {
      const fp = await computeAndroidFingerprint(projectRoot);
      writeStamp(projectRoot, fp.hash);
      console.log(`[Prebuild] Primed native fingerprint stamp (${fp.shortHash}).`);
    } catch {
      // Non-blocking
    }
  }
  console.log("[Keystore] Sync complete.");
}

function cmdDoctor(parsed) {
  const projectRoot = process.cwd();
  if (parsed.flags.has("--install-ccache") || parsed.flags.has("--upgrade-ccache")) {
    const installRes = installPortableCcache({ latest: parsed.flags.has("--upgrade-ccache") });
    if (!installRes.installed && installRes.message) {
      console.log(`[Android Tools] ${installRes.message}`);
    }
  }

  ensureAndroidTools();
  const pm = detectPackageManager(projectRoot);
  const sdkPath = findAndroidSdk();
  const cmakeVersions = listInstalledCmakeVersions(sdkPath);
  const selectedCmake = resolveCmakeVersion(sdkPath);
  const launcher = resolveCompilerCacheLauncher();
  const apkCache = getApkCacheStats();
  const devices = listDevices();
  const lanIp = detectLanIp();
  const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");

  console.log("\n=== expo-android-kit doctor ===");
  console.log(`  Platform:          ${process.platform} (${process.arch})`);
  console.log(`  Package manager:   ${pm.name} (from ${pm.source})`);
  console.log(`  Tools cache root:  ${getToolsCacheRoot()}`);
  console.log(`  Android SDK:       ${sdkPath || "not found"}`);
  console.log(`  GRADLE_USER_HOME:  ${gradleHome}`);
  console.log(`  Active CMake:      ${selectedCmake}`);
  if (cmakeVersions.length === 0) {
    console.log("  Installed CMake:   (none)");
  } else {
    console.log("  Installed CMake:");
    for (const ver of cmakeVersions) {
      const exe = path.join(sdkPath, "cmake", ver, "bin", process.platform === "win32" ? "ninja.exe" : "ninja");
      const ninjaVer = fs.existsSync(exe) ? getNinjaVersion(exe) : "missing";
      const marker = ver === selectedCmake ? " <- selected" : "";
      console.log(`    - ${ver} (ninja ${ninjaVer || "unknown"})${marker}`);
    }
  }
  console.log(
    `  Compiler cache:    ${launcher ? `${launcher.name} (${launcher.path})` : "none (run with --install-ccache)"}`,
  );
  if (launcher?.name === "ccache") {
    console.log(`  CCACHE_DIR:        ${launcher.env.CCACHE_DIR || getDefaultCcacheDir()}`);
    const stats = getCcacheStats(launcher);
    if (stats) {
      console.log("  ccache stats:");
      for (const line of stats.split(/\r?\n/)) {
        console.log(`    ${line}`);
      }
    }
  }
  console.log(`  APK disk cache:    ${apkCache.count} file(s), ${formatBytes(apkCache.totalBytes)} (${apkCache.dir})`);
  console.log(`  Detected LAN IPv4: ${lanIp || "none"}`);
  console.log(
    `  ADB devices:       ${devices.length === 0 ? "none" : devices.map((d) => `${d.serial} [${d.state}/${d.transport}${d.model ? `/${d.model}` : ""}]`).join(", ")}`,
  );

  if (process.platform === "win32") {
    console.log("\n  Windows Defender exclusion (run in Admin PowerShell):");
    console.log(`    ${getDefenderExclusionSnippet(projectRoot)}`);
  }
  console.log("");
}

function printHelp() {
  console.log(`
Usage: eak <command> [options]  (alias: expo-android-kit)

Commands:
  run             Build/cache-hit/skip, install, launch & start Metro (--usb, --all-arch, --force-build, --force-install, --prebuild, --no-bundler, --port <n>, -d <serial>)
  apk             Build release APK (--force-bundle, --prebuild, --minify, --all-arch, --require-env)
  dev-apk         Build or retrieve cached Dev Client APK (--force-build, --prebuild, --all-arch)
  wifi            Connect Android device over Wi-Fi mDNS or USB tcpip 5555 (--run)
  clean           Purge .cxx and android/build intermediates preserving expo-prebuilt-natives (--all, --purge-cache)
  sync-keystore   Byte-compared sync of shared debug.keystore & google-services.json
  doctor          Show Android SDK, CMake/Ninja, ccache, APK cache & ADB diagnostics (--install-ccache, --upgrade-ccache)
  menu            Interactive TUI task runner & script manager (aliases: task, s; supports --list, --sync, --completion [shell], <task>)
`);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0];

  if (command === "menu" || command === "task" || command === "s") {
    runTaskRunner(rawArgs.slice(1), { projectRoot: process.cwd() });
    return;
  }

  const parsed = parseArgs(rawArgs);

  switch (command) {
    case "run":
      await cmdRun(parsed);
      break;
    case "apk":
      await cmdApk(parsed);
      break;
    case "dev-apk":
      await cmdDevApk(parsed);
      break;
    case "wifi":
      await cmdWifi(parsed);
      break;
    case "clean":
      cmdClean(parsed);
      break;
    case "sync-keystore":
      await cmdSyncKeystore();
      break;
    case "doctor":
      cmdDoctor(parsed);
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

main().catch((error) => {
  console.error(`[expo-android-kit] Error: ${error.message}`);
  process.exit(1);
});
