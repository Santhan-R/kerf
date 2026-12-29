# Design Studio Sandbox Specification

A **Design Studio** is an internal, non-production sandbox screen (or route) inside the app that renders every token, type role, interactive state, and edge condition live in both light and dark modes. It lets engineers and agents verify real native rendering instead of guessing from code or static mockups.

## Placement & Guardrails

- Keep the route behind a dev/preview entry point (e.g., `/design-studio`, a hidden menu row in dev builds, or a Storybook/Ladle story on web).
- Sample data and experimental controls inside Design Studio **never** define production business logic.
- Always include a live **Light / Dark theme toggle** pinned in the header so both palettes can be inspected in place without restarting.

## Required Sections

Build these sections vertically in a single scrollable view (with safe-area clearance and bottom padding):

### 1. Color Token Swatches
- Render every semantic role from `DESIGN.md` grouped by function:
  - **Surfaces:** `canvas`, `halo`, `surface`, `island`, `tint`
  - **Text & Lines:** `ink`, `muted`, `line`, `edge`, `focus`
  - **Actions:** `action`, `depth`, `onAction`, `rim`
  - **Semantics:** `brand`, `success`, `warning`, `info`, `danger`
- Show the token name and resolved hex string beside each swatch.
- Display sample pairs **in context**: `ink` and `muted` on both `canvas` and `surface`; `onAction` on `action` and `depth`; each semantic color with an icon and text label on `surface`.

### 2. Typography Ramp
- Render every role declared in `DESIGN.md` (`display`, `title`, `heading`, `metric`, `body`, `compact`, `label`, `action`) using realistic domain strings (including long wrapping names and tabular numeric alignment examples like `1,248.50` / `09:42`).
- Display font family/alias, size, weight, and line height beside each sample.

### 3. Spacing, Radii & Touch Targets
- Visual ruler strips for key spacing tokens (`xs`, `sm`, `md`, `gutter`, `section`).
- Live boxes demonstrating `small`, `control`, `button`, `group`, `sheet`, and `island` radii.
- A visual bounding check confirming interactive rows meet `row` / `target` (`>= 48` logical units) and primary buttons meet `button` (`>= 52`).

### 4. Interactive Tactile States Matrix
Render each core control (`Primary Button`, `Secondary / Outline Button`, `Text Input`, `List / Picker Row`, `Chip / Toggle`, `Icon Button`) across **all** applicable states:
- **Default**
- **Pressed** (verify real interactive tap shows visible surface/tint shift + platform ripple/compression, not opacity-only)
- **Focused** (visible `focus` border/ring)
- **Disabled** (legible label + explanation of why blocked, never faded into invisibility)
- **Loading / Busy** (layout stays stable; double-submit prevented)
- **Error** (inline message beside the control; draft remains editable)

### 5. Operational Collection & Recovery States
Show realistic examples distinguishing:
- **Empty** (genuinely zero items, with next action)
- **No search matches** (filter active, with clear-filter action)
- **Pending / Syncing** (in-flight work clearly distinguished from saved)
- **Stale** (cached data with timestamp)
- **Unavailable / Error** (failed fetch with explicit retry — never rendered as `0`)

### 6. Responsive & Accessibility Stress Tests
- **Narrow width (`320` logical units):** Verify titles wrap, status moves below headings, and prices/IDs never clip.
- **Font scaling (`1.3x` – `1.5x` / OS Large Text):** Verify rows grow vertically instead of truncating essential text or overflowing containers.
- **Dark mode without shadows:** Visually confirm `surface` remains distinguishable from `canvas` and essential borders (`edge`, `line`) stay crisp.
- **Reduced motion:** Confirm toggles, sheets, and tab switches snap cleanly when OS reduced motion is enabled.

### 7. Motion, Gesture & Haptic Playground
Verify live choreography against `tokens.motion.*` instead of judging motion from static screenshots:
- **Spring intent tester:** Trigger `snappy`, `tactile`, `fluid`, and `sheet` presets side-by-side to confirm zero overshoot jank and clean interruption on rapid re-taps.
- **Signature micro-interactions:** Live interactive samples for the app's active patterns (e.g., sliding segmented pill, swipe-action row with detent haptic, rolling tabular counter, SVG progress ring / morphing icon, TrueSheet detent trigger, or radial theme toggle).
- **Reduced motion check:** Toggle OS reduced motion and confirm every sample snaps or cross-fades cleanly (`<= fallbackFadeMs`) with zero broken final state.

## Verification Checklist

- [ ] Every swatch and type role reads directly from compiled `design-tokens.json` (no hardcoded hex duplicates).
- [ ] Zero clipped labels at `320` width in both light and dark modes.
- [ ] Zero clipped or overlapping text at enlarged system font scale.
- [ ] Pressed feedback is unmistakably visible on both light and dark surfaces.
- [ ] Motion & gesture samples feel snappy, interruptible, and respect OS reduced motion.
- [ ] All 5 operational collection states are visually distinct.
