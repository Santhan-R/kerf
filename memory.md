# Memory — kerf

## Current Direction
- Standalone, MIT-licensed, zero-dependency, shadcn-style cross-platform, framework-agnostic & agent-agnostic engineering + design kit: **`kerf` v0.3.0** (formerly `expo-android-kit`, CLI aliases `kerf` / `krf` / `eak` / `expo-android-kit`) at `E:\Pers\expo-android-kit`.
- Default scaffold target is `tools/kerf/` + `kerf.json`, with automatic backward compatibility for legacy `tools/android-kit/kit.json` repos (`babel-lucide` → `babel-unbarrel`, `default`/`native` preset aliases).
- Registry holds 21 layered modules (52 template files) across `universal` (6), `android` (8), `rn` (3), `ios` (1), and `adapter` (3), plus 4 primary presets (`expo-mobile`, `native-android`, `web`, `minimal`).
- Published `kerf` v0.3.0 to `Santhan-R/kerf` (`a965676` on `main`); branch `docs/pages-workbench-preview` also carries Pages docs/CI plus Gradle/Kotlin daemon RAM/G1GC/10-min idle timeout & `stop-daemons` fix (`1567b5b`).
- Phases 1–3 of Expo Android DX & Build Diagnostics plus the RNGH v3+ `inlineRequires` hygiene/Metro/docs updates are committed on `docs/pages-workbench-preview` (`be112b0`) and rolled out to `saathi-expo-user`, `sbkm-expo-vendor`, and `evika-expo-vendor`.
- Host-adaptive Gradle + CMake/Ninja concurrency tuning + stale React Native autolinking-cache self-heal (`invalidateStaleAutolinkingCache` in `templates/lib/tools.cjs`, called by `runGradleWithDiagnostics`) added (uncommitted in `kerf`, rolled out via `kerf update` to `saathi-expo-user`, `sbkm-expo-vendor`, and `evika-expo-vendor`): `computeAdaptiveConcurrency()` in `templates/lib/tools.cjs`, `KerfNativeBuildService` (`maxParallelUsages`) + `CMAKE_JOB_POOLS` (`compile` / `link`) in `templates/plugin/cmake-cache.cjs`, and `nativeConcurrency` / `ninjaJobs` / `ninjaLinkJobs` logging in `templates/lib/build-log.cjs`. Override via `EAK_GRADLE_WORKERS`, `EAK_NATIVE_CONCURRENCY`, `EAK_NINJA_JOBS`, `EAK_NINJA_LINK_JOBS`, or `EAK_CONCURRENCY=off`.
- Verified `saathi-expo-user` `build:apk` succeeded end-to-end after clearing stale `.pnpm` `autolinking.json` paths (`saarthicare_1.0.0_dev_release.apk`, 53.6 MB).
- Mobile Motion & Animated UI Architecture upgrade complete: added `templates/design-kit/references/mobile-motion-stack.md` wired through `WORKFLOW.md`, `PRECEDENCE.md`, `resources.md`, `stages/01–03`, `brief.template.md`, `design-studio.md` (Section 7 Motion Playground), and `handoff.md`; expanded `DESIGN.template.md` & `templates/design-tokens/index.cjs` with structured `motion` contract (`springs`, `gestures`, `layout`, `scroll`, `reducedMotion`) + advisory `checkFontWiring` warning for Expo/RN repos; added `emil-skills` & `make-interfaces-feel-better` to `mobile-default` and added `mobile-motion` pack (9 packs total).

## Latest Verified Evidence
- `node --test test/*.test.js`: **69/69 passing** across 7 test files (`build-log.test.js`, `design-kit.test.js`, `kit.test.js`, `modules.test.js`, `native-diagnostics.test.js`, `reuse.test.js`, `skills.test.js`).
- `node --test templates/design-kit/check.test.cjs`: **3/3 passing** (budget pass/fail, UNVERIFIED exit 2, distinct non-empty trace files).
- Registry check: **21 modules / 52 template files** (0 dupes, 0 missing, 0 orphans), zero third-party runtime deps, `CRLF_COUNT=0`.
- `node ./bin/cli.js skills packs`: lists **29 catalog skills across 9 packs** (`mobile-default`, `default`, `mobile-motion`, `design-craft`, `editorial-visuals`, `3d-production`, `motion-video`, `expo-ui`, `web-default`).
- Prior isolated Gradle 9.4.1 + Bun smoke test verified local profile + JSONL trace output (per-checkout history isolation confirmed).

## Open Work
- Phase 4 (cross-project native binary reuse) deferred until real benchmark data is collected from Phases 1–3 across the three Expo apps.
- Optional merge of `docs/pages-workbench-preview` into `main` when ready.
- Enterprise roadmap deferred to `docs/TBD/ENTERPRISE-ROADMAP.md`.

## Next Action
- Capture real build-history logs (`android:history` / `run --profile`) across `saathi-expo-user`, `sbkm-expo-vendor`, and `evika-expo-vendor` to benchmark Phases 1–3 and decide whether Phase 4 is warranted.
