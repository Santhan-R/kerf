/**
 * plugin/cmake-cache.cjs
 *
 * Injects configuration-cache-safe CMake arguments (`-DCMAKE_OBJECT_PATH_MAX=1024`,
 * ccache/sccache launcher via `project.providers`, host-adaptive Ninja
 * `CMAKE_JOB_POOLS`, and a `BuildService` limiter capping concurrent
 * `buildCMake*` subprojects) into BOTH `android/app/build.gradle` and
 * `android/build.gradle`.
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
abstract class KerfNativeBuildService implements org.gradle.api.services.BuildService<org.gradle.api.services.BuildServiceParameters.None> {}
def kerfIsDisabled = { raw ->
    def s = raw?.toString()?.trim()?.toLowerCase()
    return s == "0" || s == "off" || s == "false" || s == "disabled"
}
def kerfTotalMemGiB = 16.0d
try {
    def osBean = java.lang.management.ManagementFactory.getOperatingSystemMXBean()
    def memBytes = null
    try {
        memBytes = osBean.getTotalMemorySize()
    } catch (Throwable ignored) {
        memBytes = osBean.getTotalPhysicalMemorySize()
    }
    if (memBytes != null && memBytes > 0) {
        kerfTotalMemGiB = memBytes / (1024.0d * 1024.0d * 1024.0d)
    }
} catch (Throwable ignored) {}
def kerfLogicalCpus = Math.max(1, Runtime.getRuntime().availableProcessors())
def kerfArch = (providers.systemProperty("os.arch").orNull ?: "x64").toLowerCase()
def kerfIsArm = kerfArch.contains("arm") || kerfArch.contains("aarch")
def kerfAutoNativeConcurrency = (kerfLogicalCpus >= 24 && kerfTotalMemGiB >= 48.0d) ? 3 : ((kerfLogicalCpus >= 13 && kerfTotalMemGiB >= 28.0d) ? 2 : 1)
def kerfCppCpuBudget = kerfIsArm ? Math.max(2, kerfLogicalCpus - (kerfLogicalCpus >= 8 ? 2 : 1)) : Math.max(2, (int) Math.round(kerfLogicalCpus * 0.75d))
def kerfCppRamBudget = Math.max(2, (int) Math.floor((kerfTotalMemGiB - 4.0d) / 1.5d))
def kerfTotalCompileBudget = Math.max(2, Math.min(kerfCppCpuBudget, kerfCppRamBudget))
def kerfGlobalOff = kerfIsDisabled(providers.environmentVariable("EAK_CONCURRENCY").orNull)
def kerfNativeRaw = providers.gradleProperty("androidNativeBuildConcurrency")
    .orElse(providers.environmentVariable("EAK_NATIVE_CONCURRENCY"))
    .orNull?.trim()
def kerfNativeLimit = null
if (!kerfIsDisabled(kerfNativeRaw)) {
    if (kerfNativeRaw && kerfNativeRaw.isInteger() && kerfNativeRaw.toInteger() > 0) {
        kerfNativeLimit = kerfNativeRaw.toInteger()
    } else if (!kerfGlobalOff) {
        kerfNativeLimit = kerfAutoNativeConcurrency
    }
}
if (kerfNativeLimit != null) {
    def kerfNativeBuildLimiter = gradle.sharedServices.registerIfAbsent("kerfNativeBuildLimiter", KerfNativeBuildService) {
        maxParallelUsages.set(kerfNativeLimit)
    }
    allprojects { p ->
        p.tasks.matching { t -> t.name.startsWith("buildCMake") }.configureEach {
            usesService(kerfNativeBuildLimiter)
        }
    }
}
def kerfEffectiveNative = kerfNativeLimit != null ? kerfNativeLimit : kerfAutoNativeConcurrency
def kerfAutoCompileJobs = Math.max(2, (int) Math.floor(kerfTotalCompileBudget / (double) kerfEffectiveNative))
def kerfAutoLinkJobs = (kerfTotalMemGiB >= 16.0d && kerfAutoCompileJobs >= 5) ? 2 : 1
def kerfCompileRaw = providers.gradleProperty("androidCmakeCompileJobs")
    .orElse(providers.environmentVariable("EAK_NINJA_JOBS"))
    .orNull?.trim()
def kerfLinkRaw = providers.gradleProperty("androidCmakeLinkJobs")
    .orElse(providers.environmentVariable("EAK_NINJA_LINK_JOBS"))
    .orNull?.trim()
def kerfCompileJobs = null
if (!kerfIsDisabled(kerfCompileRaw)) {
    if (kerfCompileRaw && kerfCompileRaw.isInteger() && kerfCompileRaw.toInteger() > 0) {
        kerfCompileJobs = kerfCompileRaw.toInteger()
    } else if (!kerfGlobalOff) {
        kerfCompileJobs = kerfAutoCompileJobs
    }
}
def kerfLinkJobs = null
if (!kerfIsDisabled(kerfLinkRaw)) {
    if (kerfLinkRaw && kerfLinkRaw.isInteger() && kerfLinkRaw.toInteger() > 0) {
        kerfLinkJobs = kerfLinkRaw.toInteger()
    } else if (!kerfGlobalOff) {
        kerfLinkJobs = kerfAutoLinkJobs
    }
}
def kerfPoolDefs = []
if (kerfCompileJobs != null) kerfPoolDefs.add("compile=" + kerfCompileJobs)
if (kerfLinkJobs != null) kerfPoolDefs.add("link=" + kerfLinkJobs)
subprojects { project ->
    if (project.path == ":app") return
    project.pluginManager.withPlugin("com.android.base") {
        project.android {
            defaultConfig {
                externalNativeBuild {
                    cmake {
                        arguments "-DCMAKE_OBJECT_PATH_MAX=${objectPathMax}"
                        if (!kerfPoolDefs.isEmpty()) {
                            arguments "-DCMAKE_JOB_POOLS=\${kerfPoolDefs.join(';')}"
                            if (kerfCompileJobs != null) arguments "-DCMAKE_JOB_POOL_COMPILE=compile"
                            if (kerfLinkJobs != null) arguments "-DCMAKE_JOB_POOL_LINK=link"
                        }
                        def compilerLauncher = project.providers.gradleProperty("androidCompilerLauncher")
                            .orElse(project.providers.environmentVariable("ANDROID_COMPILER_LAUNCHER"))
                            .orNull?.trim()
                        if (compilerLauncher) {
                            def normalizedLauncher = compilerLauncher.replace("\\\\", "/")
                            arguments "-DCMAKE_C_COMPILER_LAUNCHER=\${normalizedLauncher}", "-DCMAKE_CXX_COMPILER_LAUNCHER=\${normalizedLauncher}"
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
                def kerfIsDisabled = { raw ->
                    def s = raw?.toString()?.trim()?.toLowerCase()
                    return s == "0" || s == "off" || s == "false" || s == "disabled"
                }
                def kerfTotalMemGiB = 16.0d
                try {
                    def osBean = java.lang.management.ManagementFactory.getOperatingSystemMXBean()
                    def memBytes = null
                    try {
                        memBytes = osBean.getTotalMemorySize()
                    } catch (Throwable ignored) {
                        memBytes = osBean.getTotalPhysicalMemorySize()
                    }
                    if (memBytes != null && memBytes > 0) {
                        kerfTotalMemGiB = memBytes / (1024.0d * 1024.0d * 1024.0d)
                    }
                } catch (Throwable ignored) {}
                def kerfLogicalCpus = Math.max(1, Runtime.getRuntime().availableProcessors())
                def kerfArch = (project.providers.systemProperty("os.arch").orNull ?: "x64").toLowerCase()
                def kerfIsArm = kerfArch.contains("arm") || kerfArch.contains("aarch")
                def kerfAutoNativeConcurrency = (kerfLogicalCpus >= 24 && kerfTotalMemGiB >= 48.0d) ? 3 : ((kerfLogicalCpus >= 13 && kerfTotalMemGiB >= 28.0d) ? 2 : 1)
                def kerfCppCpuBudget = kerfIsArm ? Math.max(2, kerfLogicalCpus - (kerfLogicalCpus >= 8 ? 2 : 1)) : Math.max(2, (int) Math.round(kerfLogicalCpus * 0.75d))
                def kerfCppRamBudget = Math.max(2, (int) Math.floor((kerfTotalMemGiB - 4.0d) / 1.5d))
                def kerfTotalCompileBudget = Math.max(2, Math.min(kerfCppCpuBudget, kerfCppRamBudget))
                def kerfGlobalOff = kerfIsDisabled(project.providers.environmentVariable("EAK_CONCURRENCY").orNull)
                def kerfNativeRaw = project.providers.gradleProperty("androidNativeBuildConcurrency")
                    .orElse(project.providers.environmentVariable("EAK_NATIVE_CONCURRENCY"))
                    .orNull?.trim()
                def kerfEffectiveNative = kerfAutoNativeConcurrency
                if (!kerfIsDisabled(kerfNativeRaw) && kerfNativeRaw && kerfNativeRaw.isInteger() && kerfNativeRaw.toInteger() > 0) {
                    kerfEffectiveNative = kerfNativeRaw.toInteger()
                }
                def kerfAutoCompileJobs = Math.max(2, (int) Math.floor(kerfTotalCompileBudget / (double) kerfEffectiveNative))
                def kerfAutoLinkJobs = (kerfTotalMemGiB >= 16.0d && kerfAutoCompileJobs >= 5) ? 2 : 1
                def kerfCompileRaw = project.providers.gradleProperty("androidCmakeCompileJobs")
                    .orElse(project.providers.environmentVariable("EAK_NINJA_JOBS"))
                    .orNull?.trim()
                def kerfLinkRaw = project.providers.gradleProperty("androidCmakeLinkJobs")
                    .orElse(project.providers.environmentVariable("EAK_NINJA_LINK_JOBS"))
                    .orNull?.trim()
                def kerfCompileJobs = null
                if (!kerfIsDisabled(kerfCompileRaw)) {
                    if (kerfCompileRaw && kerfCompileRaw.isInteger() && kerfCompileRaw.toInteger() > 0) {
                        kerfCompileJobs = kerfCompileRaw.toInteger()
                    } else if (!kerfGlobalOff) {
                        kerfCompileJobs = kerfAutoCompileJobs
                    }
                }
                def kerfLinkJobs = null
                if (!kerfIsDisabled(kerfLinkRaw)) {
                    if (kerfLinkRaw && kerfLinkRaw.isInteger() && kerfLinkRaw.toInteger() > 0) {
                        kerfLinkJobs = kerfLinkRaw.toInteger()
                    } else if (!kerfGlobalOff) {
                        kerfLinkJobs = kerfAutoLinkJobs
                    }
                }
                def kerfPoolDefs = []
                if (kerfCompileJobs != null) kerfPoolDefs.add("compile=" + kerfCompileJobs)
                if (kerfLinkJobs != null) kerfPoolDefs.add("link=" + kerfLinkJobs)
                if (!kerfPoolDefs.isEmpty()) {
                    arguments "-DCMAKE_JOB_POOLS=\${kerfPoolDefs.join(';')}"
                    if (kerfCompileJobs != null) arguments "-DCMAKE_JOB_POOL_COMPILE=compile"
                    if (kerfLinkJobs != null) arguments "-DCMAKE_JOB_POOL_LINK=link"
                }
                def compilerLauncher = project.providers.gradleProperty("androidCompilerLauncher")
                    .orElse(project.providers.environmentVariable("ANDROID_COMPILER_LAUNCHER"))
                    .orNull?.trim()
                if (compilerLauncher) {
                    def normalizedLauncher = compilerLauncher.replace("\\\\", "/")
                    arguments "-DCMAKE_C_COMPILER_LAUNCHER=\${normalizedLauncher}", "-DCMAKE_CXX_COMPILER_LAUNCHER=\${normalizedLauncher}"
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
