# Memory — expo-android-kit

## Current Direction
- Standalone, MIT-licensed, shadcn-style Expo & Android build optimization kit (`v0.2.0`) at `E:\pers\expo-android-kit`.
- Intended first for internal personal/org use across Expo repos on `E:\` (and later native Kotlin / Nitro-UI repos), then public GitHub repo under portfolio Labs.

## Latest Verified Evidence
- `node --test test/*.test.js`: 7/7 passing (covers ESM `"type": "module"` init + CLI execution, `diff`/`update --write-incoming`, `add` dependency expansion, cross-repo `CCACHE_NOHASHDIR` + `CCACHE_BASEDIR`, APK LRU eviction, Gradle/CMake patches, multi-PM detection, and task-runner completions).
- Live migration verified in `E:\sabkamart\sbkm-expo-vendor`: `tools/android-kit/` scaffolded, `expo-android-kit` removed from `devDependencies`, `diff` + `update` fast-forwarded `lib/tools.cjs`, and `bun run android:doctor` confirmed all 5 paths on `[ReFS Dev Drive]` with `ccache` (309/309 cacheable) and `109.01 MB / 2.00 GB` APK cache.

## Open Work
- Enterprise roadmap deferred to `docs/TBD/ENTERPRISE-ROADMAP.md` (pre-flight checks, SHA-256 download pinning, CI matrix, `--json` output, fleet scanner, local metrics, optional `release-signing` / `remote-cache` modules).
- Rollout to remaining Expo repos on `E:\` and GitHub remote push pending user go-ahead.

## Next Action
- Push `E:\pers\expo-android-kit` to GitHub or begin rolling out `init` to selected Expo repos when requested.
