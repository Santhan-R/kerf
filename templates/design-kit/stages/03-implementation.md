# Stage 3 — Platform Implementation Bridge

> **Goal:** Build shared primitives and feature screens strictly from compiled `DESIGN.md` tokens, applying [PRECEDENCE.md](../PRECEDENCE.md) so upstream skills complement each other instead of conflicting.

## Inputs

- Verified `DESIGN.md` and compiled token outputs from [Stage 2](02-tokens.md).
- [PRECEDENCE.md](../PRECEDENCE.md).
- Active upstream skills for your platform:
  - **Mobile (Expo / RN):** `expo-native-ui`, `expo-design-system`, `expo-animation`, `emil-skills`, `make-interfaces-feel-better`, hierarchy and operational critique from `design-taste-frontend` (skip its web HTML/CSS scripts), and **auto-loaded** [references/mobile-motion-stack.md](../references/mobile-motion-stack.md) (Reanimated 4, RNGH 3, TrueSheet, morphicons, radial theme transitions, haptics, `useReducedMotion()`). **NEVER** install or import DOM animation/canvas libs from `web-motion-stack.md`.
  - **Web / PWA / Electron / Tauri:** `design-taste-frontend` (plus optional `design-craft` skills) and **auto-loaded** [references/web-motion-stack.md](../references/web-motion-stack.md) (Tier 1 everyday UI, dynamic `import()` for Tier 2/3, zero idle CPU, mandatory `prefers-reduced-motion`; skip archived `TweenJS`/`Shifty`).
  - **Pure Native Android / iOS:** Material 3 / iOS HIG platform guidelines + compiled `design-tokens.json`.
  - **3D / Launch Video (on-demand only):** [references/media-3d-stack.md](../references/media-3d-stack.md).

## Step-by-Step Protocol

1. **Wire tokens before writing screens.**
   - Read colors, spacing, radii, typography, and motion directly from the generated CSS custom properties (`--color-<prefix>-*`) or `design-tokens.json`.
   - Keep raw hex literals out of component files.
   - Ensure declared fonts (and `fontAlias` entries) are loaded before measuring native text.
2. **Build or align shared primitives first.**
   - Core set: Primary Button, Secondary/Outline Button, Text Input / Field, Grouped Surface / Card, List / Picker Row, Badge / Status Label, Sheet / Dialog, Navigation Bar / Drawer.
   - Give outline and secondary buttons a visible `surface` fill and crisp `edge` border — never transparent boxes on `canvas`.
   - Give every interactive control unmistakable pressed feedback (visible surface/tint shift paired with platform ripple or spring compression — never opacity-only dimming).
3. **Implement every required operational state.**
   - **Default:** Calm, scannable hierarchy with the primary task first.
   - **Pressed / Focused:** Immediate tactile feedback and clear `focus` ring/border.
   - **Disabled:** Legible label plus an inline explanation of the unmet prerequisite.
   - **Loading / Busy:** Stable layout geometry; duplicate submissions blocked.
   - **Error:** Inline message beside the affected control; keep the user's draft editable.
   - **Empty / No-match / Pending / Stale / Unavailable:** Distinguish these explicitly — never render `0` when a request failed.
4. **Apply purposeful motion under the frequency gate & motion contract.**
   - Read spring physics (`motion.springs.snappy | tactile | fluid | sheet`), gesture thresholds (`motion.gestures.*`), and layout/scroll limits directly from compiled `design-tokens.json` — never scatter magic spring numbers in screens.
   - **On mobile (`expo-mobile | mobile-rn | native-*`):** Follow [references/mobile-motion-stack.md](../references/mobile-motion-stack.md). Implement at least 2–3 purposeful signature interactions matched to the brief (e.g., tactile press with color+scale spring, sliding pill segmented indicator, swipe-action row with haptic detent, `LinearTransition.springify()` for user-triggered list updates, scroll-linked collapsing header, SVG `useAnimatedProps` progress ring / morphing icon, rolling tabular counter, TrueSheet detent choreography, or radial theme transition) instead of bare `FadeInDown` + opacity dimming.
   - High-frequency actions (tab switching, row selection, scrolling): instant or brisk (`<= 180 ms`), UI-thread `transform`, `opacity`, `interpolateColor`, and `useAnimatedProps` only.
   - Support interruption and retargeting on rapid repeated input.
   - Respect OS reduced-motion preferences (`useReducedMotion()` / `prefers-reduced-motion`) by snapping cleanly or fading within `motion.reducedMotion.fallbackFadeMs`.
   - Never gate a state commit or transaction on animation completion.
