# Design & Motion Reference Index

> **Usage rule:** Do **NOT** load every reference into everyday UI implementation prompts. Open only the focused file triggered by your current stage and target surface.

## Focused Reference Files

| File | When to Load | What It Covers |
| --- | --- | --- |
| [**craft-toolbox.md**](craft-toolbox.md) | **ALL projects** — Stage 1, Stage 2, and Stage 4 | Fontshare & mono typography rotation matrix (anti-slop), 4 contrasting palette mood recipes, `Realtime Colors` + `Pastel` + WCAG 2.1 gate, platform-mapped icon variety, and `SnapDOM` web visual QA. |
| [**mobile-motion-stack.md**](mobile-motion-stack.md) | **`expo-mobile \| mobile-rn \| native-android \| native-ios`** — Stage 3 Implementation | Tier 1–3 native choreography stack (Reanimated 4, RNGH 3, TrueSheet, morphicons, radial theme transitions, expo-glass-effect, haptics), 8 signature mobile recipes, spring intent tokens, `useReducedMotion()` & `check.cjs` guardrails. |
| [**web-inspiration.md**](web-inspiration.md) | **`web \| pwa \| electron \| tauri`** — Stage 1 Discovery | Inspiration galleries grouped by archetype (desktop/app shells, marketing/landing, interactive shaders/motion, decks). |
| [**web-motion-stack.md**](web-motion-stack.md) | **`web \| pwa \| electron \| tauri`** — Stage 3 Implementation | Tier 1–3 web animation/canvas/3D/audio stack, dynamic `import()` rules, zero-idle-CPU & `prefers-reduced-motion` guardrails, deprecated libs (`TweenJS`/`Shifty`). |
| [**media-3d-stack.md**](media-3d-stack.md) | **On-demand only** — showcase, video & 3D tasks | Track 5A (offline Blender/Sculta/Bob stills + procedural `img2threejs`/Three.js/Lume) and Track 5B (Remotion, Video ShotCraft, HyperFrames, OpenMotion, iart, Motion Canvas, Manim, Gifenc, Shotreel). |

## Installable Agent Skill Packs (`kerf skills packs`)

Run `kerf skills packs` or `kerf skills list` to inspect live upstream GitHub skills tracked in `skills-lock.json` v2:

| Pack | When to Use | Included Skills |
| --- | --- | --- |
| `mobile-default` (`default`) | Expo / React Native core | `taste`, `imagegen-mobile`, `expo-animation`, `expo-design-system`, `expo-native-ui`, `emil-skills`, `make-interfaces-feel-better` |
| `mobile-motion` | Mobile choreography & native sheets upgrade | `expo-animation`, `emil-skills`, `make-interfaces-feel-better`, `iart-motion-direction`, `truesheet-usage` |
| `web-default` | Web / PWA / Electron / Tauri core | `taste`, `impeccable`, `make-interfaces-feel-better`, `vercel-web-guidelines` |
| `design-craft` | Extra critique & polish | `impeccable`, `make-interfaces-feel-better`, `ui-skills`, `vercel-web-guidelines` |
| `editorial-visuals` | Research reports, cutaways & parallax | `research-visuals`, `deep-research`, `nano-banana-parallax` |
| `motion-video` | Motion direction & launch videos | `remotion-skills`, `emil-skills`, `video-shotcraft`, `hyperframes`, `iart-repo-launch`, `iart-motion-direction`, `iart-chart-animation` |
| `3d-production` | Procedural Web 3D & Blender pipelines | `img2threejs`, `blender-director`, `blender-modeler`, `blender-materials`, `blender-lighting`, `blender-rendering`, `blender-asset-opt` |
| `expo-ui` | Expo-specific styling & sheets | `uniwind`, `truesheet-usage` |

Standalone opt-in skill (not in `mobile-default`): `gemini-frontend-design` (`kerf skills add gemini-frontend-design`).
