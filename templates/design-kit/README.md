# Design Kit

A zero-dependency, agent-agnostic, cross-platform design engineering kit built around a single executable source of truth: `DESIGN.md`.

It replaces vague role summaries and conflicting skill prompts with a concrete 3-layer system that works across Expo, React Native CLI, native Android (Compose), native iOS (SwiftUI), Web, PWA, Electron, and Tauri.

## The 3-Layer Architecture

| Layer | Component | When to Load |
| --- | --- | --- |
| **Layer A — Upstream Specialist Skills** | Live skills installed into `.agents/skills/` from their original GitHub repos (`mobile-default` / `web-default`, plus optional `design-craft`, `editorial-visuals`, `motion-video`, `3d-production`, and `expo-ui` packs). | Loaded selectively per task under [PRECEDENCE.md](PRECEDENCE.md). |
| **Layer B — Executable 4-Stage Pipeline** | [WORKFLOW.md](WORKFLOW.md), [stages/](stages/01-discovery.md), [DESIGN.template.md](DESIGN.template.md), [brief.template.md](brief.template.md), [design-studio.md](design-studio.md), [handoff.md](handoff.md), `design-tokens/index.cjs`, and [check.cjs](check.cjs). | Every product design, token change, screen build, and release verification. |
| **Layer C — Focused Surface-Aware References** | [references/craft-toolbox.md](references/craft-toolbox.md) (all projects), [references/mobile-motion-stack.md](references/mobile-motion-stack.md) (mobile/RN/native Stage 3), [references/web-inspiration.md](references/web-inspiration.md) (web/PWA/Electron/Tauri Stage 1), [references/web-motion-stack.md](references/web-motion-stack.md) (web/PWA/Electron/Tauri Stage 3), [references/media-3d-stack.md](references/media-3d-stack.md) (on-demand video/3D), indexed by [references/resources.md](references/resources.md). | Triggered automatically by stage and surface; never dump all references into routine UI coding context. |

## Files in This Kit

- [WORKFLOW.md](WORKFLOW.md) — End-to-end 4-stage pipeline from raw idea to verified release evidence.
- [PRECEDENCE.md](PRECEDENCE.md) — Conflict-resolution matrix ready to link from your repo's `AGENTS.md`.
- [DESIGN.template.md](DESIGN.template.md) — Domain-neutral starter `DESIGN.md` with WCAG-verified light & dark YAML tokens.
- [brief.template.md](brief.template.md) — Structured Stage 1 discovery brief and concept exploration matrix.
- [design-studio.md](design-studio.md) — Framework-agnostic spec for a live light/dark Design Studio sandbox screen.
- [handoff.md](handoff.md) — Structured handoff and verification evidence record.
- [check.cjs](check.cjs) & [check.test.cjs](check.test.cjs) — Zero-dependency physical release-build performance gate.
- `stages/` — Actionable playbooks:
  - [01-discovery.md](stages/01-discovery.md)
  - [02-tokens.md](stages/02-tokens.md)
  - [03-implementation.md](stages/03-implementation.md)
  - [04-verification.md](stages/04-verification.md)
- `references/` — Surface-aware, anti-slop reference guides:
  - [resources.md](references/resources.md) (concise index + `kerf skills packs`)
  - [craft-toolbox.md](references/craft-toolbox.md) (active anti-slop engine for all surfaces)
  - [mobile-motion-stack.md](references/mobile-motion-stack.md) (`expo-mobile | mobile-rn | native-android | native-ios` Stage 3)
  - [web-inspiration.md](references/web-inspiration.md) (`web | pwa | electron | tauri` Stage 1)
  - [web-motion-stack.md](references/web-motion-stack.md) (`web | pwa | electron | tauri` Stage 3)
  - [media-3d-stack.md](references/media-3d-stack.md) (on-demand 3D & video production)

## Quick Commands

Run from your project root (adjust paths if you scaffolded into a custom directory):

```bash
# 1. Copy starter templates into a new project
cp docs/design/brief.template.md docs/design/brief.md
cp docs/design/DESIGN.template.md DESIGN.md

# 2. Sync DESIGN.md tokens into CSS + JSON (runs WCAG 2.1 contrast gate automatically)
node tools/design-tokens/index.cjs --design DESIGN.md --target uniwind
node tools/design-tokens/index.cjs --design DESIGN.md --target css --out-css src/tokens.css --out-json src/tokens.json
node tools/design-tokens/index.cjs --design DESIGN.md --target json --out-json src/tokens.json

# 3. Verify zero drift and passing WCAG contrast in CI / pre-commit
node tools/design-tokens/index.cjs --design DESIGN.md --target uniwind --check

# 4. Run the performance gate test suite
node --test docs/design/check.test.cjs

# 5. Evaluate a physical release-build benchmark report (0 PASS, 1 FAIL, 2 UNVERIFIED)
node docs/design/check.cjs perf-report.json
```

## Link From `AGENTS.md`

Add this short pointer to your repository's `AGENTS.md` so every coding agent resolves skill conflicts identically:

```markdown
## Design System Precedence
- Canonical tokens & product decisions: `DESIGN.md` (compiled via `design-tokens/index.cjs`).
- Before designing or editing UI, follow `docs/design/PRECEDENCE.md` and `docs/design/WORKFLOW.md`.
- Load `docs/design/references/resources.md` only during Stage 1 exploration or showcase/video tasks.
```
