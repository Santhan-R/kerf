# Optimizations Deep-Dive

This document explains every performance, size, and disk-space optimization built into `expo-android-kit`, why it works, and how to tune it.

---

## 1. Cross-Repo `ccache` Sharing (`lib/tools.cjs` + `plugin/cmake-cache.cjs`)

**Problem:** React Native & Expo native libraries (`react-native-reanimated`, `react-native-screens`, `react-native-gesture-handler`, `react-native-worklets`, `react-native-mmkv`, `react-native-nitro-modules`, plus `:app` codegen C++) compile hundreds of `.cpp` files with Clang/NDK. By default:
1. Windows has no `ccache` installed, and `sccache` struggles with Clang precompiled headers (PCH).
2. Even with `ccache`, `ccache` hashes the absolute working directory (`CWD`) into the cache key, so two different Expo repos on your machine compiling the *exact same* library version get **0% cross-repo cache hits**.
3. Under Gradle `--configure-on-demand`, injecting `externalNativeBuild.cmake` only via `subprojects` misses `:app`'s own codegen C++ build.

**What the kit does:**
- **Auto-bootstraps portable `ccache` v4.14.4** via built-in `fetch()` into `<EAK_CACHE_DIR>/bin/` (no Scoop/Chocolatey/Homebrew required; respects system `ccache` on `PATH` if already installed).
- **Injects into BOTH `:app` (`android/app/build.gradle`) and `subprojects` (`android/build.gradle`)** using configuration-cache-safe `project.providers.gradleProperty(...)`.
- **Enables Clang PCH caching:** passes `-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp` and `CCACHE_SLOPPINESS=pch_defines,time_macros,include_file_mtime,include_file_ctime`.
- **Enables cross-repo sharing:** sets `CCACHE_NOHASHDIR=true` and `CCACHE_BASEDIR=<projectRoot>`, normalizing source paths relative to the repo so compiling the same native library in Repo #2, #3, #4 hits Repo #1's warm `ccache`.

**Tuning env vars:**
- `CCACHE_DIR` — shared cache directory across all repos (recommended: on a Dev Drive / fast SSD).
- `CCACHE_MAXSIZE` — default `5G` (bump to `10G` if you maintain 5+ repos across multiple RN/NDK versions).
- `ANDROID_CMAKE_CACHE=none` — disable compiler caching for a single run.

---

## 2. Gradle 9.x Tuning, Kotlin Cache & AGP Feature Trimming (`plugin/gradle-perf.cjs`)

**What the kit configures in `android/gradle.properties`:**
- `org.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g -XX:+UseParallelGC`
- `kotlin.daemon.jvm.options=-Xmx2g`
- `org.gradle.parallel=true`, `org.gradle.caching=true`, `org.gradle.vfs.watch=true`
- `kotlin.incremental=true`, `kotlin.caching.enabled=true` — lets Kotlin compile tasks hit Gradle's local build cache across branches and `clean` runs.
- `android.nonTransitiveRClass=true` — shrinks generated `R` classes and speeds up resource compilation.
- **AGP unused feature trimming** (`disableUnusedBuildFeatures: true` by default):
  - `android.defaults.buildfeatures.aidl=false`
  - `android.defaults.buildfeatures.renderscript=false`
  - `android.defaults.buildfeatures.shaders=false`
  - Skips task creation & execution across 30–50+ native subprojects. (`buildConfig` and `resValues` are intentionally kept enabled because Expo/RN modules use them.)
- **Gradle Configuration Cache (`auto`):** patches React Native's legacy `["node", ...].execute(null, rootDir).text.trim()` calls in `android/app/build.gradle` into configuration-cache-safe `providers.exec { ... }`, and sets `org.gradle.configuration-cache=true` with `org.gradle.configuration-cache.problems=warn` so a single third-party plugin warning does not discard the cache.

---

## 3. CMake Long-Path Protection (`plugin/cmake-cache.cjs` + `lib/tools.cjs`)

On Windows, deeply nested CMake object paths under `node_modules/*/android/.cxx/` frequently exceed `MAX_PATH` (260 chars).
- Injects `-DCMAKE_OBJECT_PATH_MAX=1024` into CMake arguments.
- Automatically checks Android SDK's `cmake/3.22.1/bin/ninja.exe` on Windows and upgrades it to a long-path-aware Ninja (`>= 1.12.1`, target `1.13.2`) by borrowing from a newer installed SDK CMake or downloading via `fetch()`.

---

## 4. Flavor-Invariant Prebuild & Device-Installed Fingerprint Skip (`lib/fingerprint.cjs` + `lib/adb.cjs`)

