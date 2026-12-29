# Optimizations Deep-Dive

This document explains every build-speed, binary-size, runtime-quality, and disk-space optimization built into `kerf` (`v0.3.0`, formerly `expo-android-kit`), why it works, and how to tune it.

---

## 1. Cross-Repo `ccache` Sharing (`lib/tools.cjs` + `plugin/cmake-cache.cjs`)

**Problem:** React Native & Expo native libraries (`react-native-reanimated`, `react-native-screens`, `react-native-gesture-handler`, `react-native-worklets`, `react-native-mmkv`, `react-native-nitro-modules`, plus `:app` codegen C++) compile hundreds of `.cpp` files with Clang/NDK. By default:
1. Windows has no `ccache` installed, and `sccache` struggles with Clang precompiled headers (PCH).
2. Even with `ccache`, `ccache` hashes the absolute working directory (`CWD`) into the cache key, so two different repositories compiling the *exact same* library version get **0% cross-repo cache hits**.
3. Under Gradle `--configure-on-demand`, injecting `externalNativeBuild.cmake` only via `subprojects` misses `:app`'s own codegen C++ build.

**What `kerf` does:**
- **Auto-bootstraps portable `ccache` v4.14.4** via built-in `fetch()` into `<EAK_CACHE_DIR>/bin/` (no Scoop/Chocolatey/Homebrew required; respects system `ccache` on `PATH` if already installed).
- **Injects into BOTH `:app` (`android/app/build.gradle`) and `subprojects` (`android/build.gradle`)** using configuration-cache-safe `project.providers.gradleProperty(...)`.
- Kerf leaves Clang PCH flags to the native library. The bare `-fno-pch-timestamp` option is invalid for the Clang driver.
- `CCACHE_NOHASHDIR=true` and `CCACHE_BASEDIR=<projectRoot>` help reuse compilation results. Embedded absolute paths, flags and generated headers can still cause misses. Check [per-build evidence](ANDROID-BUILDS.md) before tuning.

**Tuning env vars:**
- `CCACHE_DIR` — shared cache directory across all repos (recommended: on a Dev Drive / fast SSD).
- `CCACHE_MAXSIZE` — default `5G` (bump to `10G` if you maintain 5+ repos across multiple RN/NDK versions).
- `ANDROID_CMAKE_CACHE=none` — disable compiler caching for a single run.

---

## 2. Gradle 9.x Tuning, Kotlin Cache & AGP Feature Trimming (`plugin/gradle-perf.cjs`)

