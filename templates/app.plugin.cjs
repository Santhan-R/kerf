/**
 * app.plugin.cjs
 *
 * Unified Expo config plugin for expo-android-kit (owned by your repo).
 * Automatically composes whichever `plugin/*.cjs` modules are installed in this directory.
 */

const fs = require("node:fs");
const path = require("node:path");
const { resolvePluginOptions } = require("./lib/config.cjs");

function tryLoadPlugin(relPath, exportName) {
  const fullPath = path.join(__dirname, relPath);
  if (!fs.existsSync(fullPath)) return null;
  const mod = require(fullPath);
  return typeof mod?.[exportName] === "function" ? mod[exportName] : null;
}

function withExpoAndroidKit(config, rawOptions = {}) {
  const options = resolvePluginOptions(rawOptions);

  const plugins = [
    tryLoadPlugin("./plugin/gradle-perf.cjs", "withGradlePerf"),
    tryLoadPlugin("./plugin/cmake-cache.cjs", "withCmakeCache"),
    tryLoadPlugin("./plugin/product-flavors.cjs", "withProductFlavors"),
    tryLoadPlugin("./plugin/shared-keystore.cjs", "withSharedKeystore"),
    tryLoadPlugin("./plugin/size-opt.cjs", "withSizeOptimization"),
  ].filter(Boolean);

  return plugins.reduce((next, pluginFn) => pluginFn(next, options), config);
}

module.exports = withExpoAndroidKit;
