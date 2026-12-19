# Project Overview — expo-android-kit

`expo-android-kit` is a zero-dependency, shadcn-style scaffolder and template library for fast local Android builds and multi-environment development workflows in Expo, React Native, and (optionally) native Android projects.

## Goals
- **Own the code**: `expo-android-kit init` / `add` copies plain `.cjs` files into the target repo (default: `tools/android-kit/`), leaving zero runtime dependency in `package.json` or `node_modules`.
- **Safe upstream updates**: `kit.json` stores line-ending-normalized SHA-256 hashes of original template files so `diff` and `update` fast-forward untouched files while preserving local customizations.
- **Maximize local Android build speed (Windows-first, cross-platform)**: Gradle 9.x tuning, AGP unused feature trimming, Kotlin build cache, cross-repo portable `ccache` (`CCACHE_NOHASHDIR` + `CCACHE_BASEDIR`), CMake long-path protection, flavor-invariant prebuild, device-installed fingerprint skip, bounded APK LRU disk cache, release AAB + R8/shrinkResources, extensible Babel barrel un-barreling, and an interactive TUI task runner.
- **Multi-package-manager & ESM-safe**: Auto-detects `bun`, `pnpm`, `yarn`, and `npm`; `.cjs` templates run cleanly inside `"type": "module"` repos and monorepos.
