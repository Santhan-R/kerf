# Stage 1 — Discovery & Visual Exploration

> **Goal:** Turn a raw product idea into a locked `docs/design/brief.md` with 2–3 explored visual directions and an explicit anti-slop banlist — **before** writing a single token or UI component.

## Inputs

- Raw product prompt, user notes, or existing screens to redesign.
- Target platform (`mobile-expo`, `mobile-rn`, `native-android`, `native-ios`, `web`, `pwa`, `electron`, `tauri`, or `cross-platform`).
- Copy of [brief.template.md](../brief.template.md).

## Surface-Triggered References

- **ALL projects (always active — anti-slop engine):** [references/craft-toolbox.md](../references/craft-toolbox.md) — use the Fontshare/mono typography rotation matrix and 4 contrasting palette mood recipes so unrelated apps never collapse into identical defaults.
- **Auto-loaded for `web | pwa | electron | tauri`:** [references/web-inspiration.md](../references/web-inspiration.md) — grouped by archetype (desktop/app shells, marketing/landing, interactive shaders/motion, decks).
- **Core skills:** `imagegen-frontend-mobile` (mobile concept exploration) or `design-taste-frontend` (web/editorial art direction).
- **Video / 3D showcase work only:** [references/media-3d-stack.md](../references/media-3d-stack.md).

## Step-by-Step Protocol

1. **Create the working brief.**
   ```bash
   cp docs/design/brief.template.md docs/design/brief.md
   ```
2. **Anchor on real work, not aesthetics first.**
   - Name the exact user persona and physical environment (one-handed standing, low light, noisy counter, desktop multitasking).
   - List the **top 3 recurring tasks** sorted by frequency.
   - Define the **most expensive mistake** (e.g., double charge, acting on stale stock, losing a draft) and write the UI rule that prevents it.
3. **Choose the density tier.**
   - Pick **Calm**, **Balanced**, or **High-Density Utility**.
   - Lock the narrowest supported width (default `320` logical units for mobile) and font scaling expectation.
4. **Explore 2–3 genuinely distinct visual directions.**
   - Do **not** vary only one accent hue. Vary canvas mood, **Fontshare / mono typography pairing** (per [craft-toolbox.md](../references/craft-toolbox.md)), surface hierarchy, and layout rhythm across Concept A, Concept B, and optionally Concept C.
   - Check [craft-toolbox.md](../references/craft-toolbox.md) before locking fonts or palette: do **not** reuse the same default `Inter` / `Plus Jakarta Sans` + indigo combo from an earlier unrelated project.
   - For **`web | pwa | electron | tauri`**, pull 2–3 structural references from [web-inspiration.md](../references/web-inspiration.md) matching the product archetype (app shell/SaaS/desktop vs. marketing vs. interactive motion).
   - On mobile, invoke `imagegen-frontend-mobile` for visual flow art direction. On web, invoke `design-taste-frontend` (skip its HTML scripts if targeting native mobile).
   - Fill out the Concept Exploration Matrix in `docs/design/brief.md`.
5. **Select one direction and record why.**
   - Score each concept against: (a) clarity of the #1 task, (b) prevention of the most expensive mistake, (c) readability in both bright daylight and dark rooms.
6. **Lock the anti-slop banlist.**
   - Review `expo-design-system`'s `references/native-slop.md` (if installed) and the default bans in `brief.template.md`.
   - Add 2–3 product-specific bans (e.g., "never abbreviate currency totals", "never use a green dot without a label").
7. **Pick the token emitter target.**
   - `uniwind` for Expo / RN projects using Uniwind `@variant light` / `@variant dark`.
   - `css` for web projects using `:root` / `[data-theme="dark"]` custom properties.
   - `json` for native Kotlin/Compose, SwiftUI, or custom theme consumers.

## Anti-Slop Checks

- [ ] No purple/neon default gradients chosen without a domain reason.
- [ ] Primary task sits visibly ahead of summary cards or decorative heroes.
- [ ] Status states distinguish **zero**, **pending**, **stale**, and **unavailable**.
- [ ] Typography pairing is intentional (heading character vs. legible body/tabular numerals) and bundled font-loading strategy is planned for native targets.
- [ ] Motion character (`Crisp & Tactile` / `Calm & Fluid` / `Instant Utility`) and 2–3 signature micro-interactions are named so Stage 3 doesn't fall back to bare fade-ins.

## Required Output Artifacts

- Completed `docs/design/brief.md`.
- Recorded concept comparison (images or structured matrix notes) and final direction choice.

## Exit Criteria

- All 8 sections of `docs/design/brief.md` are filled in with concrete, product-specific answers.
- User or product owner agrees on the selected direction, density tier, and token target.
- Ready to proceed to [Stage 2 — Tokens & `DESIGN.md`](02-tokens.md).
