# kerf — Agent Guidelines

Shadcn-style, zero-dependency, cross-platform, framework-agnostic & agent-agnostic engineering and design kit (`v0.3.0`, MIT, formerly `expo-android-kit`; CLI aliases `kerf` / `krf` / `eak` / `expo-android-kit`). Copies plain, editable `.cjs` modules and design playbooks directly into target repositories (default: `tools/kerf/` with SHA-256 `kerf.json`; seamlessly supports legacy `tools/android-kit/kit.json` manifests).

## Mandatory Startup Protocol

Before making any plan, code change, or architectural recommendation in this repo:

1. Read `AGENTS.md` and the five files in `context/` (`project-overview.md`, `architecture.md`, `code-standards.md`, `ai-workflow-rules.md`, `progress-tracker.md`).
2. Read `memory.md` if present.
3. Inspect `package.json`, `src/`, and relevant `templates/` files before editing.

## Commands & Verification

```bash
node --test test/*.test.js                        # Run full zero-dependency test suite (Node 18+)
node --test templates/design-kit/check.test.cjs   # Run design-kit performance gate tests
node ./bin/cli.js list                            # List all layered modules and presets
node ./bin/cli.js skills list                     # List upstream agent skills and packs
node ./bin/cli.js --help                          # Verify scaffolder CLI help
```

Run `node --test test/*.test.js` before declaring any task done.

## Core Architecture & Safety Invariants

- **Zero Runtime Dependencies**: Both the scaffolder (`bin/cli.js`, `src/*`) and all copied templates (`templates/**/*`) MUST remain zero-dependency plain Node/Bun JS (built-in `node:*` modules + global `fetch()` only).
- **`.cjs` Templates Only**: Every JS template file under `templates/` uses `.cjs` so copied files work identically in `"type": "module"`, `"type": "commonjs"`, and monorepo workspaces without ever modifying a target repo's root `package.json` `"type"` field.
- **No Machine-Specific Hardcoding**: Never hardcode drive letters (`E:\DevCache`, `D:\Android`) or org-specific names (`@sbkm`, `Sabkamart`) in `src/` or `templates/`. Use standard OS defaults (`~/.cache/expo-android-kit`) and env overrides (`EAK_CACHE_DIR`, `CCACHE_DIR`, `EAK_PM`).
- **Lazy-Load `expo/config-plugins`**: Keep `require("expo/config-plugins")` inside `with*()` functions in `templates/plugin/*.cjs` so helper exports work standalone in tests and non-Expo repos.
- **Safe Subprocess Execution**: Prefer `spawnSync(exe, argsArray)` over `shell: true` with interpolated strings; use standard global `fetch()` (HTTPS-only) for binary/tarball downloads so both Bun and Node 18+ use their native HTTP stacks.
- **Never Clobber User Edits**: `diff` / `update` (and `skills add` / `skills update`) MUST preserve locally customized files unless `--force` is explicitly passed.

## Skills & Agentic Workflow

Do not load any skill by default. Only invoke a skill when it matches the task:

- `/remember` — restore session context (`restore`) from `memory.md` + `context/` at session start, or persist a checkpoint (`save`) before handoff/close.
- `/architect` — plan a substantial new module, preset, or scaffolder feature before coding.
- `/review` — review completed changes for template safety, ESM/CJS compatibility, multi-PM support, and test coverage.
- `/recover` — diagnose a failing test, scaffold/update bug, or Android/Gradle integration issue without destructive resets.
- `/auto-commit` — generate a conventional commit message + markdown body (with optional `-c` / `-b`).
