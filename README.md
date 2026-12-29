# kerf

**A shadcn-style, zero-dependency, cross-platform, framework-agnostic & agent-agnostic engineering and design kit.**

[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-0e6346?style=flat-square)](#philosophy)
[![Runtime](https://img.shields.io/badge/runtime-Node%2018%2B%20%7C%20Bun-1642b8?style=flat-square)](#philosophy)
[![Modules](https://img.shields.io/badge/modules-21%20%2850%20templates%29-15528f?style=flat-square)](#module-catalog)
[![Agent Skills](https://img.shields.io/badge/skills-29%20%288%20packs%29-4e586b?style=flat-square)](#agent-skills-kerf-skills)
[![License: MIT](https://img.shields.io/badge/license-MIT-8c4600?style=flat-square)](LICENSE)

Instead of locking build scripts, Gradle patches, design compilers, and agent workflows inside `node_modules`, `kerf` (`v0.3.0`, formerly `expo-android-kit`) copies clean, readable `.cjs` modules and markdown playbooks directly into your repository (default: `tools/kerf/`). **You own the code** — customize any file directly, commit it to git, and pull upstream improvements whenever you want with `diff` and `update`.

CLI aliases: `kerf`, `krf`, `eak` (plus `expo-android-kit` for backward compatibility).

## Live Demo & Showcase

[**Open the interactive workbench**](https://santhan-r.github.io/kerf/) — a standalone HTML demo with no runtime dependencies or external requests. For offline use, download [`examples/e2e-workbench.html`](examples/e2e-workbench.html) and open it locally. See [**docs/DEMO.md**](docs/DEMO.md) for the three end-to-end flows.

<a href="https://santhan-r.github.io/kerf/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workbench-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/workbench-light.png" />
    <img alt="kerf v0.3.0 Live E2E Design Studio & WCAG 2.1 Workbench" src="docs/assets/workbench-light.png" width="100%" />
  </picture>
</a>

> Captured from a real `kerf init --preset web --yes --skills web-default,editorial-visuals` run against a TanStack Start + Vite ESM repo: **30/30 WCAG 2.1 contrast checks** passing across light & dark themes, **3/3 `check.cjs` perf gate tests**, and **7/7 live GitHub skills** verified in `skills-lock.json` v2.

- **Interactive Showcase:** [Open live demo](https://santhan-r.github.io/kerf/) · [HTML source](examples/e2e-workbench.html) (*Pipeline & Contrast*, *Design Studio*, *Perf Gate*, *Live Skills & Kit*)
- **End-to-End Walkthroughs:** [`docs/DEMO.md`](docs/DEMO.md) (Web/TanStack/Electron/Tauri, Expo/React Native, and pure native Android/Kotlin/Nitro)

## Philosophy

Build toolchains, platform APIs, and coding-agent skills shift constantly, and every project has its own flavors, signing, design tokens, and CI rules. Fighting a black-box `node_modules` package slows both humans and agents down.

With `kerf`:
- **Zero runtime dependencies** in `package.json` or `node_modules` — built-in `node:*` modules and global Web `fetch()` only (Node 18+ or Bun).
- **Works in ESM (`"type": "module"`), CJS, and monorepos** — every scaffolded script is `.cjs` so your root `package.json` `"type"` field is never touched.
- **Multi-package-manager** — auto-detects `bun`, `pnpm`, `yarn`, and `npm` from `packageManager` or lockfiles.
- **Safe upstream updates** — LF-normalized SHA-256 `kerf.json` manifests track original hashes so `update` fast-forwards untouched files and never clobbers local customizations.

## Quickstart

Run directly from GitHub right now (or via `npx kerf` once published to npm):

```bash
# Expo / React Native (full build perf, 16 KB page size, size-opt, design kit, hygiene, audit, bench & skills)
npx github:Santhan-R/kerf init --surface expo-mobile --skills mobile-default

# Pure native Android / Kotlin / Nitro / bare RN (direct Gradle/CMake patching, no Expo)
npx github:Santhan-R/kerf init --surface native-android

# Web / TanStack Start / Vite / Next / PWA / Electron / Tauri (design-tokens, design-kit & skills)
npx github:Santhan-R/kerf init --surface web --skills web-default

# Minimal Expo Android perf only (Gradle tuning + CMake ccache + 16 KB page size)
npx github:Santhan-R/kerf init --surface minimal
```

If installed globally (`npm i -g github:Santhan-R/kerf` or from npm), replace `npx github:Santhan-R/kerf` with `kerf` (or `krf`).

> `--surface` and `--preset` are interchangeable; `default` aliases `expo-mobile` and `native` aliases `native-android`. In an interactive TTY without flags, `kerf init` auto-detects the surface & framework — Expo, React Native, `@tanstack/react-start`, Vite, Next, Astro, SvelteKit, Nuxt, Remix, React Router, SolidStart, Electron, Tauri, Capacitor, PWA, or pure Gradle — and prompts you to confirm.

Add individual modules later or customize the target directory:

```bash
# Add modules later (dependencies expand automatically)
npx kerf add task-runner babel-unbarrel ios-cli

# Custom target directory + non-interactive defaults
npx kerf init --preset expo-mobile --dir scripts/kerf --yes
```

Check for upstream improvements and apply them safely:

```bash
npx kerf diff
npx kerf update                   # updates untouched files, preserves customized ones
npx kerf update --write-incoming  # writes <file>.incoming for 3-way merge on conflicts
```

## Module Catalog

21 layered modules (52 template files) grouped by platform responsibility:

### Universal (6)

| Module | Files | What It Does |
| --- | --- | --- |
| `core` | `cli.cjs`, `lib/config.cjs`, `lib/env.cjs`, `lib/pm.cjs`, `lib/reveal.cjs` | Local CLI entrypoint, config/env loaders, multi-PM detection, OSC 8 links & OS file-explorer reveal |
| `task-runner` | `task-runner/*.cjs` (6 files) | Zero-dependency interactive TUI dashboard (`menu`), `package.json` auto-discovery, `--sync`, PowerShell/Zsh/Bash completions |
| `precommit` | `lib/precommit.cjs` | Multi-PM parallelized pre-commit runner (serial `lint:fix`/`format` + parallel typecheck, lint, design, hygiene) |
| `design-tokens` | `design-tokens/index.cjs` | Zero-dependency `DESIGN.md` YAML front-matter compiler, WCAG 2.1 contrast gate & `uniwind`/`css`/`json` emitters |
| `design-kit` | `design-kit/**` (19 files) | 4-stage design-system workflow, `PRECEDENCE.md`, focused surface-aware references (`craft-toolbox.md`, `mobile-motion-stack.md`, `web-inspiration.md`, `web-motion-stack.md`, `media-3d-stack.md`), `DESIGN.md` & brief templates, and `check.cjs` perf gate + tests |
| `skills` | `skills/sync.cjs` | Local agent-skills integrity verifier (`cli.cjs skills [status\|list\|verify]`) against `skills-lock.json` |

### Android / Gradle (8)

| Module | Files | What It Does |
| --- | --- | --- |
| `android-cli` | `lib/adb.cjs`, `lib/cache.cjs`, `lib/fingerprint.cjs`, `lib/tools.cjs`, `lib/build-log.cjs` | ADB, APK reuse, native fingerprinting, compiler tools and [local build history](docs/ANDROID-BUILDS.md) |
| `gradle-perf` | `plugin/gradle-perf.cjs` | Gradle 9.x tuning, Kotlin incremental/cache, unused AGP `buildFeatures` trimming & `providers.exec` config-cache patch |
| `cmake-cache` | `plugin/cmake-cache.cjs` | `-DCMAKE_OBJECT_PATH_MAX=1024` + `ccache`/`sccache` launcher injection for `:app` and native subprojects |
| `page-size-16k` | `plugin/page-size-16k.cjs` | Android 16 KB memory page-size CMake flags and uncompressed `jniLibs` packaging helper |
| `shared-keystore` | `plugin/shared-keystore.cjs` | Byte-compared sync of shared `debug.keystore` into `android/app/debug.keystore` |
| `size-opt` | `plugin/size-opt.cjs` | Fresco GIF/WebP toggles, locale `resourceConfigurations`, packaging excludes, R8 `Log.v/d` stripping & WebP re-encoding |
| `audit` | `lib/audit.cjs` | Post-build APK/AAB zip, Metro sourcemap, R8 `mapping.txt` & `aapt2` locale analyzer with JSON baseline & CI budget gate |
| `bench` | `lib/bench.cjs` | Physical-device release benchmark runner: cold-start TTID, `dumpsys gfxinfo` frame jank & `dumpsys meminfo` snapshots |

### React Native / JS (3)

| Module | Files | What It Does |
| --- | --- | --- |
| `babel-unbarrel` | `babel.cjs` | Extensible Metro/Babel barrel un-barreler (`lucide-react-native`, `lucide`, `@expo-google-fonts/*`, `lodash`, `date-fns`, custom map) |
| `metro-perf` | `metro.cjs` | Metro config wrapper enforcing `inlineRequires: true` and standard non-runtime `blockList` exclusions |
| `hygiene` | `lib/hygiene.cjs` | Static invariant checker (`cli.cjs check [--strict]`): hard errors (RN `Image`, font barrels, validator policy) & warnings |

### iOS / Xcode (1)

| Module | Files | What It Does |
| --- | --- | --- |
| `ios-cli` | `lib/ios.cjs` | Cross-platform-safe iOS/Xcode environment diagnostics, simulator listing & DerivedData cleanup (`cli.cjs ios`) |

### Framework Adapters (3)

| Module | Files | What It Does |
| --- | --- | --- |
| `expo-plugin` | `app.plugin.cjs` | Unified Expo config plugin composing whichever Android optimization plugins are installed |
| `product-flavors` | `plugin/product-flavors.cjs` | Device-installed native fingerprint metadata + optional `dev`/`uat`/`prod` flavors and byte-compared flavor resources |
| `gradle-native` | `adapter/gradle-native.cjs` | Framework-agnostic direct Gradle/CMake patcher for pure Kotlin/Android/Nitro/bare RN projects (`cli.cjs gradle-patch`) |

## Agent Skills (`kerf skills`)

Manage upstream GitHub agent skills with zero external dependencies (pure-JS tar/gzip extraction, HTTPS `fetch()`, no `tar` CLI needed) and deterministic `skills-lock.json` **v2** tracking:

```bash
kerf skills list                                    # Inspect 29 catalog skills + lockfile status
kerf skills packs                                   # Show 9 packs: mobile-default, default, mobile-motion, design-craft, editorial-visuals, 3d-production, motion-video, expo-ui, web-default
kerf skills add mobile-default                      # Install pack into .agents/skills/ (caches shared repo tarballs)
kerf skills add editorial-visuals                   # Optional: research-visuals, deep-research, nano-banana-parallax
kerf skills add 3d-production                       # Optional: img2threejs + 6 curated blender-skills
kerf skills add motion-video                        # Optional: remotion, emil, video-shotcraft, hyperframes & 3 iart skills
kerf skills add owner/repo:path/to/skill            # Install ad-hoc GitHub skill (supports @ref too)
kerf skills add design-craft --skills-dir .claude/skills
kerf skills update                                  # Refresh installed skills from upstream
kerf skills status                                  # Verify local hashes against skills-lock.json
```

Pass `--dry-run` or `--force` as needed. Set `GITHUB_TOKEN` / `GH_TOKEN` to raise GitHub API rate limits (falls back gracefully to the configured ref if offline or rate-limited).

## Design Kit & Token Pipeline

`design-kit` + `design-tokens` provide a 3-layer, agent-agnostic design engineering workflow centered on a single executable source of truth (`DESIGN.md`):

1. **Layer A — Upstream Specialist Skills** installed into `.agents/skills/` and governed by `design-kit/PRECEDENCE.md`.
2. **Layer B — Executable 4-Stage Pipeline**:
   `DESIGN.md` (YAML front-matter) → zero-dependency Node/Bun compiler (`design-tokens/index.cjs`) → automatic **WCAG 2.1 contrast gate** → idempotent **`uniwind` / `css` / `json` emitters** (with `--check` drift detection) → **`check.cjs`** physical release-build performance gate (`0` PASS, `1` FAIL, `2` UNVERIFIED).
3. **Layer C — Focused Surface-Aware References** (`design-kit/references/`), indexed by `resources.md`:
   - `craft-toolbox.md` *(all surfaces)* — Fontshare/mono rotation matrix (anti-slop), 4 palette mood recipes, `Realtime Colors`/`Pastel` + WCAG 2.1 gate, icon variety, and `SnapDOM` web visual QA.
   - `mobile-motion-stack.md` *(`expo-mobile | mobile-rn | native-android | native-ios` Stage 3)* — Tier 1–3 native choreography stack (Reanimated 4, RNGH 3, TrueSheet, morphicons, radial theme transitions, expo-glass-effect, haptics), 8 signature mobile recipes, spring intent tokens, and `useReducedMotion()` + `check.cjs` guardrails.
   - `web-inspiration.md` *(`web | pwa | electron | tauri` Stage 1)* — inspiration galleries by archetype.
   - `web-motion-stack.md` *(`web | pwa | electron | tauri` Stage 3)* — Tier 1–3 web animation/canvas/3D/audio stack with dynamic `import()`, zero idle CPU, and `prefers-reduced-motion` guardrails.
   - `media-3d-stack.md` *(on-demand only)* — offline 3D stills (Sculta, Bob, Blender), procedural Web 3D (`img2threejs`, Three.js, Lume), and launch video/explainer tooling.

```bash
node ./tools/kerf/design-tokens/index.cjs --design DESIGN.md --target uniwind
node ./tools/kerf/design-tokens/index.cjs --design DESIGN.md --target css --out-css src/global.css --out-json src/lib/design-tokens.json
node ./tools/kerf/design-tokens/index.cjs --design DESIGN.md --target json --out-json src/lib/design-tokens.json
node ./tools/kerf/design-tokens/index.cjs --design DESIGN.md --target uniwind --check
node --test ./tools/kerf/design-kit/check.test.cjs
node ./tools/kerf/design-kit/check.cjs perf-report.json
```

## Local CLI Usage (After `init`)

`init` wires scripts into `package.json` using `bun --no-env-file` (for Bun repos) or `node` (for pnpm/yarn/npm repos):

```bash
bun run s                             # Interactive TUI task runner (or: pnpm run s / npm run s)
bun run android                       # Build/cache-hit/skip, install, launch & start Metro
bun run android:explain               # Inspect what the next run would do
bun run android:metro                 # Metro only, using the same APP_ENV (Expo)
bun run android:history --last        # Summarize the last build for a teammate or agent
bun run android --profile             # Include a local profile if Gradle runs
bun run android:usb                   # Physical USB with adb reverse
bun run build:apk                     # Single-arch arm64-v8a release APK
node ./tools/kerf/cli.cjs apk --aab   # Signed/minified Play Store AAB
bun run build:dev-apk                 # Cached Dev Client APK
bun run android:doctor                # SDK, Dev Drive, CMake/Ninja, ccache, APK cache, ADB
bun run android:check                 # Static hygiene invariants (--strict for CI)
bun run android:audit                 # APK/AAB zip, sourcemap, R8 & locale analyzer
bun run android:bench                 # Device TTID, gfxinfo jank & meminfo benchmark
bun run android:patch                 # Direct Gradle/CMake patcher (native-android preset)
bun run ios:doctor                    # iOS/Xcode diagnostics, simulators & DerivedData (macOS)
bun run design:sync                   # Compile DESIGN.md tokens with WCAG contrast gate
bun run design:check                  # Verify token outputs & WCAG contrast without writing
bun run design:test                   # Run design-kit check.test.cjs perf-gate unit tests
bun run precommit                     # Parallelized multi-PM pre-commit pipeline
bun run skills:verify                 # Verify local agent skills against skills-lock.json
bun run clean:native                  # Reclaim build artifacts while preserving prebuilts & ccache
bun run android:stop-daemons          # Stop Gradle daemons (--all for lingering Gradle/Kotlin daemons)
```

## Backward Compatibility

Existing **`expo-android-kit`** installations continue to work seamlessly without migration or duplicate manifests:
- `findManifest()` auto-discovers legacy `tools/android-kit/kit.json` (plus `scripts/android-kit/`, `.android-kit/`, `tools/kerf/`, `scripts/kerf/`, `.kerf/`).
- `diff`, `update`, and `add` update the existing manifest in place.
- Module alias `babel-lucide` → `babel-unbarrel`, preset aliases `default` → `expo-mobile` and `native` → `native-android`, and bin aliases `eak` / `expo-android-kit` remain supported.

## Documentation

- [**Investigating Slow Android Builds**](docs/ANDROID-BUILDS.md) — Read-only `--explain`, local per-checkout JSONL `history`, unified-env `metro`, and Gradle `--profile` diagnostics.
- [**End-to-End Demos**](docs/DEMO.md) — Web/TanStack/Electron/Tauri live workbench walkthrough, Expo/RN mobile flow, and pure native Android/Kotlin/Nitro Gradle patching.
- [**Optimizations Deep-Dive**](docs/OPTIMIZATIONS.md) — Cross-repo `ccache`, AGP feature trimming, 16 KB page size, APK size optimization, Metro/Babel performance, audit/bench, and WCAG token gating.
- [**Customization & Ownership Guide**](docs/CUSTOMIZATION.md) — Editing copied files safely, customizing Gradle/flavors/size-opt/Metro/Babel/TUI/precommit, and merging upstream updates with `diff` / `update`.
- [**Machine Setup & Portability**](docs/MACHINE-SETUP.md) — Windows 11 Dev Drive (ReFS), environment variables, Defender exclusions, macOS, Linux, and CI.

## License

[MIT](LICENSE)
