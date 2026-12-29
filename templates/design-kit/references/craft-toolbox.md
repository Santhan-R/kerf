# Craft Toolbox — Active Anti-Slop Engine (All Projects)

> **Usage rule:** Active across **Stage 1, Stage 2, and Stage 4** for **all** surfaces (`expo-mobile`, `native-android`, `native-ios`, `web`, `pwa`, `electron`, `tauri`). Prevents unrelated apps from collapsing into identical Inter + Lucide + violet-SaaS clones.

---

## 1. Typography Rotation Matrix

**Do NOT reuse the same default `Inter` + `Plus Jakarta Sans` pairing across unrelated apps.** Pick a distinct pairing matched to the product's archetype and rotate consciously between projects.

All primary recommendations below are free commercial **Fontshare** families (`https://fontshare.com`), paired with craft variable/monospace faces for IDs, pricing, code, and tabular telemetry:

| Product Archetype | Display / Heading | Body / UI Sans | Mono / Tabular Numerals | Character & Notes |
| --- | --- | --- | --- | --- |
| **Operational Utility** (POS, logistics, inventory, field ops) | **General Sans** | **Switzer** | **0xProto** | Crisp x-height, zero decorative curl, high outdoor legibility at compact sizes. |
| **Editorial / Reading** (docs, publishing, research, content) | **Boska** | **Ranade** | **Maple Mono** | High-contrast serif warmth paired with calm reading proportions. |
| **Developer / Desktop Tool** (Tauri, Electron, CLI dashboards) | **Cabinet Grotesk** | **Satoshi** | **Recursive** (mono/casual axes) | Engineered geometry with strong typographic hierarchy and dense code readability. |
| **Consumer Brand / Commerce** (showcase, storefront, lifestyle) | **Clash Display** | **General Sans** | **Maple Mono** | Confident geometric presence without slipping into generic startup templates. |
| **High-Impact / Poster / Launch** (campaign, release hero, utility badge) | **Tanker** | **Switzer** | **0xProto** | Condensed industrial display reserved strictly for short headlines (`<= 6` words). |

**Additional research utility:**
- **Font In Logo** (`http://fontinlogo.com`) — Inspect typefaces behind established brand wordmarks during Stage 1 exploration.
- **Fontshare** (`https://fontshare.com`) — Free commercial webfonts & variable downloads.
- **Recursive** (`https://github.com/arrowtype/recursive`) — Variable font bridging UI sans and monospace code styles.
- **Maple Mono** (`https://github.com/subframe7536/maple-font`) — Rounded monospace typeface with programming ligatures.
- **0xProto** (`https://github.com/0xType/0xProto`) — High-legibility monospace typeface engineered for dense numeric/code reading.

**Native / mobile font-wiring bridge:** Declaring a Fontshare or Google Font in `DESIGN.md` without bundling or loading the font assets causes iOS/Android to silently fall back to system fonts (`Georgia` / `Roboto` / `SF Pro`). Always:
1. Install `expo-font` (plus `@expo-google-fonts/<family>` or local `.ttf`/`.otf` files in `assets/fonts/`).
2. Register bundled font paths in `app.json` under the `expo-font` config plugin (static native embedding — zero flash of unstyled text) or load via `useFonts()` before hiding the splash screen.
3. Declare `fontAlias` in `DESIGN.md` when native builds load renamed font assets, and enable tabular numerals (`font-variant-numeric: tabular-nums` / `tabular-nums`) for currency, quantities, IDs, and timestamps. `design-tokens/index.cjs` emits an advisory warning on Expo/RN repos when branded fonts are declared with no detected font loader.

---

## 2. Multi-Mood Palette Recipes & Contrast Tooling

Start each project from a distinct **mood anchor**, not the same default slate-white + indigo SaaS template:

| Mood Recipe | Light `canvas` / `surface` / `ink` | Light `action` / `accent` | Dark `canvas` / `surface` / `ink` | Dark `action` / `accent` | Best Fit |
| --- | --- | --- | --- | --- | --- |
| **Mineral Paper + Ink** | `#F4F1EA` / `#FFFDF9` / `#1C1B18` | `#1F4D3D` (deep pine) | `#121412` / `#1B1F1C` / `#F1EFE8` | `#74C9A4` (mineral sage) | Editorial, calm productivity, research tools |
| **Deep Slate + Mineral Accent** | `#F2F4F7` / `#FFFFFF` / `#121826` | `#1D4ED8` (mineral cobalt) | `#0F141E` / `#1A2230` / `#EEF2F7` | `#84AEFF` (sky cobalt) | Operational utility, SaaS consoles, desktop shells |
| **Crisp Alabaster + Vermilion** | `#FAF8F6` / `#FFFFFF` / `#1A1412` | `#C2361D` (vermilion) | `#141010` / `#211A1A` / `#F7F1EE` | `#FF8F7A` (coral signal) | Consumer brands, bold commerce, live action tools |
| **Dark Obsidian + Phosphor** *(dark-first)* | `#F2F4F2` / `#FFFFFF` / `#101614` | `#0E6B4F` (emerald ink) | `#0B0E0D` / `#151B18` / `#E9F0EC` | `#5EEAD4` (phosphor teal) | Developer tools, telemetry, Tauri/Electron monitors |

*These hex values are starting anchors — always tune and validate through `kerf`'s built-in WCAG 2.1 contrast gate.*

**Color exploration & CLI utilities:**
- **Realtime Colors** (`https://realtimecolors.com`) — Live preview of palette + typography pairings on realistic UI layouts during Stage 1–2.
- **Pastel** (`https://github.com/sharkdp/pastel`) — Fast CLI utility for color generation, format conversion, blindness checks, and contrast exploration.
- **Mandatory Gate (`design-tokens/index.cjs`):** Every final palette in `DESIGN.md` MUST pass:
  - `ink` & `muted` on `canvas` and `surface`: **`>= 4.5:1`**
  - `brand`, `danger`, `success`, `warning`, `info` on `surface`: **`>= 4.5:1`**
  - `onAction` on `action` and `depth`: **`>= 4.5:1`**
  - `edge` & `focus` on `canvas` and `surface`: **`>= 3.0:1`**

---

## 3. Icon & Visual Texture Variety

Avoid making every app look like an identical default Lucide clone. Match icon system and surface texture to the target platform:

| Platform Surface | Primary Icon Strategy | Optional Accent / Texture | Guardrails |
| --- | --- | --- | --- |
| **Mobile** (`expo-mobile`, `native-android`, `native-ios`) | **SF Symbols** (iOS) / **Material Symbols** (Android), unbarreled `lucide-react-native` (via `babel-unbarrel`), or **Neat Icons** (`https://neaticons.com` — 8,832 icons across 6 styles) | Selective **Fluent Emoji** (`https://github.com/microsoft/fluentui-emoji`) for empty states or friendly reactions | Never import barrel icon packs; keep stroke weight & optical sizing consistent; pair status icons with text. |
| **Web / PWA / Electron / Tauri** | **Neat Icons** (pick 1 of 6 styles per product for distinct identity), **Animated Icons** (`https://github.com/pqoqubbw/icons`), or **ItsHover** (`https://github.com/itshover/itshover` — 263 hover-animated icons) | Budgeted **Pattern Craft** (`https://github.com/megh-bari/pattern-craft`) subtle backgrounds or **CSS Doodle** (`https://github.com/css-doodle/css-doodle`) generative hero motifs | Hover-animated icons are web/desktop-only; keep decorative patterns low-contrast and static at rest (`opacity` never interfering with text contrast). |

---

## 4. Web Visual QA (`SnapDOM`)

For **`web | pwa | electron | tauri`** projects during **Stage 4** (Design Studio & Verification):
- Use **SnapDOM** (`https://github.com/zumerlab/snapdom`) to capture deterministic PNG/SVG snapshots of live DOM states (light, dark, empty, loading, error, narrow viewport).
- Save snapshots beside your verification notes for side-by-side regression diffs and AI self-review.
- **Note:** SnapDOM is a dev/QA tool for web DOM surfaces only; never bundle it into mobile/React Native runtime code, and remember screenshots never override a failing `check.cjs` performance gate.
