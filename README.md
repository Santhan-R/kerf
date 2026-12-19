# expo-android-kit

A **shadcn-style**, zero-dependency Expo & Android build optimization kit.

Instead of locking build scripts, Gradle patches, and dev tools inside `node_modules`, `expo-android-kit` copies clean, readable `.cjs` modules directly into your repository (default: `tools/android-kit/`). **You own the code** — customize any file directly, commit it to git, and pull upstream improvements whenever you want with `diff` and `update`.

## Philosophy

Android, Gradle, AGP, React Native, and Expo internals shift every few months, and every project has its own quirks (flavors, signing, CI, TUI themes, custom scripts). Fighting a black-box `node_modules` package slows both humans and coding agents down.

With `expo-android-kit`:
- **Zero runtime dependency** in `package.json` or `node_modules` (~45 KB of plain `.cjs` files).
- **Works in ESM (`"type": "module"`), CJS, and monorepos** without touching your root `package.json` `"type"` field.
- **Works with `bun`, `pnpm`, `yarn`, and `npm`** — auto-detected from `packageManager` or lockfiles. Uses standard Web `fetch()` (Bun's native HTTP stack under Bun, Node's built-in undici under Node 18+).
- **Safe upstream updates** — a SHA-256 `kit.json` manifest tracks original hashes so `update` fast-forwards untouched files and never clobbers your local customizations.

## Quickstart

Scaffold the full kit into your Expo repo:

```bash
# Using local path (or github:<user>/expo-android-kit)
bunx expo-android-kit init
# or: npx expo-android-kit init
```

Or pick a preset / specific modules:

```bash
# Minimal (Gradle tuning + CMake ccache + fast CLI, no flavors/TUI)
npx expo-android-kit init --preset minimal

# Non-Expo / native Kotlin / Nitro-UI repos (CLI tools + ADB + TUI only)
npx expo-android-kit init --preset native

# Add a single module later (shadcn-style)
npx expo-android-kit add task-runner babel-lucide

# Custom target directory
npx expo-android-kit init --dir scripts/android-kit
```

Check for upstream improvements and apply them safely:

```bash
npx expo-android-kit diff
npx expo-android-kit update                  # updates untouched files, preserves customized ones
npx expo-android-kit update --write-incoming # writes <file>.incoming for 3-way merge on conflicts
```

## Module Catalog

| Module | Files Copied | What It Does |
| --- | --- | --- |
| `core` | `cli.cjs`, `app.plugin.cjs`, `lib/*.cjs` | Local CLI (`run`, `apk`, `dev-apk`, `wifi`, `clean`, `doctor`), multi-PM, cross-repo portable `ccache`, APK LRU disk cache, ADB & fingerprint helpers |
| `gradle-perf` | `plugin/gradle-perf.cjs` | Gradle 9.x tuning, Kotlin incremental/cache, unused AGP `buildFeatures` trimming, `providers.exec` config-cache patch |
| `cmake-cache` | `plugin/cmake-cache.cjs` | `-DCMAKE_OBJECT_PATH_MAX=1024`, `ccache`/`sccache` launcher injection into `:app` + native subprojects, `-fno-pch-timestamp` |
| `product-flavors` | `plugin/product-flavors.cjs` | Device-installed `eakNativeFingerprint` metadata + opt-in `dev`/`uat`/`prod` flavors & byte-compared `strings.xml` / `google-services.json` |
| `shared-keystore` | `plugin/shared-keystore.cjs` | Opt-in byte-compared `debug.keystore` sync (never bumps mtime when identical) |
| `babel-lucide` | `babel.cjs` | Extensible Metro/Babel barrel un-barreler (`lucide-react-native`, `lodash`, `date-fns`, plus custom map) |
| `task-runner` | `task-runner/*.cjs` | Interactive searchable TUI dashboard (`menu`), `package.json` auto-discovery, `--sync`, PowerShell/Zsh/Bash completions |

## Local CLI Usage (After `init`)

`init` wires scripts into your `package.json` using `bun --no-env-file` (for Bun repos) or `node` (for pnpm/yarn/npm repos):

```bash
# Interactive TUI dashboard
bun run s                   # or: pnpm run s / npm run s

# Build/cache-hit/skip, install, launch & start Metro
bun run android             # Wi-Fi / emulator
bun run android:usb         # Physical USB with adb reverse

# Release APK & Play Store AAB
bun run build:apk           # Single-arch arm64-v8a release APK
node ./tools/android-kit/cli.cjs apk --aab   # Signed/minified Play Store AAB
bun run build:dev-apk       # Cached Dev Client APK (< 1s on cache hit)

# Diagnostics, Wi-Fi ADB, native cleanup
bun run android:doctor      # SDK, Dev Drive, CMake/Ninja, ccache, APK cache, ADB
bun run android:wifi        # mDNS wireless debugging or USB tcpip 5555
bun run clean:native        # Reclaims ~10 GB/repo while preserving prebuilt natives & ccache
```

## Documentation

- [**Optimizations Deep-Dive**](docs/OPTIMIZATIONS.md) — How cross-repo `ccache`, AGP feature trimming, APK LRU cache, device-fingerprint skips, R8/AAB, and Babel un-barreling work.
- [**Customization & Ownership Guide**](docs/CUSTOMIZATION.md) — How to edit any copied file safely, customize the TUI/Babel/Gradle/flavors, and merge upstream updates with `diff` / `update`.
- [**Machine Setup & Portability**](docs/MACHINE-SETUP.md) — Windows 11 Dev Drive (ReFS) setup, machine-specific environment variables, Defender exclusions, and expanding to macOS, Linux, and CI.

## License

[MIT](LICENSE)
