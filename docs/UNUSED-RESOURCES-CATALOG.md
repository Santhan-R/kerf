# Unused & Unwired Resources Catalog (From Shared ChatGPT Thread + `research-visuals`)

> **Purpose:** Complete audit of every resource from the shared ChatGPT bookmark thread (`6b2cb713-00a8-83ee-9324-4409504e0c94`) plus `research-visuals` that is **NOT** actively wired into `kerf`'s CLI (`src/skills.js`), build modules, or token compiler yet.
>
> Use this list to decide which items should be promoted into optional `kerf skills` packs, turned into future `kerf` modules, kept strictly as on-demand reference links, or archived.

---

## Summary Tally

| Bucket | Count | Notes |
| --- | ---: | --- |
| **Actively wired in `kerf` (`src/skills.js`)** | **29** | Core + optional packs: `mobile-default`/`default` (5), `web-default` (4), `design-craft` (4), `editorial-visuals` (3), `3d-production` (7: `img2threejs` + 6 curated `arjun988/blender-skills`), `motion-video` (7: `remotion-skills`, `emil-skills`, `video-shotcraft`, `hyperframes`, 3 `iart-ai/motion-skills`), `expo-ui` (2), plus standalone `gemini-frontend-design` (1). |
| **Organized into surface-aware `design-kit` playbooks** | **4 focused refs** | `craft-toolbox.md` (Category 3 anti-slop engine for all surfaces), `web-inspiration.md` (Category 2 web/PWA/Electron/Tauri Stage 1), `web-motion-stack.md` (Category 4 web/PWA/Electron/Tauri Stage 3), `media-3d-stack.md` (Category 5 on-demand 3D & video). |

> **v0.3.0 upgrade note:** Categories 1–5 have been promoted into `src/skills.js` (`editorial-visuals`, `3d-production`, upgraded `motion-video`), `src/scaffold.js` / `bin/cli.js` (surface & framework detection + `--surface` flag + interactive picker), and the 4 focused `templates/design-kit/references/*.md` playbooks (indexed by `references/resources.md`). Paywalled **Uizze** (noted as optional paid link in `web-inspiration.md`) and **ThinkUI** remain excluded, and **Superdesign** is intentionally omitted because `design-kit` owns the `DESIGN.md` workflow. The historical 68-item audit table below is preserved for traceability.

### Breakdown of the Original 68 Unwired Resources (Pre-Upgrade Audit)

| Category | Count | Actionable for `kerf`? |
| --- | ---: | --- |
| 1. Agent Skills, MCPs & CLI Tooling (Skipped / Unverified) | 10 | **Yes** — candidates for optional `kerf skills` packs (`editorial-visuals`, `3d-production`, `gemini`) after repo verification. |
| 2. Web & UI Inspiration Galleries | 15 | **Reference-only** — Stage 1 human/agent visual browsing; not installable code. |
| 3. Typography, Color, Icons & Visual Utilities | 14 | **Selective** — mostly Stage 1–2 tools; `SnapDOM` is a candidate for a future web visual-QA module (`Pastel` contrast math is already covered natively by `design-tokens`). |
| 4. Web Component Collections & JS/Canvas Animation Libraries | 14 | **App-level deps** — runtime web npm packages, not agent skills or zero-dep `kerf` templates. |
| 5. Programmatic Video, Motion Graphics & Offline 3D Pipelines | 15 | **Showcase/Offline track** — optional future `media-production` docs/pack, separate from app UI. |
| **Total Unused / Unwired** | **68** | |

---

## 1. Agent Skills, MCPs & CLI Tooling Not Wired into `src/skills.js` (10)

These are actual agent skills, MCP servers, or CLI tools that were **not** added to `SKILL_CATALOG` yet:

