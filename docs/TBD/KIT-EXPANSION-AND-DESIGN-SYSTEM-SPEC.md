# Cross-Platform, Framework-Agnostic & Agent-Agnostic Kit Expansion Blueprint

> **Origin:** Full, uncompacted context captured from the comparison & design-kit architecture thread started in `saathi-expo-user` (2026-12-24), covering `saathi-expo-user` (`E:\thayansh\SaathAi\saathi-expo-user`), `sbkm-expo-vendor` (`E:\sabkamart\sbkm-expo-vendor`), `expo-android-kit` (`E:\Pers\expo-android-kit`), and the shared ChatGPT resource thread (`https://chatgpt.com/share/6b2cb713-00a8-83ee-9324-4409504e0c94`).
>
> **Goal:** Evolve `expo-android-kit` into a renamed, agent-agnostic, framework-agnostic, cross-platform modular kit (Expo, React Native CLI, Nitro UI, native Kotlin/Android, native Swift/iOS, Web) that includes both engineering/build infrastructure AND an executable, high-taste `DESIGN.md` design kit + live upstream agent-skills CLI installer — then roll it back out into `saathi-expo-user`, `sbkm-expo-vendor`, and future apps.

---

## 1. Complete Cross-Repo Audit (`saathi-expo-user` vs `sbkm-expo-vendor` vs `expo-android-kit`)

### Side-by-Side Comparison

| Area | `saathi-expo-user` | `sbkm-expo-vendor` |
| --- | --- | --- |
| **Expo / RN / React** | `~58.1.1` / `0.88.1` / `19.3.0` | `~58.1.4` / `0.88.2` / `19.3.0` |
| **Package Manager** | `pnpm` | `bun` (with `--no-env-file` on custom scripts) |
| **Typecheck / Lint / Format** | `tsgo` (`@typescript/native-preview`), `oxlint`, `oxfmt`, ESLint config (`eslint-config-expo`) | Bun built-ins via `bunfig.toml`: `bun check` (TS `7.1.2`), `bun lint --type-aware`, `bun fmt` |
| **Pre-commit Pipeline** | Sequential `lint:fix && format && typecheck && lint && format:check && check:health` | Parallelized `scripts/precommit.js`: serial mutating phase, then parallel `design:check`, `lint --type-aware --type-check`, `fallow` |
| **Health / Boundaries** | `fallow` `^3.53.0` (4-zone rules) | `fallow` `^3.58.0`, same 4-zone rules + broader `ignoreFindings` for shared `lib/` helpers |
| **Build Tooling (`eak`)** | Ad-hoc scripts in `scripts/` (`build-apk.js`, `build-dev-apk.js`, `clean-native.js`, `ensure-android-tools.js`) + standalone `withAndroidCMakeObjectPathMax.js` | Full 12-module `expo-android-kit` v0.2.0 copied into `tools/android-kit/` with SHA-256 manifest `kit.json` |
| **App Config** | Static `app.json` | `app.json` + dynamic `app.config.js` (loads `.env.<APP_ENV>`, per-env suffixes & Firebase files) |
| **Build Cache Provider** | None | `expo-build-disk-cache` configured in `app.json` |
| **Native Plugins** | `withAndroidNotificationManifestOverrides`, `withAndroidCMakeObjectPathMax` | `tools/android-kit/app.plugin.cjs` + `withAndroidNotificationManifestOverrides` + `plugins/withAndroid16KbPageSize.js` |
| **Design System Source** | Hand-edited `src/global.css` + AniUI primitives | `DESIGN.md` YAML front matter -> `scripts/design-tokens.js` -> generates `src/lib/design-tokens.json` + `src/global.css`, gated by `design:check` |
| **Extra Native Stack** | Core Expo + Reanimated + TrueSheet + FlashList + `sonner-native` | Nitro Modules (`nitro-modules`, `nitro-google-signin`, `nitro-theme-transition` w/ patch, `nitro-version-check`), Firebase (`app` + `messaging`), `react-native-mmkv` v4, `react-native-better-maps`, `zod` v4, `@expo-google-fonts/*`, `expo-updates`, `expo-secure-store`, `expo-location`, `expo-local-authentication`, `expo-screen-capture`, `expo-notifications` |
| **Exact Pins / Patches** | None | `"sonner-native": "0.27.0"` pinned (0.28.0 SSR TDZ crash) + `patchedDependencies` for `react-native-nitro-theme-transition@1.2.0` |

