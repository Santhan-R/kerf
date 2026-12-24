# Progress Tracker — kerf

## Completed Milestones
- [x] Relocated standalone package to `E:\Pers\expo-android-kit`, genericized away from `@sbkm` / `E:\DevCache`, added multi-PM support (`bun`, `pnpm`, `yarn`, `npm`), and packaged interactive TUI task runner.
- [x] Refactored into shadcn-style copy-into-repo architecture (`init`, `add`, `list`, `diff`, `update`) with `.cjs` templates and LF-normalized SHA-256 manifests (`v0.2.0`).
- [x] Baked in core Android build optimizations: cross-repo `ccache`, AGP `buildFeatures` trimming + Kotlin cache, APK LRU cache, `--aab` + `shrinkResources`, Babel un-barreling, `fetch()` downloads, and ReFS Dev Drive detection.
- [x] Migrated and verified `E:\sabkamart\sbkm-expo-vendor` on `tools/android-kit/` (live `init`, `diff`, `update`, `doctor`, `s --list`).
- [x] Expanded and rebranded to **`kerf` v0.3.0** (aliases `kerf` / `krf` / `eak` / `expo-android-kit`, default `tools/kerf/kerf.json` with legacy `tools/android-kit/kit.json` compat):
  - [x] Reorganized `src/registry.js` into 21 layered modules (46 template files) across `universal`, `android`, `rn`, `ios`, and `adapter` with presets `expo-mobile`, `native-android`, `web`, `minimal` (`default`/`native` aliases, `babel-lucide` → `babel-unbarrel`).
  - [x] Added `src/skills.js` (zero-dep GitHub tarball installer, pure-JS tar parser, 13 skills, 6 packs, ad-hoc `owner/repo[:path]`, `skills-lock.json` v2) and `templates/skills/sync.cjs`.
  - [x] Added `design-tokens` (`DESIGN.md` YAML compiler, WCAG 2.1 contrast gate, `uniwind`/`css`/`json` emitters) and `design-kit` (14-file 3-layer workflow, `PRECEDENCE.md`, `check.cjs` + `check.test.cjs`).
  - [x] Added `page-size-16k`, `gradle-native`, `precommit`, `ios-cli`, `size-opt`, `metro-perf`, `hygiene`, `audit`, `bench`, and `expo-plugin`.
  - [x] Synced `README.md`, `AGENTS.md`, `context/*`, and `memory.md` to `kerf` v0.3.0.
  - [x] Completed Categories 1–5 upgrade pass:
    - [x] Added surface & framework detection (`expo-mobile`, `native-android`, `web` incl. TanStack Start/Vite/Next/Astro/Svelte/Nuxt/Remix/React Router/SolidStart/Electron/Tauri/Capacitor/PWA, `unknown`) in `src/scaffold.js`, plus `--surface` flag and surface-gated interactive picker in `bin/cli.js`.
    - [x] Expanded `src/skills.js` to **29 catalog skills across 8 packs** (added `editorial-visuals`, `3d-production`, standalone `gemini-frontend-design`, and upgraded `motion-video` with `video-shotcraft`, `hyperframes`, and 3 curated `iart-ai/motion-skills`).
    - [x] Split `templates/design-kit/references/` into 4 focused surface-aware playbooks (`craft-toolbox.md`, `web-inspiration.md`, `web-motion-stack.md`, `media-3d-stack.md`) plus concise `resources.md` index (18 files in `design-kit`, 50 templates total), and wired them through `README.md`, `WORKFLOW.md`, `PRECEDENCE.md`, `brief.template.md`, and `stages/01–04`.
    - [x] Added `.kerf-demo/` to `.gitignore` and refreshed `docs/UNUSED-RESOURCES-CATALOG.md`, `README.md`, `context/*`, and `memory.md`.

## Pending / Deferred
- [ ] Commit `kerf` v0.3.0 changes and push `E:\Pers\expo-android-kit` to GitHub (portfolio Labs).
- [ ] Roll out `kerf init` / `update` across target Expo, native Android, and web repos when ready.
- [ ] Enterprise roadmap items tracked in `docs/TBD/ENTERPRISE-ROADMAP.md`.