| # | Resource | Source / URL | Status | Why Skipped | Suggested Disposition |
| --- | --- | --- | --- | --- | --- |
| 1 | **`research-visuals`** | `google-gemini/demolab` (`skills/research-visuals`) | Not in `resources.md` or `skills.js` | Built for research reports, subtractive charts, cutaways & editorial illustrations—not core mobile UI screens. | Add to optional `editorial-visuals` pack or standalone catalog ID (`kerf skills add research-visuals`). |
| 2 | **Gemini DemoLab (`deep-research` + kit)** | `https://github.com/google-gemini/demolab` | Reference-only | Gemini-specific research & demo workflow outside core UI build kit. | Optional `research` / `editorial-visuals` pack alongside `research-visuals`. |
| 3 | **Gemini Skills** | Gemini ecosystem (repo URL unverified) | Reference-only | Ecosystem-specific and repo subpath not yet verified. | Verify upstream GitHub repo before adding to optional pack. |
| 4 | **Gemini API CLI** | Gemini CLI tooling (repo URL unverified) | Reference-only | External CLI binary/tool, not a repo-owned `.cjs` template or `SKILL.md`. | Keep reference-only (or document in `docs/MACHINE-SETUP.md`). |
| 5 | **Anti UI Slop (Uizze)** | `https://uizze.com/` | Reference-only | Website/service reference rather than a verified standalone GitHub `SKILL.md` subpath. | Verify if an open GitHub skill repo exists; otherwise keep in Stage 1 references. |
| 6 | **Superdesign** | `https://github.com/superdesigndev` | Reference-only | Org link only; exact repo & `SKILL.md` subpath not verified. | Verify exact repo/subpath; candidate for optional `design-craft` pack. |
| 7 | **iart Motion Skills** | Mentioned in Japanese roundup (56 motion skills; URL unverified) | Reference-only | No verified public GitHub repo URL in thread. | Locate official repo or archive. |
| 8 | **Blender Skills** | Mentioned in Japanese roundup (URL unverified) | Reference-only | 3D offline workflow; no verified canonical GitHub repo URL yet. | Candidate for optional `3d-production` pack once repo is verified. |
| 9 | **Blender MCP** | Blender MCP server (URL unverified) | Reference-only | MCP server (not a `SKILL.md` folder) for offline 3D scene control. | Keep in `3d-production` reference/docs, not `skills-lock.json`. |
| 10 | **ThinkUI** | `https://thinkui.xyz` | Reference-only (unverified) | Flagged unverified in thread; unclear if public skill or gallery. | Verify live URL; move to Galleries or archive. |

*(Note: `vercel-labs/web-interface-guidelines` was consolidated into `vercel-web-guidelines` via `vercel-labs/agent-skills` in `src/skills.js`, so its standalone repo is intentionally not duplicated.)*

---

## 2. Web & UI Inspiration Galleries (15)

Pure visual inspiration galleries for Stage 1 concepting. None are code libraries or agent skills.

| # | Resource | URL | Focus | Suggested Disposition |
| --- | --- | --- | --- | --- |
| 11 | **Godly** | `https://godly.website` | Experimental / award-winning web design | Keep in Stage 1 `resources.md` |
| 12 | **Recent Design** | `http://recent.design` | Contemporary web design gallery | Keep in Stage 1 `resources.md` |
| 13 | **Landdding** | `https://landdding.com` | Landing page inspiration | Keep in Stage 1 `resources.md` |
| 14 | **The Internet Designs** | `https://theinternetdesigns.com` | Curated UI from X & Pinterest | Keep in Stage 1 `resources.md` |
| 15 | **Wonderlist** | `https://wonderlist.design` | Curated Figma website designs | Keep in Stage 1 `resources.md` |
| 16 | **RecordMee** | `http://recordmee.com` | Interface & interaction recordings | Keep in Stage 1 `resources.md` |
| 17 | **RecordMee Design** | `http://design.recordmee.com` | Design showcase companion | Keep in Stage 1 `resources.md` |
| 18 | **Scrolltide** | `https://scrolltide.co` | `/shaders`, `/components`, `/ui` references | Keep in Stage 1 `resources.md` |
| 19 | **DesignBookmark Motion** | `https://designbookmark.com/m` | Animated UI components with code | Keep in Stage 1 `resources.md` |
| 20 | **Motionin.design** | `https://motionin.design` | Interactive sections & scroll choreography | Keep in Stage 1 `resources.md` |
| 21 | **Modulify** | `https://modulify.ai` | Modular layout & landing page builder | Keep in Stage 1 `resources.md` or archive |
| 22 | **Modulify Templates** | `https://modulify.ai/templates` | Pre-built layout template references | Merge into Modulify entry |
| 23 | **Wedoflow** | `https://wedoflow.com` | Web design & Webflow templates | Keep in Stage 1 `resources.md` or archive |
| 24 | **Slidshift** | `https://slidshift.com` | Presentation & slide deck inspiration | Keep in Showcase/Deck references |
| 25 | **Lounchpad** | `http://skill.lounchpad.com` | Unverified skill/launch link from thread | Verify URL or remove |

