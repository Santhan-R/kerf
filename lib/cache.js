/**
 * lib/cache.js
 *
 * Local disk APK cache keyed by `<slug>-<flavor>-<buildType>-<abi>-<fingerprint>.apk`.
 */

const fs = require("node:fs");
const path = require("node:path");
const { getToolsCacheRoot } = require("./tools");

function getApkCacheDir() {
  return path.join(getToolsCacheRoot(), "apk-cache");
}

function getCachedApkPath({ slug, flavor, buildType = "debug", abi = "arm64-v8a", fingerprint }) {
  const safeFlavor = flavor || "default";
  const safeFp = (fingerprint || "unknown").slice(0, 16);
  const fileName = `${slug}-${safeFlavor}-${buildType}-${abi}-${safeFp}.apk`;
  return path.join(getApkCacheDir(), fileName);
}

function saveApkToCache(sourceApkPath, meta) {
  if (!fs.existsSync(sourceApkPath)) {
    return null;
  }
  const dest = getCachedApkPath(meta);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(sourceApkPath, dest);
  return dest;
}

function findCachedApk(meta) {
  const dest = getCachedApkPath(meta);
  return fs.existsSync(dest) ? dest : null;
}

function getApkCacheStats() {
  const dir = getApkCacheDir();
  if (!fs.existsSync(dir)) {
    return { dir, count: 0, totalBytes: 0, files: [] };
  }
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".apk"))
    .map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      return { name: entry.name, path: fullPath, size: stat.size };
    });
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  return { dir, count: files.length, totalBytes, files };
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
  getCachedApkPath,
  saveApkToCache,
  findCachedApk,
  getApkCacheStats,
  purgeApkCache,
};
