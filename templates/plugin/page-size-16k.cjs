/**
 * plugin/page-size-16k.cjs
 *
 * Ensures Android native builds are compatible with 16 KB memory page sizes:
 * 1. Injects `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON` and
 *    `-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-z,max-page-size=16384` into both
 *    `android/build.gradle` (subprojects CMake block) and `android/app/build.gradle`
 *    (`:app` CMake block).
 * 2. Ensures `packagingOptions.jniLibs.useLegacyPackaging = false` (or AGP 8+
 *    `packaging.jniLibs.useLegacyPackaging = false`) in `android/app/build.gradle`.
 *
 * Cleanly migrates legacy `@sbkm-16kb-*` and `@expo-android-kit-16kb-*` markers
 * without duplication and is idempotent across repeated prebuild runs.
 */

const BLOCK_START = "// @kerf-16kb-page-size-start";
const BLOCK_END = "// @kerf-16kb-page-size-end";
const APP_BLOCK_START = "// @kerf-app-16kb-page-size-start";
const APP_BLOCK_END = "// @kerf-app-16kb-page-size-end";
const PACKAGING_MARKER = "// @kerf-16kb-uncompressed-jni";

const LEGACY_PROJECT_MARKERS = [
  ["// @sbkm-16kb-page-size-start", "// @sbkm-16kb-page-size-end"],
  ["// @expo-android-kit-16kb-page-size-start", "// @expo-android-kit-16kb-page-size-end"],
];

const LEGACY_APP_MARKERS = [
  ["// @sbkm-app-16kb-page-size-start", "// @sbkm-app-16kb-page-size-end"],
  ["// @expo-android-kit-app-16kb-page-size-start", "// @expo-android-kit-app-16kb-page-size-end"],
];

const LEGACY_PACKAGING_MARKERS = [
  "// @sbkm-16kb-uncompressed-jni",
  "// @expo-android-kit-16kb-uncompressed-jni",
];

const CMAKE_ARGS = [
  "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON",
  "-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-z,max-page-size=16384",
];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSubprojectsSnippet() {
  const argsList = CMAKE_ARGS.map((arg) => `"${arg}"`).join(", ");
  return `${BLOCK_START}
subprojects { project ->
    if (project.path == ":app") return
    project.pluginManager.withPlugin("com.android.base") {
        project.android {
            defaultConfig {
                externalNativeBuild {
                    cmake {
                        arguments ${argsList}
                    }
                }
            }
        }
    }
}
${BLOCK_END}`;
}

function buildAppCmakeSnippet() {
  const argsList = CMAKE_ARGS.map((arg) => `"${arg}"`).join(", ");
  return `        ${APP_BLOCK_START}
        externalNativeBuild {
            cmake {
                arguments ${argsList}
            }
        }
        ${APP_BLOCK_END}`;
}

function buildMarkerRegex(startMarker, endMarker, withLeadingIndent = false) {
  const prefix = withLeadingIndent ? "[ \\t]*" : "";
  return new RegExp(`${prefix}${escapeRegex(startMarker)}[\\s\\S]*?${escapeRegex(endMarker)}`);
}

function stripAllMarkedBlocks(contents, startMarker, endMarker) {
  const regex = new RegExp(
    `\\r?\\n?[ \\t]*${escapeRegex(startMarker)}[\\s\\S]*?${escapeRegex(endMarker)}\\r?\\n?`,
    "g",
  );
  return contents.replace(regex, "\n");
}

function upsertProject16KbBlock(buildGradle) {
  const snippet = buildSubprojectsSnippet();
  const currentRegex = buildMarkerRegex(BLOCK_START, BLOCK_END, false);

  if (currentRegex.test(buildGradle)) {
    let next = buildGradle.replace(currentRegex, snippet);
    for (const [legacyStart, legacyEnd] of LEGACY_PROJECT_MARKERS) {
      next = stripAllMarkedBlocks(next, legacyStart, legacyEnd);
    }
    return next;
  }

  for (const [legacyStart, legacyEnd] of LEGACY_PROJECT_MARKERS) {
    const legacyRegex = buildMarkerRegex(legacyStart, legacyEnd, false);
    if (legacyRegex.test(buildGradle)) {
      let next = buildGradle.replace(legacyRegex, snippet);
      for (const [otherStart, otherEnd] of LEGACY_PROJECT_MARKERS) {
        next = stripAllMarkedBlocks(next, otherStart, otherEnd);
      }
      return next;
    }
  }

  return `${buildGradle.trimEnd()}\n\n${snippet}\n`;
}

