/**
 * lib/cache.cjs
 *
 * Local disk APK cache keyed by `<slug>-<flavor>-<buildType>-<abi>-<fingerprint>.apk`
 * with automatic LRU pruning (max per key + max total MB).
 */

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

function getBucketPrefix({ slug, flavor, buildType = "debug", abi = "arm64-v8a" }) {
  const safeFlavor = flavor || "default";
  return `${slug}-${safeFlavor}-${buildType}-${abi}-`;
}

function getCachedApkPath(meta) {
  const safeFp = (meta.fingerprint || "unknown").slice(0, 16);
  const fileName = `${getBucketPrefix(meta)}${safeFp}.apk`;
  return path.join(getApkCacheDir(), fileName);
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

function pruneApkCache({ keepPath = null, bucketPrefix = null } = {}) {
  const { maxTotalBytes, maxPerBucket } = getCacheLimits();
  const removed = [];

  let files = listCachedApks();

  // 1. Per-bucket cap (keep newest N APKs for the same slug+flavor+buildType+abi).
  if (bucketPrefix) {
    const bucketFiles = files.filter((f) => f.name.startsWith(bucketPrefix));
    for (const stale of bucketFiles.slice(maxPerBucket)) {
      if (keepPath && path.resolve(stale.path) === path.resolve(keepPath)) continue;
      fs.rmSync(stale.path, { force: true });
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
    fs.rmSync(candidate.path, { force: true });
    totalBytes -= candidate.size;
    removed.push(candidate);
  }

  return removed;
}

function saveApkToCache(sourceApkPath, meta) {
  if (!fs.existsSync(sourceApkPath)) {
    return null;
  }
  const dest = getCachedApkPath(meta);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(sourceApkPath, dest);
  const now = new Date();
  try {
    fs.utimesSync(dest, now, now);
  } catch {
    // Non-fatal
  }
  pruneApkCache({ keepPath: dest, bucketPrefix: getBucketPrefix(meta) });
  return dest;
}

function findCachedApk(meta) {
  const dest = getCachedApkPath(meta);
  if (!fs.existsSync(dest)) return null;
  // Touch mtime for LRU freshness.
  const now = new Date();
  try {
    fs.utimesSync(dest, now, now);
  } catch {
    // Non-fatal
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
  getCachedApkPath,
  saveApkToCache,
  findCachedApk,
  pruneApkCache,
  getApkCacheStats,
  purgeApkCache,
};
