# Customization & Ownership Guide

Because `expo-android-kit` copies plain `.cjs` files directly into your repo (default: `tools/android-kit/`), you and your coding agents can edit **any** file directly without forking an npm package or fighting upstream abstractions.

---

## How Updates Work Without Losing Your Edits

When you run `expo-android-kit init` or `add`, the kit writes `tools/android-kit/kit.json` with the SHA-256 hash of every original template file.

Later, when upstream `expo-android-kit` gets a fix (e.g. a new Gradle 10 / AGP / RN patch):

```bash
# 1. Inspect what changed upstream vs. what you customized
npx expo-android-kit diff

# Statuses:
#   up-to-date       — identical to latest upstream
#   update-available — you haven't edited it; safe to fast-forward
#   customized       — you edited it; upstream hasn't changed
#   conflict         — both you and upstream changed it

# 2. Apply safe updates (never touches customized or conflicting files)
npx expo-android-kit update

# 3. For conflicting files, write side-by-side `.incoming` files to merge manually
npx expo-android-kit update --write-incoming
```

Line endings (`\r\n` vs `\n`) are normalized before hashing so Windows/macOS git checkouts never trigger false conflicts.

---

## Common Customizations

### 1. Configure Plugin Options in `app.json`

By default, `expo-android-kit` uses safe single-flavor defaults (`flavors.enabled: false`, `sharedDebugKeystore: null`, `releaseSigningWithDebugKeystore: false`).

To opt into multi-environment flavors (`dev`/`uat`/`prod`) and a shared debug keystore:

```json
{
  "expo": {
    "plugins": [
      [
        "./tools/android-kit/app.plugin.cjs",
        {
          "gradle": {
            "jvmArgs": "-Xmx6g -XX:MaxMetaspaceSize=1g -XX:+UseParallelGC",
            "kotlinDaemonJvmArgs": "-Xmx3g",
            "enableConfigCache": "auto",
            "disableUnusedBuildFeatures": true
          },
          "cmake": {
            "objectPathMax": 1024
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
- **Custom task registry:** Create `eak.tasks.cjs` in your repo root (or keep `scripts/task-runner/tasks.config.js`):
  ```js
  module.exports = {
    title: "MY APP CONTROL CENTER",
    subtitle: "Expo 58 • Android + iOS",
    taskCategories: [
      {
        id: "android",
        name: "Android",
        icon: "🤖",
        tasks: [
          {
            name: "android:usb",
            command: "node ./tools/android-kit/cli.cjs run --usb",
            description: "Run debug build on USB phone",
            env: ".env.dev",
            tags: ["android", "usb"],
          },
        ],
      },
    ],
  };
  ```
  Then run `node ./tools/android-kit/cli.cjs menu --sync` to sync `package.json` scripts from your config, or `--completion powershell | zsh | bash` to generate shell autocompletion.
- **Colors & layout:** Edit `tools/android-kit/task-runner/styles.cjs` directly to match your brand RGB palette or banner text.

### 3. Add Custom Barrel Un-Barreling (`babel.cjs`)

Add `"./tools/android-kit/babel.cjs"` to `babel.config.js`:

```js
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    plugins: ["./tools/android-kit/babel.cjs"],
  };
};
```

To un-barrel another library (e.g. `@my-org/icons` or `remeda`), edit `SIMPLE_BARRELS` at the top of `tools/android-kit/babel.cjs` directly:

```js
const SIMPLE_BARRELS = {
  lodash: { resolveTarget: (m) => `lodash/${m}`, skip: new Set(["default", "VERSION"]) },
  "date-fns": { resolveTarget: (m) => `date-fns/${m}`, skip: new Set(["default"]) },
  "@my-org/icons": { resolveTarget: (m) => `@my-org/icons/dist/${m}`, skip: new Set(["default"]) },
};
```

### 4. Customize Gradle / CMake / Release Signing

- **Third-party library needs AIDL or RenderScript?** Set `gradle.disableUnusedBuildFeatures: false` in `app.json`, or edit `tools/android-kit/plugin/gradle-perf.cjs` to re-enable only the specific feature.
- **Custom release keystore (Play Store signing):** Keep `releaseSigningWithDebugKeystore: false` and wire your `signingConfigs.release` in `tools/android-kit/plugin/product-flavors.cjs` or a separate Expo config plugin.
- **Different native C++ flags:** Edit `tools/android-kit/plugin/cmake-cache.cjs` directly (for example, to add `-DCMAKE_BUILD_TYPE` or custom NDK flags).

### 5. Non-Expo / Native Kotlin / Nitro-UI Projects

Run `npx expo-android-kit init --preset native` to copy only `core` + `task-runner` without Expo config plugins. The `lib/tools.cjs` (portable `ccache`, Ninja check, Dev Drive diagnostics), `lib/adb.cjs` (Wi-Fi ADB, ABI detection, `--fastdeploy`), and `task-runner/` modules have zero dependency on `expo`.