**Three fast-path layers on `cli.cjs run`:**
1. **Prebuild skip:** Computes `@expo/fingerprint` with normalized `APP_ENV=dev` (stripping `EXPO_PUBLIC_API_*`) and compares against `android/.expo-native-fingerprint`. Switching `dev <-> local <-> uat <-> prod` never re-runs `expo prebuild`.
2. **Device-installed skip (Fast Path 1):** Checks `pm path <appId>` + `dumpsys package <appId>` (and a `lastUpdateTime`-verified local ledger in `<EAK_CACHE_DIR>/device-state.json` for Android 14–17 where `dumpsys` omits `<meta-data>`). If the exact native fingerprint is already on the phone, **Gradle and `adb install` are skipped completely** — the app launches and Metro starts in ~1–2 seconds.
3. **Local APK disk cache (Fast Path 2):** If the device doesn't have the APK (e.g. a second phone, emulator, or uninstalled app), checks `<EAK_CACHE_DIR>/apk-cache/` and installs with `adb install --fastdeploy -r -d` (automatic fallback to standard install).

---

## 5. Bounded APK Disk Cache with LRU Eviction (`lib/cache.cjs`)

Without bounds, debug APKs (~80–150 MB each) across 10 repos quickly consume 10–20 GB.
- Every `saveApkToCache` automatically enforces:
  - **Per-bucket cap:** keeps the newest **2** APKs per `<slug>-<flavor>-<buildType>-<abi>` (`EAK_APK_CACHE_MAX_PER_KEY`).
  - **Global LRU cap:** evicts least-recently-used APKs across all repos once total cache exceeds **2048 MB** (`EAK_APK_CACHE_MAX_MB`).
- Cache hits touch `mtime` so active APKs stay hot.

---

## 6. Release Size & Play Store AAB Support (`cli.cjs apk`)

- **Default QA APK (`cli.cjs apk`):** builds `arm64-v8a` only (cuts APK size ~50–60% vs universal) with lint skipped and R8 off for fast iteration.
- **Production / Minified (`APP_ENV=prod` or `--minify`):** enables:
  - `-Pandroid.enableMinifyInReleaseBuilds=true` (R8 code shrinking)
  - `-Pandroid.enableShrinkResourcesInReleaseBuilds=true` (strips unused drawables/layouts/strings from native SDKs — typically saves 2–8 MB)
  - `-Pandroid.enablePngCrunchInReleaseBuilds=true`
- **Play Store App Bundle (`cli.cjs apk --aab`):** runs `:app:bundle<Flavor>Release` with all ABIs + R8 + resource shrinking, producing `<app>_<version>_<env>_release.aab`.
- **Smart JS bundle invalidation:** tracks the last `APP_ENV` bundled per flavor and uses per-task `--rerun` on `:app:createBundle*ReleaseJsAndAssets` in a single Gradle call so switching `dev -> uat` never ships stale `EXPO_PUBLIC_*` env vars while keeping native C++/Java tasks `UP-TO-DATE`.

---

## 7. Extensible Metro / Babel Barrel Un-Barreler (`babel.cjs`)

Barrel files like `lucide-react-native` re-export ~2,000+ icon modules; importing `{ Home }` forces Metro to crawl and transform the entire barrel on cold starts.
- Built-in support for `lucide-react-native` (auto-detects v1 `./icons/*` vs v0 `dist/esm/icons/*`, preserves non-icon exports like `createLucideIcon`), `lodash`, and `date-fns`.
- Automatically no-ops in repos that don't install those libraries.
- Easily extended for any internal or third-party barrel library (see [CUSTOMIZATION.md](CUSTOMIZATION.md)).

---

## 8. Native Build Cleanup (`cli.cjs clean`)

`clean` walks `node_modules/` and `android/` and deletes `.cxx/` and `android/build/` intermediates (typically reclaiming **5–12 GB per repo**), while explicitly preserving:
- `node_modules/expo-modules-core/android/build/expo-prebuilt-natives`
- Your shared `ccache` directory
- Your APK disk cache (unless `--purge-cache` is passed)

---

## 9. Runtime & Download Architecture (`.cjs` + Web `fetch()`)

- Every template is plain `.cjs` with zero external dependencies (~45 KB total).
- Downloads (`ccache`, `ninja`) use standard global `fetch()` (HTTPS-only) and native `tar` extraction — no `powershell Invoke-WebRequest` or `curl` shell interpolation.
- Under Bun (`bun --no-env-file ./tools/android-kit/cli.cjs`), `fetch()` runs on Bun's native HTTP stack; under Node 18+ (`node ./tools/android-kit/cli.cjs`), the exact same code runs on Node's built-in undici stack.
