# 4-Stage `DESIGN.md` Workflow

This workflow turns a raw product idea into a token-verified, visually reviewed, performance-gated interface without letting generic AI defaults leak into production.

```text
Raw Idea
  -> Stage 1: Discovery & Concepts   (docs/design/brief.md + 2–3 distinct directions)
  -> Stage 2: Tokens & WCAG Gate     (DESIGN.md + design-tokens/index.cjs --check)
  -> Stage 3: Implementation Bridge  (platform UI under PRECEDENCE.md)
  -> Stage 4: Sandbox & Verification (Design Studio + check.cjs + handoff.md)
```

## Stage Overview

| Stage | Playbook | Primary Inputs | Required Outputs | Exit Gate |
| --- | --- | --- | --- | --- |
| **1. Discovery** | [stages/01-discovery.md](stages/01-discovery.md) | Raw product idea, target platform (`mobile`, `web`, `pwa`, `electron`, `tauri`), constraints | `docs/design/brief.md` + 2–3 visual concepts + selected direction | Top 3 tasks, most expensive mistake, density tier, font/palette rotation & anti-slop banlist locked |
| **2. Tokens** | [stages/02-tokens.md](stages/02-tokens.md) | Approved brief + [craft-toolbox.md](references/craft-toolbox.md) | `DESIGN.md` + compiled JSON/CSS tokens | Zero light/dark key mismatch, icon system chosen, WCAG 2.1 gate passes, `--check` exits `0` |
| **3. Implementation** | [stages/03-implementation.md](stages/03-implementation.md) | `DESIGN.md` + [PRECEDENCE.md](PRECEDENCE.md) (+ [mobile-motion-stack.md](references/mobile-motion-stack.md) on mobile or [web-motion-stack.md](references/web-motion-stack.md) on web) | Shared primitives, signature motion & feature screens | Every control covers default/pressed/disabled/loading/error/empty states; zero DOM libs on mobile |
| **4. Verification** | [stages/04-verification.md](stages/04-verification.md) | Built app + Design Studio + release traces (or `SnapDOM` captures on web) | Updated Design Studio + `check.cjs` output + `handoff.md` | Visual checks complete; `check.cjs` exits `0` (or explicitly logged as `UNVERIFIED`) |

## Operating Rules

1. **Never skip straight to hex codes or JSX.** Complete Stage 1 before authoring `DESIGN.md` on any new product or major redesign.
2. **One source of truth.** Never hand-edit generated token blocks in CSS or JSON. Edit `DESIGN.md` front matter and re-run `design-tokens/index.cjs`.
3. **Fail fast on accessibility and drift.** Wire `design-tokens/index.cjs --check` into pre-commit or CI so broken contrast and stale outputs cannot land.
4. **Load only the reference triggered by your stage and surface.** Always apply [references/craft-toolbox.md](references/craft-toolbox.md) for font/palette/icon variety; load [references/mobile-motion-stack.md](references/mobile-motion-stack.md) (Stage 3) for `expo-mobile | mobile-rn | native-android | native-ios`; load [references/web-inspiration.md](references/web-inspiration.md) (Stage 1) and [references/web-motion-stack.md](references/web-motion-stack.md) (Stage 3) only for `web | pwa | electron | tauri`; load [references/media-3d-stack.md](references/media-3d-stack.md) only for video/3D showcase work. See [references/resources.md](references/resources.md) for the index.
5. **Respect veto power.** A screenshot never overrides a failing physical release trace. If `check.cjs` returns `1` (`FAIL`), simplify or redesign before shipping. If it returns `2` (`UNVERIFIED`), document why and do not claim the performance gate passed.

## Quick Decision Tree

- **Starting a new app or visual overhaul?** Start at [Stage 1 — Discovery](stages/01-discovery.md).
- **Changing palette, fonts, spacing, or radii?** Start at [Stage 2 — Tokens](stages/02-tokens.md).
- **Building or refactoring a screen inside an existing system?** Start at [Stage 3 — Implementation](stages/03-implementation.md) with [PRECEDENCE.md](PRECEDENCE.md).
- **Reviewing a PR, fixing jank, or shipping a release?** Run [Stage 4 — Verification](stages/04-verification.md).
