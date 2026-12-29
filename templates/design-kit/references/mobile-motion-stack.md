# Mobile Motion & Animated UI Stack (`expo-mobile | mobile-rn | native-android | native-ios`)

> **Usage rule:** Auto-loaded in **Stage 3 (Implementation)** for **`expo-mobile | mobile-rn | native-android | native-ios`** projects. Complements `expo-animation` (frequency gate & UI-thread execution rules) with positive native choreography recipes, gesture-driven micro-interactions, and curated animated UI primitives — all bounded by `check.cjs` and `useReducedMotion()`.
>
> **NEVER** import web DOM animation libraries (`Motion`, `Anime.js`, `Konva`, `Two.js`, `Lume`, `Tone.js`) into mobile bundles.

---

## Tier 1 — Core Native Motion Primitives (UI-Thread Always-On)

Use these as the foundation for everyday product screens — zero bridge overhead, 60/120 Hz capable, and interruptible by default:

- **Reanimated 4 (`react-native-reanimated`)** — UI-thread worklets (`useSharedValue`, `useAnimatedStyle`, `withSpring`, `withTiming`, `useDerivedValue`), layout transitions (`LinearTransition.springify()`), targeted `entering`/`exiting`, scroll worklets (`useAnimatedScrollHandler`), vector props (`useAnimatedProps`), and `useReducedMotion()`.
- **Gesture Handler 3 (`react-native-gesture-handler`)** — Native gesture recognizers (`Gesture.Pan`, `Gesture.Tap`, `Gesture.LongPress`, `Gesture.Simultaneous`, `Gesture.Exclusive`) driving Reanimated shared values directly on the UI thread. Under `inlineRequires: true`, eagerly touch `TurboModuleRegistry.get("RNGestureHandlerModule")` in root `_layout.tsx` before `<GestureHandlerRootView>` mounts on Android Fabric.
- **Tactile Haptics (`expo-haptics`)** — Pair physical confirmation with visual motion detents:
  - `selectionAsync()` — segmented pill snaps, picker ticks, toggle flips.
  - `impactAsync(ImpactFeedbackStyle.Light | Medium)` — swipe-action threshold crossing, pull-to-action detent, sheet snap.
  - `notificationAsync(NotificationFeedbackType.Success | Warning)` — completed commitment or destructive confirmation.
- **Pure Native Equivalents:**
  - **iOS (SwiftUI):** `withAnimation(.spring(...))`, `matchedGeometryEffect`, `contentTransition(.numericText())`, `.sensoryFeedback(...)`.
  - **Android (Jetpack Compose):** `animate*AsState`, `SpringSpec`, `AnimatedContent`, `animateItem()`, `LocalHapticFeedback`.

---

## Tier 2 — Native Animated UI & Micro-Interaction Powerhouses

Prefer native-backed or UI-thread-driven libraries that fit the Expo/RN New Architecture (Fabric / TurboModules / Nitro):

- **TrueSheet (`@lodev09/react-native-true-sheet`)** — Native iOS `UISheetPresentationController` & Android `BottomSheetDialog` with interruptible detent choreography, native drag-to-dismiss, and keyboard-aware resizing. Always prefer over JS-driven modal overlays.
- **Morphing Icons & Animated SVG (`morphicons` + `react-native-svg`)** — Drive SVG `strokeDashoffset`, path morphs, and icon state transitions (menu ↔ close, play ↔ pause, plus ↔ check) via `Animated.createAnimatedComponent(Path/Circle)` + `useAnimatedProps` on the UI thread.
- **Radial Theme Transitions (`react-native-nitro-theme-transition`)** — GPU-composited circular reveal for Light ↔ Dark theme switches anchored at the toggle tap point (fall back to instant swap under `useReducedMotion()`).
- **Liquid Glass & Translucent Chrome (`expo-glass-effect`)** — Native iOS 26+ glass surfaces for floating islands and headers. Always pair with a crisp opaque `island` surface fallback on Android and older iOS, and verify frame budgets with `check.cjs`.
- **Native Menus & Physics Toasts:**
  - `zeego` (native iOS `UIMenu` / Android `PopupMenu` context menus).
  - `burnt` or `sonner-native` (native or Reanimated-driven dismissible status toasts — never use toasts to hide form validation errors).
- **Copy-Owned Animated Primitives:** `uniwind` + Reanimated primitives or copy-owned component patterns (`react-native-reusables` / `heroui-native` patterns) adapted strictly to `DESIGN.md` tokens.

---

## Tier 3 — Signature Mobile Choreography Recipes

Stop defaulting to bare `FadeInDown` + `scale: 0.97` everywhere. Choose **2–3 purposeful signature moments** per flow using the spring intents declared in `DESIGN.md` (`motion.springs.*`):

