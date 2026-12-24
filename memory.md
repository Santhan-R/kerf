# Memory — kerf

## Current Direction
- Standalone, MIT-licensed, zero-dependency, shadcn-style cross-platform, framework-agnostic & agent-agnostic engineering + design kit: **`kerf` v0.3.0** (formerly `expo-android-kit`, CLI aliases `kerf` / `krf` / `eak` / `expo-android-kit`) at `E:\Pers\expo-android-kit`.
- Default scaffold target is `tools/kerf/` + `kerf.json`, with automatic backward compatibility for legacy `tools/android-kit/kit.json` repos (`babel-lucide` → `babel-unbarrel`, `default`/`native` preset aliases).
- Registry holds 21 layered modules (50 template files) across `universal` (6), `android` (8), `rn` (3), `ios` (1), and `adapter` (3), plus 4 primary presets (`expo-mobile`, `native-android`, `web`, `minimal`).
- Categories 1–5 upgrade pass complete: surface/framework detection (`@tanstack/react-start`, `vite`, `electron`, `@tauri-apps/api`, `pwa`, `expo`, `native-android`, `unknown`) + `--surface` flag & interactive picker; 29 catalog skills across 8 packs (`editorial-visuals`, `3d-production`, upgraded `motion-video`, standalone `gemini-frontend-design`); 4 focused `design-kit/references/` playbooks (`craft-toolbox.md`, `web-inspiration.md`, `web-motion-stack.md`, `media-3d-stack.md`) wired into Stages 1–4; `.kerf-demo/` ignored in `.gitignore`.

## Latest Verified Evidence
- `node --test test/*.test.js`: **40/40 passing** (`design-kit.test.js`, `kit.test.js`, `modules.test.js`, `skills.test.js` — covers ESM init/CLI, `diff`/`update`, legacy `tools/android-kit/kit.json` compat, all 4 presets, registry integrity, `design-tokens` WCAG 2.1 + emitters, `page-size-16k`, `gradle-native`, `precommit`, `ios-cli`, `size-opt`, `metro-perf`, `hygiene`, `audit`, `bench`, `src/skills.js` tar/PAX/security/lockfile v2, and `templates/skills/sync.cjs`).
- `node --test templates/design-kit/check.test.cjs`: **3/3 passing** (budget pass/fail, UNVERIFIED exit 2, distinct non-empty trace files).
- `node ./bin/cli.js skills list`: lists 13 catalog skills across 6 packs (`mobile-default`, `default`, `design-craft`, `motion-video`, `expo-ui`, `web-default`).
- Prior live migration verified in `E:\sabkamart\sbkm-expo-vendor` on `tools/android-kit/`.

## Open Work
- Docs & repo context sync (`README.md`, `AGENTS.md`, `context/*`, `memory.md`) complete; changes are uncommitted pending review/commit.
- `docs/OPTIMIZATIONS.md`, `docs/CUSTOMIZATION.md`, and `docs/MACHINE-SETUP.md` still reflect earlier naming if a full docs pass is later desired.
- Enterprise roadmap deferred to `docs/TBD/ENTERPRISE-ROADMAP.md`.

## Next Action
- Review `git diff`, commit `kerf` v0.3.0, and optionally refresh `docs/*.md` or roll out to target repos.
