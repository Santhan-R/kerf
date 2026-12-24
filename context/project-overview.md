# Project Overview — kerf

`kerf` (`v0.3.0`, formerly `expo-android-kit`) is a zero-dependency, shadcn-style, cross-platform, framework-agnostic & agent-agnostic engineering and design kit for Expo, React Native, Nitro, native Android/iOS, and Web repositories.

## Goals
- **Own the code**: `kerf init` / `add` copies plain `.cjs` modules and markdown playbooks into the target repo (default: `tools/kerf/`), leaving zero runtime dependency in `package.json` or `node_modules`.
- **Safe upstream updates & legacy compat**: `kerf.json` stores LF-normalized SHA-256 hashes so `diff` and `update` fast-forward untouched files while preserving local customizations; existing `tools/android-kit/kit.json` installations are auto-discovered and updated in place (with `babel-lucide` → `babel-unbarrel` alias).
- **Layered build speed & quality**: Universal (`core`, `task-runner`, `precommit`, `design-tokens`, `design-kit`, `skills`), Android/Gradle (`android-cli`, `gradle-perf`, `cmake-cache`, `page-size-16k`, `shared-keystore`, `size-opt`, `audit`, `bench`), React Native (`babel-unbarrel`, `metro-perf`, `hygiene`), iOS (`ios-cli`), and Adapters (`expo-plugin`, `product-flavors`, `gradle-native`).
- **Executable design system & agent skills**: Single-source `DESIGN.md` compiler with WCAG 2.1 contrast gating (`uniwind`/`css`/`json` emitters), 4-stage `design-kit` workflow + `check.cjs` release perf gate, and `kerf skills` GitHub tarball installer with `skills-lock.json` v2 tracking.
- **Multi-PM & ESM-safe**: Auto-detects `bun`, `pnpm`, `yarn`, and `npm`; `.cjs` templates run cleanly inside `"type": "module"` repos and monorepos.
