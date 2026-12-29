# Design Brief — <Product Name>

> Copy this file to `docs/design/brief.md` during Stage 1. Complete every section before authoring `DESIGN.md`.

## 1. Product Context

- **Product / App Name:**
- **Platform Target:** `mobile-expo` | `mobile-rn` | `native-android` | `native-ios` | `web` | `pwa` | `electron` | `tauri` | `cross-platform`
- **Primary User Persona:** (Who is holding the device, in what environment, with what constraints — e.g., one-handed outdoor use, gloved fingers, rapid desk triage, low connectivity?)
- **Core Job Statement:** "When <situation>, I want to <action>, so I can <outcome>."

## 2. Top 3 Recurring Tasks

| Priority | Task | Frequency | Success Metric |
| --- | --- | --- | --- |
| 1 | | | |
| 2 | | | |
| 3 | | | |

## 3. Most Expensive Mistake

- **Mistake:** (e.g., submitting payment twice, deleting unsaved draft, reading stale count as zero, acting on the wrong record)
- **Prevention Rule:** (How UI hierarchy, confirmation, state labeling, and recovery prevent it)

## 4. Density & Interaction Tier

Select one and justify briefly:

- [ ] **Calm** — Generous whitespace, low data volume, reading/onboarding/editorial pace.
- [ ] **Balanced** — Standard consumer/workspace app; clear primary action with supporting metadata.
- [ ] **High-Density Utility** — Operational tool, POS, logistics, dashboard; tabular numbers, compact rows, rapid repeat taps.

**Justification:**

## 5. Technical & Token Target

- **Token Emitter Target:** `uniwind` | `css` | `json`
- **CSS Variable Prefix:** `theme` (or custom short prefix)
- **Required Themes:** Light + Dark (parity enforced by `design-tokens/index.cjs`)
- **Min Narrow Width:** `320` logical units (or document target breakpoints)
- **Font Scaling Requirement:** Support system dynamic type / font scaling without clipping critical values

## 6. Concept Exploration Matrix (2–3 Distinct Directions)

Generate 2–3 genuinely different visual directions before locking tokens (use `imagegen-frontend-mobile` for mobile or `design-taste-frontend` for web).

| Dimension | Concept A | Concept B | Concept C (Optional) |
| --- | --- | --- | --- |
| **Mood / Metaphor** | | | |
| **Canvas / Surface Strategy** | | | |
| **Accent & Action Hue** | | | |
| **Heading / Body Font Pairing** | | | |
| **Layout Rhythm** | | | |
| **Signature Micro-Interaction** | | | |
| **Biggest Risk / Trade-off** | | | |

- **Selected Direction:** Concept `A` | `B` | `C`
- **Why It Won:** (Tie directly to top 3 tasks, most expensive mistake, and density tier)
- **Motion Character:** `Crisp & Tactile` | `Calm & Fluid` | `Instant Utility` — list 2–3 signature interactions (e.g., sliding pill tabs, swipe-action detent, TrueSheet choreography, rolling tabular counter, morphing state icon, radial theme reveal)
- **Font Asset Plan (Mobile/Native):** (e.g., `expo-font` config plugin with bundled `.ttf`/`.otf` in `assets/fonts/` or `@expo-google-fonts/*`, plus any `fontAlias` mappings)

## 7. Anti-Slop Banlist (Must Avoid)

Check off defaults this product explicitly rejects:

- [ ] Generic purple/indigo gradient hero or neon glow on dark cards
- [ ] Eyebrow pills and uppercase monospace status badges everywhere
- [ ] Equal-weight 3-card dashboard trios placed before the primary action
- [ ] Ambiguous status dots without text or icon pairs
- [ ] Showing `0` or empty state when data is actually **stale**, **pending**, or **unavailable**
- [ ] Transparent outline buttons that vanish against `canvas`
- [ ] Opacity-only press feedback (`opacity: 0.8`) with no surface/tint shift
- [ ] Continuous decorative animations running at rest
- [ ] Product-specific bans: _(list 2–3 rules unique to this app)_

## 8. Exit Criteria Check

- [ ] Top 3 tasks and most expensive mistake are specific and testable.
- [ ] At least 2 distinct visual concepts were compared before choosing one.
- [ ] Target token emitter (`uniwind` / `css` / `json`) and prefix are decided.
- [ ] Ready to proceed to [Stage 2 — Tokens](stages/02-tokens.md).
