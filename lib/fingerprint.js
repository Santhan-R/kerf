/**
 * lib/fingerprint.js
 *
 * Flavor-invariant Android @expo/fingerprint computation and prebuild stamp gate.
 * Because Android productFlavors own `.dev`/`.uat`/name/scheme natively,
 * switching dev <-> local <-> uat <-> prod never re-runs `expo prebuild`.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnPackageExec } = require("./pm");

function getStampPath(projectRoot) {
  return path.join(projectRoot, "android", ".expo-native-fingerprint");
}

function hasAndroidProject(projectRoot) {
  const gradlew = process.platform === "win32" ? "gradlew.bat" : "gradlew";
  return fs.existsSync(path.join(projectRoot, "android", gradlew));
}

function readStamp(projectRoot) {
  try {
    return fs.readFileSync(getStampPath(projectRoot), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function writeStamp(projectRoot, value) {
  try {
    const stampPath = getStampPath(projectRoot);
    fs.mkdirSync(path.dirname(stampPath), { recursive: true });
    fs.writeFileSync(stampPath, `${value}\n`, "utf8");
  } catch (error) {
    console.warn(`[Prebuild] Could not write fingerprint stamp: ${error.message}`);
  }
}

function resolveExpoFingerprint(projectRoot) {
  const resolved = require.resolve("@expo/fingerprint", { paths: [projectRoot] });
  return require(resolved);
}

async function computeAndroidFingerprint(projectRoot) {
  const Fingerprint = resolveExpoFingerprint(projectRoot);
  // Normalize APP_ENV on both process.env (in-process app.config.js evaluation)
  // and options.env (child processes) so switching dev/local/uat/prod yields a
  // truly flavor-invariant Android native fingerprint.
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

    const fullHash = result.hash;
    return {
      hash: fullHash,
      shortHash: fullHash.slice(0, 16),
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
  const result = spawnPackageExec(
    projectRoot,
    "expo",
    ["prebuild", "--platform", "android"],
    {
      env: env || process.env,
      stdio: "inherit",
      sync: true,
    },
  );

  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

async function ensureAndroidPrebuilt({ projectRoot, env, force = false } = {}) {
  let fp = null;
  try {
    fp = await computeAndroidFingerprint(projectRoot);
  } catch (error) {
    console.warn(`[Prebuild] Fingerprint computation failed (${error.message}).`);
  }

  const stamp = readStamp(projectRoot);
  if (!force && hasAndroidProject(projectRoot) && fp && stamp === fp.hash) {
    console.log(`[Prebuild] Native fingerprint unchanged (${fp.shortHash}). Skipping expo prebuild.`);
    return { skipped: true, fingerprint: fp.hash, shortFingerprint: fp.shortHash };
  }

  console.log(
    force
      ? `[Prebuild] Forced prebuild requested. Running expo prebuild --platform android...`
      : `[Prebuild] Native fingerprint changed (or android/ missing). Running expo prebuild --platform android...`,
  );

  // Strip APP_ENV-specific overrides while running prebuild so generated android/ stays invariant.
  const prebuildEnv = {
    ...(env || process.env),
    APP_ENV: "dev",
    EXPO_NO_DOTENV: "1",
  };
  runPrebuild(projectRoot, prebuildEnv);

  if (fp) {
    writeStamp(projectRoot, fp.hash);
  }

  return {
    skipped: false,
    fingerprint: fp?.hash || "unknown",
    shortFingerprint: fp?.shortHash || "unknown",
  };
}

module.exports = {
  getStampPath,
  hasAndroidProject,
  readStamp,
  writeStamp,
  computeAndroidFingerprint,
  ensureAndroidPrebuilt,
};
