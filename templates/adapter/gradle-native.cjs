/**
 * adapter/gradle-native.cjs
 *
 * Framework-agnostic direct Gradle/CMake patcher for pure Kotlin / Android /
 * Nitro / bare React Native CLI projects. Zero `expo/config-plugins` dependency.
 *
 * Dynamically loads whichever standalone helper modules exist under `../plugin/`:
 *   - gradle-perf.cjs
 *   - cmake-cache.cjs
 *   - page-size-16k.cjs
 *   - size-opt.cjs
 *   - shared-keystore.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_GRADLE_JVM_ARGS =
  "-Xmx3g -XX:MaxMetaspaceSize=768m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent";
const DEFAULT_KOTLIN_DAEMON_JVM_ARGS =
  "-Xmx1536m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent";
const DEFAULT_DAEMON_IDLE_TIMEOUT_MS = 600000;
const DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC = 600;
const DEPRECATED_GRADLE_PROPERTIES = [
  "org.gradle.configuration-cache.warn-on-ignored-problems",
  "kotlin.daemon.jvm.options",
];

function fallbackBuildEffectiveGradleJvmArgs(jvmArgs, kotlinIdleTimeoutSec) {
  const base = String(jvmArgs || DEFAULT_GRADLE_JVM_ARGS).trim();
  if (
    typeof kotlinIdleTimeoutSec === "number" &&
    Number.isFinite(kotlinIdleTimeoutSec) &&
    kotlinIdleTimeoutSec > 0 &&
    !base.includes("-Dkotlin.daemon.jvm.options=")
  ) {
    return `${base} -Dkotlin.daemon.jvm.options=autoshutdownIdleSeconds=${Math.round(kotlinIdleTimeoutSec)},shutdownDelayMilliseconds=1000`;
  }
  return base;
}

function safeRequirePlugin(pluginDir, filename) {
  const fullPath = path.join(pluginDir, filename);
  if (!fs.existsSync(fullPath)) return null;
  return require(fullPath);
}

function normalizeLf(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function upsertGradlePropertiesText(contents, entries, removeKeys = []) {
  const removeSet = new Set(removeKeys);
  const desired = new Map(entries.map(([k, v]) => [k, String(v)]));
  const seen = new Set();

  const normalized = normalizeLf(contents);
  const rawLines = normalized.length > 0 ? normalized.split("\n") : [];
  // Drop trailing empty element caused by trailing newline so we don't multiply blanks.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const outLines = [];
  for (const line of rawLines) {
    const match = line.match(/^\s*([A-Za-z0-9_.-]+)\s*[=:]/);
    if (!match) {
      outLines.push(line);
      continue;
    }
    const key = match[1];
    if (removeSet.has(key)) {
      continue;
    }
    if (desired.has(key)) {
      outLines.push(`${key}=${desired.get(key)}`);
      seen.add(key);
    } else {
      outLines.push(line);
    }
  }

  for (const [key, value] of desired.entries()) {
    if (!seen.has(key)) {
      outLines.push(`${key}=${value}`);
    }
  }

  return `${outLines.join("\n")}\n`;
}

function recordFileChange(targetPath, projectRoot, original, next, { dryRun, changedFiles, skippedFiles }) {
  const rel = path.relative(projectRoot, targetPath).replace(/\\/g, "/");
  const normalizedOriginal = normalizeLf(original);
  const normalizedNext = normalizeLf(next);
  if (normalizedNext === normalizedOriginal) {
    skippedFiles.push(rel);
    return false;
  }
  if (!dryRun) {
    fs.writeFileSync(targetPath, normalizedNext, "utf8");
  }
  changedFiles.push(rel);
  return true;
}

function applyGradleNativePatches(projectRoot = process.cwd(), options = {}) {
  const root = path.resolve(projectRoot);
  const androidDir = options.androidDir || "android";
  const androidRoot = path.isAbsolute(androidDir) ? androidDir : path.join(root, androidDir);
  const dryRun = Boolean(options.dryRun);
  const config = options.config && typeof options.config === "object" ? options.config : {};
  const pluginDir = options.pluginDir
    ? path.resolve(options.pluginDir)
    : path.resolve(__dirname, "..", "plugin");

  const appliedPlugins = [];
  const changedFiles = [];
  const skippedFiles = [];

  if (!fs.existsSync(androidRoot)) {
    return { androidDir, appliedPlugins, changedFiles, skippedFiles, dryRun };
  }

  const gradlePerf = safeRequirePlugin(pluginDir, "gradle-perf.cjs");
  const cmakeCache = safeRequirePlugin(pluginDir, "cmake-cache.cjs");
  const pageSize16k = safeRequirePlugin(pluginDir, "page-size-16k.cjs");
  const sizeOpt = safeRequirePlugin(pluginDir, "size-opt.cjs");
  const sharedKeystore = safeRequirePlugin(pluginDir, "shared-keystore.cjs");

  const usedPlugins = new Set();

  // 1. android/gradle.properties
  const gradlePropsPath = path.join(androidRoot, "gradle.properties");
  if (fs.existsSync(gradlePropsPath) && (gradlePerf || sizeOpt)) {
    const original = fs.readFileSync(gradlePropsPath, "utf8");
    const entries = [];
    const removeKeys = [];

    if (gradlePerf) {
      const gradleOpts = config.gradle || {};
      const defaultGradleJvmArgs = gradlePerf.DEFAULT_GRADLE_JVM_ARGS || DEFAULT_GRADLE_JVM_ARGS;
      const defaultKotlinJvmArgs =
        gradlePerf.DEFAULT_KOTLIN_DAEMON_JVM_ARGS || DEFAULT_KOTLIN_DAEMON_JVM_ARGS;
      const defaultIdleTimeoutMs =
        gradlePerf.DEFAULT_DAEMON_IDLE_TIMEOUT_MS ?? DEFAULT_DAEMON_IDLE_TIMEOUT_MS;
      const defaultKotlinIdleTimeoutSec =
        gradlePerf.DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC ?? DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC;
      const deprecatedProps = Array.isArray(gradlePerf.DEPRECATED_PROPERTIES)
        ? gradlePerf.DEPRECATED_PROPERTIES
        : DEPRECATED_GRADLE_PROPERTIES;
      const buildJvmArgs =
        typeof gradlePerf.buildEffectiveGradleJvmArgs === "function"
          ? gradlePerf.buildEffectiveGradleJvmArgs
          : fallbackBuildEffectiveGradleJvmArgs;

      const jvmArgs = gradleOpts.jvmArgs || defaultGradleJvmArgs;
      const kotlinDaemonJvmArgs = gradleOpts.kotlinDaemonJvmArgs || defaultKotlinJvmArgs;
      const daemonIdleTimeoutMs =
        gradleOpts.daemonIdleTimeoutMs === undefined
          ? defaultIdleTimeoutMs
          : gradleOpts.daemonIdleTimeoutMs;
      const kotlinIdleTimeoutSec =
        gradleOpts.kotlinDaemonIdleTimeoutSec === undefined
          ? defaultKotlinIdleTimeoutSec
          : gradleOpts.kotlinDaemonIdleTimeoutSec;
      const effectiveJvmArgs = buildJvmArgs(jvmArgs, kotlinIdleTimeoutSec);
      const disableUnusedBuildFeatures = gradleOpts.disableUnusedBuildFeatures !== false;
      const configCache =
        typeof gradlePerf.resolveConfigCacheSetting === "function"
          ? gradlePerf.resolveConfigCacheSetting(gradleOpts.enableConfigCache ?? "auto")
          : { enabled: true, problemsMode: "warn" };

      removeKeys.push(...deprecatedProps);
      entries.push(
        ["org.gradle.jvmargs", effectiveJvmArgs],
        ["kotlin.daemon.jvmargs", kotlinDaemonJvmArgs],
        ["org.gradle.parallel", "true"],
        ["org.gradle.caching", "true"],
        ["kotlin.incremental", "true"],
        ["kotlin.caching.enabled", "true"],
        ["android.nonTransitiveRClass", "true"],
        ["org.gradle.configuration-cache", configCache.enabled ? "true" : "false"],
      );

      if (typeof gradleOpts.watchFs === "boolean") {
        entries.push(["org.gradle.vfs.watch", gradleOpts.watchFs ? "true" : "false"]);
      }

      if (
        typeof daemonIdleTimeoutMs === "number" &&
        Number.isFinite(daemonIdleTimeoutMs) &&
        daemonIdleTimeoutMs > 0
      ) {
        entries.push(["org.gradle.daemon.idletimeout", String(Math.round(daemonIdleTimeoutMs))]);
      }

      if (disableUnusedBuildFeatures) {
        entries.push(
          ["android.defaults.buildfeatures.aidl", "false"],
          ["android.defaults.buildfeatures.renderscript", "false"],
          ["android.defaults.buildfeatures.shaders", "false"],
        );
      }

      if (configCache.enabled && configCache.problemsMode) {
        entries.push(["org.gradle.configuration-cache.problems", configCache.problemsMode]);
      } else {
        removeKeys.push("org.gradle.configuration-cache.problems");
      }
      usedPlugins.add("gradle-perf");
    }

    if (sizeOpt && config.sizeOptimization?.enabled !== false) {
      const sizeOpts = config.sizeOptimization || {};
      if (sizeOpts.shrinkResources !== false) {
        entries.push(["android.enableShrinkResourcesInReleaseBuilds", "true"]);
      }
      if (sizeOpts.disableFrescoGif === true) {
        entries.push(["expo.gif.enabled", "false"]);
      }
      if (sizeOpts.disableFrescoWebp === true) {
        entries.push(["expo.webp.enabled", "false"]);
      }
      usedPlugins.add("size-opt");
    }

    if (entries.length > 0 || removeKeys.length > 0) {
      const next = upsertGradlePropertiesText(original, entries, removeKeys);
      recordFileChange(gradlePropsPath, root, original, next, {
        dryRun,
        changedFiles,
        skippedFiles,
      });
    }
  }

  // 2. android/build.gradle (root project build script)
  const rootBuildGradlePath = path.join(androidRoot, "build.gradle");
  if (fs.existsSync(rootBuildGradlePath) && (cmakeCache || pageSize16k)) {
    const original = fs.readFileSync(rootBuildGradlePath, "utf8");
    let next = normalizeLf(original);

    if (cmakeCache && typeof cmakeCache.upsertCmakeBlock === "function") {
      const objectPathMax = config.cmake?.objectPathMax ?? 1024;
      next = cmakeCache.upsertCmakeBlock(next, objectPathMax);
      usedPlugins.add("cmake-cache");
    }

    if (pageSize16k && typeof pageSize16k.upsertProject16KbBlock === "function") {
      next = pageSize16k.upsertProject16KbBlock(next);
      usedPlugins.add("page-size-16k");
    }

    recordFileChange(rootBuildGradlePath, root, original, next, {
      dryRun,
      changedFiles,
      skippedFiles,
    });
  }

  // 3. android/app/build.gradle
  const appBuildGradlePath = path.join(androidRoot, "app", "build.gradle");
  if (fs.existsSync(appBuildGradlePath) && (gradlePerf || cmakeCache || pageSize16k || sizeOpt)) {
    const original = fs.readFileSync(appBuildGradlePath, "utf8");
    let next = normalizeLf(original);

    if (gradlePerf && typeof gradlePerf.patchProvidersExec === "function") {
      next = gradlePerf.patchProvidersExec(next);
      usedPlugins.add("gradle-perf");
    }

    if (cmakeCache && typeof cmakeCache.upsertAppCmakeBlock === "function") {
      const objectPathMax = config.cmake?.objectPathMax ?? 1024;
      next = cmakeCache.upsertAppCmakeBlock(next, objectPathMax);
      usedPlugins.add("cmake-cache");
    }

    if (pageSize16k) {
      if (typeof pageSize16k.upsertApp16KbBlock === "function") {
        next = pageSize16k.upsertApp16KbBlock(next);
      }
      if (typeof pageSize16k.ensureUncompressedJniPackaging === "function") {
        next = pageSize16k.ensureUncompressedJniPackaging(next);
      }
      usedPlugins.add("page-size-16k");
    }

    if (sizeOpt && config.sizeOptimization?.enabled !== false) {
      const sizeOpts = config.sizeOptimization || {};
      const locales = Array.isArray(sizeOpts.locales)
        ? sizeOpts.locales
        : sizeOpt.DEFAULT_LOCALES || ["en"];
      const excludes = Array.isArray(sizeOpts.packagingExcludes)
        ? sizeOpts.packagingExcludes
        : sizeOpt.DEFAULT_PACKAGING_EXCLUDES || [];
      const enableBundleCompression =
        typeof sizeOpts.enableBundleCompression === "boolean"
          ? sizeOpts.enableBundleCompression
          : null;

      if (typeof sizeOpt.upsertResourceConfigs === "function") {
        next = sizeOpt.upsertResourceConfigs(next, locales);
      }
      if (typeof sizeOpt.upsertPackagingExcludes === "function") {
        next = sizeOpt.upsertPackagingExcludes(next, excludes);
      }
      if (typeof sizeOpt.upsertBundleCompression === "function") {
        next = sizeOpt.upsertBundleCompression(next, enableBundleCompression);
      }
      usedPlugins.add("size-opt");
    }

    recordFileChange(appBuildGradlePath, root, original, next, {
      dryRun,
      changedFiles,
      skippedFiles,
    });
  }

  // 4. android/app/proguard-rules.pro
  const proguardPath = path.join(androidRoot, "app", "proguard-rules.pro");
  if (
    fs.existsSync(proguardPath) &&
    sizeOpt &&
    config.sizeOptimization?.enabled !== false &&
    config.sizeOptimization?.stripReleaseLogs !== false &&
    typeof sizeOpt.upsertProguardStripLogs === "function"
  ) {
    const original = fs.readFileSync(proguardPath, "utf8");
    const next = sizeOpt.upsertProguardStripLogs(normalizeLf(original));
    recordFileChange(proguardPath, root, original, next, {
      dryRun,
      changedFiles,
      skippedFiles,
    });
    usedPlugins.add("size-opt");
  }

  // 5. Optional shared debug keystore sync
  if (
    sharedKeystore &&
    config.sharedDebugKeystore &&
    typeof sharedKeystore.syncSharedKeystoreFile === "function"
  ) {
    const relTarget = path
      .relative(root, path.join(androidRoot, "app", "debug.keystore"))
      .replace(/\\/g, "/");
    if (dryRun) {
      const sourcePath = path.resolve(root, config.sharedDebugKeystore);
      const targetPath = path.join(androidRoot, "app", "debug.keystore");
      if (fs.existsSync(sourcePath) && fs.existsSync(path.join(androidRoot, "app"))) {
        const srcBytes = fs.readFileSync(sourcePath);
        const unchanged =
          fs.existsSync(targetPath) && srcBytes.equals(fs.readFileSync(targetPath));
        if (unchanged) skippedFiles.push(relTarget);
        else changedFiles.push(relTarget);
        usedPlugins.add("shared-keystore");
      }
    } else {
      const res = sharedKeystore.syncSharedKeystoreFile(
        root,
        androidRoot,
        config.sharedDebugKeystore,
      );
      if (res.copied) {
        changedFiles.push(relTarget);
        usedPlugins.add("shared-keystore");
      } else if (res.reason === "unchanged") {
        skippedFiles.push(relTarget);
        usedPlugins.add("shared-keystore");
      }
    }
  }

  for (const name of usedPlugins) {
    appliedPlugins.push(name);
  }

  return { androidDir, appliedPlugins, changedFiles, skippedFiles, dryRun };
}

function parseGradleNativeArgs(argv) {
  let dryRun = false;
  let androidDir = "android";
  let cwd = process.cwd();
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--android-dir") {
      if (i + 1 < argv.length) androidDir = argv[(i += 1)];
    } else if (arg.startsWith("--android-dir=")) {
      androidDir = arg.slice("--android-dir=".length);
    } else if (arg === "--cwd") {
      if (i + 1 < argv.length) cwd = path.resolve(argv[(i += 1)]);
    } else if (arg.startsWith("--cwd=")) {
      cwd = path.resolve(arg.slice("--cwd=".length));
    }
  }

  return { dryRun, androidDir, cwd, help };
}

function runGradleNativeCli(argv = process.argv.slice(2)) {
  const parsed = parseGradleNativeArgs(argv);
  if (parsed.help) {
    console.log(
      [
        "Usage: node gradle-native.cjs [options]",
        "",
        "Options:",
        "  --dry-run             Report planned changes without writing files",
        "  --android-dir <dir>   Path to Android directory (default: android)",
        "  --cwd <dir>           Project root directory (default: cwd)",
        "  -h, --help            Show this help message",
      ].join("\n"),
    );
    return 0;
  }

  const result = applyGradleNativePatches(parsed.cwd, {
    androidDir: parsed.androidDir,
    dryRun: parsed.dryRun,
  });

  const verb = result.dryRun ? "Would update" : "Updated";
  console.log(`[gradle-native] Plugins: ${result.appliedPlugins.join(", ") || "(none)"}`);
  console.log(`[gradle-native] ${verb} ${result.changedFiles.length} file(s), ${result.skippedFiles.length} unchanged.`);
  for (const file of result.changedFiles) {
    console.log(`  - ${file}`);
  }
  return 0;
}

if (require.main === module) {
  process.exit(runGradleNativeCli());
}

module.exports = {
  applyGradleNativePatches,
  upsertGradlePropertiesText,
  runGradleNativeCli,
};
