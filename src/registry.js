/**
 * src/registry.js
 *
 * Modular component registry for expo-android-kit (shadcn-style copy-into-repo).
 */

const path = require("node:path");

const TEMPLATES_ROOT = path.resolve(__dirname, "..", "templates");

const MODULES = {
  core: {
    name: "core",
    description:
      "Local CLI (run, apk [--aab], dev-apk, wifi, clean, doctor), multi-PM detection, cross-repo ccache, APK LRU disk cache, ADB & fingerprint helpers",
    dependsOn: [],
    files: [
      "cli.cjs",
      "app.plugin.cjs",
      "lib/adb.cjs",
      "lib/cache.cjs",
      "lib/config.cjs",
      "lib/env.cjs",
      "lib/fingerprint.cjs",
      "lib/pm.cjs",
      "lib/tools.cjs",
    ],
  },
  "gradle-perf": {
    name: "gradle-perf",
    description:
      "Gradle 9.x tuning, Kotlin incremental/cache, unused AGP buildFeatures trimming, and providers.exec config-cache patch",
    dependsOn: ["core"],
    files: ["plugin/gradle-perf.cjs"],
  },
  "cmake-cache": {
    name: "cmake-cache",
    description:
      "CMake long-path (-DCMAKE_OBJECT_PATH_MAX=1024) + ccache/sccache launcher injection for :app and native subprojects",
    dependsOn: ["core"],
    files: ["plugin/cmake-cache.cjs"],
  },
  "product-flavors": {
    name: "product-flavors",
    description:
      "Device-installed native fingerprint metadata + optional dev/uat/prod Android productFlavors and byte-compared flavor resources",
    dependsOn: ["core"],
    files: ["plugin/product-flavors.cjs"],
  },
  "shared-keystore": {
    name: "shared-keystore",
    description: "Byte-compared sync of shared debug.keystore into android/app/debug.keystore",
    dependsOn: ["core"],
    files: ["plugin/shared-keystore.cjs"],
  },
  "babel-lucide": {
    name: "babel-lucide",
    description:
      "Extensible Metro/Babel barrel un-barreler (lucide-react-native, lodash, date-fns, plus custom barrel map)",
    dependsOn: [],
    files: ["babel.cjs"],
  },
  "task-runner": {
    name: "task-runner",
    description:
      "Zero-dependency interactive TUI task runner with search, package.json auto-discovery, script sync, and PowerShell/Zsh/Bash completions",
    dependsOn: ["core"],
    files: [
      "task-runner/index.cjs",
      "task-runner/tui.cjs",
      "task-runner/registry.cjs",
      "task-runner/styles.cjs",
      "task-runner/sync.cjs",
      "task-runner/completions.cjs",
    ],
  },
};

const PRESETS = {
  default: [
    "core",
    "gradle-perf",
    "cmake-cache",
    "product-flavors",
    "shared-keystore",
    "babel-lucide",
    "task-runner",
  ],
  minimal: ["core", "gradle-perf", "cmake-cache"],
  native: ["core", "task-runner"],
};

function expandModules(requested) {
  const resolved = [];
  const visited = new Set();

  function visit(name) {
    if (visited.has(name)) return;
    const mod = MODULES[name];
    if (!mod) {
      const available = Object.keys(MODULES).join(", ");
      throw new Error(`Unknown module "${name}". Available modules: ${available}`);
    }
    visited.add(name);
    for (const dep of mod.dependsOn) {
      visit(dep);
    }
    resolved.push(name);
  }

  for (const name of requested) {
    visit(name);
  }
  return resolved;
}

module.exports = {
  TEMPLATES_ROOT,
  MODULES,
  PRESETS,
  expandModules,
};
