# kerf v0.3.0 — End-to-End Demos

Walk through `kerf` on three real target surfaces: Web / Desktop, Expo / React Native, and pure native Android / Kotlin / Nitro.

<a href="../examples/e2e-workbench.html">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/workbench-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/workbench-light.png" />
    <img alt="kerf v0.3.0 Live E2E Workbench preview" src="assets/workbench-light.png" width="100%" />
  </picture>
</a>

---

## Demo 1 — Web / TanStack Start / Electron / Tauri E2E

The committed showcase at [`examples/e2e-workbench.html`](../examples/e2e-workbench.html) is a single self-contained HTML artifact compiled from real `DESIGN.md` tokens and a live `skills-lock.json` v2 manifest — **zero server and zero external requests required**.

### View the Showcase Directly

Open [`examples/e2e-workbench.html`](../examples/e2e-workbench.html) directly in any browser (double-click it or open via your editor/browser) to explore its 4 interactive tabs:

1. **Pipeline & Contrast** — 4-stage design workflow explorer plus a subtractive SVG chart of all 15 WCAG 2.1 contrast pairs across light and dark themes.
2. **Design Studio** — Live token inspector wired to the compiled CSS variables (`prefix: kerf`) with interactive light/dark parity preview.
3. **Perf Gate** — Interactive simulator matching `design-kit/check.cjs` exact exit semantics (`0` PASS, `1` FAIL, `2` UNVERIFIED).
4. **Live Skills & Kit** — Real `skills-lock.json` v2 inventory (7 live GitHub skills) and module/preset browser.

### Recorded Live Command Run

Verified against a synthetic TanStack Start + Vite (`"type": "module"`) project:

| Command | Exit | Key Output |
| --- | --- | --- |
| `node ../bin/cli.js init --preset web --yes --skills web-default,editorial-visuals` | `0` | 6 modules, 32 files written into `tools/kerf/`, 7 upstream skills installed across 5 GitHub tarball downloads |
| `node ./tools/kerf/cli.cjs skills verify` | `0` | `All 7 skill(s) verified.` |
| `node ./tools/kerf/cli.cjs doctor` | `0` | Runtime, detected PM, and `Skills lock: 7 skill(s) verified (.agents/skills)` |
| `node ./tools/kerf/cli.cjs design --target css` | `0` | `Design tokens synced (css, 30 contrast checks passed).` |
| `node ./tools/kerf/cli.cjs design --target css --check` | `0` | `Design tokens verified (css, 30 contrast checks passed).` |
| `node --test ./tools/kerf/design-kit/check.test.cjs` | `0` | `3/3 pass` |

Verified `skills-lock.json` v2 entries from that run:

- `deep-research` (`google-gemini/demolab@5fea8df`, 1 file)
- `design-taste-frontend` (`Leonxlnx/taste-skill@bada7b7`, 3,531 files)
- `impeccable` (`pbakaus/impeccable@a6ee310`, 62 files)
- `make-interfaces-feel-better` (`jakubkrehel/make-interfaces-feel-better@e692f3a`, 10 files)
- `nano-banana-parallax` (`google-gemini/demolab@5fea8df`, 6 files)
- `research-visuals` (`google-gemini/demolab@5fea8df`, 3 files)
- `vercel-web-guidelines` (`vercel-labs/agent-skills@18e8440`, 2 files)

### Reproduce in a Scratch Folder

```bash
mkdir kerf-web-demo && cd kerf-web-demo
npm init -y
node -e "const p=require('./package.json'); p.type='module'; require('fs').writeFileSync('package.json', JSON.stringify(p, null, 2)+'\n');"

# 1. Scaffold the web preset + live upstream skill packs
npx github:Santhan-R/kerf init --preset web --yes --skills web-default,editorial-visuals

# 2. Verify skills lockfile & environment diagnostics
node ./tools/kerf/cli.cjs skills verify
node ./tools/kerf/cli.cjs doctor

# 3. Copy the DESIGN.md template, compile tokens, and verify WCAG 2.1 contrast parity
cp ./tools/kerf/design-kit/DESIGN.template.md DESIGN.md
node ./tools/kerf/cli.cjs design --target css
node ./tools/kerf/cli.cjs design --target css --check

# 4. Run the design-kit performance gate unit tests
node --test ./tools/kerf/design-kit/check.test.cjs
```

> All scaffolded scripts are `.cjs`, so `"type": "module"` stays intact and zero runtime dependencies are added to `package.json`.

---

