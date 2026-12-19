---
name: review
description: Review completed expo-android-kit changes for zero-dependency safety, ESM/CJS compatibility, multi-PM support, idempotent Gradle patching, and test coverage.
---

# Review — expo-android-kit

Use when a review/verdict is requested or a completed change warrants acceptance checks.

## Inspect

- Load `AGENTS.md`, `context/`, and `git status --short` / `git diff`.
- Verify every new/edited template file uses `.cjs`, zero external dependencies, and lazy `require("expo/config-plugins")` inside `with*()`.
- Verify `src/registry.js` includes any newly added template files.
- Verify no hardcoded machine paths (`E:\DevCache`, `D:\Android`) or org-specific identifiers leaked into `src/` or `templates/`.
- Verify subprocess calls avoid unsafe shell string interpolation and downloads use HTTPS-only `fetch()`.
- Run `node --test test/*.test.js`.

## Verdict

Lead with actionable findings ordered P0–P3 with file/line evidence, impact, and required fix. If no findings are established, state scope and remaining verification limits.
