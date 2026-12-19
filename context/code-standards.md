# Code Standards — expo-android-kit

- **Zero dependencies**: Only Node built-ins (`node:fs`, `node:path`, `node:os`, `node:crypto`, `node:child_process`, `node:readline`, `node:test`, `node:assert/strict`) and standard Web `fetch()`.
- **`.cjs` in `templates/`**: All scaffolded files use `.cjs` and `require()` so they work in both `"type": "module"` and CJS repos without touching the target repo's root `package.json`.
- **Lazy Expo imports**: Never `require("expo/config-plugins")` at the top level of `templates/plugin/*.cjs`; require it inside `with*()` so helper exports remain testable and reusable in non-Expo repos.
- **No shell injection**: Avoid `shell: true` with interpolated strings; pass argument arrays to `spawnSync` / `spawn`, and use `fetch()` for downloads.
- **Idempotent Gradle patches**: All Gradle/Manifest modifications must be marker-bounded (`// @expo-android-kit-*-start` / `-end`) and idempotent across repeated `expo prebuild` runs.
- **Portable defaults**: No hardcoded drive letters, usernames, or org names; use `~/.cache/expo-android-kit` with env overrides (`EAK_CACHE_DIR`, `CCACHE_DIR`, `EAK_PM`).
- **LF line endings**: Keep all `.js`, `.cjs`, `.json`, `.md` files LF-normalized.
