# expo-android-kit

Zero-dependency Expo config plugin, CLI (`eak` / `expo-android-kit`), Babel plugin, and interactive TUI task runner for fast local Android builds and multi-environment development workflows on Windows, macOS, and Linux.

## What it provides

- **Gradle tuning (`plugin/gradle-perf.js`)**: Parallelism, build cache, VFS watch, non-transitive R classes, JVM/Kotlin daemon heap tuning, configuration-cache-safe `providers.exec` patch for React Native's `react {}` block, and Gradle 9.x configuration-cache support.
- **CMake & compiler cache (`plugin/cmake-cache.js`)**: Injects `-DCMAKE_OBJECT_PATH_MAX=1024`, wires `ccache` (preferred for Clang PCH hit rate) or `sccache` via configuration-cache-safe `project.providers` into both `:app` and native library subprojects, and adds `-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp` when using `ccache`.
- **Optional Android `productFlavors` (`plugin/product-flavors.js`)**: Opt-in `dev`/`uat`/`prod` flavors on the `env` dimension, `debuggableVariants`, `${appScheme}` and `${eakNativeFingerprint}` manifest placeholders, and byte-compared per-flavor `strings.xml` and `google-services.json`.
- **Shared debug keystore (`plugin/shared-keystore.js`)**: Optional byte-compared copy of a shared `debug.keystore` -> `android/app/debug.keystore` (never bumps mtime when identical) and optional debug-keystore release signing.
- **Zero-setup portable `ccache`**: `eak doctor --install-ccache` (and automatic first-build bootstrap) installs portable `ccache` v4.14.4 into `~/.cache/expo-android-kit/bin` (override with `EAK_CACHE_DIR`).
- **Flavor-invariant fingerprint & disk APK cache**: Switching `APP_ENV` never re-runs `expo prebuild`. Unchanged builds skip Gradle and `adb install` in seconds via device-installed fingerprint matching, or install from local disk APK cache via `--fastdeploy`.
- **Multi-package-manager support (`lib/pm.js`)**: Auto-detects `bun`, `pnpm`, `yarn`, or `npm` from `packageManager` field or lockfiles (override with `EAK_PM`).
- **Interactive TUI task runner (`eak menu`)**: Built-in searchable TUI for project scripts (`package.json` auto-discovery or custom `eak.tasks.js` / `scripts/task-runner/tasks.config.js`) with `--list`, `--sync`, and PowerShell/Zsh/Bash completions.
- **Metro / Babel barrel optimizer (`expo-android-kit/babel`)**: Optional zero-dependency Babel plugin that rewrites `lucide-react-native` barrel imports to direct per-icon imports (no-ops automatically if `lucide-react-native` is not installed).

## Installation

From a local directory:

```bash
# bun / pnpm / yarn / npm
bun add -d file:../expo-android-kit
pnpm add -D file:../expo-android-kit
npm install -D file:../expo-android-kit
```

Or from GitHub:

```bash
bun add -d github:<user>/expo-android-kit
```

## Configure `app.json`

Minimal setup (Gradle tuning + CMake `ccache` + device fingerprint skip):

```json
{
  "expo": {
    "plugins": ["expo-android-kit"]
  }
}
```

Full multi-environment setup:

```json
{
  "expo": {
    "plugins": [
      [
        "expo-android-kit",
        {
          "flavors": {
            "enabled": true
          },
          "sharedDebugKeystore": "credentials/debug.keystore",
          "releaseSigningWithDebugKeystore": true
        }
      ]
    ]
  }
}
```

### Plugin options

| Option | Default | Description |
| --- | --- | --- |
| `gradle.jvmArgs` | `"-Xmx4g -XX:MaxMetaspaceSize=1g -XX:+UseParallelGC"` | `org.gradle.jvmargs` |
| `gradle.kotlinDaemonJvmArgs` | `"-Xmx2g"` | `kotlin.daemon.jvm.options` |
| `gradle.enableConfigCache` | `"auto"` | `true`, `false`, or `"auto"` |
| `cmake.objectPathMax` | `1024` | `-DCMAKE_OBJECT_PATH_MAX` value |
| `flavors.enabled` | `false` | Enable Android `productFlavors` |
| `flavors.dimension` | `"env"` | Gradle flavor dimension name |
| `flavors.environments` | `{ dev, uat, prod }` | Per-flavor `applicationIdSuffix`, `appNameSuffix`, `schemeSuffix` |
| `sharedDebugKeystore` | `null` | Path relative to project root (e.g. `"credentials/debug.keystore"`) |
| `releaseSigningWithDebugKeystore` | `false` | Sign `release` buildType with `signingConfigs.debug` |

## Optional: `babel.config.js` (fast Metro bundling)

```js
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    plugins: ["expo-android-kit/babel"],
  };
};
```

## CLI Usage

```bash
# Run on connected device/emulator (Wi-Fi or USB)
eak run
eak run --usb
APP_ENV=uat eak run --force-build

# Build standalone APKs
eak apk
APP_ENV=uat eak apk --force-bundle
APP_ENV=prod eak apk
eak dev-apk

# Wireless debugging, diagnostics, cleanup, keystore sync
eak wifi
eak wifi --run
eak doctor --install-ccache
eak clean
eak clean --all --purge-cache
eak sync-keystore

# Interactive TUI task runner
eak menu
eak menu --list
eak menu --sync
eak menu --completion powershell
```

## Environment Variables

- `EAK_PM` / `EXPO_ANDROID_KIT_PM`: Force package manager (`bun`, `pnpm`, `yarn`, `npm`)
- `EAK_CACHE_DIR` / `EXPO_ANDROID_KIT_CACHE_DIR`: Override portable `ccache`, APK cache, and device-state directory (default `~/.cache/expo-android-kit`)
- `EAK_NO_AUTO_CCACHE`: Set to `1` to disable automatic portable `ccache` bootstrap
- `ANDROID_CMAKE_CACHE`: `ccache`, `sccache`, or `none`/`off`/`0`/`false`
- `CCACHE_DIR` / `CCACHE_VERSION`: Override `ccache` cache location or installer version (default `4.14.4`)
- `CMAKE_VERSION`: Override Android SDK CMake version
- `NINJA_VERSION`: Override Ninja upgrade target version (default `1.13.2`)

## License

MIT
