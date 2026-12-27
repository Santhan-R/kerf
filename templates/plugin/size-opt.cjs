/**
 * plugin/size-opt.cjs
 *
 * Persists zero-regression Android APK size & resource optimizations across
 * `expo prebuild` and `expo prebuild --clean`:
 *   1. Disables unused Fresco GIF & WebP native decoders (`expo.gif.enabled=false`,
 *      `expo.webp.enabled=false`) when images render via `expo-image` (Glide).
 *   2. Enables `android.enableShrinkResourcesInReleaseBuilds=true` in `gradle.properties`.
 *   3. Optionally configures `enableBundleCompression` in `android/app/build.gradle`.
 *   4. Restricts `defaultConfig.resourceConfigurations` to configured `locales`.
 *   5. Excludes non-runtime debug probes, metadata, and unused phonetic dictionaries
 *      via `packagingOptions.resources.excludes`.
 *   6. Appends R8 `Log.v` / `Log.d` stripping rules to `android/app/proguard-rules.pro`.
 *   7. Auto-optimizes generated `drawable-<density>/splashscreen_logo.png` -> Q95 WebP
 *      and PNG-encoded `mipmap-<density>/ic_launcher.webp` -> true lossless WebP when
 *      ImageMagick (`magick`) is installed.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const RES_CONFIG_START = "// @expo-android-kit-resource-configs-start";
const RES_CONFIG_END = "// @expo-android-kit-resource-configs-end";
const LEGACY_RES_CONFIG_START = "// @sbkm-resource-configs-start";
const LEGACY_RES_CONFIG_END = "// @sbkm-resource-configs-end";

const PKG_EXCLUDES_START = "// @expo-android-kit-packaging-excludes-start";
const PKG_EXCLUDES_END = "// @expo-android-kit-packaging-excludes-end";
const LEGACY_PKG_EXCLUDES_START = "// @sbkm-packaging-excludes-start";
const LEGACY_PKG_EXCLUDES_END = "// @sbkm-packaging-excludes-end";

const PROGUARD_LOGS_START = "# @expo-android-kit-strip-logs-start";
const PROGUARD_LOGS_END = "# @expo-android-kit-strip-logs-end";

const DEFAULT_LOCALES = ["en"];

const DEFAULT_PACKAGING_EXCLUDES = [
  "DebugProbesKt.bin",
  "kotlin-tooling-metadata.json",
  "META-INF/com/android/build/gradle/**",
  "META-INF/version-control-info.textproto",
  "META-INF/androidx/**/LICENSE.txt",
  "org/apache/commons/codec/language/bm/**",
];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function setGradleProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === "property" && item.key === key);
  if (existing) {
    existing.value = String(value);
  } else {
    properties.push({ type: "property", key, value: String(value) });
  }
}

function stripMarkedBlock(contents, startMarker, endMarker) {
  const regex = new RegExp(
    `\\r?\\n?[ \\t]*${escapeRegex(startMarker)}[\\s\\S]*?${escapeRegex(endMarker)}\\r?\\n?`,
    "g",
  );
  return contents.replace(regex, "\n");
}

function buildResourceConfigsSnippet(locales) {
  const localesList = locales.map((locale) => `"${locale}"`).join(", ");
  return `        ${RES_CONFIG_START}
        resourceConfigurations += [${localesList}]
        ${RES_CONFIG_END}`;
}

function buildPackagingExcludesSnippet(excludes) {
  const excludesLines = excludes.map((item) => `                "${item}",`).join("\n");
  return `        ${PKG_EXCLUDES_START}
        resources {
            excludes += [
${excludesLines}
            ]
        }
        ${PKG_EXCLUDES_END}`;
}

