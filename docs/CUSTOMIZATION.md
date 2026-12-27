# Customization & Ownership Guide

Because `kerf` (`v0.3.0`, formerly `expo-android-kit`) copies plain `.cjs` files and markdown playbooks directly into your repo (default: `tools/kerf/`), you and your coding agents can edit **any** file directly without forking an npm package or fighting upstream abstractions.

---

## How Updates Work Without Losing Your Edits

When you run `kerf init` or `add`, the kit writes `tools/kerf/kerf.json` with the LF-normalized SHA-256 hash of every original template file.

Later, when upstream `kerf` gets a fix (e.g. a new Gradle / AGP / RN / WCAG patch):

```bash
# 1. Inspect what changed upstream vs. what you customized
npx kerf diff

# Statuses:
#   up-to-date       — identical to latest upstream
#   update-available — you haven't edited it; safe to fast-forward
#   customized       — you edited it; upstream hasn't changed
#   conflict         — both you and upstream changed it

# 2. Apply safe updates (never touches customized or conflicting files)
npx kerf update

# 3. For conflicting files, write side-by-side `.incoming` files to merge manually
npx kerf update --write-incoming
```

Line endings (`\r\n` vs `\n`) are normalized before hashing so Windows/macOS git checkouts never trigger false conflicts.

> **Backward Compatibility:** Existing `tools/android-kit/kit.json` installations (plus `scripts/android-kit/` and `.android-kit/`) are auto-discovered and updated in place without migration. Aliases `eak` / `expo-android-kit` (CLI), `babel-lucide` → `babel-unbarrel` (module), and `default`/`native` (presets) remain supported.

---

## Common Customizations

### 1. Configure Plugin Options in `app.json`

By default, `kerf` uses safe single-flavor defaults (`flavors.enabled: false`, `sharedDebugKeystore: null`, `releaseSigningWithDebugKeystore: false`) with Gradle perf, CMake cache, 16 KB page size, and size optimizations enabled.

To customize Gradle, CMake, size optimization, multi-environment flavors (`dev`/`uat`/`prod`), or a shared debug keystore:

```json
{
  "expo": {
    "plugins": [
      [
        "./tools/kerf/app.plugin.cjs",
        {
          "gradle": {
            "jvmArgs": "-Xmx4g -XX:MaxMetaspaceSize=768m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent",
            "kotlinDaemonJvmArgs": "-Xmx2g -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent",
            "daemonIdleTimeoutMs": 600000,
            "kotlinDaemonIdleTimeoutSec": 600,
            "enableConfigCache": "auto",
            "disableUnusedBuildFeatures": true
          },
          "cmake": {
            "objectPathMax": 1024
          },
          "sizeOptimization": {
            "enabled": true,
            "disableFrescoGif": true,
            "disableFrescoWebp": true,
            "shrinkResources": true,
            "stripReleaseLogs": true,
            "optimizeDrawables": true,
            "enableBundleCompression": null,
            "locales": ["en"],
            "packagingExcludes": null
          },
          "flavors": {
            "enabled": true,
            "dimension": "env",
            "environments": {
              "dev": { "applicationIdSuffix": ".dev", "appNameSuffix": " (DEV)", "schemeSuffix": "-dev" },
              "staging": { "applicationIdSuffix": ".stg", "appNameSuffix": " (STG)", "schemeSuffix": "-stg" },
              "prod": { "applicationIdSuffix": "", "appNameSuffix": "", "schemeSuffix": "" }
            }
          },
          "sharedDebugKeystore": "credentials/debug.keystore",
          "releaseSigningWithDebugKeystore": false
        }
      ]
    ]
  }
}
```

### 2. Customize the Interactive TUI (`task-runner/`)

- **Auto-discovery (zero config):** `cli.cjs menu` automatically reads your `package.json` `scripts` and groups them into categories (or respects `//# 1 --- SECTION ---` comment keys if you use them).
- **Custom task registry:** Create `eak.tasks.cjs` in your repo root (also checks `eak.tasks.js` and `scripts/task-runner/tasks.config.js`):
  ```js
  module.exports = {
    title: "MY APP CONTROL CENTER",
    subtitle: "Expo • Android + iOS",
    taskCategories: [
      {
        id: "android",
        name: "Android",
        icon: "🤖",
        tasks: [
          {
            name: "android:usb",
            command: "node ./tools/kerf/cli.cjs run --usb",
            description: "Run debug build on USB phone",
            env: ".env.dev",
            tags: ["android", "usb"],
          },
        ],
      },
    ],
  };
  ```
  Then run `node ./tools/kerf/cli.cjs menu --sync` to sync `package.json` scripts from your config, or `--completion powershell | zsh | bash` to generate shell autocompletion.
- **Colors & layout:** Edit `tools/kerf/task-runner/styles.cjs` directly to match your brand RGB palette or banner text.