---

## 3. Typography, Color, Icons & Visual Utility Tools (14)

Design-token crafting tools, fonts, icon packs, and visual QA utilities.

| # | Resource | Source / URL | Sub-Category | Suggested Disposition |
| --- | --- | --- | --- | --- |
| 26 | **Fontshare** | `https://fontshare.com` | Typefaces | Keep in Stage 1–2 reference |
| 27 | **Font In Logo** | `http://fontinlogo.com` | Brand typography research | Keep in Stage 1 reference |
| 28 | **Maple Mono** | `https://github.com/subframe7536/maple-font` | Monospace font | Keep in Stage 2 typography reference |
| 29 | **Recursive** | `https://github.com/arrowtype/recursive` | Variable UI/code font | Keep in Stage 2 typography reference |
| 30 | **0xProto** | `https://github.com/0xType/0xProto` | Code monospace font | Keep in Stage 2 typography reference |
| 31 | **Realtime Colors** | `https://realtimecolors.com` | Live palette/type preview | Keep in Stage 1–2 reference |
| 32 | **Pastel** | `https://github.com/sharkdp/pastel` | CLI color & contrast tool | Optional CLI tool (`kerf` `design-tokens` already has built-in WCAG 2.1 contrast math) |
| 33 | **Neat Icons** | `https://neaticons.com` | Icon library (8,832 icons) | Keep in Stage 2 asset reference |
| 34 | **Animated Icons** | `https://github.com/pqoqubbw/icons` | Animated web UI icons | Keep in Web/Icon reference |
| 35 | **ItsHover** | `https://github.com/itshover/itshover` | 263 hover-animated icons | Keep in Web/Icon reference |
| 36 | **Fluent Emoji** | `https://github.com/microsoft/fluentui-emoji` | Emoji artwork library | Keep in Asset reference |
| 37 | **Pattern Craft** | `https://github.com/megh-bari/pattern-craft` | Background pattern generator | Keep in Web/Background reference |
| 38 | **CSS Doodle** | `https://github.com/css-doodle/css-doodle` | Procedural CSS art | Keep in Web/Showcase reference |
| 39 | **SnapDOM** | `https://github.com/zumerlab/snapdom` | DOM-to-PNG/SVG capture | **Strong candidate** for a future `web-qa` visual-snapshot module in `kerf` |

---

## 4. Web Component Collections & JS/Canvas Animation Libraries (14)

Runtime npm packages / copyable web component kits. Not wired into `kerf` because `kerf` stays zero-dependency and platform-agnostic (apps install these per-project when targeting web).