**What `kerf` configures in `android/gradle.properties`:**
- `org.gradle.jvmargs=-Xmx2g -XX:MaxMetaspaceSize=768m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent -Dkotlin.daemon.jvm.options=autoshutdownIdleSeconds=600,shutdownDelayMilliseconds=1000`
  - Uses **G1GC periodic concurrent collections** (`G1PeriodicGCInterval=60000`) with a tighter `-Xmx2g` default heap (override via `options.gradle.jvmArgs` on larger machines) so idle Gradle and Kotlin daemons uncommit unused heap pages back to the OS within ~60 seconds instead of holding 3.5–4.5 GB indefinitely under `UseParallelGC`.
  - Sets `autoshutdownIdleSeconds=600` (10 min instead of Kotlin's 2-hour default) via `-Dkotlin.daemon.jvm.options=...` (comma-separated with no spaces).
- `kotlin.daemon.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:+G1PeriodicGCInvokesConcurrent`
  - Uses **`kotlin.daemon.jvmargs`** (the top-level property Kotlin Gradle Plugin actually reads, not the ignored `kotlin.daemon.jvm.options` key, which `kerf` removes automatically) so `KotlinCompileDaemon` does not silently inherit Gradle's full heap.
- `org.gradle.daemon.idletimeout=600000` — shuts down idle Gradle daemons after 10 minutes instead of the 3-hour default.
- Run `android:stop-daemons` (`cli.cjs stop-daemons`, or `--all` to also terminate lingering `GradleDaemon` / `KotlinCompileDaemon` Java processes without touching Android Studio) to reclaim Java RAM immediately.
- `org.gradle.parallel=true`, `org.gradle.caching=true`. Kerf uses `--no-watch-fs` on Windows ReFS volumes.
- `kotlin.incremental=true`, `kotlin.caching.enabled=true` — lets Kotlin compile tasks hit Gradle's local build cache across branches and `clean` runs.
- `android.nonTransitiveRClass=true` — shrinks generated `R` classes and speeds up resource compilation.
- **AGP unused feature trimming** (`disableUnusedBuildFeatures: true` by default):
  - `android.defaults.buildfeatures.aidl=false`
  - `android.defaults.buildfeatures.renderscript=false`
  - `android.defaults.buildfeatures.shaders=false`
  - Skips task creation & execution across 30–50+ native subprojects. (`buildConfig` and `resValues` remain enabled because Expo/RN modules rely on them.)
- **Gradle Configuration Cache (`auto`):** patches React Native's legacy `["node", ...].execute(null, rootDir).text.trim()` calls in `android/app/build.gradle` into configuration-cache-safe `providers.exec { ... }`, and sets `org.gradle.configuration-cache=true` with `org.gradle.configuration-cache.problems=warn` so a single third-party plugin warning does not discard the cache.

---

## 3. CMake Long-Path Protection & Host-Adaptive Concurrency (`plugin/cmake-cache.cjs` + `lib/tools.cjs`)

On Windows, deeply nested CMake object paths under `node_modules/*/android/.cxx/` frequently exceed `MAX_PATH` (260 chars). And when Gradle runs parallel C++ subprojects while each Ninja process defaults to `N+2` compile jobs, dozens of `clang++` processes can thrash CPU and RAM on laptops.
- Injects `-DCMAKE_OBJECT_PATH_MAX=1024` into CMake arguments.
- Applies 3-layer host-adaptive concurrency (identical formula in `tools.cjs` and Groovy fallback in `cmake-cache.cjs`, Configuration-Cache safe):
  - Gradle `--max-workers=<W>` capped by CPU count and RAM.
  - `KerfNativeBuildService` (`maxParallelUsages`) limiting concurrent `buildCMake*` subprojects across `:app` and all subprojects.
  - CMake/Ninja `CMAKE_JOB_POOLS` separating `compile` and `link` pools (no `;` passed over `cmd.exe` — plain integer `-P` props only).
  - Override any knob with `EAK_GRADLE_WORKERS`, `EAK_NATIVE_CONCURRENCY`, `EAK_NINJA_JOBS`, `EAK_NINJA_LINK_JOBS` (positive integer or `0`/`off`), or disable all with `EAK_CONCURRENCY=off`.
- Automatically checks Android SDK's `cmake/3.22.1/bin/ninja.exe` on Windows and upgrades it to a long-path-aware Ninja (`>= 1.12.1`, target `1.13.2`) by borrowing from a newer installed SDK CMake or downloading via `fetch()`.

---

## 4. Android 16 KB Memory Page-Size Readiness (`plugin/page-size-16k.cjs`)

Modern Android devices and Google Play requirements mandate 16 KB ELF alignment and uncompressed native libraries:
- Injects `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON` and `-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-z,max-page-size=16384` into both `:app` and `subprojects` CMake blocks (marker-bounded with `// @kerf-*-16kb-page-size-*`).
- Sets `jniLibs.useLegacyPackaging = false` under AGP 8+ `packaging { ... }` or legacy `packagingOptions { ... }`.
- Idempotent across repeated `expo prebuild` and `gradle-patch` runs, and cleanly migrates legacy `@expo-android-kit-16kb-*` markers without duplication.

---

## 5. Flavor-Invariant Prebuild & Device-Installed Fingerprint Skip (`lib/fingerprint.cjs` + `lib/adb.cjs`)

1. Kerf combines Expo's Android sources with local native inputs, including static flags, patches and build plugins. It normalizes the dev environment for projects that use Gradle flavors. This local key is separate from Expo Updates runtime versioning.
2. `run` checks for a compatible installed client, then a verified cached debug APK. A hit skips native tool setup, prebuild and Gradle. The installed path also skips installation.
3. On a miss, Kerf compares the local native stamp before generating the Android project. It recomputes the fingerprint after generation. Failed fingerprinting prevents binary reuse. See [Android build history](ANDROID-BUILDS.md) for profiling and troubleshooting.

---

## 6. Bounded APK Disk Cache with LRU Eviction (`lib/cache.cjs`)

Without bounds, debug APKs (~80–150 MB each) across several repos quickly consume 10–20 GB.
- Every `saveApkToCache` automatically enforces:
  - **Per-bucket cap:** keeps the newest **2** APKs per `<slug>-<flavor>-<buildType>-<abi>` (`EAK_APK_CACHE_MAX_PER_KEY`).
  - **Global LRU cap:** evicts least-recently-used APKs across all repos once total cache exceeds **2048 MB** (`EAK_APK_CACHE_MAX_MB`).
- Cache hits touch `mtime` so active APKs stay hot.

---

## 7. Release Size, Resource Optimization & Play Store AAB (`cli.cjs apk` + `plugin/size-opt.cjs`)

- **Default QA APK (`cli.cjs apk`):** builds `arm64-v8a` only (cuts APK size ~50–60% vs universal) with lint skipped and R8 off for fast iteration.
- **Production / Minified (`APP_ENV=prod` or `--minify`):** enables `android.enableMinifyInReleaseBuilds=true`, `android.enableShrinkResourcesInReleaseBuilds=true`, and `android.enablePngCrunchInReleaseBuilds=true`.
- **Play Store App Bundle (`cli.cjs apk --aab`):** runs `:app:bundle<Flavor>Release` with all ABIs + R8 + resource shrinking, producing `<app>_<version>_<env>_release.aab`.
- **Persistent prebuild size optimizations (`plugin/size-opt.cjs`):**
  - Disables unused Fresco GIF/WebP native decoders (`expo.gif.enabled=false`, `expo.webp.enabled=false`) when rendering via `expo-image`.
  - Enables `android.enableShrinkResourcesInReleaseBuilds=true` in `gradle.properties`.
  - Restricts `defaultConfig.resourceConfigurations` to configured `locales` (default `["en"]`).
  - Excludes non-runtime metadata and debug probes (`DebugProbesKt.bin`, `kotlin-tooling-metadata.json`, Gradle/license metadata, phonetic dictionaries) via `packagingOptions.resources.excludes`.
  - Appends R8 `-assumenosideeffects` rules to strip `Log.v` / `Log.d` from release builds in `proguard-rules.pro`.
  - Optionally converts `splashscreen_logo.png` and PNG-encoded `ic_launcher*.webp` icons to true WebP when ImageMagick (`magick`) is installed (keeps converted file only when smaller).
- **Smart JS bundle invalidation:** tracks the last `APP_ENV` bundled per flavor and uses per-task `--rerun` on `:app:createBundle*ReleaseJsAndAssets` in a single Gradle call so switching `dev -> uat` never ships stale `EXPO_PUBLIC_*` env vars while keeping native C++/Java tasks `UP-TO-DATE`.

---

## 8. Post-Build Audit & Physical-Device Benchmarking (`lib/audit.cjs` + `lib/bench.cjs`)

- **`audit` (`cli.cjs audit`):** Pure-Node ZIP Central Directory reader (zero external tools) breaking down APK/AAB size across native `.so` libs, Hermes bytecode (`index.android.bundle`), `dex`, `res/`, `assets/`, `resources.arsc`, and `META-INF`. Also inspects Metro sourcemaps, R8 `mapping.txt`, and `aapt2` locales, with `--write-baseline` and `--budget` CI size-regression gating.
- **`bench` (`cli.cjs bench`):** Repeatable physical-device runner executing cold-start TTID loops (`am force-stop` + `am start-activity -W`, median & p90), frame smoothness (`dumpsys gfxinfo framestats` jank % and p50/p90/p95/p99), and memory snapshots (`dumpsys meminfo`: Total PSS, Native/Dalvik Heap, Graphics), with `--runs <n>` and `--json`.

---

## 9. Metro, Babel & Static Hygiene (`metro.cjs` + `babel.cjs` + `lib/hygiene.cjs`)

- **`metro-perf` (`metro.cjs`):** Zero-dependency `withExpoAndroidKitMetro()` wrapper enforcing `inlineRequires: true` and excluding non-runtime directories (`android`, `ios`, `.gradle`, `.fallow`, `docs`, `context`, `.agents`, `.antigravity`, `.claude`, `.codex`) from Metro's resolver `blockList`.
- **`babel-unbarrel` (`babel.cjs`, alias `babel-lucide`):** Rewrites barrel imports into direct per-module imports so Metro skips crawling thousands of unused modules on cold starts. Built-in support for `lucide-react-native` & `lucide` (auto-detects v1 vs v0 paths), `@expo-google-fonts/*`, `lodash`, and `date-fns`; automatically no-ops when a package isn't installed.
- **`hygiene` (`lib/hygiene.cjs`, `cli.cjs check [--strict]`):** Layer 2 static invariant checker separating hard `error` findings (e.g. RN `<Image>` when `expo-image` is installed, font barrel imports, validator policy) from `critical-warn` findings promoted to failures under `--strict`. Supports targeted waivers via `// eak-ignore <rule-id>`.

---

## 10. Parallelized Pre-Commit & Framework-Agnostic Adapters (`lib/precommit.cjs` + `adapter/gradle-native.cjs` + `lib/ios.cjs`)

- **`precommit` (`cli.cjs precommit`):** Auto-detects `bun`/`pnpm`/`yarn`/`npm` and runs mutators serially (`lint:fix`, `format`/`fmt`) before fanning out read-only checks (`design:test`, `design:check`, `typecheck`, `lint`, `format:check`, `check:health`, `android:check:strict`/`android:check`) in parallel. Fails fast on Phase 1 errors and supports `--dry-run`, `--skip`, and `--only`.
- **`gradle-native` (`cli.cjs gradle-patch`):** Zero-Expo adapter applying `gradle-perf`, `cmake-cache`, `page-size-16k`, `size-opt`, and optional `shared-keystore` directly to `android/` for pure Kotlin, Nitro, or bare React Native CLI repos.
- **`ios-cli` (`cli.cjs ios`):** Cross-platform-safe macOS/Xcode environment diagnostics, available simulator listing (`--simulators`), and DerivedData cleanup (`--clean --dry-run`) that reports cleanly without throwing on Windows and Linux.

---

## 11. Executable Design Token & WCAG 2.1 Contrast Gate (`design-tokens/index.cjs` + `design-kit/check.cjs`)

- Parses YAML front-matter from `DESIGN.md` with zero dependencies and validates **15 semantic foreground/background contrast pairs per theme** (30 checks across light + dark):
  - **≥ 4.5:1 AA text:** `ink`, `muted`, `brand`, `danger`, `success`, `warning`, `info`, and `onAction` pairs.
  - **≥ 3.0:1 UI boundaries & focus rings:** `edge` and `focus` against `canvas` and `surface`.
- Emits idempotent marker-bounded CSS (`uniwind` or plain `css` targets) and JSON outputs, supporting `--check` drift detection in CI/pre-commit.
- Paired with `design-kit/check.cjs` release performance gate (`0` PASS, `1` FAIL, `2` UNVERIFIED) and `check.test.cjs` unit suite.

---

## 12. Native Build Cleanup (`cli.cjs clean`)

`clean` walks `node_modules/` and `android/` and deletes `.cxx/` and `android/build/` intermediates (typically reclaiming **5–12 GB per repo**), while explicitly preserving:
- `node_modules/expo-modules-core/android/build/expo-prebuilt-natives`
- Your shared `ccache` directory
- Your APK disk cache (unless `--purge-cache` is passed)

Before every Gradle invocation, `runGradleWithDiagnostics` also validates React Native's cached `android/build/generated/autolinking/autolinking.json`. If it references missing `node_modules` paths (common after switching package managers, e.g. pnpm → bun), the generated autolinking cache is cleared automatically so the React Native settings plugin regenerates it instead of failing project configuration.

---

## 13. Runtime & Download Architecture (`.cjs` + Web `fetch()`)

- Every template is plain `.cjs` with zero external dependencies.
- Downloads (`ccache`, `ninja`, and upstream `kerf skills` tarballs) use standard global `fetch()` (HTTPS-only) with zero shell interpolation.
- Under Bun (`bun --no-env-file ./tools/kerf/cli.cjs`), `fetch()` runs on Bun's native HTTP stack; under Node 18+ (`node ./tools/kerf/cli.cjs`), the exact same code runs on Node's built-in undici stack.