## Demo 2 — Expo / React Native Mobile

Full mobile engineering & design setup for Expo and React Native apps using `--surface expo-mobile` (alias `default`):

```bash
# 1. Scaffold 19 mobile modules + mobile-default upstream skills
npx github:Santhan-R/kerf init --surface expo-mobile --skills mobile-default

# 2. Inspect host toolchain (SDK, Dev Drive / ReFS, CMake/Ninja, ccache, ADB, skills lock)
node ./tools/kerf/cli.cjs doctor
```

### What `app.plugin.cjs` Wires Automatically

`init` registers `./tools/kerf/app.plugin.cjs` in `app.json`, which composes whichever optimization plugins live in `tools/kerf/plugin/`:

- **`gradle-perf.cjs`** — Gradle 9.x memory/parallel/cache tuning, Kotlin incremental & build cache, unused AGP `buildFeatures` trimming (`aidl`, `renderscript`, `shaders`), and configuration-cache-safe `providers.exec` patching.
- **`cmake-cache.cjs`** — `-DCMAKE_OBJECT_PATH_MAX=1024` plus cross-repo `ccache`/`sccache` launcher injection for both `:app` and native subprojects.
- **`page-size-16k.cjs`** — `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`, `-Wl,-z,max-page-size=16384`, and uncompressed `jniLibs` (`useLegacyPackaging = false`).
- **`size-opt.cjs`** — Fresco GIF/WebP toggles, locale `resourceConfigurations`, packaging excludes, R8 `Log.v/d` stripping, and optional ImageMagick WebP re-encoding.
- **`product-flavors.cjs`** & **`shared-keystore.cjs`** — Device-installed native fingerprint metadata, optional `dev`/`uat`/`prod` flavors, and byte-compared shared `debug.keystore` sync.

### Day-to-Day Mobile Flow

```bash
# Compile DESIGN.md -> Uniwind CSS tokens + JSON with WCAG 2.1 contrast gate
node ./tools/kerf/cli.cjs design --target uniwind
node ./tools/kerf/cli.cjs design --target uniwind --check

# Run static hygiene invariants + parallelized multi-PM pre-commit pipeline
node ./tools/kerf/cli.cjs check --strict
node ./tools/kerf/cli.cjs precommit --dry-run
node ./tools/kerf/cli.cjs precommit

# Build a single-arch release APK, audit binary contents, and benchmark on device
node ./tools/kerf/cli.cjs apk
node ./tools/kerf/cli.cjs audit --apk path/to/app-release.apk
node ./tools/kerf/cli.cjs bench --runs 5
```

(Optional: wrap `metro.config.js` with `withExpoAndroidKitMetro` from `./tools/kerf/metro.cjs`, add `"./tools/kerf/babel.cjs"` to `babel.config.js`, and run `node ./tools/kerf/cli.cjs ios doctor` on macOS after `npx kerf add ios-cli`.)

---

## Demo 3 — Pure Native Android / Kotlin / Nitro

Zero-Expo workflow for Kotlin, bare React Native CLI, or Nitro native module repositories using `--surface native-android` (alias `native`):

```bash
# 1. Scaffold 12 modules without expo/config-plugins
npx github:Santhan-R/kerf init --surface native-android

# 2. Preview idempotent Gradle/CMake patches without touching files
node ./tools/kerf/cli.cjs gradle-patch --dry-run

# 3. Apply patches to android/ (or pass --android-dir <path>)
node ./tools/kerf/cli.cjs gradle-patch

# 4. Run again to confirm idempotency (0 files changed)
node ./tools/kerf/cli.cjs gradle-patch --dry-run
```

`adapter/gradle-native.cjs` directly patches `android/gradle.properties`, `android/build.gradle`, `android/app/build.gradle`, and `android/app/proguard-rules.pro` using the exact same marker-bounded helpers from `gradle-perf`, `cmake-cache`, `page-size-16k`, `size-opt`, and optional `shared-keystore` — with zero dependency on `expo/config-plugins`.

---

## Next Steps

- [**Optimizations Deep-Dive**](OPTIMIZATIONS.md) — Understand every build-speed, binary-size, runtime, and contrast-gate optimization.
- [**Customization & Ownership Guide**](CUSTOMIZATION.md) — Tune copied `.cjs` files safely and merge upstream updates with `kerf diff` / `kerf update`.
- [**Machine Setup & Portability**](MACHINE-SETUP.md) — Configure Dev Drive (ReFS), shared `ccache`, and CI caching across Windows, macOS, and Linux.
