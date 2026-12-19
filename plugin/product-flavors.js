/**
 * plugin/product-flavors.js
 *
 * Configures Android productFlavors (dev/uat/prod by default) on the `env`
 * dimension so switching environments never invalidates `android/` or re-runs
 * `expo prebuild`:
 * - Adds `debuggableVariants` inside `react { ... }`
 * - Adds configuration-cache-safe `sbkmNativeFingerprint` manifest placeholder
 * - Adds `flavorDimensions` + `productFlavors` with `applicationIdSuffix` and `appScheme`
 * - Optionally configures `buildTypes.release` to sign with `signingConfigs.debug`
 * - Updates `AndroidManifest.xml` to use `${appScheme}` and `${sbkmNativeFingerprint}`
 * - Writes byte-compared per-flavor `res/values/strings.xml` and `google-services.json`
 */

const fs = require("node:fs");
const path = require("node:path");

const FLAVORS_START = "// @expo-android-kit-flavors-start";
const FLAVORS_END = "// @expo-android-kit-flavors-end";
const FINGERPRINT_PLACEHOLDER_START = "// @expo-android-kit-fingerprint-placeholder-start";
const FINGERPRINT_PLACEHOLDER_END = "// @expo-android-kit-fingerprint-placeholder-end";
const LEGACY_FLAVORS_START = "// @sbkm-flavors-start";
const LEGACY_FLAVORS_END = "// @sbkm-flavors-end";
const LEGACY_FP_START = "// @sbkm-fingerprint-placeholder-start";
const LEGACY_FP_END = "// @sbkm-fingerprint-placeholder-end";

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function capitalize(name) {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

function writeFileIfChanged(filePath, content) {
  const nextBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  if (fs.existsSync(filePath)) {
    const existingBuf = fs.readFileSync(filePath);
    if (existingBuf.equals(nextBuf)) {
      return false;
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, nextBuf);
  return true;
}

function copyFileIfChanged(srcPath, dstPath) {
  if (!fs.existsSync(srcPath)) {
    return false;
  }
  return writeFileIfChanged(dstPath, fs.readFileSync(srcPath));
}

function patchReactDebuggableVariants(contents, flavorNames) {
  const variantsLiteral = flavorNames.map((f) => `"${f}Debug"`).join(", ");
  const line = `debuggableVariants = [${variantsLiteral}]`;

  if (/^\s*debuggableVariants\s*=\s*\[[^\]]*\]/m.test(contents)) {
    return contents.replace(/^\s*debuggableVariants\s*=\s*\[[^\]]*\]/m, `    ${line}`);
  }

  if (/^\s*\/\/\s*debuggableVariants\s*=\s*\[[^\]]*\]/m.test(contents)) {
    return contents.replace(/^\s*\/\/\s*debuggableVariants\s*=\s*\[[^\]]*\]/m, `    ${line}`);
  }

  return contents.replace(/(react\s*\{)/, `$1\n    ${line}`);
}