function upsertApp16KbBlock(appBuildGradle) {
  const snippet = buildAppCmakeSnippet();
  const currentRegex = buildMarkerRegex(APP_BLOCK_START, APP_BLOCK_END, true);

  if (currentRegex.test(appBuildGradle)) {
    let next = appBuildGradle.replace(currentRegex, snippet);
    for (const [legacyStart, legacyEnd] of LEGACY_APP_MARKERS) {
      next = stripAllMarkedBlocks(next, legacyStart, legacyEnd);
    }
    return next;
  }

  for (const [legacyStart, legacyEnd] of LEGACY_APP_MARKERS) {
    const legacyRegex = buildMarkerRegex(legacyStart, legacyEnd, true);
    if (legacyRegex.test(appBuildGradle)) {
      let next = appBuildGradle.replace(legacyRegex, snippet);
      for (const [otherStart, otherEnd] of LEGACY_APP_MARKERS) {
        next = stripAllMarkedBlocks(next, otherStart, otherEnd);
      }
      return next;
    }
  }

  const versionNameRegex = /(defaultConfig\s*\{[\s\S]*?versionName\s*=?\s*["'][^"']+["'])/;
  if (versionNameRegex.test(appBuildGradle)) {
    return appBuildGradle.replace(versionNameRegex, `$1\n\n${snippet}`);
  }

  if (/defaultConfig\s*\{/.test(appBuildGradle)) {
    return appBuildGradle.replace(/(defaultConfig\s*\{)/, `$1\n${snippet}`);
  }

  return appBuildGradle;
}

function findMatchingBrace(text, openBraceIdx) {
  let depth = 0;
  let quote = null;
  for (let i = openBraceIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function ensureUncompressedJniPackaging(appBuildGradle) {
  const jniLibsMatch = appBuildGradle.match(/jniLibs\s*\{/);
  if (jniLibsMatch) {
    const openIdx = jniLibsMatch.index + jniLibsMatch[0].length - 1;
    const closeIdx = findMatchingBrace(appBuildGradle, openIdx);
    if (closeIdx !== -1) {
      const before = appBuildGradle.slice(0, openIdx + 1);
      const body = appBuildGradle.slice(openIdx + 1, closeIdx);
      const after = appBuildGradle.slice(closeIdx);

      const useLegacyRegex = /^([ \t]*)useLegacyPackaging(?:\s*=\s*|\s+)[^\r\n]+/m;
      const hasCurrentMarker = body.includes(PACKAGING_MARKER);
      const hasLegacyMarker = LEGACY_PACKAGING_MARKERS.some((marker) => body.includes(marker));

      if (hasCurrentMarker && /^[ \t]*useLegacyPackaging\s*=\s*false/m.test(body) && !hasLegacyMarker) {
        return appBuildGradle;
      }

      if (hasCurrentMarker && /^[ \t]*useLegacyPackaging\s+false/m.test(body) && !hasLegacyMarker) {
        return appBuildGradle;
      }

      if (useLegacyRegex.test(body)) {
        const updatedBody = body.replace(
          useLegacyRegex,
          `$1useLegacyPackaging = false ${PACKAGING_MARKER}`,
        );
        return `${before}${updatedBody}${after}`;
      }

      return `${before}\n            useLegacyPackaging = false ${PACKAGING_MARKER}${body}${after}`;
    }
  }

  // AGP 8+ `packaging { ... }` or legacy `packagingOptions { ... }`
  const packagingMatch = appBuildGradle.match(/\b(packaging|packagingOptions)\s*\{/);
  if (packagingMatch) {
    const openIdx = packagingMatch.index + packagingMatch[0].length;
    const snippet = `\n        jniLibs {\n            useLegacyPackaging = false ${PACKAGING_MARKER}\n        }`;
    return `${appBuildGradle.slice(0, openIdx)}${snippet}${appBuildGradle.slice(openIdx)}`;
  }

  return appBuildGradle.replace(
    /(android\s*\{)/,
    `$1\n    packagingOptions {\n        jniLibs {\n            useLegacyPackaging = false ${PACKAGING_MARKER}\n        }\n    }`,
  );
}

function withAndroid16KbPageSize(config) {
  const { withAppBuildGradle, withProjectBuildGradle } = require("expo/config-plugins");

  config = withProjectBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      configWithGradle.modResults.contents = upsertProject16KbBlock(
        configWithGradle.modResults.contents,
      );
    }
    return configWithGradle;
  });

  config = withAppBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      let contents = configWithGradle.modResults.contents;
      contents = upsertApp16KbBlock(contents);
      contents = ensureUncompressedJniPackaging(contents);
      configWithGradle.modResults.contents = contents;
    }
    return configWithGradle;
  });

  return config;
}

module.exports = withAndroid16KbPageSize;
module.exports.withAndroid16KbPageSize = withAndroid16KbPageSize;
module.exports.upsertProject16KbBlock = upsertProject16KbBlock;
module.exports.upsertApp16KbBlock = upsertApp16KbBlock;
module.exports.ensureUncompressedJniPackaging = ensureUncompressedJniPackaging;
