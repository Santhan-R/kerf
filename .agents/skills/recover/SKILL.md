---
name: recover
description: Diagnose a failing expo-android-kit test, scaffolder diff/update bug, or Android/Gradle/CMake integration issue and recover without discarding unrelated work.
---

# Recover — expo-android-kit

Use when a failure needs diagnosis or repeated fixes have obscured the cause. Read the reported error and existing attempts first; ask for missing evidence only when it cannot be obtained safely from source/tools.

1. Restore current task, constraints, and last verified evidence from `memory.md` and `context/`. Inspect `git status --short` before making changes.
2. Reproduce the smallest failing path. Separate Node/Bun runtime behavior, ESM/CJS resolution, Windows path/quoting edge cases, Gradle/AGP version drift, and scaffolder hash/manifest logic.
3. Compare expected behavior with source and actual output.
4. Apply a targeted fix preserving zero-dependency `.cjs` compatibility and user-owned file safety.
5. Re-run the failing check, then verify with `node --test test/*.test.js`.
6. If a larger rethink is necessary, record what is known, what can be retained, and the next bounded investigation.

Never run `git reset --hard`, clean caches broadly, or discard another session's changes merely because this skill says recover.
