# Architecture — expo-android-kit

## Layout
- `bin/cli.js` — Scaffolder CLI (`init`, `add`, `list`, `diff`, `update`).
- `src/registry.js` — Modular component registry (`core`, `gradle-perf`, `cmake-cache`, `product-flavors`, `shared-keystore`, `babel-lucide`, `task-runner`) and presets (`default`, `minimal`, `native`).
- `src/scaffold.js` — File copy, `kit.json` manifest management, `app.json` / `package.json` wiring, and `diff` / `update` conflict handling (`--write-incoming`, `--force`, `--dry-run`).
- `src/hash.js` — LF-normalized SHA-256 hashing and concise line-diff summaries.
- `templates/` — Plain, zero-dependency `.cjs` files copied into target repos:
  - `app.plugin.cjs` — Dynamically composes whichever `plugin/*.cjs` modules exist in the repo.
  - `cli.cjs` — Local workflow CLI (`run`, `apk [--aab]`, `dev-apk`, `wifi`, `clean`, `sync-keystore`, `doctor`, `menu`).
  - `babel.cjs` — Extensible Metro/Babel barrel un-barreler (`lucide-react-native`, `lodash`, `date-fns`, `SIMPLE_BARRELS`).
  - `lib/*.cjs` — `adb`, `cache` (LRU), `config`, `env`, `fingerprint`, `pm` (bun/pnpm/yarn/npm), `tools` (cross-repo `ccache`, `fetch()`, Dev Drive ReFS detection).
  - `plugin/*.cjs` — `gradle-perf`, `cmake-cache`, `product-flavors`, `shared-keystore` (each lazy-loads `expo/config-plugins`).
  - `task-runner/*.cjs` — Zero-dependency interactive TUI, `package.json` auto-discovery, script sync, and PowerShell/Zsh/Bash completions.
- `docs/` — `OPTIMIZATIONS.md`, `CUSTOMIZATION.md`, `MACHINE-SETUP.md`, and `TBD/ENTERPRISE-ROADMAP.md`.
- `test/kit.test.js` — Built-in `node:test` smoke suite.