### Optimizations Already Proven in `sbkm-expo-vendor` (Candidates to Standardize in the Kit)

1. Cross-repo portable `ccache` v4.14.4 + PCH caching (`cmake-cache.cjs`, `tools.cjs`, `CCACHE_NOHASHDIR=true`, `CCACHE_BASEDIR`).
2. Gradle 9.x tuning & AGP trimming (`gradle-perf.cjs` — Kotlin incremental/cache, disable unused `aidl`/`renderscript`/`shaders`, config-cache-safe `providers.exec` patch, `--no-watch-fs` on Windows ReFS Dev Drives).
3. Flavor-invariant prebuild & device-installed fingerprint skip (`fingerprint.cjs`, `adb.cjs`).
4. Bounded APK LRU cache (`cache.cjs` — per-bucket cap 2 APKs + global cap 2048 MB).
5. **16 KB Android page-size plugin** (`plugins/withAndroid16KbPageSize.js` — `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`, `-Wl,-z,max-page-size=16384`, `useLegacyPackaging = false`) -> **not yet in `expo-android-kit`, must be ported!**
6. Release size optimizations (`size-opt.cjs` — Fresco GIF/WebP toggles, locale `resourceConfigurations`, packaging excludes, R8 `Log.v`/`d` stripping, drawable WebP re-encoding, `--aab`).
7. Bundle & Metro optimizations (`babel.cjs` un-barreler + `metro.cjs` `inlineRequires: true` + `blockList`).
8. Static hygiene, post-build audit & physical-device release benchmark (`hygiene.cjs`, `audit.cjs`, `bench.cjs`).
9. `expo-build-disk-cache` local build caching.
10. **Parallelized `precommit.js`** (`sbkm-expo-vendor/scripts/precommit.js`) -> **not yet in `expo-android-kit`, must be generalized & added!**

### Current `expo-android-kit` Working-Tree State (as of 2026-12-24)

- Original 7 committed modules: `core`, `gradle-perf`, `cmake-cache`, `product-flavors`, `shared-keystore`, `babel-lucide`, `task-runner`.
- 5 newer modules currently **uncommitted** in `E:\Pers\expo-android-kit`: `size-opt`, `metro-perf`, `hygiene`, `audit`, `bench` (plus `templates/lib/reveal.cjs` and updated `bin/cli.js`, `src/registry.js`, `src/scaffold.js`, `test/kit.test.js`).
- `README.md` still only documents the original 7 modules.
- **First clean milestone:** Commit these 5 modules + tests as a clean `v0.2.0` checkpoint before beginning the framework-agnostic/cross-platform expansion & rename.

---

## 2. Diagnosis of `sbkm-expo-vendor/design-toolkit/` — Why Agents Don't Utilize It Well for `DESIGN.md`

Auditing every `SKILL.md` in `E:\sabkamart\sbkm-expo-vendor\design-toolkit`, `docs/design/README.md`, `DESIGN.md`, and `AGENTS.md` revealed 4 exact failure modes:

1. **The 9 role files are 4-line generic summaries, not executable workflows.**
   Every role except `performance-engineering` (`design-director`, `design-research`, `design-engineering`, `mobile-design-engineering`, `design-review`, `motion-design`, `animation-production`, and almost all of `3d-production`) is a single ~60-word paragraph of abstract advice ("Define the user, most frequent action and most expensive mistake..."). No output schemas, no step-by-step protocol, no commands, no contrast math, no templates.
2. **There is zero "Stage 0: Brief -> `DESIGN.md`" authoring pipeline.**
   The toolkit assumes `DESIGN.md` already exists and only checks screens or perf against it. Nothing guides an agent from raw product idea -> visual exploration -> typography & palette engineering -> contrast verification -> emitting a bespoke `DESIGN.md`.
