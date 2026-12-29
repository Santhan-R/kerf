/**
 * metro.cjs
 *
 * Zero-dependency Metro config helper for kerf (owned by your repo).
 * Enforces `inlineRequires: true` and standard directory `blockList` exclusions
 * while composing cleanly with existing `getTransformOptions` and `blockList`.
 *
 * Note: When using `react-native-gesture-handler` v3+ with `inlineRequires: true`,
 * eagerly initialize `TurboModuleRegistry.get("RNGestureHandlerModule")` at module
 * scope in root `_layout.tsx` so `globalThis._RNGH_MODULE_ID` is set before
 * `<GestureHandlerRootView>` attaches on Android Fabric.
 */

const DEFAULT_EXCLUDED_DIRS = [
  "android",
  "ios",
  "\\.gradle",
  "\\.fallow",
  "docs",
  "context",
  "\\.agents",
  "\\.antigravity",
  "\\.claude",
  "\\.codex",
];

function escapeRoot(dirPath) {
  return String(dirPath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function withExpoAndroidKitMetro(
  config,
  {
    projectRoot = process.cwd(),
    inlineRequires = true,
    excludedDirs = DEFAULT_EXCLUDED_DIRS,
    extraExcludedDirs = [],
  } = {},
) {
  const existingBlockList = config.resolver?.blockList
    ? Array.isArray(config.resolver.blockList)
      ? config.resolver.blockList
      : [config.resolver.blockList]
    : [];

  const allExcluded = [...new Set([...excludedDirs, ...extraExcludedDirs])];
  const escapedRoot = escapeRoot(projectRoot);
  const extraBlockList = allExcluded.map(
    (dir) => new RegExp(`^${escapedRoot}[\\\\/]${dir}(?:[\\\\/].*)?$`),
  );

  config.resolver = {
    ...config.resolver,
    blockList: [...existingBlockList, ...extraBlockList],
  };

  if (inlineRequires) {
    const existingGetTransformOptions = config.transformer?.getTransformOptions;
    config.transformer = {
      ...config.transformer,
      getTransformOptions: async (entryPoints, options, getDependenciesOf) => {
        const base = existingGetTransformOptions
          ? await existingGetTransformOptions(entryPoints, options, getDependenciesOf)
          : {};
        return {
          ...base,
          transform: {
            ...base?.transform,
            inlineRequires: true,
          },
        };
      },
    };
  }

  return config;
}

module.exports = {
  DEFAULT_EXCLUDED_DIRS,
  withExpoAndroidKitMetro,
};
