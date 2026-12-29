# Stage 2 — Token Engineering & `DESIGN.md` Compiler

> **Goal:** Translate the approved Stage 1 brief into a complete, domain-specific `DESIGN.md` with light/dark semantic parity, verified WCAG 2.1 contrast, and freshly compiled CSS/JSON tokens.

## Inputs

- Approved `docs/design/brief.md`.
- Starter [DESIGN.template.md](../DESIGN.template.md).
- Active anti-slop toolbox: [references/craft-toolbox.md](../references/craft-toolbox.md) (Fontshare/mono rotation matrix, 4 palette mood recipes, `Realtime Colors` & `Pastel`, platform icon variety).
- Compiler: `tools/design-tokens/index.cjs` (adjust path to match where you scaffolded `design-tokens`).

## Step-by-Step Protocol

1. **Start from the domain-neutral template.**
   ```bash
   cp docs/design/DESIGN.template.md DESIGN.md
   ```
2. **Customize the YAML front matter.**
   - Update `name`, `description`, `version`, and `prefix` (used for `--color-<prefix>-<role>` in `uniwind` mode).
   - Define **identical key sets** under `colors.light` and `colors.dark`. Common semantic roles validated by the contrast gate:
     - Surfaces: `canvas`, `halo`, `surface`, `island`, `tint`
     - Text & boundaries: `ink`, `muted`, `line`, `edge`, `focus`
     - Primary commitment: `action`, `depth`, `onAction`, `rim`
     - Semantics: `brand`, `success`, `warning`, `info`, `danger`
     - Alpha-bearing colors (`#RRGGBBAA`) are supported (e.g., `shadow: "#11182724"`); the contrast gate composites alpha over the background color cleanly.
   - Define `typography` roles (`fontFamily`, `fontSize`, `fontWeight`, optional `lineHeight`, optional `fontAlias`) using a deliberate pairing rotated from [craft-toolbox.md](../references/craft-toolbox.md) (e.g., Fontshare display/body + `0xProto` / `Maple Mono` / `Recursive` for tabular numerals & IDs). Use `fontAlias` when native builds load renamed font assets.
   - **Wire mobile font assets early:** On Expo/RN, if `DESIGN.md` declares non-system fonts, add `expo-font` (via `app.json` config plugin + `assets/fonts/*.ttf|otf` or `@expo-google-fonts/*`) so native builds never silently fall back to system Georgia/Roboto. Watch for `design-tokens/index.cjs` font-wiring warnings.
   - Choose the product's **icon strategy & texture budget** from [craft-toolbox.md](../references/craft-toolbox.md) (mobile: SF Symbols / Material Symbols, unbarreled `lucide-react-native`, `Neat Icons`, selective `Fluent Emoji`; web/PWA/Electron/Tauri: `Neat Icons`, `Animated Icons`, `ItsHover`, budgeted `Pattern Craft` / `CSS Doodle`). Record it in `DESIGN.md` prose so every screen stays cohesive and avoids default Lucide-clone sameness.
   - Define `spacing` (4-point grid with `target >= 48px`, `button >= 52px`), `rounded`, and the structured `motion` contract (`springs`: `snappy`/`tactile`/`fluid`/`sheet`; `gestures`: `pressScale`/`swipeCommitRatio`/`swipeVelocityPx`/`detentHaptic`; `layout`: `maxStaggerItems`/`staggerStepMs`; `scroll`: `headerCollapseDistance`/`parallaxMaxOffset`; `reducedMotion`: `strategy`/`fallbackFadeMs`).
3. **Rewrite the prose sections of `DESIGN.md`.**
   - Replace every placeholder paragraph with concrete product rules: decision principles, screen reading orders, copy tone examples, tactile press rules, and product-specific Do's and Don'ts.
4. **Compile tokens and run the WCAG 2.1 contrast gate.**
   ```bash
   # Uniwind (Expo / React Native)
   node tools/design-tokens/index.cjs --design DESIGN.md --target uniwind --out-css src/global.css --out-json src/lib/design-tokens.json

   # Standard CSS (Web)
   node tools/design-tokens/index.cjs --design DESIGN.md --target css --out-css src/tokens.css --out-json src/tokens.json

   # JSON only (Compose / SwiftUI / headless)
   node tools/design-tokens/index.cjs --design DESIGN.md --target json --out-json src/tokens.json
   ```
5. **Fix every contrast failure before moving on.**
   The built-in gate enforces:
   - `ink` & `muted` on `canvas` and `surface`: **`>= 4.5:1`**
   - `brand`, `danger`, `success`, `warning`, `info` on `surface`: **`>= 4.5:1`**
   - `onAction` on `action` and `depth`: **`>= 4.5:1`**
   - `edge` & `focus` on `canvas` and `surface`: **`>= 3.0:1`**
   If any pair fails, adjust the hex value in `DESIGN.md` and re-run until exit code is `0`. Never silence a failure with `--no-contrast` for production tokens.
6. **Verify idempotence and drift detection.**
   ```bash
   node tools/design-tokens/index.cjs --design DESIGN.md --target uniwind --check
   ```
   Wire this `--check` command into your `package.json` scripts and pre-commit/CI pipeline.

## Anti-Slop Checks

- [ ] Font pairing intentionally rotated (no unexamined default `Inter` + indigo clone), mobile font assets wired (`expo-font` / `assets/fonts/`), and icon strategy recorded per [craft-toolbox.md](../references/craft-toolbox.md).
- [ ] Structured `motion` contract (`springs`, `gestures`, `layout`, `scroll`, `reducedMotion`) defined for the product's interaction feel.
- [ ] No light/dark key mismatch (compiler throws listing exact missing/extra keys).
- [ ] Dark `surface` is visibly lifted above dark `canvas` even with shadows disabled.
- [ ] Every semantic foreground (`brand`, `success`, `warning`, `info`, `danger`) passes `4.5:1` on `surface`.
- [ ] Touch targets and primary button heights meet platform minimums (`>= 48` logical units).
- [ ] Generated CSS/JSON files contain zero hand-edited overrides.

## Required Output Artifacts

- Bespoke `DESIGN.md` (front matter + product-specific prose).
- Compiled output file(s): `src/lib/design-tokens.json` and (for `uniwind` / `css`) updated stylesheet.

## Exit Criteria

- `node tools/design-tokens/index.cjs --design DESIGN.md --target <target> --check` exits **`0`** with all contrast checks passing.
- Ready to proceed to [Stage 3 — Implementation Bridge](03-implementation.md).