3. **Conflicting instructions across 13 skills + 9 toolkit roles with no conflict-resolution precedence.**
   - `design-taste-frontend` is web/HTML/CSS-oriented (`index.html`, `style.mjs`, `look.mjs`, `.ts-button`).
   - `expo-native-ui` and `expo-design-system` push iOS HIG / Material 3 / `@expo/ui` / `src/theme/`.
   - Actual mobile projects use Uniwind + `DESIGN.md` + AniUI + TrueSheet (or Compose / SwiftUI / Tailwind web).
   Without an explicit precedence matrix, agents suffer context dilution and regress to generic AI UI.
4. **The 74 bookmarks from the ChatGPT thread mix 4 unrelated domains.**
   ~55 of the 74 resources are web inspiration galleries, web/canvas animation libraries, or video/3D pipelines — only ~10 are actual UI design agent skills. Dumping all of them into everyday UI context creates noise instead of better `DESIGN.md` decisions.

---

## 3. Complete Uncompacted Resource Inventory (From Shared ChatGPT Thread `6b2cb713-00a8-83ee-9324-4409504e0c94`)

### A. User-Requested Core Upstream Agent Skills (Installable via CLI directly into `.agents/skills/` from OG sources)

| CLI Short Name | Installed Folder | Verified OG GitHub Source | Subpath | Notes |
| --- | --- | --- | --- | --- |
| `taste` | `design-taste-frontend` | `Leonxlnx/taste-skill` | `skills/taste-skill` | Includes `subskills/` (15 specialists: `operations`, `index`, `workspace`, `data-picture`, `type`, `print`, `objects`, `image-direction`, `photographic`, `space`, `illustrate`, `brand-mark`, `character`, `mascot`, `signal`), `references/`, `scripts/` |
| `imagegen-mobile` | `imagegen-frontend-mobile` | `Leonxlnx/imagegen-skills` | `skills/imagegen-frontend-mobile` | Moved from `taste-skill` into dedicated `Leonxlnx/imagegen-skills` repo; image-only concept/flow art direction |
| `expo-animation` | `expo-animation` | `expo/skills` | `plugins/expo/skills/expo-animation` | Co-authored with Emil Kowalski; Reanimated 4 / Gesture Handler / Expo Router / haptics / frequency gate |
| `expo-design-system` | `expo-design-system` | `expo/skills` | `plugins/expo/skills/expo-design-system` | Token systems, `references/audit.md`, `references/native-slop.md` (20 AI mobile anti-patterns) |
| `expo-native-ui` | `expo-native-ui` | `expo/skills` | `plugins/expo/skills/expo-native-ui` | HIG + Material 3, `@expo/ui`, semantic colors, safe areas, controls, icons, visual effects, WebGPU |

### B. Additional AI Design & Engineering Skills from ChatGPT Thread (Optional CLI Packs)

- **Impeccable** — `https://impeccable.style/` (design critique, refinement, visual quality; Codex/agent skill support)
- **Make Interfaces Feel Better** — `https://github.com/jakubkrehel/make-interfaces-feel-better` (subtle interaction & component craft)
- **Emil Design Engineering** — `https://github.com/emilkowalski/skills` (web + mobile motion design principles)
- **Vercel Web Interface Guidelines / Agent Skills** — `https://github.com/vercel-labs/web-interface-guidelines` & `https://github.com/vercel-labs/agent-skills`
- **UI Skills** — `https://github.com/ui-skills` (design engineering decisions)
- **Anti UI Slop (Uizze)** — `https://uizze.com/` (real-world UI references & agent integration)
- **Remotion Skills** — `https://github.com/remotion-dev/skills` (programmatic video agent skills)
- **ThinkUI** — `https://thinkui.xyz` (unverified in thread — verify before adding to catalog)
- **Superdesign** — `github.com/superdesigndev/...` (AI design agent / concept exploration)
- **iart Motion Skills** — 56 motion graphics skills (from Japanese roundup)
- **Blender Skills & Blender MCP** — AI-controlled 3D modeling/rigging/animation workflows (from Japanese roundup)

### C. Web & UI Inspiration Galleries (Stage 1 Exploration Reference Only)

