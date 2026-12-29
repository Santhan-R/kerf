# Architecture — kerf

## Layout
- `bin/cli.js` — Scaffolder CLI (`init`, `add`, `list`, `diff`, `update`, `skills [list|packs|add|update|status]`). Bins: `kerf`, `krf`, `eak`, `expo-android-kit`.
- `src/registry.js` — 21 layered modules (52 template files) across `universal` (6), `android` (8), `rn` (3), `ios` (1), `adapter` (3); presets `expo-mobile`, `native-android`, `web`, `minimal` (aliases: `default`, `native`); module alias `babel-lucide` → `babel-unbarrel`.
- `src/scaffold.js` — File copy, `kerf.json` (plus legacy `tools/android-kit/kit.json`) manifest handling, surface/framework & env detection (`expo-mobile`, `native-android`, `web` incl. TanStack Start/Vite/Next/Electron/Tauri/Capacitor/PWA, `unknown`), interactive picker preferences (`--surface` alias), `app.json` / `package.json` wiring (incl. `android:history`, `android:explain`, `android:metro`, `android:stop-daemons`), and `diff` / `update` (incl. `+ new` helper onboarding with `COPYFILE_EXCL`, `--write-incoming`, `--force`, `--dry-run`).
- `src/skills.js` — Zero-dependency upstream GitHub agent-skills installer (pure-JS USTAR/PAX/GNU tar + `node:zlib` gunzip + HTTPS `fetch()`), 29 catalog skills, 9 packs (`mobile-default`, `default`, `mobile-motion`, `design-craft`, `editorial-visuals`, `3d-production`, `motion-video`, `expo-ui`, `web-default`), standalone opt-in `gemini-frontend-design`, ad-hoc `owner/repo[:path]` specs, and `skills-lock.json` v2.
- `src/hash.js` — LF-normalized SHA-256 hashing and concise line-diff summaries.
- `templates/` — Plain, zero-dependency `.cjs` modules and design-kit docs:
  - Universal: `cli.cjs`, `lib/{config,env,pm,reveal,precommit}.cjs`, `task-runner/*.cjs` (6), `design-tokens/index.cjs`, `design-kit/**` (19, incl. `check.cjs`, `check.test.cjs`, `PRECEDENCE.md`, `WORKFLOW.md`, and `references/{resources,craft-toolbox,mobile-motion-stack,web-inspiration,web-motion-stack,media-3d-stack}.md`), `skills/sync.cjs`.
  - Android: `lib/{adb,build-log,cache,fingerprint,tools,audit,bench}.cjs`, `plugin/{gradle-perf,cmake-cache,page-size-16k,shared-keystore,size-opt}.cjs`.
  - React Native: `babel.cjs`, `metro.cjs`, `lib/hygiene.cjs`.
  - iOS: `lib/ios.cjs` (darwin-guarded environment diagnostics, simulator list, DerivedData cleanup).
  - Adapters: `app.plugin.cjs`, `plugin/product-flavors.cjs`, `adapter/gradle-native.cjs`.
- `docs/` — `ANDROID-BUILDS.md`, `DEMO.md`, `OPTIMIZATIONS.md`, `CUSTOMIZATION.md`, `MACHINE-SETUP.md`, and `TBD/ENTERPRISE-ROADMAP.md`.
- `test/` — `node:test` suites (`kit.test.js`, `design-kit.test.js`, `modules.test.js`, `skills.test.js`, `build-log.test.js`, `native-diagnostics.test.js`, `reuse.test.js`) plus `templates/design-kit/check.test.cjs`.