### 3. Customize Barrel Un-Barreling (`babel.cjs`) & Metro (`metro.cjs`)

Add `"./tools/kerf/babel.cjs"` to `babel.config.js`:

```js
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    plugins: ["./tools/kerf/babel.cjs"],
  };
};
```

To un-barrel another library (e.g. `@my-org/icons` or `remeda`), edit `SIMPLE_BARRELS` at the top of `tools/kerf/babel.cjs` directly:

```js
const SIMPLE_BARRELS = {
  lodash: { resolveTarget: (m) => `lodash/${m}`, skip: new Set(["default", "VERSION"]) },
  "date-fns": { resolveTarget: (m) => `date-fns/${m}`, skip: new Set(["default"]) },
  "@my-org/icons": { resolveTarget: (m) => `@my-org/icons/dist/${m}`, skip: new Set(["default"]) },
};
```

Wrap `metro.config.js` to enforce `inlineRequires: true` and exclude non-runtime directories:

```js
const { getDefaultConfig } = require("expo/metro-config");
const { withExpoAndroidKitMetro } = require("./tools/kerf/metro.cjs");

const config = getDefaultConfig(__dirname);
module.exports = withExpoAndroidKitMetro(config, {
  projectRoot: __dirname,
  extraExcludedDirs: ["tmp", "e2e"],
});
```

### 4. Customize Hygiene Rules (`lib/hygiene.cjs`) & Pre-Commit (`lib/precommit.cjs`)

- **Hygiene waivers:** Add `// eak-ignore <rule-id>` on an offending line (or within the top 5 lines of a file) for intentional exceptions.
- **Hygiene preferences:** Configure `preferences.hygiene` inside `kerf.json` (e.g. `validator: "zod/mini" | "valibot" | "any"`, `enforceExpoImage`, `maxImageWidth`, `maxImageBytes`, `maxInlineSvgPaths`, `srcDir`, `assetsDir`).
- **Pre-commit pipeline:** Override auto-discovered phases in `kerf.config.cjs` (or `preferences.precommit` in `kerf.json`):
  ```js
  module.exports = {
    precommit: {
      phase1: ["lint:fix", "format"],
      phase2: ["design:test", "design:check", "typecheck", "lint", "android:check:strict"],
    },
  };
  ```
  Run `node ./tools/kerf/cli.cjs precommit --dry-run` to verify the plan, or use `--skip <names>` / `--only phase1|phase2`.

### 5. Customize `DESIGN.md` Tokens & Audit Budgets

- **Design tokens:** Edit `DESIGN.md` YAML front-matter (colors, spacing, radii, typography, `prefix`) and re-run `cli.cjs design --target css|uniwind|json`. Any pair failing WCAG 2.1 contrast (`4.5:1` text, `3.0:1` UI boundaries/focus) fails loudly with exact ratios. Customize rule pairs in `CONTRAST_RULES` inside `tools/kerf/design-tokens/index.cjs`.
- **APK/AAB size budgets:** Generate a baseline with `cli.cjs audit --apk app-release.apk --write-baseline android-size-budget.json`, adjust allowed thresholds directly in JSON, and gate CI with `cli.cjs audit --apk app-release.apk --budget android-size-budget.json`.
- **Device benchmarks:** Run `cli.cjs bench --runs 5 --json` (add `--skip-gfx` when you only want cold-start TTID + meminfo).

### 6. Customize Gradle / CMake / 16 KB Page Size / Release Signing

- **Third-party library needs AIDL or RenderScript?** Set `gradle.disableUnusedBuildFeatures: false` in `app.json`, or edit `tools/kerf/plugin/gradle-perf.cjs` to re-enable only the specific feature.
- **Custom release keystore (Play Store signing):** Keep `releaseSigningWithDebugKeystore: false` and wire your `signingConfigs.release` in `tools/kerf/plugin/product-flavors.cjs` or a separate Expo config plugin.
- **Custom native C++ or 16 KB flags:** Edit `tools/kerf/plugin/cmake-cache.cjs` or `tools/kerf/plugin/page-size-16k.cjs` directly.

### 7. Non-Expo / Native Kotlin / Nitro-UI Projects & iOS Diagnostics

- **Pure Android / Kotlin / Nitro / bare RN:** Run `npx kerf init --surface native-android` (alias `native`) to skip `expo/config-plugins` and patch `android/` directly with `node ./tools/kerf/cli.cjs gradle-patch --dry-run` / `gradle-patch`.
- **iOS / Xcode diagnostics (macOS):** Add `ios-cli` (`npx kerf add ios-cli`) and run `node ./tools/kerf/cli.cjs ios doctor`, `--simulators`, or `--clean --dry-run` (safe no-op reporting on Windows/Linux).
