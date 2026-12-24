# Media, Launch Video & 3D Production Stack (On-Demand Only)

> **Usage rule:** Load **only** for dedicated 3D asset pipelines, showcase hero scenes, launch videos, or technical explainers. Never pull offline rendering tools or unsplit 3D runtimes into routine UI screens.

Install matching optional skill packs when needed:
```bash
kerf skills add 3d-production
kerf skills add motion-video
kerf skills add editorial-visuals
```

---

## Track 5A — 3D Assets & Interactive Web 3D

### Offline 3D → Pre-Rendered Stills (Safe for Mobile & Low-Power Devices)

Use offline pipelines to sculpt, light, and export compressed **WebP / PNG** stills or sprite sheets — zero runtime GPU cost on mobile startup:

- **Sculta** (`https://github.com/wrong-nebula/sculta`) — Offline 3D asset sculpting and production pipeline.
- **Bob** (`https://github.com/Bndrwe/bob`) — Offline 3D asset generation and processing tooling.
- **Blender Skills** (`arjun988/blender-skills` — installed via `kerf skills add 3d-production`) — 6 curated skills (`blender-director`, `blender-modeler`, `blender-materials`, `blender-lighting`, `blender-rendering`, `blender-asset-opt`) driving structured Blender modeling, PBR look-dev, lighting, rendering, and export optimization.
- **Blender MCP** (`.mcp.json`) — Optional local MCP bridge enabling agent-controlled Blender scene execution outside `skills-lock.json`.

### Interactive Procedural Web 3D (Web Showcase Heroes Only)

- **img2threejs** (`img2threejs/img2threejs` — included in `3d-production` pack) — Converts reference images into procedural **Three.js `THREE.Group`** scene starting points.
- **Three.js / Lume** (`https://github.com/lume/lume`) — Real-time WebGL/GPU scene graphs.
- **Guardrail:** Always load via **dynamic `import()`**, gate behind capability/visibility checks, pause rendering when offscreen or `prefers-reduced-motion` is active, and provide a static WebP fallback.

---

## Track 5B — Launch Videos, Programmatic Motion & Explainers

Keep video/explainer authoring in a separate directory/package from your production app bundle:

- **Remotion Skills** (`remotion-dev/skills` — in `motion-video`) — Agent skills for programmatic React video composition.
- **Video ShotCraft** (`Vincentwei1021/video-shotcraft` — in `motion-video`) — Automated shot composition and product demo video production.
- **HyperFrames** (`heygen-com/hyperframes` — in `motion-video`) — Programmatic frame and video generation workflow.
- **OpenMotion (`MOTION.md`)** — Spec-driven open motion graphics workflow using a structured `MOTION.md` storyboard/contract.
- **iart Motion Skills** (`iart-ai/motion-skills` — curated subset in `motion-video`) — `iart-repo-launch`, `iart-motion-direction`, and `iart-chart-animation` skills for launch reels, pacing, and data storytelling.
- **Motion Canvas** (`https://github.com/motion-canvas/motion-canvas`) — Code-driven vector animation and explainer video framework.
- **Manim / ManimGX** (`https://github.com/ManimCommunity/manim`) — Mathematical and technical animation engine for explanatory videos.
- **Gifenc** (`https://github.com/mattdesl/gifenc`) — Fast, zero-dependency JavaScript GIF encoder for lightweight README/PR clips.
- **Shotreel** (`https://shotreel.app`) — Generate looping showcase videos from still screenshots or UI captures.