5. **Enforce platform ergonomics and accessibility.**
   - Safe-area insets on every edge; scroll clearance for floating bars and overlays.
   - Keyboard avoidance keeping focused inputs, validation errors, and submit actions reachable.
   - Hardware back / swipe-back dismisses the top overlay before navigating back.
   - Tabular numerals for currency, quantities, IDs, and timestamps.
   - Accessible roles and labels for icon-only controls and status icon/text pairs.
6. **Keep the Design Studio sandbox current.**
   - Register every new shared primitive and state variant in the [Design Studio](../design-studio.md) screen as you build it.
7. **Apply React Native runtime & typography hygiene.**
   - **Precompute scaled typography presets** at module scope (`TYPE_BY_PRESET[preset]`) instead of calling `useMemo` per component inside `useDesignType()`, giving every screen O(1) referentially stable font tokens.
   - **Isolate text composers from message/feed lists** with `React.memo` (`MessageList` + `ChatComposer`) so typing in a `TextInput` never re-renders list rows or images.
   - **Keep Zustand selectors allocation-free**: hoist module-level `EMPTY_*` fallback constants (never `?? []` inside selectors) and precompute scalar badge counts (`unreadCount`) inside store actions instead of `.filter(...).length` on every render.
   - **Hoist static TanStack Query keys** (`const LEADS_QUERY_KEY = [...] as const`) and virtualize growing feeds/inboxes with `@shopify/flash-list` (`FlashList`).
   - **Render one theme-following `<StatusBar>` in root `_layout.tsx`** (reserve screen-level `<StatusBar style="light" />` strictly for dark full-bleed photography headers).
   - **Prevent Android Fabric display-font clipping**: on centered custom serif/display wordmarks, use `width: "100%", textAlign: "center"`, conservative negative tracking (`letterSpacing >= -0.2`), and horizontal padding (`>= 10`).
   - **Eagerly initialize `RNGestureHandlerModule` under `inlineRequires: true`**: with `react-native-gesture-handler` v3+, call `if (Platform.OS !== "web") { TurboModuleRegistry.get("RNGestureHandlerModule"); }` at module scope in root `_layout.tsx` before `<GestureHandlerRootView>` attaches on Android Fabric.

## Anti-Slop Checks

- [ ] Zero raw hex colors outside `DESIGN.md` and generated token outputs.
- [ ] Zero web-only HTML/CSS scripts or DOM animation libraries (`Motion`, `Anime.js`, `Konva`, `Two.js`, `Lume`, `Tone.js`, `TweenJS`, `Shifty`) imported into React Native or native mobile targets.
- [ ] On mobile: shared motion primitives read `tokens.motion.springs.*` from compiled `design-tokens.json`, gate choreography with `useReducedMotion()`, and use [mobile-motion-stack.md](../references/mobile-motion-stack.md) patterns instead of bare `FadeInDown` / opacity-only taps.
- [ ] On `web | pwa | electron | tauri`: Tier 2/3 libraries in [web-motion-stack.md](../references/web-motion-stack.md) are dynamically imported (`import()`), idle loops stop offscreen, and `prefers-reduced-motion` is respected.
- [ ] Zero eyebrow pills, decorative divider spam, or equal-weight card trios above the primary task.
- [ ] Zero continuous idle decorative animations (shimmers, glows, pulses at rest).
- [ ] Every status color is paired with an icon or explicit text label.

## Required Output Artifacts

- Shared UI primitives wired to compiled `DESIGN.md` tokens.
- Feature screens covering all operational states and narrow widths down to `320` logical units.
- Updated Design Studio sandbox showcasing new primitives and states.

## Exit Criteria

- Typecheck, lint, and `design-tokens/index.cjs --check` all exit `0`.
- Screens compile cleanly on the target platform with all interactive and recovery states implemented.
- Ready to proceed to [Stage 4 — Live Sandbox & Verification Gate](04-verification.md).
