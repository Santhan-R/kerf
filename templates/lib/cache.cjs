/**
 * lib/cache.cjs
 *
 * Local disk APK cache keyed by `<slug>-<flavor>-<buildType>-<abi>-<fingerprint>.apk`
 * with sidecar metadata verification, safe unknown-fingerprint rejection,
 * read-only inspection, and automatic LRU pruning (max per key + max total MB).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { getToolsCacheRoot } = require("./tools.cjs");

const DEFAULT_MAX_PER_BUCKET = 2;
const DEFAULT_MAX_TOTAL_MB = 2048;

function getApkCacheDir() {
  return path.join(getToolsCacheRoot(), "apk-cache");
}

function getCacheLimits() {
  const maxTotalMb = Number.parseInt(process.env.EAK_APK_CACHE_MAX_MB || "", 10);
  const maxPerBucket = Number.parseInt(process.env.EAK_APK_CACHE_MAX_PER_KEY || "", 10);
  return {
    maxTotalBytes:
      (Number.isFinite(maxTotalMb) && maxTotalMb > 0 ? maxTotalMb : DEFAULT_MAX_TOTAL_MB) *
      1024 *
      1024,
    maxPerBucket:
      Number.isFinite(maxPerBucket) && maxPerBucket > 0 ? maxPerBucket : DEFAULT_MAX_PER_BUCKET,
  };
}

function isKnownFingerprint(fingerprint) {
  if (typeof fingerprint !== "string") return false;
  const trimmed = fingerprint.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "unknown") return false;
  return true;
}

function hashFileSha256(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const hash = crypto.createHash("sha256");
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex");
  } catch {
    return null;
  }
}

function getSigningIdentity(keystorePath) {
  const digest = hashFileSha256(keystorePath);
  return digest ? `sha256:${digest}` : null;
}

function getBucketPrefix({ slug, flavor, buildType = "debug", abi = "arm64-v8a" }) {
  const safeFlavor = flavor || "default";
  return `${slug}-${safeFlavor}-${buildType}-${abi}-`;
}

function getCachedApkPath(meta) {
  const safeFp = (meta.fingerprint || "unknown").slice(0, 16);
  const fileName = `${getBucketPrefix(meta)}${safeFp}.apk`;
  return path.join(getApkCacheDir(), fileName);
}

function getCachedApkMetaPath(apkPath) {
  return `${apkPath}.meta.json`;
}

function readCachedApkMeta(apkPath) {
  const metaPath = getCachedApkMetaPath(apkPath);
  if (!fs.existsSync(metaPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedApkMeta(apkPath, meta) {
  const metaPath = getCachedApkMetaPath(apkPath);
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  return metaPath;
}

function fingerprintsMatch(expectedFp, actualFp) {
  if (!isKnownFingerprint(expectedFp) || !isKnownFingerprint(actualFp)) {
    return false;
  }
  const exp = expectedFp.trim();
  const act = actualFp.trim();
  if (exp === act) return true;
  if (exp.length >= 16 && act.length >= 16 && exp.slice(0, 16) === act.slice(0, 16)) {
    // Require exact match only when both sides carry full (>16) hashes.
    return !(exp.length > 16 && act.length > 16);
  }
  return false;
}

function validateCachedApk(apkPath, expectedMeta, { verifyHash = true } = {}) {
  if (!isKnownFingerprint(expectedMeta?.fingerprint)) {
    return { valid: false, reason: "unknown-fingerprint", meta: null, size: 0 };
  }
  if (!apkPath || !fs.existsSync(apkPath)) {
    return { valid: false, reason: "cache-miss", meta: null, size: 0 };
  }

  let stat;
  try {
    stat = fs.statSync(apkPath);
  } catch {
    return { valid: false, reason: "cache-miss", meta: null, size: 0 };
  }
  if (!stat.isFile() || stat.size <= 0) {
    return { valid: false, reason: "empty-apk", meta: null, size: stat.size || 0 };
  }

  const meta = readCachedApkMeta(apkPath);
  if (!meta) {
    if (expectedMeta.requireMeta || expectedMeta.appId) {
      return { valid: false, reason: "meta-missing", meta: null, size: stat.size };
    }
    if (expectedMeta.signingIdentity) {
      return { valid: false, reason: "signing-unverified", meta: null, size: stat.size };
    }
    return { valid: true, reason: "legacy-filename-hit", meta: null, size: stat.size };
  }

  if (!isKnownFingerprint(meta.fingerprint)) {
    return { valid: false, reason: "unknown-fingerprint", meta, size: stat.size };
  }
  if (!fingerprintsMatch(expectedMeta.fingerprint, meta.fingerprint)) {
    return { valid: false, reason: "fingerprint-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.slug && meta.slug && meta.slug !== expectedMeta.slug) {
    return { valid: false, reason: "slug-mismatch", meta, size: stat.size };
  }
  if (
    expectedMeta.flavor !== undefined &&
    meta.flavor !== undefined &&
    (meta.flavor || "") !== (expectedMeta.flavor || "")
  ) {
    return { valid: false, reason: "flavor-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.appId && meta.appId !== expectedMeta.appId) {
    return { valid: false, reason: "package-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.buildType && meta.buildType && meta.buildType !== expectedMeta.buildType) {
    return { valid: false, reason: "build-type-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.abi && meta.abi && meta.abi !== expectedMeta.abi) {
    return { valid: false, reason: "abi-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.signingIdentity) {
    if (!meta.signingIdentity) {
      return { valid: false, reason: "signing-unverified", meta, size: stat.size };
    }
    if (meta.signingIdentity !== expectedMeta.signingIdentity) {
      return { valid: false, reason: "signing-mismatch", meta, size: stat.size };
    }
  }
  if (Number.isFinite(meta.apkSize) && stat.size !== meta.apkSize) {
    return { valid: false, reason: "size-mismatch", meta, size: stat.size };
  }
  if (expectedMeta.appId && !meta.apkSha256) {
    return { valid: false, reason: "missing-apk-hash", meta, size: stat.size };
  }
  if (verifyHash && meta.apkSha256) {
    const actualHash = hashFileSha256(apkPath);
    if (!actualHash || actualHash !== meta.apkSha256) {
      return { valid: false, reason: "corrupt-apk", meta, size: stat.size };
    }
  }

  return { valid: true, reason: "verified-cache-hit", meta, size: stat.size };
}

function listCachedApks() {
  const dir = getApkCacheDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".apk"))
    .map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        name: entry.name,
        path: fullPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function removeCachedEntry(apkPath) {
  fs.rmSync(apkPath, { force: true });
  fs.rmSync(getCachedApkMetaPath(apkPath), { force: true });
}

function pruneApkCache({ keepPath = null, bucketPrefix = null } = {}) {
  const { maxTotalBytes, maxPerBucket } = getCacheLimits();
  const removed = [];

  let files = listCachedApks();

  // 1. Per-bucket cap (keep newest N APKs for the same slug+flavor+buildType+abi).
  if (bucketPrefix) {
    const bucketFiles = files.filter((f) => f.name.startsWith(bucketPrefix));
    for (const stale of bucketFiles.slice(maxPerBucket)) {
      if (keepPath && path.resolve(stale.path) === path.resolve(keepPath)) continue;
      removeCachedEntry(stale.path);
      removed.push(stale);
    }
    if (removed.length > 0) {
      files = listCachedApks();
    }
  }

  // 2. Global LRU size cap across all repos.
  let totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  for (let i = files.length - 1; i >= 0 && totalBytes > maxTotalBytes; i -= 1) {
    const candidate = files[i];
    if (keepPath && path.resolve(candidate.path) === path.resolve(keepPath)) continue;
    removeCachedEntry(candidate.path);
    totalBytes -= candidate.size;
    removed.push(candidate);
  }

  return removed;
}

function saveApkToCache(sourceApkPath, meta) {
  if (!meta || !isKnownFingerprint(meta.fingerprint)) {
    return null;
  }
  if (!sourceApkPath || !fs.existsSync(sourceApkPath)) {
    return null;
  }
  const dest = getCachedApkPath(meta);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(sourceApkPath, dest);

  const stat = fs.statSync(dest);
  const sidecar = {
    version: 1,
    slug: meta.slug || "",
    flavor: meta.flavor || "",
    appId: meta.appId || null,
    buildType: meta.buildType || "debug",
    abi: meta.abi || "arm64-v8a",
    fingerprint: meta.fingerprint.trim(),
    shortFingerprint: meta.fingerprint.trim().slice(0, 16),
    signingIdentity: meta.signingIdentity || null,
    apkSize: stat.size,
    apkSha256: hashFileSha256(dest),
    savedAt: new Date().toISOString(),
  };
  try {
    writeCachedApkMeta(dest, sidecar);
  } catch {
    // Non-fatal
  }

  const now = new Date();
  try {
    fs.utimesSync(dest, now, now);
  } catch {
    // Non-fatal
  }
  pruneApkCache({ keepPath: dest, bucketPrefix: getBucketPrefix(meta) });
  return dest;
}

function inspectCachedApk(meta, { verifyHash = false } = {}) {
  if (!meta || !isKnownFingerprint(meta.fingerprint)) {
    return { hit: false, path: null, reason: "unknown-fingerprint", meta: null, size: 0 };
  }
  const dest = getCachedApkPath(meta);
  const check = validateCachedApk(dest, meta, { verifyHash });
  return {
    hit: check.valid,
    path: check.valid ? dest : null,
    reason: check.reason,
    meta: check.meta,
    size: check.size,
  };
}

function findCachedApk(meta, { touch = true, verifyHash = true } = {}) {
  if (!meta || !isKnownFingerprint(meta.fingerprint)) {
    return null;
  }
  const dest = getCachedApkPath(meta);
  const check = validateCachedApk(dest, meta, { verifyHash });
  if (!check.valid) return null;
  if (touch) {
    // Touch mtime for LRU freshness.
    const now = new Date();
    try {
      fs.utimesSync(dest, now, now);
    } catch {
      // Non-fatal
    }
  }
  return dest;
}

function getApkCacheStats() {
  const dir = getApkCacheDir();
  const files = listCachedApks();
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const { maxTotalBytes, maxPerBucket } = getCacheLimits();
  return { dir, count: files.length, totalBytes, maxTotalBytes, maxPerBucket, files };
}

function purgeApkCache() {
  const stats = getApkCacheStats();
  if (fs.existsSync(stats.dir)) {
    fs.rmSync(stats.dir, { recursive: true, force: true });
  }
  return stats;
}

module.exports = {
  getApkCacheDir,
  getCacheLimits,
  isKnownFingerprint,
  hashFileSha256,
  getSigningIdentity,
  getCachedApkPath,
  getCachedApkMetaPath,
  readCachedApkMeta,
  validateCachedApk,
  inspectCachedApk,
  saveApkToCache,
  findCachedApk,
  pruneApkCache,
  getApkCacheStats,
  purgeApkCache,
};
