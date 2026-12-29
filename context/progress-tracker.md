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
- [x] Published `kerf` v0.3.0 to `Santhan-R/kerf` (`a965676` on `main`, plus Pages docs/CI on `docs/pages-workbench-preview`).
- [x] Fixed Gradle/Kotlin daemon RAM hoarding (`1567b5b` on `docs/pages-workbench-preview`): switched defaults to G1GC periodic heap uncommit, fixed ignored `kotlin.daemon.jvm.options` → `kotlin.daemon.jvmargs`, added 10-minute idle auto-shutdown, and added `stop-daemons` (`android:stop-daemons`).
- [x] Completed Phases 1–3 of Expo Android DX & Build Diagnostics (committed on `docs/pages-workbench-preview` and rolled out to `saathi-expo-user`, `sbkm-expo-vendor`, and `evika-expo-vendor`):
  - [x] Phase 1: Added `templates/lib/build-log.cjs` (per-checkout JSONL build history outside repo under `EAK_CACHE_DIR`, strict privacy sanitization, `--last` / `<id>` / `--json`, `process.exit`/signal fallback, Gradle `--profile` parsing), read-only `--explain`, `src/scaffold.js` `+ new` helper onboarding (`COPYFILE_EXCL`) + `android:history`/`android:explain`/`android:metro` script wiring, and `docs/ANDROID-BUILDS.md`.
  - [x] Phase 2: Updated `fingerprint.cjs`, `cache.cjs`, `adb.cjs`, and `cli.cjs` to check installed client & cached APK before SDK/prebuild where verifiable, track Reanimated/Worklets flags + Kerf plugins + patches, normalize harmless scripts safely, refuse caching under `"unknown"`, and add `cli.cjs metro` with unified `.env` loading.
  - [x] Phase 3: Removed invalid bare `-DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp` from `cmake-cache.cjs`, stopped forcing `org.gradle.vfs.watch=true` globally in `gradle-perf.cjs` & `gradle-native.cjs`, and added `runGradleWithDiagnostics` in `tools.cjs` (ReFS `--no-watch-fs` retry, `EAK_GRADLE_WORKERS`, per-run `CCACHE_STATSLOG`, Gradle profile parsing).
- [x] Upgraded `kerf`'s **Mobile Motion & Animated UI Architecture**:
  - [x] Added first-class `templates/design-kit/references/mobile-motion-stack.md` (52 template files total, 19 in `design-kit`) covering Tier 1–3 native choreography (Reanimated 4, RNGH 3, TrueSheet, `morphicons`, `react-native-nitro-theme-transition`, `expo-glass-effect`, `expo-haptics`), 8 signature mobile recipes, spring intent tokens, and `useReducedMotion()` + `check.cjs` guardrails; wired into `WORKFLOW.md`, `PRECEDENCE.md`, `README.md`, `references/resources.md`, `stages/01–03`, `brief.template.md`, `design-studio.md` (Section 7 Motion Playground), and `handoff.md`.
  - [x] Expanded `DESIGN.template.md` and `templates/design-tokens/index.cjs` with structured `motion` contract (`springs`, `gestures`, `layout`, `scroll`, `reducedMotion`) plus backward-compatible validation and an advisory Expo/RN font-wiring check (`checkFontWiring`) warning when branded fonts have no detected font loader.
  - [x] Upgraded `src/skills.js` packs: added `emil-skills` & `make-interfaces-feel-better` to `mobile-default` / `default` (7 skills) and introduced the dedicated `mobile-motion` pack (9 packs total).
  - [x] Hygiene & Metro: Added RNGH v3+ `inlineRequires` startup hygiene check & guidance (`templates/lib/hygiene.cjs`, `templates/metro.cjs`, `templates/design-kit/stages/03-implementation.md`) and `app.json` directory bundle asset matching.

## Pending / Deferred
- [ ] Optional merge of `docs/pages-workbench-preview` into `main` when ready.
- [ ] Evaluate Phase 4 (cross-project native binary reuse) only after real benchmark evidence from Phases 1–3.
- [ ] Enterprise roadmap items tracked in `docs/TBD/ENTERPRISE-ROADMAP.md`.
