# Progress Tracker — expo-android-kit

## Completed Milestones
- [x] Relocated standalone package to `E:\pers\expo-android-kit` and genericized away from `@sbkm` / `E:\DevCache` hardcoding.
- [x] Added multi-package-manager support (`bun`, `pnpm`, `yarn`, `npm`) in `templates/lib/pm.cjs`.
- [x] Packaged zero-dependency interactive TUI task runner (`templates/task-runner/*.cjs`) with auto-discovery, `--sync`, and PowerShell/Zsh/Bash completions.
- [x] Refactored into shadcn-style copy-into-repo architecture (`init`, `add`, `list`, `diff`, `update`) with `.cjs` templates and LF-normalized SHA-256 `kit.json` manifest (`v0.2.0`).
- [x] Baked in all 8 optimizations: cross-repo `ccache` (`CCACHE_NOHASHDIR` + `CCACHE_BASEDIR`), AGP unused `buildFeatures` trimming + Kotlin cache, APK LRU disk cache, release `--aab` + `shrinkResources`, extensible Babel un-barreler, built-in `fetch()` downloads, and non-elevated Windows ReFS Dev Drive detection (`Get-Volume`).
- [x] Authored docs (`README.md`, `docs/OPTIMIZATIONS.md`, `docs/CUSTOMIZATION.md`, `docs/MACHINE-SETUP.md`, `docs/TBD/ENTERPRISE-ROADMAP.md`).
- [x] Migrated and verified `E:\sabkamart\sbkm-expo-vendor` on the shadcn-style `tools/android-kit/` setup (live `init`, `diff`, `update`, `doctor`, and `s --list`).
- [x] Set up agentic SDLC workflow (`AGENTS.md`, `memory.md`, `context/`, `.agents/skills/`, `.antigravity/`, `.vscode/`, `.gitattributes`, `.gitignore`).

## Pending / Deferred
- [ ] Push `E:\pers\expo-android-kit` to public GitHub repo (portfolio Labs).
- [ ] Roll out `init` to remaining Expo repos on `E:\` when ready.
- [ ] Enterprise roadmap items tracked in `docs/TBD/ENTERPRISE-ROADMAP.md`.
