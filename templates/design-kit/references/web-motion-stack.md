# Web Motion & Canvas Stack (`web | pwa | electron | tauri`)

> **Usage rule:** Auto-loaded in **Stage 3 (Implementation)** for **`web | pwa | electron | tauri`** projects only. **NEVER** install or import web DOM animation libraries inside React Native, Expo, Compose, or SwiftUI bundles (use `expo-animation` / Reanimated 4 on mobile).

---

## Tier 1 — Everyday UI & Copy-Owned Components

Safe for core product screens when kept brisk, interruptible, and transform/opacity-only:

- **Transitions.dev** — Tuned CSS/UI transition curves and lightweight interaction recipes (zero runtime bundle cost).
- **Motion** (`https://github.com/motiondivision/motion`) — Production React and JS animation engine for layout shifts, springs, gestures, and exit animations.
- **beUI** (`https://github.com/starc007/ui-components`) — Copy-owned animated React components you can prune directly inside your repo.
- **React Bits** — Interactive animated React component collection for web interfaces and feature highlights.
- **AffectUI** (`https://github.com/flohoeller/affectui` / `https://affectui.com`) — Polished web UI component collection.

## Tier 2 — Timelines, Live Telemetry & Vectors

Load via **dynamic `import()`** on the route/view that needs them — do not inflate the initial app bundle:

- **Anime.js** (`https://github.com/juliangarnier/anime`) — Lightweight JS timeline and stagger engine for choreographed multi-element sequences.
- **Ola** (`https://github.com/franciscop/ola`) — Smooth spring-like interpolation for continuously changing numeric telemetry, gauges, or cursor-driven readouts.
- **Lottie Web** (`https://github.com/airbnb/lottie-web`) — Vector renderer for After Effects exports (reserve for compact one-shot confirmations or branded illustrations).

## Tier 3 — Code-Split Canvas, 3D & Procedural Audio

**Strictly route-level code-split** via dynamic `import()` behind user intent or lazy intersection observers:

- **Konva** (`https://github.com/konvajs/konva`) — 2D HTML5 canvas framework for interactive editors, whiteboards, annotators, and diagramming.
- **Two.js** (`https://github.com/jonobr1/two.js`) — Renderer-agnostic 2D drawing API spanning Canvas, SVG, and WebGL.
- **Lume** (`https://github.com/lume/lume`) — GPU-accelerated 3D web elements and scene graph (pair with [media-3d-stack.md](media-3d-stack.md)).
- **Tone.js** — Web Audio framework for opt-in procedural UI sound effects and interactive audio cues (never autoplay without user gesture).

---

## Deprecated / Superseded Libraries

- **TweenJS** (`https://github.com/CreateJS/TweenJS`) & **Shifty** (`https://github.com/jeremyckahn/shifty`) — **Archived / superseded.** Do not introduce into new projects; prefer **Motion**, **Anime.js**, or native **Web Animations API (WAAPI)**.

---

## Mandatory Guardrails

1. **NEVER on React Native / mobile:** Keep all Tier 1–3 DOM libraries strictly out of mobile/shared-native packages.
2. **Dynamic `import()` for Tier 2 & Tier 3:** Never ship timeline, canvas, 3D, or Web Audio runtimes on the critical startup path.
3. **Zero idle CPU:** Stop `requestAnimationFrame` loops, shaders, and timers when offscreen, tab-hidden, or settled.
4. **Mandatory `prefers-reduced-motion`:** Snap or cross-fade cleanly under `@media (prefers-reduced-motion: reduce)` and Motion's `reducedMotion="user"`.
5. **Performance gate still holds veto power:** Verify `check.cjs` budgets and avoid continuous blur/shadow animations over large layers.