- **Godly** — `https://godly.website` (experimental/award-winning websites)
- **Recent Design** — `http://recent.design` (contemporary web design gallery)
- **Landdding** — `https://landdding.com` (contemporary landing page inspiration)
- **The Internet Designs** — `https://theinternetdesigns.com` (curated UI from X & Pinterest)
- **Wonderlist** — `https://wonderlist.design` (Figma website designs)
- **RecordMee / RecordMee Design** — `http://recordmee.com`, `http://design.recordmee.com`
- **Scrolltide** — `https://scrolltide.co` (`/shaders`, `/components`, `/ui`)
- **DesignBookmark Motion** — `https://designbookmark.com/m` (animated UI components with code)
- **Motionin.design** — `https://motionin.design` (interactive sections & scroll choreography)
- **Modulify / Templates** — `https://modulify.ai`, `https://modulify.ai/templates`
- **Wedoflow** — `https://wedoflow.com`
- **Slidshift** — `https://slidshift.com` (presentation & slide design)
- **Lounchpad** — `http://skill.lounchpad.com` (unverified in thread)

### D. Typography, Color, Icons & Visual Utility Tools (Stage 1–2 Token Crafting)

- **Fontshare** — `https://fontshare.com` (high-quality free typefaces)
- **Font In Logo** — `http://fontinlogo.com` (brand typography research)
- **Realtime Colors** — `https://realtimecolors.com` (live color & typography preview on UI)
- **Pastel** — `https://github.com/sharkdp/pastel` (CLI color palette generation & contrast math)
- **Maple Mono** — `https://github.com/subframe7536/maple-font` (rounded monospace with ligatures)
- **Recursive** — `https://github.com/arrowtype/recursive` (variable font for code & UI)
- **0xProto** — `https://github.com/0xType/0xProto` (high-legibility programming font)
- **Neat Icons** — `https://neaticons.com` (8,832 icons across 6 styles)
- **Animated Icons** — `https://github.com/pqoqubbw/icons`
- **ItsHover** — `https://github.com/itshover/itshover` (263 hover-animated icons)
- **Fluent Emoji** — `https://github.com/microsoft/fluentui-emoji`
- **Pattern Craft** — `https://github.com/megh-bari/pattern-craft` (custom visual patterns)
- **CSS Doodle** — `https://github.com/css-doodle/css-doodle` (procedural CSS art/backgrounds)
- **SnapDOM** — `https://github.com/zumerlab/snapdom` (capture DOM elements as PNG/SVG for visual QA)

### E. Component Collections & Interactive Web/Canvas Animation Libraries (Track: Web / Showcase)

- **AffectUI** — `https://github.com/flohoeller/affectui` / `https://affectui.com`
- **beUI** — `github.com/starc007/ui-components` (copy-owned animated React components)
- **React Bits** — interactive animated React components
- **Transitions.dev** — tuned UI transitions
- **Motion** — `https://github.com/motiondivision/motion`
- **Anime.js** — `https://github.com/juliangarnier/anime`
- **Lottie Web** — `https://github.com/airbnb/lottie-web`
- **Two.js** — `https://github.com/jonobr1/two.js`
- **Konva** — `https://github.com/konvajs/konva`
- **TweenJS** — `https://github.com/CreateJS/TweenJS`
- **Shifty** — `https://github.com/jeremyckahn/shifty`
- **Ola** — `https://github.com/franciscop/ola`
- **Lume** — `https://github.com/lume/lume` (GPU 3D web)
- **Tone.js** — procedural audio/sound effects

### F. Programmatic Video, Motion Graphics & 3D Production (Track: Video / 3D / Showcase)

- **Remotion Skills** — `https://github.com/remotion-dev/skills`
- **Motion Canvas** — `https://github.com/motion-canvas/motion-canvas`
- **Manim / ManimGX** — `https://github.com/ManimCommunity/manim`
- **Gifenc** — `https://github.com/mattdesl/gifenc`
- **Shotreel** — `https://shotreel.app` (looping showcase videos from images)
- **OpenMotion**, **Video ShotCraft**, **Bang Motion**, **Brag**, **Anatomy**, **EffectCraft**, **HyperFrames**, **RAEA**, **img2threejs**, **Blender MCP**, **Blender Skills**
- **3D Offline Production (already in `sbkm-expo-vendor`)**: Sculta (`https://github.com/wrong-nebula/sculta`), Bob (`https://github.com/Bndrwe/bob`)
- **Gemini-specific (separate note in thread)**: Gemini DemoLab, Gemini Skills, Gemini API CLI

