/**
 * lib/fingerprint.cjs
 *
 * Conservative, flavor-invariant Android fingerprint computation combining
 * @expo/fingerprint with native Reanimated/Worklets staticFeatureFlags,
 * local Kerf build plugins/adapters, patches, and safe harmless-script
 * normalization (never masking native-affecting scripts). Stores sanitized
 * source digests outside fingerprinted directories for diff reporting.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnPackageExec } = require("./pm.cjs");
const { getToolsCacheRoot } = require("./tools.cjs");

const HARMLESS_SCRIPT_NAMES = new Set([
  "lint",
  "lint:fix",
  "lint:check",
  "format",
  "format:check",
  "fmt",
  "fmt:check",
  "prettier",
  "eslint",
  "biome",
  "oxlint",
  "typecheck",
  "type-check",
  "types",
  "tsc",
  "test",
  "test:unit",
  "test:watch",
  "test:coverage",
  "docs",
  "docs:dev",
  "docs:build",
  "storybook",
]);

const NATIVE_SCRIPT_CONTENT_PATTERN =
  /\b(expo|prebuild|gradle|gradlew|cmake|ninja|ndk|ccache|sccache|android|ios|pod|pods|cocoapods|xcode|xcodebuild|fastlane|eas|patch-package|patch|codegen|autolink|reanimated|worklets|hermes|jni|proguard|r8|keystore|keytool|adb|kerf|eak|app\.plugin|plugin|install|postinstall|preinstall|prepare|build:apk|build:aab|dev-apk)\b/i;

const UNSAFE_HARMLESS_PATTERN = /[>|`]|;\s*node\b|\beval\b|\bcurl\b|\bwget\b|\brm\s+-rf\b/i;

const NATIVE_PACKAGE_JSON_KEYS = [
  "reanimated",
  "worklets",
  "react-native-reanimated",
  "react-native-worklets",
  "codegenConfig",
  "react-native",
  "patches",
  "patchedDependencies",
  "overrides",
  "resolutions",
];

function isKnownFingerprint(fingerprint) {
  if (typeof fingerprint !== "string") return false;
  const trimmed = fingerprint.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "unknown") return false;
  return true;
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value).replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

function hashFileNormalized(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const buf = fs.readFileSync(filePath);
    // Normalize CRLF -> LF for UTF-8 text configs so Windows line endings don't force rebuilds.
    if (buf.includes(0)) {
      return crypto.createHash("sha256").update(buf).digest("hex");
    }
    return sha256Text(buf.toString("utf8"));
  } catch {
    return null;
  }
}

function sanitizeSourceId(raw) {
  const normalized = String(raw || "")
    .replace(/\\/g, "/")
    .replace(/^[A-Za-z]:\//, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/")
    .replace(/[^a-zA-Z0-9._:/-]/g, "_")
    .replace(/^[^a-zA-Z0-9]+/, "")
    .trim();
  if (!normalized) return "unnamed";
  return normalized.length > 80 ? normalized.slice(0, 67) + "-" + sha256Text(raw).slice(0, 12) : normalized;
}

function isHarmlessScript(name, command) {
  if (!name || typeof command !== "string") return false;
  const lowerName = name.toLowerCase();
  if (lowerName.startsWith("pre") || lowerName.startsWith("post")) {
    return false;
  }
  if (/^echo [a-zA-Z0-9 ._-]+$/.test(command)) return true;
  if (!HARMLESS_SCRIPT_NAMES.has(lowerName)) {
    return false;
  }
  if (NATIVE_SCRIPT_CONTENT_PATTERN.test(command) || UNSAFE_HARMLESS_PATTERN.test(command)) {
    return false;
  }
  return /^(?:eslint|oxlint|oxfmt|prettier|biome|tsc|tsgo|vitest|jest)(?: [\w./=*-]+)*$/.test(command);
}

function filterNativeRelevantScripts(scripts) {
  const nativeScripts = {};
  const ignoredScriptNames = [];
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return { nativeScripts, ignoredScriptNames };
  }
  for (const key of Object.keys(scripts).sort()) {
    const val = scripts[key];
    if (isHarmlessScript(key, val)) {
      ignoredScriptNames.push(key);
      continue;
    }
    nativeScripts[key] = val;
  }
  return { nativeScripts, ignoredScriptNames };
}

function readPackageJsonSafe(projectRoot) {
  try {
    const pkgPath = path.join(projectRoot, "package.json");
    if (!fs.existsSync(pkgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalizeValue(value[key]);
    }
    return out;
  }
  return value;
}

function hashDirectoryFiles(dirPath, prefix, outMap, { extensions = null } = {}) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  let stat;
  try {
    stat = fs.statSync(dirPath);
  } catch {
    return;
  }
  if (!stat.isDirectory()) return;

  function walk(current, relPrefix) {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, rel);
      } else if (entry.isFile()) {
        if (extensions && !extensions.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
          continue;
        }
        const digest = hashFileNormalized(fullPath);
        if (digest) {
          outMap[`${prefix}:${sanitizeSourceId(rel)}`] = digest;
        }
      }
    }
  }

  walk(dirPath, "");
}

function isInsideDir(parentDir, targetPath) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function resolveCandidateKitDirs(projectRoot, explicitKitDir = null) {
  const dirs = [];
  const seen = new Set();
  function add(candidate) {
    if (!candidate) return;
    const resolved = path.resolve(candidate);
    if (seen.has(resolved) || !fs.existsSync(resolved)) return;
    seen.add(resolved);
    dirs.push(resolved);
  }

  if (explicitKitDir) {
    add(explicitKitDir);
  }
  const ownKitDir = path.resolve(__dirname, "..");
  if (isInsideDir(projectRoot, ownKitDir)) {
    add(ownKitDir);
  }
  add(path.join(projectRoot, "tools", "kerf"));
  add(path.join(projectRoot, "tools", "android-kit"));
  return dirs;
}

function collectLocalNativeSources(projectRoot, { kitDir = null } = {}) {
  const sources = {};

  // 1. package.json native fields & native-relevant scripts (harmless scripts safely normalized)
  const pkg = readPackageJsonSafe(projectRoot);
  if (pkg) {
    const nativeFields = {};
    for (const key of NATIVE_PACKAGE_JSON_KEYS) {
      if (Object.prototype.hasOwnProperty.call(pkg, key)) {
        nativeFields[key] = pkg[key];
      }
    }
    if (pkg.pnpm && typeof pkg.pnpm === "object") {
      const pnpmNative = {};
      if (pkg.pnpm.patchedDependencies) pnpmNative.patchedDependencies = pkg.pnpm.patchedDependencies;
      if (pkg.pnpm.overrides) pnpmNative.overrides = pkg.pnpm.overrides;
      if (pkg.pnpm.onlyBuiltDependencies) pnpmNative.onlyBuiltDependencies = pkg.pnpm.onlyBuiltDependencies;
      if (Object.keys(pnpmNative).length > 0) nativeFields.pnpm = pnpmNative;
    }
    if (pkg.expo && typeof pkg.expo === "object") {
      const expoNative = {};
      for (const k of ["autolinking", "doctor", "install"]) {
        if (pkg.expo[k] !== undefined) expoNative[k] = pkg.expo[k];
      }
      if (Object.keys(expoNative).length > 0) nativeFields.expo = expoNative;
    }
    if (Object.keys(nativeFields).length > 0) {
      sources["root:package.json:nativeFlags"] = sha256Text(JSON.stringify(canonicalizeValue(nativeFields)));
    }

    const { nativeScripts } = filterNativeRelevantScripts(pkg.scripts);
    sources["root:package.json:scripts"] = sha256Text(JSON.stringify(canonicalizeValue(nativeScripts)));
  }

  // 2. Native Reanimated / Worklets staticFeatureFlags & build files
  const featureFlagCandidates = [
    ["root:staticFeatureFlags.json", "staticFeatureFlags.json"],
    ["android:staticFeatureFlags.json", path.join("android", "app", "src", "main", "assets", "staticFeatureFlags.json")],
    ["root:reanimated.config.js", "reanimated.config.js"],
    ["root:reanimated.config.cjs", "reanimated.config.cjs"],
    ["root:reanimated.config.json", "reanimated.config.json"],
    ["root:worklets.config.js", "worklets.config.js"],
    ["root:worklets.config.cjs", "worklets.config.cjs"],
    ["root:worklets.config.json", "worklets.config.json"],
    ["reanimated:staticFlags", path.join("node_modules", "react-native-reanimated", "src", "featureFlags", "staticFlags.json")],
    ["reanimated:staticFeatureFlags", path.join("node_modules", "react-native-reanimated", "staticFeatureFlags.json")],
    ["reanimated:FeatureFlags.h", path.join("node_modules", "react-native-reanimated", "Common", "cpp", "reanimated", "Fabric", "FeatureFlags.h")],
    ["reanimated:android/build.gradle", path.join("node_modules", "react-native-reanimated", "android", "build.gradle")],
    ["worklets:staticFlags", path.join("node_modules", "react-native-worklets", "src", "featureFlags", "staticFlags.json")],
    ["worklets:staticFeatureFlags", path.join("node_modules", "react-native-worklets", "staticFeatureFlags.json")],
    ["worklets:FeatureFlags.h", path.join("node_modules", "react-native-worklets", "Common", "cpp", "worklets", "FeatureFlags.h")],
    ["worklets:android/build.gradle", path.join("node_modules", "react-native-worklets", "android", "build.gradle")],
  ];
  for (const name of ["reanimated", "worklets"]) {
    featureFlagCandidates.push([
      name + ":android/build.gradle.kts",
      path.join("node_modules", "react-native-" + name, "android", "build.gradle.kts"),
    ]);
  }
  for (const [id, relPath] of featureFlagCandidates) {
    const digest = hashFileNormalized(path.join(projectRoot, relPath));
    if (digest) {
      sources[id] = digest;
    }
  }

  // 3. Local Kerf build plugins & adapters (only native-affecting files)
  for (const dir of resolveCandidateKitDirs(projectRoot, kitDir)) {
    const labelPrefix = "kerf";
    const singleFiles = ["app.plugin.cjs", path.join("lib", "config.cjs")];
    for (const rel of singleFiles) {
      const digest = hashFileNormalized(path.join(dir, rel));
      if (digest) {
        sources[`${labelPrefix}:${sanitizeSourceId(rel)}`] = digest;
      }
    }
    hashDirectoryFiles(path.join(dir, "plugin"), `${labelPrefix}:plugin`, sources, {
      extensions: [".cjs", ".js"],
    });
    hashDirectoryFiles(path.join(dir, "adapter"), `${labelPrefix}:adapter`, sources, {
      extensions: [".cjs", ".js"],
    });
  }

  // 4. Local patches (patch-package, pnpm patch, yarn patch)
  hashDirectoryFiles(path.join(projectRoot, "patches"), "patch", sources);
  hashDirectoryFiles(path.join(projectRoot, ".yarn", "patches"), "yarn-patch", sources);

  // 5. Key Android build configuration files (excludes build outputs, .cxx, stamp, keystore)
  const androidBuildFiles = [
    "gradle.properties",
    "settings.gradle",
    "settings.gradle.kts",
    "build.gradle",
    "build.gradle.kts",
    path.join("app", "build.gradle"),
    path.join("app", "build.gradle.kts"),
    path.join("app", "proguard-rules.pro"),
    path.join("gradle", "wrapper", "gradle-wrapper.properties"),
    path.join("app", "src", "main", "jni", "CMakeLists.txt"),
  ];
  for (const rel of androidBuildFiles) {
    const digest = hashFileNormalized(path.join(projectRoot, "android", rel));
    if (digest) {
      sources[`android:${sanitizeSourceId(rel)}`] = digest;
    }
  }

  return sources;
}

function getStampPath(projectRoot) {
  return path.join(projectRoot, "android", ".expo-native-fingerprint");
}

function getDigestPath(projectRoot) {
  const resolved = path.resolve(projectRoot);
  const slug = path
    .basename(resolved)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "app";
  const pathHash = sha256Text(resolved).slice(0, 12);
  return path.join(getToolsCacheRoot(), "fingerprints", `${slug}-${pathHash}.json`);
}

function readSourceDigest(projectRoot) {
  try {
    const digestPath = getDigestPath(projectRoot);
    if (!fs.existsSync(digestPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(digestPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || !parsed.sources || typeof parsed.sources !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSourceDigest(projectRoot, fingerprint, sources) {
  if (!isKnownFingerprint(fingerprint) || !sources || typeof sources !== "object") {
    return null;
  }
  const sanitized = {};
  for (const key of Object.keys(sources).sort()) {
    if (typeof sources[key] === "string" && sources[key]) {
      sanitized[sanitizeSourceId(key)] = sources[key];
    }
  }
  try {
    const digestPath = getDigestPath(projectRoot);
    fs.mkdirSync(path.dirname(digestPath), { recursive: true });
    fs.writeFileSync(
      digestPath,
      JSON.stringify(
        {
          version: 1,
          fingerprint: fingerprint.trim(),
          updatedAt: new Date().toISOString(),
          sources: sanitized,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    return digestPath;
  } catch (error) {
    console.warn(`[Prebuild] Could not write fingerprint source digest: ${error.message}`);
    return null;
  }
}

function diffSourceDigests(prevSources, nextSources, { limit = 50 } = {}) {
  const prev = prevSources && typeof prevSources === "object" ? prevSources : {};
  const next = nextSources && typeof nextSources === "object" ? nextSources : {};
  const keys = [...new Set([...Object.keys(prev), ...Object.keys(next)])].sort();
  const changed = [];
  for (const key of keys) {
    if (prev[key] !== next[key]) {
      changed.push(sanitizeSourceId(key));
      if (changed.length >= limit) break;
    }
  }
  return changed;
}

function hasAndroidProject(projectRoot) {
  const gradlew = process.platform === "win32" ? "gradlew.bat" : "gradlew";
  return fs.existsSync(path.join(projectRoot, "android", gradlew));
}

function readStamp(projectRoot) {
  try {
    const val = fs.readFileSync(getStampPath(projectRoot), "utf8").trim();
    return isKnownFingerprint(val) ? val : null;
  } catch {
    return null;
  }
}

function writeStamp(projectRoot, value) {
  if (!isKnownFingerprint(value)) return;
  try {
    const stampPath = getStampPath(projectRoot);
    fs.mkdirSync(path.dirname(stampPath), { recursive: true });
    fs.writeFileSync(stampPath, `${value.trim()}\n`, "utf8");
  } catch (error) {
    console.warn(`[Prebuild] Could not write fingerprint stamp: ${error.message}`);
  }
}

function resolveExpoFingerprint(projectRoot) {
  const resolved = require.resolve("@expo/fingerprint", { paths: [projectRoot] });
  return require(resolved);
}

function normalizeExpoSources(expoResult, projectRoot) {
  const out = {};
  const rawSources = Array.isArray(expoResult?.sources) ? expoResult.sources : [];
  if (rawSources.length === 0) {
    if (expoResult?.hash) {
      out["expo:base"] = String(expoResult.hash);
    }
    return out;
  }

  const pkg = readPackageJsonSafe(projectRoot);
  for (const src of rawSources) {
    if (!src || typeof src !== "object") return { "expo:base": expoResult.hash };
    const rawId = src.id || src.filePath || "unknown";
    const normalized = String(rawId).replace(/\\/g, "/");
    const external = path.isAbsolute(rawId) || normalized.split("/").includes("..");
    const dependency = normalized.split("/node_modules/").at(-1);
    const sourceId = external
      ? (dependency !== normalized && !dependency.includes("..")
          ? "node_modules/" + dependency
          : "external-" + sha256Text(rawId).slice(0, 16))
      : normalized;
    const key = sanitizeSourceId(`expo:${src.type || "source"}:${sourceId}`);
    // Do not collapse distinct inputs whose sanitized names coincide.
    if (Object.hasOwn(out, key)) return { "expo:base": expoResult.hash };

    if (
      src.type === "contents" &&
      src.id === "packageJson:scripts" &&
      pkg &&
      pkg.scripts &&
      typeof pkg.scripts === "object"
    ) {
      const { nativeScripts } = filterNativeRelevantScripts(pkg.scripts);
      out[key] = sha256Text(JSON.stringify(canonicalizeValue(nativeScripts)));
      continue;
    }

    if (typeof src.hash === "string" && src.hash) {
      out[key] = src.hash;
    } else if (src.contents !== undefined) {
      out[key] = sha256Text(String(src.contents));
    } else {
      return { "expo:base": expoResult.hash };
    }
  }
  return out;
}

function computeCompositeHash(sources) {
  const hash = crypto.createHash("sha256");
  hash.update("kerf-android-fp-v1\n");
  for (const key of Object.keys(sources).sort()) {
    hash.update(`${key}=${sources[key]}\n`);
  }
  return hash.digest("hex");
}

async function computeAndroidFingerprint(projectRoot, { kitDir = null } = {}) {
  const Fingerprint = resolveExpoFingerprint(projectRoot);
  const prevAppEnv = process.env.APP_ENV;
  const prevApiOrigin = process.env.EXPO_PUBLIC_API_ORIGIN;
  const prevApiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

  const invariantEnv = { ...process.env, APP_ENV: "dev" };
  delete invariantEnv.EXPO_PUBLIC_API_ORIGIN;
  delete invariantEnv.EXPO_PUBLIC_API_BASE_URL;

  try {
    process.env.APP_ENV = "dev";
    delete process.env.EXPO_PUBLIC_API_ORIGIN;
    delete process.env.EXPO_PUBLIC_API_BASE_URL;

    const result = await Fingerprint.createFingerprintAsync(projectRoot, {
      platforms: ["android"],
      env: invariantEnv,
    });

    if (!isKnownFingerprint(result?.hash)) throw new Error("Expo returned no native fingerprint");
    const expoSources = normalizeExpoSources(result, projectRoot);
    const localSources = collectLocalNativeSources(projectRoot, { kitDir });
    const sources = { ...expoSources, ...localSources };
    const fullHash = computeCompositeHash(sources);

    const prevDigest = readSourceDigest(projectRoot);
    const changed = prevDigest ? diffSourceDigests(prevDigest.sources, sources) : [];

    return {
      hash: fullHash,
      shortHash: fullHash.slice(0, 16),
      expoHash: result?.hash || null,
      sources,
      changed,
      hasPreviousDigest: Boolean(prevDigest),
    };
  } finally {
    if (prevAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = prevAppEnv;
    if (prevApiOrigin === undefined) delete process.env.EXPO_PUBLIC_API_ORIGIN;
    else process.env.EXPO_PUBLIC_API_ORIGIN = prevApiOrigin;
    if (prevApiBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = prevApiBaseUrl;
  }
}

function runPrebuild(projectRoot, env) {
  const result = spawnPackageExec(projectRoot, "expo", ["prebuild", "--platform", "android"], {
    env: env || process.env,
    stdio: "inherit",
    sync: true,
  });

  if (result.status !== 0) {
    const err = new Error(`expo prebuild failed with exit code ${result.status || 1}`);
    err.exitCode = result.status || 1;
    throw err;
  }
}

async function ensureAndroidPrebuilt({ projectRoot, env, force = false, kitDir = null, initialFingerprint } = {}) {
  let fp = null;
  try {
    fp = initialFingerprint === undefined
      ? await computeAndroidFingerprint(projectRoot, { kitDir })
      : initialFingerprint;
  } catch (error) {
    console.warn(`[Prebuild] Fingerprint computation failed (${error.message}).`);
  }

  const stamp = readStamp(projectRoot);
  if (!force && hasAndroidProject(projectRoot) && fp && isKnownFingerprint(fp.hash) && stamp === fp.hash) {
    console.log(`[Prebuild] Native fingerprint unchanged (${fp.shortHash}). Skipping expo prebuild.`);
    if (!fp.hasPreviousDigest) {
      writeSourceDigest(projectRoot, fp.hash, fp.sources);
    }
    return {
      skipped: true,
      fingerprint: fp.hash,
      shortFingerprint: fp.shortHash,
      changed: fp.changed || [],
      recomputed: false,
    };
  }

  console.log(
    force
      ? "[Prebuild] Forced prebuild requested. Running expo prebuild --platform android..."
      : "[Prebuild] Native fingerprint changed (or android/ missing). Running expo prebuild --platform android...",
  );

  const prebuildEnv = {
    ...(env || process.env),
    APP_ENV: "dev",
    EXPO_NO_DOTENV: "1",
  };
  runPrebuild(projectRoot, prebuildEnv);

  // Recompute after prebuild so generated android/ files and plugin outputs are captured.
  let postFp = null;
  try {
    postFp = await computeAndroidFingerprint(projectRoot, { kitDir });
  } catch (error) {
    console.warn(`[Prebuild] Post-prebuild fingerprint recomputation failed (${error.message}).`);
  }

  // Prebuild may have changed native inputs. A stale pre-build hash is unsafe.
  const finalFp = postFp;
  const recomputed = Boolean(postFp && (!fp || postFp.hash !== fp.hash));
  if (finalFp && isKnownFingerprint(finalFp.hash)) {
    writeStamp(projectRoot, finalFp.hash);
    writeSourceDigest(projectRoot, finalFp.hash, finalFp.sources);
  }

  return {
    skipped: false,
    fingerprint: finalFp?.hash || "unknown",
    shortFingerprint: finalFp?.shortHash || "unknown",
    changed: fp?.changed || [],
    recomputed,
    preFingerprint: fp?.hash || "unknown",
  };
}

module.exports = {
  isKnownFingerprint,
  sanitizeSourceId,
  isHarmlessScript,
  filterNativeRelevantScripts,
  collectLocalNativeSources,
  getDigestPath,
  readSourceDigest,
  writeSourceDigest,
  diffSourceDigests,
  getStampPath,
  hasAndroidProject,
  readStamp,
  writeStamp,
  computeAndroidFingerprint,
  ensureAndroidPrebuilt,
};