| Pattern | Primitives & Tokens | Behavior & Craft Rules |
| --- | --- | --- |
| **1. Tactile Press Surface** | `Gesture.Tap` / `Pressable` + `motion.springs.snappy` + `motion.gestures.pressScale` (`0.975`) | Combine subtle scale compression with `interpolateColor` (`surface` -> `tint` or `action` -> `depth`). Interruptible on press-out; never opacity-only dimming. |
| **2. Sliding Pill / Segmented Indicator** | `onLayout` bounds + `useSharedValue` (`translateX`, `width`) + `motion.springs.tactile` + `selectionAsync()` | Slide one shared pill behind active tabs/segments instead of flashing backgrounds. Zero React re-renders per frame. |
| **3. Swipe-Action Row with Haptic Detent** | `Gesture.Pan().activeOffsetX([-12, 12])` + `motion.gestures.swipeCommitRatio` (`0.35`) + `swipeVelocityPx` (`700`) | Yield to vertical scrolling (`failOffsetY`). Apply rubber-band resistance past threshold; fire one-shot `impactAsync(Medium)` exactly when crossing commit detent. |
| **4. Layout-Aware List Reorder & Filter** | `LinearTransition.springify()` tuned to `motion.springs.tactile` | Use for user-triggered insert, remove, expand, or filter changes. Cap stagger to `motion.layout.maxStaggerItems` (`<= 6`) and `staggerStepMs` (`<= 35 ms`); never stagger-animate initial mount of long feeds. |
| **5. Scroll-Linked Header & Subtle Parallax** | `useAnimatedScrollHandler` + `interpolate(..., Extrapolation.CLAMP)` + `motion.scroll.*` | Drive `opacity`, `translateY`, and title `scale` on the UI thread within `headerCollapseDistance` (`96`) and `parallaxMaxOffset` (`24`). Never animate `height` or `padding` on the JS thread. |
| **6. SVG `useAnimatedProps` Progress Ring & Morphing Icon** | `react-native-svg` (`Circle`/`Path`) or `morphicons` + `motion.springs.fluid` | Animate `strokeDashoffset` or morph progress on the UI thread for upload/sync rings, completion checkmarks, and toggle icons. |
| **7. Rolling Tabular Numeric Counter** | Masked vertical `translateY` slot + `fontVariant: ["tabular-nums"]` + `motion.springs.snappy` | Roll changing digits smoothly for cart counts, totals, and live balances without horizontal width jitter. |
| **8. TrueSheet Detent & Radial Theme Reveal** | `@lodev09/react-native-true-sheet` (`motion.springs.sheet`) + `react-native-nitro-theme-transition` | Pair native sheet detents with subtle backdrop dim; anchor radial theme transition at the toggle button coordinates. |

---

## Motion Intent Reference (`DESIGN.md` Contract)

Read spring physics from compiled `design-tokens.json` (`tokens.motion.springs.*`) rather than hardcoding magic numbers in components:

- **`snappy`** (`damping: 22, stiffness: 380, mass: 0.8`) — Press compression, icon morphs, rolling counters, checkbox/toggle snaps.
- **`tactile`** (`damping: 26, stiffness: 320, mass: 1`) — Sliding pills, swipe row settle, card expand/collapse, layout transitions.
- **`fluid`** (`damping: 28, stiffness: 220, mass: 1`) — Progress rings, hero transitions, multi-part state reveals.
- **`sheet`** (`damping: 30, stiffness: 280, mass: 1`) — Bottom sheets, drawers, modal detents (critically damped, zero annoying bounce).

---

## Mandatory Guardrails (`check.cjs` & `useReducedMotion()`)

1. **UI-thread transforms & opacity only:** Never animate `width`, `height`, `top`, `left`, `margin`, or `padding` on the JS thread. Use `transform`, `opacity`, `interpolateColor`, `useAnimatedProps`, or Reanimated `LayoutAnimation`.
2. **Zero idle decorative loops:** Never run infinite `withRepeat(..., -1)` shimmers, floating badges, or pulsing glows at rest. `check.cjs` vetoes idle frame/battery drain.
3. **Mandatory `useReducedMotion()`:** Read `useReducedMotion()` from `react-native-reanimated` in every motion primitive:
   - Snap or cross-fade (`<= motion.reducedMotion.fallbackFadeMs`, default `100 ms`) instead of translating, scaling, or staggering.
   - Disable scroll parallax and radial theme reveals; keep explicit commit haptics only.
4. **Never block commits on animation:** Dispatch state updates, navigation, and mutations immediately — never gate a transaction on a `withTiming`/`withSpring` completion callback.
5. **Physical release-build verification:** Every signature gesture, sheet, or scroll choreography must pass `check.cjs` on a physical release build (`<= 1%` missed frames at 60/120 Hz, `p95 <= 50 ms` press feedback).
