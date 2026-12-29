# Design Skill Conflict-Resolution Precedence Matrix

Multiple design skills often give overlapping or contradictory advice (for example, web CSS helper scripts vs. native iOS/Android controls vs. a project's own brand palette). Link this file from your repository's `AGENTS.md` so every agent resolves conflicts identically.

## Priority Order (Highest Wins)

| Priority | Authority | What It Owns | What It Overrides |
| --- | --- | --- | --- |
| **1** | **Performance Gate (`check.cjs`)** | Hard physical release budgets (`<= 1%` missed frames, `p95 <= 50 ms` press feedback, zero idle decorative loops, no regression vs. baseline). | **Veto power over everything below.** Any visual layer, blur, shadow, or animation that breaks budget must be simplified or removed. |
| **2** | **Project `DESIGN.md`** (compiled by `design-tokens/index.cjs`) | Canonical color roles (light & dark), typography families/sizes/weights, spacing, touch targets, radii, structured motion contract (`springs`, `gestures`, `layout`, `scroll`, `reducedMotion`), copy tone, and domain-specific decision rules. | Overrides every skill's default palette, font pairing, border radius, spacing scale, and ad-hoc animation timings. |
| **3** | **`design-taste-frontend`** (+ `emil-skills`, `make-interfaces-feel-better`, optional `design-craft` skills & `craft-toolbox.md`) | Visual hierarchy, editorial restraint, tactile interaction craft, font/palette/icon rotation (anti-slop), operational states (distinguishing `pending` / `stale` / `unavailable` / `zero`), and layout rhythm. | Overrides generic AI layouts, reused Inter/Lucide clones, flat bare-fade screens, equal-weight card trios, eyebrow pills, and gratuitous decoration. |
| **4** | **`expo-native-ui` + `expo-design-system` + `mobile-motion-stack.md`** (or iOS HIG / Material 3 on pure native; web semantics & `web-motion-stack.md` on `web \| pwa \| electron \| tauri`) | Native controls, safe areas, keyboard avoidance, scroll physics, accessibility semantics, touch target sizing, `native-slop.md` checks, and surface-native choreography patterns (Reanimated 4, RNGH 3, TrueSheet, SVG/morphing icons, radial theme transitions). | Overrides web-only interaction patterns/DOM libs on mobile, fake native chrome, and non-accessible controls. |
| **5** | **`expo-animation`** | The "should it animate?" frequency gate, UI-thread execution rules (transforms/opacity/`useAnimatedProps` only), gesture interruption/retargeting, haptics, and `useReducedMotion()` fallbacks. | Overrides decorative idle loops, blocking transition waits, and JS-thread layout animations — without forbidding purposeful signature choreography from `mobile-motion-stack.md`. |

## Explicit Mobile Translation Rules

When using web-origin skills such as `design-taste-frontend` (or `vercel-web-guidelines` / `impeccable`) inside React Native, Expo, Compose, or SwiftUI projects:

| Web Skill Concept | Mobile / Native Translation |
| --- | --- |
| `index.html`, `style.mjs`, `look.mjs`, `.ts-button` helper scripts | **Skip completely.** Apply the design critique and visual discipline directly in your native component stack (Uniwind, StyleSheet, Compose, or SwiftUI). |
| Hover states & cursor pointers | Translate into **pressed**, **focused**, **selected**, and **disabled** states with visible surface/tint shift plus platform feedback (`android_ripple` / spring / haptic where appropriate). |
| `px` CSS dimensions | Treat as logical density-independent units (`dp` / `pt` / RN logical pixels) obeying the 4-point grid and `48` minimum touch target. |
| `100vh` / fixed footer positioning | Use safe-area insets + keyboard-aware scrolling + scroll padding reserving space for floating navigation and overlays. |
| Multi-column marketing grids | Prioritize single-column operational scanability first; test reflow at `320` logical units before adding wider-screen splits. |
| Web font loading (`@font-face` / CSS vars) | Use loaded native font families / aliases declared in `DESIGN.md` before measuring text; enable tabular numerals for prices, IDs, and timestamps. |
| Backdrop blur & layered CSS shadows | Budget-gated on Android & older devices. Prefer crisp color surface steps (`canvas` -> `surface` -> `island`) and verify dark mode with shadows disabled. |

## Surface Guardrails

- **Mobile / RN / Pure Native:** Auto-load `references/mobile-motion-stack.md` in Stage 3 for native choreography patterns (`react-native-reanimated` 4, `react-native-gesture-handler` 3, `TrueSheet`, `morphicons`, `react-native-nitro-theme-transition`, `expo-glass-effect`, `expo-haptics`). Never import DOM motion/canvas/QA libraries listed in `references/web-motion-stack.md` (`Motion`, `Anime.js`, `Konva`, `Two.js`, `Lume`, `Tone.js`, `SnapDOM`). Use native primitives and pre-rendered WebP/PNG 3D stills.
- **Web / PWA / Electron / Tauri:** Use `references/web-motion-stack.md` with dynamic `import()` for Tier 2/3 libraries, zero idle CPU, and mandatory `prefers-reduced-motion`; validate live DOM states with `SnapDOM` alongside `check.cjs`.

## Conflict Examples & Rulings

- **Skill suggests Inter + violet-on-white SaaS palette, `DESIGN.md` specifies Plus Jakarta Sans + cobalt/mineral:** `DESIGN.md` wins (Priority 2).
- **Skill proposes a continuous shimmer/glow on an active card, `check.cjs` shows 2.4% missed frames:** Performance gate vetoes it (Priority 1). Replace with a static tint + crisp border.
- **Web skill says to render a custom sticky bottom modal with `div` scroll locking:** `expo-native-ui` wins (Priority 4). Use a native sheet/drawer primitive with safe-area insets and hardware back handling.
- **Animation skill offers an elaborate 450 ms entrance on a high-frequency tab switch:** `expo-animation` frequency gate + `DESIGN.md` motion rules win. Keep frequent navigation instantaneous or brisk (`<= 180 ms`), interruptible, and reduced-motion-safe.