function upsertResourceConfigs(appBuildGradle, locales) {
  let next = stripMarkedBlock(appBuildGradle, LEGACY_RES_CONFIG_START, LEGACY_RES_CONFIG_END);
  if (!Array.isArray(locales) || locales.length === 0) {
    return stripMarkedBlock(next, RES_CONFIG_START, RES_CONFIG_END);
  }
  const snippet = buildResourceConfigsSnippet(locales);
  const markerRegex = new RegExp(
    `[ \\t]*${escapeRegex(RES_CONFIG_START)}[\\s\\S]*?${escapeRegex(RES_CONFIG_END)}`,
  );
  if (markerRegex.test(next)) {
    return next.replace(markerRegex, snippet);
  }
  return next.replace(
    /(defaultConfig\s*\{[\s\S]*?versionName\s+["'][^"']+["'])/,
    `$1\n\n${snippet}`,
  );
}

function upsertPackagingExcludes(appBuildGradle, excludes) {
  let next = stripMarkedBlock(appBuildGradle, LEGACY_PKG_EXCLUDES_START, LEGACY_PKG_EXCLUDES_END);
  if (!Array.isArray(excludes) || excludes.length === 0) {
    return stripMarkedBlock(next, PKG_EXCLUDES_START, PKG_EXCLUDES_END);
  }
  const snippet = buildPackagingExcludesSnippet(excludes);
  const markerRegex = new RegExp(
    `[ \\t]*${escapeRegex(PKG_EXCLUDES_START)}[\\s\\S]*?${escapeRegex(PKG_EXCLUDES_END)}`,
  );
  if (markerRegex.test(next)) {
    return next.replace(markerRegex, snippet);
  }
  if (/packagingOptions\s*\{/.test(next)) {
    return next.replace(/(packagingOptions\s*\{)/, `$1\n${snippet}`);
  }
  return next.replace(/(android\s*\{)/, `$1\n    packagingOptions {\n${snippet}\n    }`);
}

function upsertBundleCompression(appBuildGradle, enableBundleCompression) {
  if (typeof enableBundleCompression !== "boolean") {
    return appBuildGradle;
  }
  const targetLine = `    enableBundleCompression = ${enableBundleCompression}`;
  if (/enableBundleCompression\s*=/.test(appBuildGradle)) {
    return appBuildGradle.replace(/[ \t]*enableBundleCompression\s*=\s*[^\r\n]+/, targetLine);
  }
  return appBuildGradle;
}

function upsertProguardStripLogs(proguardContents) {
  const snippet = `${PROGUARD_LOGS_START}
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
}
${PROGUARD_LOGS_END}`;

  const markerRegex = new RegExp(
    `${escapeRegex(PROGUARD_LOGS_START)}[\\s\\S]*?${escapeRegex(PROGUARD_LOGS_END)}`,
  );
  if (markerRegex.test(proguardContents)) {
    return proguardContents.replace(markerRegex, snippet);
  }
  const trimmed = proguardContents.replace(/\s*$/, "");
  return `${trimmed}\n\n${snippet}\n`;
}

function hasImageMagick() {
  try {
    execFileSync("magick", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function optimizeGeneratedAndroidDrawables(androidRoot) {
  if (!hasImageMagick()) {
    return { skipped: true, reason: "magick-not-found", optimized: 0 };
  }
  const resDir = path.join(androidRoot, "app", "src", "main", "res");
  if (!fs.existsSync(resDir)) {
    return { skipped: true, reason: "no-res-dir", optimized: 0 };
  }

  let optimized = 0;

  for (const entry of fs.readdirSync(resDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(resDir, entry.name);

    // Convert Expo-generated splashscreen_logo.png to high-quality WebP (lossless alpha)
    if (entry.name.startsWith("drawable-")) {
      const splashPng = path.join(dirPath, "splashscreen_logo.png");
      if (fs.existsSync(splashPng)) {
        const splashWebp = path.join(dirPath, "splashscreen_logo.webp");
        execFileSync("magick", [
          splashPng,
          "-strip",
          "-quality",
          "95",
          "-define",
          "webp:alpha-quality=100",
          "-define",
          "webp:method=6",
          splashWebp,
        ]);
        if (
          fs.existsSync(splashWebp) &&
          fs.statSync(splashWebp).size < fs.statSync(splashPng).size
        ) {
          fs.unlinkSync(splashPng);
          optimized += 1;
        } else if (fs.existsSync(splashWebp)) {
          fs.unlinkSync(splashWebp);
        }
      }
    }

    // Re-encode PNG-encoded ic_launcher*.webp icons as true lossless WebP
    if (entry.name.startsWith("mipmap-")) {
      for (const file of fs.readdirSync(dirPath)) {
        if (!file.startsWith("ic_launcher") || !file.endsWith(".webp")) continue;
        const iconPath = path.join(dirPath, file);
        const tmpPath = path.join(dirPath, `${file}.tmp.webp`);
        execFileSync("magick", [
          iconPath,
          "-strip",
          "-define",
          "webp:lossless=true",
          "-define",
          "webp:method=6",
          `webp:${tmpPath}`,
        ]);
        if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size < fs.statSync(iconPath).size) {
          fs.renameSync(tmpPath, iconPath);
          optimized += 1;
        } else if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      }
    }
  }

  return { skipped: false, optimized };
}

function withSizeOptimization(config, options = {}) {
  const sizeOpt = options.sizeOptimization || {};
  if (sizeOpt.enabled === false) {
    return config;
  }

  const {
    withAppBuildGradle,
    withDangerousMod,
    withFinalizedMod,
    withGradleProperties,
  } = require("expo/config-plugins");

  const locales = Array.isArray(sizeOpt.locales) ? sizeOpt.locales : DEFAULT_LOCALES;
  const excludes = Array.isArray(sizeOpt.packagingExcludes)
    ? sizeOpt.packagingExcludes
    : DEFAULT_PACKAGING_EXCLUDES;
  const disableFrescoGif = sizeOpt.disableFrescoGif !== false;
  const disableFrescoWebp = sizeOpt.disableFrescoWebp !== false;
  const shrinkResources = sizeOpt.shrinkResources !== false;
  const stripReleaseLogs = sizeOpt.stripReleaseLogs !== false;
  const optimizeDrawables = sizeOpt.optimizeDrawables !== false;
  const enableBundleCompression =
    typeof sizeOpt.enableBundleCompression === "boolean" ? sizeOpt.enableBundleCompression : null;

  config = withGradleProperties(config, (configWithProps) => {
    if (disableFrescoGif) {
      setGradleProperty(configWithProps.modResults, "expo.gif.enabled", "false");
    }
    if (disableFrescoWebp) {
      setGradleProperty(configWithProps.modResults, "expo.webp.enabled", "false");
    }
    if (shrinkResources) {
      setGradleProperty(
        configWithProps.modResults,
        "android.enableShrinkResourcesInReleaseBuilds",
        "true",
      );
    }
    return configWithProps;
  });

  config = withAppBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      let contents = configWithGradle.modResults.contents;
      contents = upsertResourceConfigs(contents, locales);
      contents = upsertPackagingExcludes(contents, excludes);
      contents = upsertBundleCompression(contents, enableBundleCompression);
      configWithGradle.modResults.contents = contents;
    }
    return configWithGradle;
  });

  // Use withFinalizedMod so drawable optimization runs AFTER expo-splash-screen and
  // withAndroidIcons finish writing splashscreen_logo.png / ic_launcher*.webp (avoiding
  // duplicate .png + .webp resources on prebuild).
  const withPostMod = typeof withFinalizedMod === "function" ? withFinalizedMod : withDangerousMod;
  config = withPostMod(config, [
    "android",
    (configWithMod) => {
      const androidRoot = configWithMod.modRequest.platformProjectRoot;
      if (stripReleaseLogs) {
        const proguardPath = path.join(androidRoot, "app", "proguard-rules.pro");
        if (fs.existsSync(proguardPath)) {
          const existing = fs.readFileSync(proguardPath, "utf8");
          const updated = upsertProguardStripLogs(existing);
          if (updated !== existing) {
            fs.writeFileSync(proguardPath, updated, "utf8");
          }
        }
      }
      if (optimizeDrawables) {
        optimizeGeneratedAndroidDrawables(androidRoot);
      }
      return configWithMod;
    },
  ]);

  return config;
}

module.exports = {
  DEFAULT_LOCALES,
  DEFAULT_PACKAGING_EXCLUDES,
  upsertResourceConfigs,
  upsertPackagingExcludes,
  upsertBundleCompression,
  upsertProguardStripLogs,
  optimizeGeneratedAndroidDrawables,
  withSizeOptimization,
};
