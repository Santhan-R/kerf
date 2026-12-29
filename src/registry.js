/**
 * src/registry.js
 *
 * Modular component registry for kerf (shadcn-style copy-into-repo).
 * Every file under `templates/` belongs to exactly one module.
 */

const path = require("node:path");

const TEMPLATES_ROOT = path.resolve(__dirname, "..", "templates");

const CATEGORY_ORDER = ["universal", "android", "rn", "ios", "adapter"];

const MODULES = {
  // universal
  core: {
    name: "core",
    category: "universal",
    description:
      "Local CLI entrypoint, config loader, env loader, multi-PM detection, OSC 8 links & OS explorer reveal",
    dependsOn: [],
    files: [
      "cli.cjs",
      "lib/config.cjs",
      "lib/env.cjs",
      "lib/pm.cjs",
      "lib/reveal.cjs",
    ],
  },
  "task-runner": {
    name: "task-runner",
    category: "universal",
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
  precommit: {
    name: "precommit",
    category: "universal",
    description:
      "Multi-PM parallelized pre-commit pipeline runner (serial lint:fix/format + parallel typecheck, lint, design, hygiene)",
    dependsOn: ["core"],
    files: ["lib/precommit.cjs"],
  },
  "design-tokens": {
    name: "design-tokens",
    category: "universal",
    description:
      "Zero-dependency DESIGN.md YAML front-matter compiler, WCAG 2.1 contrast gate & Uniwind/CSS/JSON token emitter",
    dependsOn: ["core"],
    files: ["design-tokens/index.cjs"],
  },
  "design-kit": {
    name: "design-kit",
    category: "universal",
    description:
      "4-stage design-system workflow, precedence rules, DESIGN.md & brief templates, and automated design-kit self-test",
    dependsOn: ["design-tokens"],
    files: [
      "design-kit/README.md",
      "design-kit/WORKFLOW.md",
      "design-kit/PRECEDENCE.md",
      "design-kit/DESIGN.template.md",
      "design-kit/brief.template.md",
      "design-kit/design-studio.md",
      "design-kit/handoff.md",
      "design-kit/check.cjs",
      "design-kit/check.test.cjs",
      "design-kit/stages/01-discovery.md",
      "design-kit/stages/02-tokens.md",
      "design-kit/stages/03-implementation.md",
      "design-kit/stages/04-verification.md",
      "design-kit/references/resources.md",
      "design-kit/references/craft-toolbox.md",
      "design-kit/references/mobile-motion-stack.md",
      "design-kit/references/web-inspiration.md",
      "design-kit/references/web-motion-stack.md",
      "design-kit/references/media-3d-stack.md",
    ],
  },
  skills: {
    name: "skills",
    category: "universal",
    description:
      "Local agent-skills integrity verifier (`cli.cjs skills [status|list|verify]`) against skills-lock.json",
    dependsOn: ["core"],
    files: ["skills/sync.cjs"],
  },

  // android
  "android-cli": {
    name: "android-cli",
    category: "android",
    description:
      "ADB device/Wi-Fi workflow, persistent JSONL build history, APK LRU disk cache, native prebuild fingerprint, cross-repo portable ccache & CMake/SDK tools",
    dependsOn: ["core"],
    files: [
      "lib/adb.cjs",
      "lib/build-log.cjs",
      "lib/cache.cjs",
      "lib/fingerprint.cjs",
      "lib/tools.cjs",
    ],
  },
  "gradle-perf": {
    name: "gradle-perf",
    category: "android",
    description:
      "Gradle 9.x tuning, Kotlin incremental/cache, unused AGP buildFeatures trimming, and providers.exec config-cache patch",
    dependsOn: ["android-cli"],
    files: ["plugin/gradle-perf.cjs"],
  },
  "cmake-cache": {
    name: "cmake-cache",
    category: "android",
    description:
      "CMake long-path (-DCMAKE_OBJECT_PATH_MAX=1024) + ccache/sccache launcher injection for :app and native subprojects",
    dependsOn: ["android-cli"],
    files: ["plugin/cmake-cache.cjs"],
  },
  "page-size-16k": {
    name: "page-size-16k",
    category: "android",
    description:
      "Android 16 KB memory page-size CMake flags and uncompressed jniLibs packaging helper",
    dependsOn: ["android-cli"],
    files: ["plugin/page-size-16k.cjs"],
  },
  "shared-keystore": {
    name: "shared-keystore",
    category: "android",
    description: "Byte-compared sync of shared debug.keystore into android/app/debug.keystore",
    dependsOn: ["android-cli"],
    files: ["plugin/shared-keystore.cjs"],
  },
  "size-opt": {
    name: "size-opt",
    category: "android",
    description:
      "Persistent prebuild size optimizations: Fresco GIF/WebP toggles, locale resourceConfigurations, packaging excludes, R8 Log.v/d stripping & drawable WebP re-encoding",
    dependsOn: ["android-cli"],
    files: ["plugin/size-opt.cjs"],
  },
  audit: {
    name: "audit",
    category: "android",
    description:
      "Layer 4 post-build APK/AAB zip, Metro sourcemap, R8 mapping.txt, and aapt2 locale analyzer with JSON baseline & CI budget gate (`cli.cjs audit`)",
    dependsOn: ["android-cli"],
    files: ["lib/audit.cjs"],
  },
  bench: {
    name: "bench",
    category: "android",
    description:
      "Physical-device release benchmark runner (`cli.cjs bench`): cold-start TTID, dumpsys gfxinfo frame jank & dumpsys meminfo snapshots",
    dependsOn: ["android-cli"],
    files: ["lib/bench.cjs"],
  },

  // rn
  "babel-unbarrel": {
    name: "babel-unbarrel",
    category: "rn",
    description:
      "Extensible Metro/Babel barrel un-barreler (lucide-react-native, lucide, @expo-google-fonts/*, lodash, date-fns, plus custom barrel map)",
    dependsOn: [],
    files: ["babel.cjs"],
  },
  "metro-perf": {
    name: "metro-perf",
    category: "rn",
    description:
      "Metro config wrapper enforcing `inlineRequires: true` and standard non-runtime directory blockList exclusions",
    dependsOn: [],
    files: ["metro.cjs"],
  },
  hygiene: {
    name: "hygiene",
    category: "rn",
    description:
      "Layer 2 static invariant checker (`cli.cjs check [--strict]`): hard errors (RN Image, font barrels, validator policy) & precommit critical warnings",
    dependsOn: ["core"],
    files: ["lib/hygiene.cjs"],
  },

  // ios
  "ios-cli": {
    name: "ios-cli",
    category: "ios",
    description:
      "Cross-platform-safe iOS/Xcode environment diagnostics, simulator listing & DerivedData cleanup (`cli.cjs ios`)",
    dependsOn: ["core"],
    files: ["lib/ios.cjs"],
  },

  // adapter
  "expo-plugin": {
    name: "expo-plugin",
    category: "adapter",
    description:
      "Unified Expo config plugin (app.plugin.cjs) composing installed Android optimization plugins",
    dependsOn: ["android-cli"],
    files: ["app.plugin.cjs"],
  },
  "product-flavors": {
    name: "product-flavors",
    category: "adapter",
    description:
      "Device-installed native fingerprint metadata + optional dev/uat/prod Android productFlavors and byte-compared flavor resources",
    dependsOn: ["expo-plugin"],
    files: ["plugin/product-flavors.cjs"],
  },
  "gradle-native": {
    name: "gradle-native",
    category: "adapter",
    description:
      "Framework-agnostic direct Gradle/CMake patcher for pure Kotlin/Android/Nitro/bare RN projects (`cli.cjs gradle-patch`)",
    dependsOn: ["android-cli"],
    files: ["adapter/gradle-native.cjs"],
  },
};

const MODULE_ALIASES = {
  "babel-lucide": "babel-unbarrel",
};

const EXPO_MOBILE_PRESET = [
  "core",
  "task-runner",
  "precommit",
  "design-tokens",
  "design-kit",
  "skills",
  "android-cli",
  "gradle-perf",
  "cmake-cache",
  "page-size-16k",
  "product-flavors",
  "shared-keystore",
  "size-opt",
  "audit",
  "bench",
  "babel-unbarrel",
  "metro-perf",
  "hygiene",
  "expo-plugin",
];

const NATIVE_ANDROID_PRESET = [
  "core",
  "task-runner",
  "precommit",
  "android-cli",
  "gradle-perf",
  "cmake-cache",
  "page-size-16k",
  "shared-keystore",
  "size-opt",
  "audit",
  "bench",
  "gradle-native",
];

const PRESETS = {
  "expo-mobile": EXPO_MOBILE_PRESET,
  "native-android": NATIVE_ANDROID_PRESET,
  web: ["core", "task-runner", "precommit", "design-tokens", "design-kit", "skills"],
  minimal: ["core", "android-cli", "gradle-perf", "cmake-cache", "page-size-16k", "expo-plugin"],
  default: [...EXPO_MOBILE_PRESET],
  native: [...NATIVE_ANDROID_PRESET],
};

function expandModules(requested) {
  const resolved = [];
  const visited = new Set();

  function visit(rawName) {
    const name = MODULE_ALIASES[rawName] || rawName;
    if (visited.has(name)) return;
    const mod = MODULES[name];
    if (!mod) {
      const available = Object.keys(MODULES).join(", ");
      throw new Error(`Unknown module "${rawName}". Available modules: ${available}`);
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
  CATEGORY_ORDER,
  MODULES,
  MODULE_ALIASES,
  PRESETS,
  expandModules,
};