function patchFingerprintPlaceholder(contents) {
  const block = `        ${FINGERPRINT_PLACEHOLDER_START}
        manifestPlaceholders += [
            eakNativeFingerprint: (project.providers.gradleProperty("eakNativeFingerprint")
                .orElse(project.providers.environmentVariable("EAK_NATIVE_FINGERPRINT"))
                .orNull ?: "unknown")
        ]
        ${FINGERPRINT_PLACEHOLDER_END}`;

  const existingRegex = new RegExp(
    `[ \\t]*${escapeRegex(FINGERPRINT_PLACEHOLDER_START)}[\\s\\S]*?${escapeRegex(FINGERPRINT_PLACEHOLDER_END)}`,
  );
  if (existingRegex.test(contents)) {
    return contents.replace(existingRegex, block);
  }

  const legacyRegex = new RegExp(
    `[ \\t]*${escapeRegex(LEGACY_FP_START)}[\\s\\S]*?${escapeRegex(LEGACY_FP_END)}`,
  );
  if (legacyRegex.test(contents)) {
    return contents.replace(legacyRegex, block);
  }

  return contents.replace(
    /(defaultConfig\s*\{[\s\S]*?versionName\s+["'][^"']+["'])/,
    `$1\n\n${block}`,
  );
}

function buildProductFlavorsBlock({ dimension, environments, baseScheme }) {
  const flavorBlocks = Object.entries(environments).map(([name, cfg]) => {
    const lines = [`            dimension "${dimension}"`];
    if (cfg.applicationIdSuffix) {
      lines.push(`            applicationIdSuffix "${cfg.applicationIdSuffix}"`);
    }
    const scheme = `${baseScheme}${cfg.schemeSuffix || ""}`;
    // Mutate map rather than replacing it so `sbkmNativeFingerprint` from defaultConfig is preserved.
    lines.push(`            manifestPlaceholders += [appScheme: "${scheme}"]`);
    return `        ${name} {\n${lines.join("\n")}\n        }`;
  });

  return `    ${FLAVORS_START}
    flavorDimensions += ["${dimension}"]
    productFlavors {
${flavorBlocks.join("\n")}
    }
    ${FLAVORS_END}`;
}

function patchProductFlavors(contents, flavorConfig) {
  const block = buildProductFlavorsBlock(flavorConfig);
  const existingRegex = new RegExp(
    `[ \\t]*${escapeRegex(FLAVORS_START)}[\\s\\S]*?${escapeRegex(FLAVORS_END)}`,
  );
  if (existingRegex.test(contents)) {
    return contents.replace(existingRegex, block);
  }

  const legacyRegex = new RegExp(
    `[ \\t]*${escapeRegex(LEGACY_FLAVORS_START)}[\\s\\S]*?${escapeRegex(LEGACY_FLAVORS_END)}`,
  );
  if (legacyRegex.test(contents)) {
    return contents.replace(legacyRegex, block);
  }

  // Insert right before `signingConfigs {` inside `android { ... }`.
  if (/[ \t]*signingConfigs\s*\{/.test(contents)) {
    return contents.replace(/([ \t]*signingConfigs\s*\{)/, `${block}\n$1`);
  }

  return contents.replace(/(android\s*\{)/, `$1\n${block}`);
}

function patchReleaseSigning(contents) {
  const releaseBlockRegex = /(buildTypes\s*\{[\s\S]*?\brelease\s*\{)([\s\S]*?)(\n\s*\})/;
  if (!releaseBlockRegex.test(contents)) {
    return contents;
  }
  return contents.replace(releaseBlockRegex, (match, open, body, close) => {
    if (/\bsigningConfig\s+signingConfigs\.debug\b/.test(body)) {
      return match;
    }
    return `${open}\n            signingConfig signingConfigs.debug${body}${close}`;
  });
}

function upsertManifestMetaData(mainApplication, name, value) {
  if (!Array.isArray(mainApplication["meta-data"])) {
    mainApplication["meta-data"] = [];
  }
  const existing = mainApplication["meta-data"].find((item) => item.$?.["android:name"] === name);
  if (existing) {
    existing.$["android:value"] = value;
  } else {
    mainApplication["meta-data"].push({
      $: {
        "android:name": name,
        "android:value": value,
      },
    });
  }
}

function replaceSchemePlaceholders(mainActivity, baseScheme, environments) {
  if (!mainActivity || !Array.isArray(mainActivity["intent-filter"])) {
    return;
  }

  const candidateSchemes = new Set([baseScheme]);
  for (const cfg of Object.values(environments)) {
    if (cfg?.schemeSuffix) {
      candidateSchemes.add(`${baseScheme}${cfg.schemeSuffix}`);
    }
  }

  let replaced = false;
  for (const filter of mainActivity["intent-filter"]) {
    if (!Array.isArray(filter.data)) continue;
    for (const data of filter.data) {
      const scheme = data.$?.["android:scheme"];
      if (!scheme) continue;
      if (scheme.startsWith("exp+")) continue;
      if (candidateSchemes.has(scheme) || scheme === "${appScheme}") {
        data.$["android:scheme"] = "${appScheme}";
        replaced = true;
      }
    }
  }

  // Fallback: if Expo config had an extra scheme suffix not listed above, match `${baseScheme}-*`.
  if (!replaced) {
    for (const filter of mainActivity["intent-filter"]) {
      if (!Array.isArray(filter.data)) continue;
      for (const data of filter.data) {
        const scheme = data.$?.["android:scheme"];
        if (scheme && !scheme.startsWith("exp+") && scheme.startsWith(`${baseScheme}-`)) {
          data.$["android:scheme"] = "${appScheme}";
        }
      }
    }
  }
}

function syncFlavorResources(projectRoot, platformProjectRoot, { baseName, environments }) {
  const appDir = path.join(platformProjectRoot, "app");
  if (!fs.existsSync(appDir)) {
    return;
  }

  for (const [flavor, cfg] of Object.entries(environments)) {
    const appName = `${baseName}${cfg.appNameSuffix || ""}`;
    const stringsPath = path.join(appDir, "src", flavor, "res", "values", "strings.xml");
    const stringsXml = `<resources>\n  <string name="app_name">${escapeXml(appName)}</string>\n</resources>\n`;
    writeFileIfChanged(stringsPath, stringsXml);

    const flavorGoogleServices = path.join(projectRoot, `google-services.${flavor}.json`);
    const rootGoogleServices = path.join(projectRoot, "google-services.json");
    const targetGoogleServices = path.join(appDir, "src", flavor, "google-services.json");

    if (fs.existsSync(flavorGoogleServices)) {
      copyFileIfChanged(flavorGoogleServices, targetGoogleServices);
    } else if (fs.existsSync(rootGoogleServices)) {
      copyFileIfChanged(rootGoogleServices, targetGoogleServices);
    }
  }
}

function withProductFlavors(config, options = {}) {
  const { withAppBuildGradle, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
  const flavors = options.flavors;
  const releaseSigningWithDebugKeystore = Boolean(options.releaseSigningWithDebugKeystore);
  const flavorsEnabled = Boolean(flavors?.enabled);

  const baseName = config.name || "App";
  const baseScheme = Array.isArray(config.scheme)
    ? config.scheme[0]
    : config.scheme || config.slug || "app";
  const dimension = flavors?.dimension || "env";
  const environments = flavors?.environments || {};
  const flavorNames = Object.keys(environments);

  config = withAppBuildGradle(config, (configWithGradle) => {
    if (configWithGradle.modResults.language !== "groovy") {
      return configWithGradle;
    }
    let contents = configWithGradle.modResults.contents;
    contents = patchFingerprintPlaceholder(contents);
    if (flavorsEnabled && flavorNames.length > 0) {
      contents = patchReactDebuggableVariants(contents, flavorNames);
      contents = patchProductFlavors(contents, { dimension, environments, baseScheme });
    }
    if (releaseSigningWithDebugKeystore) {
      contents = patchReleaseSigning(contents);
    }
    configWithGradle.modResults.contents = contents;
    return configWithGradle;
  });

  config = withAndroidManifest(config, (configWithManifest) => {
    const manifest = configWithManifest.modResults.manifest;
    const app = manifest?.application?.[0];
    if (!app) {
      return configWithManifest;
    }

    if (flavorsEnabled && flavorNames.length > 0) {
      const activities = Array.isArray(app.activity) ? app.activity : [];
      const mainActivity =
        activities.find((a) => a.$?.["android:name"] === ".MainActivity") || activities[0];
      replaceSchemePlaceholders(mainActivity, baseScheme, environments);
    }

    if (Array.isArray(app["meta-data"])) {
      app["meta-data"] = app["meta-data"].filter(
        (item) => item.$?.["android:name"] !== "sbkm.native_fingerprint",
      );
    }
    upsertManifestMetaData(app, "expo_android_kit.native_fingerprint", "${eakNativeFingerprint}");
    return configWithManifest;
  });

  if (flavorsEnabled && flavorNames.length > 0) {
    config = withDangerousMod(config, [
      "android",
      async (configWithMod) => {
        syncFlavorResources(
          configWithMod.modRequest.projectRoot,
          configWithMod.modRequest.platformProjectRoot,
          {
            baseName,
            environments,
          },
        );
        return configWithMod;
      },
    ]);
  }

  return config;
}

module.exports = {
  withProductFlavors,
  syncFlavorResources,
  copyFileIfChanged,
  writeFileIfChanged,
  capitalize,
};