---

## 4. Target Architecture for the Upgraded Design Kit (3 Layers)

### Layer A — Upstream Specialist Skills Installer (`<cli> skills ...`)
- Zero-dependency native GitHub fetcher (downloads tarball/commit via `codeload.github.com` + GitHub API, extracts only the target skill subdirectory including `references/`, `subskills/`, `scripts/` into `.agents/skills/<name>/`, writes `skills-lock.json` v2 with `commit`, `computedHash`, `source`, `skillPath`).
- Configurable skills directory (`--skills-dir`, default `.agents/skills`) so it remains **agent-agnostic** (works with Codex, Claude Code, Antigravity, Cursor, OpenCode, etc.).
- Packs:
  - `mobile-default`: `taste`, `imagegen-mobile`, `expo-animation`, `expo-design-system`, `expo-native-ui`
  - `design-craft`: `impeccable`, `make-interfaces-feel-better`, `ui-skills`, `vercel-web-guidelines`
  - `motion-video`: `remotion-skills`, `emil-skills`
  - `expo-ui`: `uniwind`, `truesheet-usage` (if upstream sources verified)

### Layer B — Executable 4-Stage `DESIGN.md` Pipeline (`design-kit` + `design-tokens` modules)

1. **Stage 1: Discovery & Visual Exploration (`docs/design/brief.md` + Concepts)**
   - Structured brief template: user persona, top 3 recurring tasks, most expensive mistake, density tier (calm / balanced / high-density utility), platform target (`mobile-expo` | `mobile-native` | `web`).
   - Concrete execution protocol: invoke `imagegen-frontend-mobile` (mobile) or `design-taste-frontend` (web) to produce **2–3 genuinely distinct directions** (palette mood, typography pairing, layout rhythm) before writing tokens.
   - Explicit anti-slop banlist enforced as a checklist (`native-slop.md` + `taste` bans).
2. **Stage 2: Token Engineering & `DESIGN.md` Compiler (`design-tokens.cjs`)**
   - Standardized YAML front matter schema in `DESIGN.md` (colors light/dark, typography roles + weights + sizes, spacing + touch targets, radii, motion tokens).
   - **Zero-dep Node + Bun compatible** parser/compiler (no Bun-only `Bun.YAML.parse` lock-in — works on Node 18+ AND Bun!).
   - Pluggable target emitters:
     - `--target uniwind` -> `src/global.css` (`@variant light`/`dark`) + `src/lib/design-tokens.json`
     - `--target css` / `tailwind` -> `tokens.css` + `tokens.json`
     - `--target compose` / `swiftui` (future native emitters)
   - **Built-in WCAG / APCA contrast gate** inside `design:check`: computes contrast ratios for `ink`/`muted`/`brand`/`danger` on `canvas`/`surface` and `onAction` on `action`/`depth` in both light and dark modes, failing CI/precommit on regressions or mismatched light/dark keys.
