# Code Standards — kerf

- **Zero dependencies**: Only Node built-ins (`node:fs`, `node:path`, `node:os`, `node:crypto`, `node:zlib`, `node:child_process`, `node:http`, `node:readline`, `node:test`, `node:assert/strict`) and standard Web `fetch()`.
- **`.cjs` in `templates/`**: All scaffolded JS files use `.cjs` and `require()` so they work in both `"type": "module"` and CJS repos without touching the target repo's root `package.json`.
- **Lazy Expo imports**: Never `require("expo/config-plugins")` at the top level of `templates/plugin/*.cjs`; require it inside `with*()` so helper exports remain testable and reusable in non-Expo repos.
- **No shell injection or unsafe archives**: Pass argument arrays to `spawnSync` / `spawn`, use HTTPS `fetch()` for downloads, and reject path traversal/absolute/drive-letter entries in tar extraction (`src/skills.js`).
- **Idempotent Gradle patches**: All Gradle/Manifest modifications (including `page-size-16k` and `gradle-native`) must be marker-bounded and idempotent across repeated runs.
- **Portable defaults**: No hardcoded drive letters, usernames, or org names; use `~/.cache/expo-android-kit` with env overrides (`EAK_CACHE_DIR`, `CCACHE_DIR`, `EAK_PM`).
- **LF line endings**: Keep all `.js`, `.cjs`, `.json`, `.md` files LF-normalized.
