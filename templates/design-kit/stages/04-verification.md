# Stage 4 — Live Sandbox & Verification Gate

> **Goal:** Prove that the implementation looks sharp, stays accessible in edge cases, and meets physical release-build performance budgets before shipping.

## Inputs

- Built application with an up-to-date [Design Studio](../design-studio.md) sandbox screen.
- Token compiler (`tools/design-tokens/index.cjs`) and perf gate (`docs/design/check.cjs`).
- [handoff.md](../handoff.md) template.

## Step-by-Step Protocol

1. **Run static & token gates.**
   ```bash
   node tools/design-tokens/index.cjs --design DESIGN.md --target <uniwind|css|json> --check
   node --test docs/design/check.test.cjs
   ```
   Confirm exit code `0` on both before spending time on device runs.
2. **Inspect the live Design Studio sandbox.**
   Walk through every section in [design-studio.md](../design-studio.md):
   - Toggle **Light** and **Dark** modes live.
   - Verify dark `surface` lifts cleanly above `canvas` even without shadows.
   - Tap interactive controls to confirm unmistakable pressed feedback, disabled legibility, loading stability, and inline errors.
   - Confirm empty, no-match, pending, stale, and unavailable states are visually distinct.
   - **On `web | pwa | electron | tauri`:** Capture deterministic PNG/SVG snapshots of key Design Studio & screen states using **SnapDOM** (`https://github.com/zumerlab/snapdom`, see [craft-toolbox.md](../references/craft-toolbox.md)) for visual regression diffs and AI self-review alongside `check.cjs`. Keep SnapDOM strictly in dev/QA tooling — never in mobile runtime bundles.
3. **Run responsive & accessibility stress checks.**
   - Narrow width (`320` logical units): zero clipped prices, IDs, or labels.
   - Enlarged system font scaling (`1.3x`–`1.5x`): rows expand gracefully without overlap.
   - Open software keyboard: focused field, error text, and submit button remain reachable.
   - OS reduced motion enabled: transitions snap cleanly without breaking state.
4. **Capture physical release-build performance evidence.**
   For each critical interaction (navigation switch, sheet/drawer open/close, primary action press, heavy list scroll):
   - Build a **release** binary (never debug/dev-client FPS) and install on a **physical** device.
   - Collect `>= 3` runs, `>= 30` inputs, and `>= 300` active frames for both baseline and candidate.
   - Save two distinct, non-empty trace files (`before.trace`, `after.trace`).
   - Write a JSON report:
     ```json
     {
       "device": "Pixel 8",
       "hz": 120,
       "release": true,
       "physical": true,
       "scenario": "primary-action-press",
       "baseline": {
         "runs": 3,
         "inputs": 30,
         "frames": 300,
         "missed": 1,
         "p95Ms": 38,
         "trace": "traces/before.trace"
       },
       "candidate": {
         "runs": 3,
         "inputs": 30,
         "frames": 300,
         "missed": 1,
         "p95Ms": 36,
         "trace": "traces/after.trace"
       }
     }
     ```
5. **Run the performance gate.**
   ```bash
   node docs/design/check.cjs perf-report.json
   ```
   Interpret exit codes strictly:
   - **`0` (`PASS`)** — Within budgets (`<= 1%` missed frames, `p95 <= 50 ms`) and no regression vs. baseline.
   - **`1` (`FAIL`)** — Budget exceeded or regressed. **Veto power:** simplify blurs/shadows/re-renders/animations and re-measure.
   - **`2` (`UNVERIFIED`)** — Incomplete, non-release, emulator, or duplicate trace evidence. Never report this as passing.
6. **Complete the handoff record.**
   Fill out [handoff.md](../handoff.md) with command results, screenshots, trace paths, and any explicitly unverified items.

## Anti-Slop Checks

- [ ] No approval based solely on a single desktop screenshot or debug build FPS.
- [ ] No missing or identical trace files disguised as a passing perf check.
- [ ] Cold launch, rapid gesture reversal, and keyboard-return flows tested.

## Required Output Artifacts

- Passing token check output (`--check` exit `0`).
- Visual confirmation captures (light, dark, narrow width, large font; `SnapDOM` PNG/SVG snapshots on `web | pwa | electron | tauri`).
- Performance report JSON + 2 distinct trace files + `check.cjs` exit code.
- Completed `handoff.md` summary.

## Exit Criteria

- Token & WCAG gate exits `0`.
- Visual & accessibility checklist has zero unresolved defects.
- Performance gate exits `0` (or any remaining `UNVERIFIED` status is explicitly flagged to the reviewer with reason).