3. **Stage 3: Platform Implementation Bridge (Conflict-Resolution Precedence Matrix)**
   - Injected/linked clearly from project `AGENTS.md`:
     - `DESIGN.md` owns canonical colors, typography, spacing, radii (overrides every skill's default palette/fonts).
     - `design-taste-frontend` (+ `design-craft` pack) owns hierarchy, restraint, operational states, anti-slop — with explicit mobile translation rules (skip HTML/CSS-only scripts in RN/native).
     - `expo-native-ui` + `expo-design-system` (or native HIG/M3) own native controls, safe areas, keyboard avoidance, platform ergonomics.
     - `expo-animation` owns the "should it animate?" frequency gate, UI-thread rules, springs, interruptions, reduced motion.
4. **Stage 4: Live Sandbox & Verification Gate (`Design Studio` + `check.mjs` + `handoff.md`)**
   - Framework-agnostic perf threshold checker (`check.mjs` + `check.test.mjs`) + structured `handoff.md`.
   - Reusable starter template/spec for a live light/dark **Design Studio** sandbox screen to visually verify all tokens, states (empty/loading/error/disabled/pressed), narrow widths, enlarged text, and physical-device metrics.

### Layer C — On-Demand Curated Resource Catalog (`references/resources.md`)
- Organized by track (Web Inspiration, Typography & Color, Web Motion/Canvas, Video/3D/Blender) — loaded **only** during Stage 1 exploration or showcase/video tasks, never bloating everyday UI implementation prompts.

---

## 5. Target Modular, Framework-Agnostic & Cross-Platform Kit Structure

### Naming Candidates (To Finalize Later — Repo Can Be Renamed Cleanly Anytime)
- `devrig` (`rig`) — recommended
- `craftkit` (`ckit`)
- `forgekit` (`fkit`)
- `stackkit` (`skit`)
- `basekit` (`bkit`)

### Layered Module Registry

```text
Universal (any repo: Expo, RN CLI, Nitro, Kotlin, Swift, Web)
  core              CLI dispatcher, PM detection, env, cache, OS reveal
  task-runner       Interactive TUI menu + PowerShell/Zsh/Bash completions
  precommit         Parallel phase runner (mutating -> concurrent checks)
  design-tokens     Zero-dep DESIGN.md YAML compiler (uniwind/css/native) + WCAG contrast gate
  design-kit        4-stage DESIGN.md workflow, precedence matrix, handoff, check.mjs, resource catalog
  skills            Zero-dep upstream GitHub skill fetcher -> .agents/skills/ + skills-lock.json

Android / Gradle (Expo-agnostic: Kotlin, Nitro, RN CLI, Expo)
  android-cli       adb, wifi, fingerprint, APK LRU cache, audit, bench
  gradle-perf       Gradle 9.x tuning, Kotlin cache, AGP trimming
  cmake-cache       Portable ccache + CMAKE_OBJECT_PATH_MAX
  page-size-16k     16 KB Android page-size alignment (ported from sbkm-expo-vendor)
  shared-keystore   Byte-compared shared debug.keystore
  size-opt          Fresco toggles, locales, packaging excludes, R8 log strip, WebP, AAB

React Native / JS (Expo + RN CLI + Nitro)
  babel-unbarrel    Extensible barrel un-barreler (lucide, fonts, lodash, date-fns)
  metro-perf        inlineRequires + non-runtime blockList
  hygiene           Static invariant checker (expo-image, font barrels, validator policy, SVGs)

iOS / Xcode (Next Phase, Expo-agnostic)
  ios-cli           simctl/devicectl helpers, DerivedData hygiene, IPA audit
  ios-cache         ccache for C++/ObjC++ pods & Nitro modules

Framework Adapters (Thin Glue)
  expo-plugin       app.plugin.cjs + product-flavors wiring android/* (and future ios/*) into Expo CNG
  gradle-native     Direct Gradle/CMake patcher for pure Kotlin / Nitro / RN CLI (zero expo/config-plugins dep)
```

### Presets
- `expo-mobile`: `core`, `task-runner`, `precommit`, `design-tokens`, `design-kit`, `android-*`, `babel-unbarrel`, `metro-perf`, `hygiene`, `expo-plugin` (+ interactive/flag skills install)
- `native-android`: `core`, `task-runner`, `android-*`, `gradle-native` (zero JS/Expo deps)
- `web`: `core`, `task-runner`, `precommit`, `design-tokens`, `design-kit` (+ web skills)
- `minimal`: `core`, `gradle-perf`, `cmake-cache`

### Rollout Order
1. Commit the 5 uncommitted modules in `E:\Pers\expo-android-kit` as a clean `v0.2.0` checkpoint.
2. Refactor `src/registry.js`, `src/scaffold.js`, `bin/cli.js` into the layered universal + platform + adapter model (keeping zero runtime deps, `.cjs` templates, SHA-256 `kit.json`, backward compatibility).
3. Add `page-size-16k`, `precommit`, `design-tokens` (Node+Bun YAML + WCAG contrast gate + multi-target emitters), `design-kit` (4-stage workflow + precedence matrix + curated resource catalog + `check.mjs`), and `skills` (zero-dep OG GitHub fetcher + `skills-lock.json` v2).
4. Add `gradle-native` adapter for pure Kotlin / Nitro / RN CLI projects (plus iOS module scaffolding hooks).
5. Verify with full `node --test test/*.test.js` suite and real end-to-end test in a temp dir.
6. Roll out the finished kit into `saathi-expo-user` (and sync `sbkm-expo-vendor`).
