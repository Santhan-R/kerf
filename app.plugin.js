/**
 * app.plugin.js
 *
 * Unified Expo config plugin for expo-android-kit.
 * Composes Gradle performance tuning, CMake compiler cache configuration,
 * Android productFlavors & fingerprint metadata, and byte-compared shared debug keystore sync.
 */

const { withGradlePerf } = require("./plugin/gradle-perf");
const { withCmakeCache } = require("./plugin/cmake-cache");
const { withProductFlavors } = require("./plugin/product-flavors");
const { withSharedKeystore } = require("./plugin/shared-keystore");
const { resolvePluginOptions } = require("./lib/config");

function withExpoAndroidKit(config, rawOptions = {}) {
  const options = resolvePluginOptions(rawOptions);

  let next = config;
  next = withGradlePerf(next, options);
  next = withCmakeCache(next, options);
  next = withProductFlavors(next, options);
  next = withSharedKeystore(next, options);
  return next;
}

module.exports = withExpoAndroidKit;
