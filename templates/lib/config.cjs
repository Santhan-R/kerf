/**
 * lib/config.cjs
 *
 * Reads app.json plugin options and resolves Android flavor, applicationId,
 * URL scheme, namespace, and build variant for a given APP_ENV.
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_FLAVORS = {
  dev: {
    applicationIdSuffix: ".dev",
    appNameSuffix: " (DEV)",
    schemeSuffix: "-dev",
  },
  uat: {
    applicationIdSuffix: ".uat",
    appNameSuffix: " (UAT)",
    schemeSuffix: "-uat",
  },
  prod: {
    applicationIdSuffix: "",
    appNameSuffix: "",
    schemeSuffix: "",
  },
};

const DEFAULT_OPTIONS = {
  gradle: {
    jvmArgs: "-Xmx3g -XX:MaxMetaspaceSize=768m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent",
    kotlinDaemonJvmArgs: "-Xmx1536m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent",
    daemonIdleTimeoutMs: 600000,
    kotlinDaemonIdleTimeoutSec: 600,
    enableConfigCache: "auto",
    disableUnusedBuildFeatures: true,
  },
  cmake: {
    objectPathMax: 1024,
  },
  flavors: {
    enabled: false,
    dimension: "env",
    environments: DEFAULT_FLAVORS,
  },
  sharedDebugKeystore: null,
  releaseSigningWithDebugKeystore: false,
  sizeOptimization: {
    enabled: true,
    disableFrescoGif: true,
    disableFrescoWebp: true,
    shrinkResources: true,
    stripReleaseLogs: true,
    optimizeDrawables: true,
    enableBundleCompression: null,
    locales: ["en"],
    packagingExcludes: null,
  },
};

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}

function resolvePluginOptions(raw = {}) {
  const input = raw && typeof raw === "object" ? raw : {};
  const gradle = {
    ...DEFAULT_OPTIONS.gradle,
    ...(input.gradle || {}),
  };
  const cmake = {
    ...DEFAULT_OPTIONS.cmake,
    ...(input.cmake || {}),
  };
  const inputFlavors = input.flavors || {};
  const environments = inputFlavors.environments
    ? Object.fromEntries(
        Object.entries(inputFlavors.environments).map(([name, cfg]) => [
          name,
          {
            applicationIdSuffix: cfg?.applicationIdSuffix ?? "",
            appNameSuffix: cfg?.appNameSuffix ?? "",
            schemeSuffix: cfg?.schemeSuffix ?? "",
          },
        ]),
      )
    : DEFAULT_FLAVORS;

  const flavors = {
    enabled: inputFlavors.enabled ?? DEFAULT_OPTIONS.flavors.enabled,
    dimension: inputFlavors.dimension || DEFAULT_OPTIONS.flavors.dimension,
    environments,
  };

  const sizeOptimization = {
    ...DEFAULT_OPTIONS.sizeOptimization,
    ...(input.sizeOptimization || {}),
  };

  return {
    gradle,
    cmake,
    flavors,
    sharedDebugKeystore:
      input.sharedDebugKeystore !== undefined
        ? input.sharedDebugKeystore
        : DEFAULT_OPTIONS.sharedDebugKeystore,
    releaseSigningWithDebugKeystore:
      input.releaseSigningWithDebugKeystore ?? DEFAULT_OPTIONS.releaseSigningWithDebugKeystore,
    sizeOptimization,
  };
}

function readAppJson(projectRoot) {
  const appJsonPath = path.join(projectRoot, "app.json");
  if (!fs.existsSync(appJsonPath)) {
    throw new Error(`Missing app.json in ${projectRoot}`);
  }
  const parsed = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
  return parsed.expo || parsed;
}

function isKitPluginName(name) {
  if (typeof name !== "string") return false;
  const normalized = name.replace(/\\/g, "/");
  return (
    normalized === "kerf" ||
    normalized.endsWith("/kerf") ||
    normalized === "expo-android-kit" ||
    normalized.endsWith("/expo-android-kit") ||
    normalized.endsWith("/app.plugin.cjs") ||
    normalized.endsWith("/app.plugin.js")
  );
}

function extractPluginOptions(expoConfig) {
  const plugins = Array.isArray(expoConfig?.plugins) ? expoConfig.plugins : [];
  for (const entry of plugins) {
    if (Array.isArray(entry) && isKitPluginName(entry[0])) {
      return resolvePluginOptions(entry[1] || {});
    }
    if (isKitPluginName(entry)) {
      return resolvePluginOptions({});
    }
  }
  return resolvePluginOptions({});
}

function mapAppEnvToFlavor(appEnv, options) {
  const normalized = (appEnv || "dev").trim().toLowerCase() || "dev";
  const envs = options.flavors?.environments || DEFAULT_FLAVORS;
  if (Object.prototype.hasOwnProperty.call(envs, normalized)) {
    return normalized;
  }
  if (normalized === "local" && Object.prototype.hasOwnProperty.call(envs, "dev")) {
    return "dev";
  }
  if (normalized === "production" && Object.prototype.hasOwnProperty.call(envs, "prod")) {
    return "prod";
  }
  if (normalized === "staging" && Object.prototype.hasOwnProperty.call(envs, "uat")) {
    return "uat";
  }
  return Object.keys(envs)[0] || "dev";
}

function resolveProjectConfig(projectRoot = process.cwd(), appEnv = process.env.APP_ENV || "dev") {
  const expoConfig = readAppJson(projectRoot);
  const options = extractPluginOptions(expoConfig);
  const normalizedEnv = (appEnv || "dev").trim().toLowerCase() || "dev";

  const appName = expoConfig.name || "App";
  const slug = expoConfig.slug || appName.toLowerCase().replace(/\s+/g, "-");
  const version = expoConfig.version || "1.0.0";
  const namespace = expoConfig.android?.package || "com.example.app";
  const baseScheme = Array.isArray(expoConfig.scheme)
    ? expoConfig.scheme[0]
    : expoConfig.scheme || slug;

  const flavorsEnabled = Boolean(options.flavors?.enabled);
  const flavor = flavorsEnabled ? mapAppEnvToFlavor(normalizedEnv, options) : "";
  const capFlavor = capitalize(flavor);
  const flavorCfg = flavorsEnabled ? options.flavors.environments[flavor] || {} : {};
  const appId = `${namespace}${flavorCfg.applicationIdSuffix || ""}`;
  const scheme = `${baseScheme}${flavorCfg.schemeSuffix || ""}`;
  const displayName = `${appName}${flavorCfg.appNameSuffix || ""}`;

  return {
    projectRoot,
    appEnv: normalizedEnv,
    appName,
    displayName,
    slug,
    version,
    namespace,
    baseScheme,
    scheme,
    options,
    flavorsEnabled,
    flavor,
    capFlavor,
    appId,
    debugVariant: flavorsEnabled ? `${flavor}Debug` : "debug",
    releaseVariant: flavorsEnabled ? `${flavor}Release` : "release",
    sharedDebugKeystore: options.sharedDebugKeystore,
    releaseSigningWithDebugKeystore: options.releaseSigningWithDebugKeystore,
  };
}

function readKitManifest(kitDir = path.resolve(__dirname, "..")) {
  for (const filename of ["kerf.json", "kit.json"]) {
    const manifestPath = path.join(kitDir, filename);
    if (!fs.existsSync(manifestPath)) continue;
    try {
      return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch {
      return null;
    }
  }
  return null;
}

module.exports = {
  DEFAULT_FLAVORS,
  DEFAULT_OPTIONS,
  capitalize,
  isKitPluginName,
  resolvePluginOptions,
  readAppJson,
  readKitManifest,
  extractPluginOptions,
  mapAppEnvToFlavor,
  resolveProjectConfig,
};
