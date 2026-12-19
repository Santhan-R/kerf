/**
 * plugin/cmake-cache.js
 *
 * Injects configuration-cache-safe CMake arguments (`-DCMAKE_OBJECT_PATH_MAX=1024`,
 * ccache/sccache launcher via `project.providers`, and `-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp`
 * when ccache is active) into BOTH:
 * - `android/app/build.gradle` (`defaultConfig.externalNativeBuild.cmake`) so `:app`'s
 *   codegen C++ build always gets ccache even under `--configure-on-demand`
 * - `android/build.gradle` (`subprojects`, skipping `:app`) for all native library modules.
 */

const BLOCK_START = "// @expo-android-kit-cmake-cache-start";
const BLOCK_END = "// @expo-android-kit-cmake-cache-end";
const APP_BLOCK_START = "// @expo-android-kit-app-cmake-cache-start";
const APP_BLOCK_END = "// @expo-android-kit-app-cmake-cache-end";
const LEGACY_BLOCK_START = "// @sbkm-cmake-cache-start";
const LEGACY_BLOCK_END = "// @sbkm-cmake-cache-end";
const LEGACY_APP_BLOCK_START = "// @sbkm-app-cmake-cache-start";
const LEGACY_APP_BLOCK_END = "// @sbkm-app-cmake-cache-end";

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildCmakeSubprojectsSnippet(objectPathMax = 1024) {
  return `${BLOCK_START}
subprojects { project ->
    if (project.path == ":app") return
    project.pluginManager.withPlugin("com.android.base") {
        project.android {
            defaultConfig {
                externalNativeBuild {
                    cmake {
                        arguments "-DCMAKE_OBJECT_PATH_MAX=${objectPathMax}"
                        def compilerLauncher = project.providers.gradleProperty("androidCompilerLauncher")
                            .orElse(project.providers.environmentVariable("ANDROID_COMPILER_LAUNCHER"))
                            .orNull?.trim()
                        if (compilerLauncher) {
                            def normalizedLauncher = compilerLauncher.replace("\\\\", "/")
                            arguments "-DCMAKE_C_COMPILER_LAUNCHER=\${normalizedLauncher}", "-DCMAKE_CXX_COMPILER_LAUNCHER=\${normalizedLauncher}"
                            if (normalizedLauncher.toLowerCase().contains("ccache")) {
                                arguments "-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp"
                            }
                        }
                    }
                }
            }
        }
    }
}
${BLOCK_END}`;
}

function buildAppCmakeSnippet(objectPathMax = 1024) {
  return `        ${APP_BLOCK_START}
        externalNativeBuild {
            cmake {
                arguments "-DCMAKE_OBJECT_PATH_MAX=${objectPathMax}"
                def compilerLauncher = project.providers.gradleProperty("androidCompilerLauncher")
                    .orElse(project.providers.environmentVariable("ANDROID_COMPILER_LAUNCHER"))
                    .orNull?.trim()
                if (compilerLauncher) {
                    def normalizedLauncher = compilerLauncher.replace("\\\\", "/")
                    arguments "-DCMAKE_C_COMPILER_LAUNCHER=\${normalizedLauncher}", "-DCMAKE_CXX_COMPILER_LAUNCHER=\${normalizedLauncher}"
                    if (normalizedLauncher.toLowerCase().contains("ccache")) {
                        arguments "-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp"
                    }
                }
            }
        }
        ${APP_BLOCK_END}`;
}

function upsertCmakeBlock(buildGradle, objectPathMax) {
  const snippet = buildCmakeSubprojectsSnippet(objectPathMax);

  const markerRegex = new RegExp(
    `${escapeRegex(BLOCK_START)}[\\s\\S]*?${escapeRegex(BLOCK_END)}`,
  );
  if (markerRegex.test(buildGradle)) {
    return buildGradle.replace(markerRegex, snippet);
  }

  const legacyMarkerRegex = new RegExp(
    `${escapeRegex(LEGACY_BLOCK_START)}[\\s\\S]*?${escapeRegex(LEGACY_BLOCK_END)}`,
  );
  if (legacyMarkerRegex.test(buildGradle)) {
    return buildGradle.replace(legacyMarkerRegex, snippet);
  }

  // Replace legacy unmarked subprojects block if present (e.g. from older local plugin).
  const legacyBlockRegex =
    /\nsubprojects\s*\{\s*project\s*->[\s\S]*?CMAKE_OBJECT_PATH_MAX[\s\S]*?\n\}\s*$/;
  if (legacyBlockRegex.test(buildGradle)) {
    return buildGradle.replace(legacyBlockRegex, `\n${snippet}\n`);
  }

  const trimmed = buildGradle.trimEnd();
  return `${trimmed}\n\n${snippet}\n`;
}

function upsertAppCmakeBlock(appBuildGradle, objectPathMax) {
  const snippet = buildAppCmakeSnippet(objectPathMax);
  const markerRegex = new RegExp(
    `[ \\t]*${escapeRegex(APP_BLOCK_START)}[\\s\\S]*?${escapeRegex(APP_BLOCK_END)}`,
  );
  if (markerRegex.test(appBuildGradle)) {
    return appBuildGradle.replace(markerRegex, snippet);
  }

  const legacyMarkerRegex = new RegExp(
    `[ \\t]*${escapeRegex(LEGACY_APP_BLOCK_START)}[\\s\\S]*?${escapeRegex(LEGACY_APP_BLOCK_END)}`,
  );
  if (legacyMarkerRegex.test(appBuildGradle)) {
    return appBuildGradle.replace(legacyMarkerRegex, snippet);
  }

  return appBuildGradle.replace(
    /(defaultConfig\s*\{[\s\S]*?versionName\s+["'][^"']+["'])/,
    `$1\n\n${snippet}`,
  );
}

function withCmakeCache(config, options = {}) {
  const { withProjectBuildGradle, withAppBuildGradle } = require("expo/config-plugins");
  const objectPathMax = options.cmake?.objectPathMax ?? 1024;

  config = withProjectBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      configWithGradle.modResults.contents = upsertCmakeBlock(
        configWithGradle.modResults.contents,
        objectPathMax,
      );
    }
    return configWithGradle;
  });

  config = withAppBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      configWithGradle.modResults.contents = upsertAppCmakeBlock(
        configWithGradle.modResults.contents,
        objectPathMax,
      );
    }
    return configWithGradle;
  });

  return config;
}

module.exports = {
  withCmakeCache,
  upsertCmakeBlock,
  upsertAppCmakeBlock,
  buildCmakeSubprojectsSnippet,
  buildAppCmakeSnippet,
};
