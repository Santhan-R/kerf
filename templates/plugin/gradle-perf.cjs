/**
 * plugin/gradle-perf.cjs
 *
 * Tunes android/gradle.properties for Gradle 9.x (JVM/Kotlin daemon heap,
 * build cache, non-transitive R classes, Kotlin incremental/cache,
 * unused AGP buildFeatures trimming) and patches React Native's legacy
 * `["node", ...].execute(null, rootDir).text.trim()` calls to `providers.exec`.
 * Leaves `org.gradle.vfs.watch` unset unless explicitly configured via
 * `options.gradle.watchFs` so ReFS Dev Drives are never globally forced true.
 */

const DEFAULT_GRADLE_JVM_ARGS =
  "-Xmx3g -XX:MaxMetaspaceSize=768m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent";
const DEFAULT_KOTLIN_DAEMON_JVM_ARGS =
  "-Xmx1536m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent";
const DEFAULT_DAEMON_IDLE_TIMEOUT_MS = 600000;
const DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC = 600;
const DEPRECATED_PROPERTIES = [
  "org.gradle.configuration-cache.warn-on-ignored-problems",
  "kotlin.daemon.jvm.options",
];

function buildEffectiveGradleJvmArgs(jvmArgs, kotlinIdleTimeoutSec) {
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

function setGradleProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === "property" && item.key === key);
  if (existing) {
    existing.value = String(value);
  } else {
    properties.push({ type: "property", key, value: String(value) });
  }
}

function removeGradleProperty(properties, key) {
  for (let i = properties.length - 1; i >= 0; i -= 1) {
    if (properties[i].type === "property" && properties[i].key === key) {
      properties.splice(i, 1);
    }
  }
}

function resolveConfigCacheSetting(setting) {
  if (typeof setting === "boolean") {
    return { enabled: setting, problemsMode: null };
  }
  return { enabled: true, problemsMode: "warn" };
}

function patchProvidersExec(gradleContents) {
  const marker = "].execute(null, rootDir).text.trim()";
  let output = gradleContents;
  let searchFrom = 0;

  while (true) {
    const endIdx = output.indexOf(marker, searchFrom);
    if (endIdx === -1) break;

    let depth = 0;
    let startIdx = -1;
    let quote = null;
    for (let i = endIdx; i >= 0; i -= 1) {
      const ch = output[i];
      if (quote) {
        if (ch === quote && output[i - 1] !== "\\") {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "]") {
        depth += 1;
      } else if (ch === "[") {
        depth -= 1;
        if (depth === 0) {
          startIdx = i;
          break;
        }
      }
    }

    if (startIdx === -1) {
      searchFrom = endIdx + marker.length;
      continue;
    }

    const commandArgs = output.slice(startIdx + 1, endIdx).trim();
    if (!commandArgs.startsWith('"node"') && !commandArgs.startsWith("'node'")) {
      searchFrom = endIdx + marker.length;
      continue;
    }

    const replacement = `providers.exec { workingDir(rootDir); commandLine(${commandArgs}) }.standardOutput.asText.get().trim()`;
    output = output.slice(0, startIdx) + replacement + output.slice(endIdx + marker.length);
    searchFrom = startIdx + replacement.length;
  }

  return output;
}

const RN_DIR_EXT_MARKER = "// @kerf-rn-dir-ext";

function upsertProjectRnDirExt(projectGradleContents) {
  if (projectGradleContents.includes(RN_DIR_EXT_MARKER) || /\bREACT_NATIVE_NODE_MODULES_DIR\b/.test(projectGradleContents)) {
    return projectGradleContents;
  }
  const block = [
    RN_DIR_EXT_MARKER,
    "allprojects {",
    "  def localRnDir = new File(rootDir.parentFile, 'node_modules/react-native')",
    "  ext.REACT_NATIVE_NODE_MODULES_DIR = localRnDir.exists()",
    "    ? localRnDir.getAbsoluteFile()",
    "    : new File(providers.exec { workingDir(rootDir); commandLine('node', '--print', \"require.resolve('react-native/package.json')\") }.standardOutput.asText.get().trim()).getParentFile().getAbsoluteFile()",
    "}",
  ].join("\n");
  return `${projectGradleContents.trimEnd()}\n\n${block}\n`;
}

function withGradlePerf(config, options = {}) {
  const {
    withGradleProperties,
    withAppBuildGradle,
    withProjectBuildGradle,
  } = require("expo/config-plugins");
  const gradleOpts = options.gradle || {};
  const jvmArgs = gradleOpts.jvmArgs || DEFAULT_GRADLE_JVM_ARGS;
  const kotlinDaemonJvmArgs = gradleOpts.kotlinDaemonJvmArgs || DEFAULT_KOTLIN_DAEMON_JVM_ARGS;
  const daemonIdleTimeoutMs =
    gradleOpts.daemonIdleTimeoutMs === undefined
      ? DEFAULT_DAEMON_IDLE_TIMEOUT_MS
      : gradleOpts.daemonIdleTimeoutMs;
  const kotlinIdleTimeoutSec =
    gradleOpts.kotlinDaemonIdleTimeoutSec === undefined
      ? DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC
      : gradleOpts.kotlinDaemonIdleTimeoutSec;
  const effectiveJvmArgs = buildEffectiveGradleJvmArgs(jvmArgs, kotlinIdleTimeoutSec);
  const disableUnusedBuildFeatures = gradleOpts.disableUnusedBuildFeatures !== false;
  const configCache = resolveConfigCacheSetting(gradleOpts.enableConfigCache ?? "auto");

  config = withGradleProperties(config, (configWithProps) => {
    const props = configWithProps.modResults;
    for (const oldKey of DEPRECATED_PROPERTIES) {
      removeGradleProperty(props, oldKey);
    }

    const entries = [
      ["org.gradle.jvmargs", effectiveJvmArgs],
      ["kotlin.daemon.jvmargs", kotlinDaemonJvmArgs],
      ["org.gradle.parallel", "true"],
      ["org.gradle.caching", "true"],
      ["kotlin.incremental", "true"],
      ["kotlin.caching.enabled", "true"],
      ["android.nonTransitiveRClass", "true"],
      ["org.gradle.configuration-cache", configCache.enabled ? "true" : "false"],
    ];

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
      removeGradleProperty(props, "org.gradle.configuration-cache.problems");
    }

    for (const [key, value] of entries) {
      setGradleProperty(props, key, value);
    }

    return configWithProps;
  });

  config = withAppBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      configWithGradle.modResults.contents = patchProvidersExec(
        configWithGradle.modResults.contents,
      );
    }
    return configWithGradle;
  });

  config = withProjectBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language === "groovy") {
      configWithGradle.modResults.contents = upsertProjectRnDirExt(
        configWithGradle.modResults.contents,
      );
    }
    return configWithGradle;
  });

  return config;
}

module.exports = {
  DEFAULT_GRADLE_JVM_ARGS,
  DEFAULT_KOTLIN_DAEMON_JVM_ARGS,
  DEFAULT_DAEMON_IDLE_TIMEOUT_MS,
  DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC,
  DEPRECATED_PROPERTIES,
  buildEffectiveGradleJvmArgs,
  withGradlePerf,
  patchProvidersExec,
  upsertProjectRnDirExt,
  resolveConfigCacheSetting,
};
