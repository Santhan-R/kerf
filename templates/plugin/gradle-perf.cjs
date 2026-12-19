/**
 * plugin/gradle-perf.cjs
 *
 * Tunes android/gradle.properties for Gradle 9.x (JVM/Kotlin daemon heap,
 * build cache, VFS watch, non-transitive R classes, Kotlin incremental/cache,
 * unused AGP buildFeatures trimming) and patches React Native's legacy
 * `["node", ...].execute(null, rootDir).text.trim()` calls to `providers.exec`.
 */

const DEPRECATED_PROPERTIES = ["org.gradle.configuration-cache.warn-on-ignored-problems"];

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

function withGradlePerf(config, options = {}) {
  const { withGradleProperties, withAppBuildGradle } = require("expo/config-plugins");
  const gradleOpts = options.gradle || {};
  const jvmArgs = gradleOpts.jvmArgs || "-Xmx4g -XX:MaxMetaspaceSize=1g -XX:+UseParallelGC";
  const kotlinDaemonJvmArgs = gradleOpts.kotlinDaemonJvmArgs || "-Xmx2g";
  const disableUnusedBuildFeatures = gradleOpts.disableUnusedBuildFeatures !== false;
  const configCache = resolveConfigCacheSetting(gradleOpts.enableConfigCache ?? "auto");

  config = withGradleProperties(config, (configWithProps) => {
    const props = configWithProps.modResults;
    for (const oldKey of DEPRECATED_PROPERTIES) {
      removeGradleProperty(props, oldKey);
    }

    const entries = [
      ["org.gradle.jvmargs", jvmArgs],
      ["kotlin.daemon.jvm.options", kotlinDaemonJvmArgs],
      ["org.gradle.parallel", "true"],
      ["org.gradle.caching", "true"],
      ["org.gradle.vfs.watch", "true"],
      ["kotlin.incremental", "true"],
      ["kotlin.caching.enabled", "true"],
      ["android.nonTransitiveRClass", "true"],
      ["org.gradle.configuration-cache", configCache.enabled ? "true" : "false"],
    ];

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

  return config;
}

module.exports = {
  withGradlePerf,
  patchProvidersExec,
  resolveConfigCacheSetting,
};