| # | Resource | Source / URL | Sub-Category | Suggested Disposition |
| --- | --- | --- | --- | --- |
| 40 | **AffectUI** | `https://github.com/flohoeller/affectui` | Web UI components | App-level web reference |
| 41 | **beUI** | `https://github.com/starc007/ui-components` | Copy-owned animated React components | App-level web reference |
| 42 | **React Bits** | Web showcase React components | Animated React components | App-level web reference |
| 43 | **Transitions.dev** | CSS/UI transition curves | Web transition recipes | App-level web reference |
| 44 | **Motion** | `https://github.com/motiondivision/motion` | React/JS animation engine | App-level web dependency |
| 45 | **Anime.js** | `https://github.com/juliangarnier/anime` | JS animation engine | App-level web dependency |
| 46 | **Lottie Web** | `https://github.com/airbnb/lottie-web` | Vector animation renderer | App-level web dependency |
| 47 | **Two.js** | `https://github.com/jonobr1/two.js` | 2D canvas/SVG/WebGL drawing | App-level canvas dependency |
| 48 | **Konva** | `https://github.com/konvajs/konva` | 2D HTML5 canvas framework | App-level canvas dependency |
| 49 | **TweenJS** | `https://github.com/CreateJS/TweenJS` | JS tweening library | App-level / legacy reference |
| 50 | **Shifty** | `https://github.com/jeremyckahn/shifty` | Minimalist JS tweening engine | App-level / niche reference |
| 51 | **Ola** | `https://github.com/franciscop/ola` | Spring numeric interpolation | App-level / niche reference |
| 52 | **Lume** | `https://github.com/lume/lume` | GPU 3D web scene graph | App-level 3D web dependency |
| 53 | **Tone.js** | Web Audio framework | Procedural sound effects | App-level audio dependency |

---

## 5. Programmatic Video, Motion Graphics & Offline 3D Production (15)

Offline media, launch-video, and pre-rendered 3D asset tooling (kept outside everyday UI bundles; `remotion-skills` is the only one currently wired into `kerf`'s `motion-video` pack).

| # | Resource | Source / URL | Sub-Category | Suggested Disposition |
| --- | --- | --- | --- | --- |
| 54 | **Motion Canvas** | `https://github.com/motion-canvas/motion-canvas` | Code-driven vector video | Keep in Video/Showcase reference |
| 55 | **Manim / ManimGX** | `https://github.com/ManimCommunity/manim` | Mathematical/technical video | Keep in Video/Showcase reference |
| 56 | **Gifenc** | `https://github.com/mattdesl/gifenc` | Zero-dep JS GIF encoder | Candidate utility for future demo/capture scripts |
| 57 | **Shotreel** | `https://shotreel.app` | Looping showcase videos from stills | Keep in Launch/Showcase reference |
| 58 | **Sculta** | `https://github.com/wrong-nebula/sculta` | Offline 3D sculpting pipeline | Keep in 3D Production reference |
| 59 | **Bob** | `https://github.com/Bndrwe/bob` | Offline 3D asset pipeline | Keep in 3D Production reference |
| 60 | **img2threejs** | Image-to-Three.js converter (URL unverified) | 3D prototype helper | Verify URL or keep reference-only |
| 61 | **OpenMotion** | Motion graphics workflow (URL unverified) | Programmatic motion | Verify URL or archive |
| 62 | **Video ShotCraft** | Demo video composition (URL unverified) | Video production | Verify URL or archive |
| 63 | **Bang Motion** | Motion graphics tooling (URL unverified) | Motion production | Verify URL or archive |
| 64 | **Brag** | Launch showcase video generator (URL unverified) | Video production | Verify URL or archive |
| 65 | **Anatomy** | Technical/visual breakdown animation workflow (URL unverified) | Motion / Breakdown | Verify URL or archive |
| 66 | **EffectCraft** | Visual effects composition workflow (URL unverified) | VFX / Motion | Verify URL or archive |
| 67 | **HyperFrames** | Programmatic frame/video generator (URL unverified) | Video generation | Verify URL or archive |
| 68 | **RAEA** | Animation/video generation tooling (URL unverified) | Video / Animation | Verify URL or archive |
