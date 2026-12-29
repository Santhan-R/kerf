# Design Verification & Handoff

> Copy this template for PR summaries, milestone sign-offs, or agent-to-agent handoffs.

## Summary

- **Feature / Scope:**
- **Date:**
- **Author / Agent:**
- **Platform & Target:** (`mobile-expo` | `mobile-rn` | `native-android` | `native-ios` | `web`)
- **Reference Docs:** `DESIGN.md`, `docs/design/brief.md`, `docs/design/PRECEDENCE.md`

## What Changed

- **Tokens changed in `DESIGN.md`:** (List added/modified roles or "None")
- **Components / screens updated:**
- **Motion / interaction changes:**

## Token & Contrast Gate

- Command run: `node tools/design-tokens/index.cjs --design DESIGN.md --target <uniwind|css|json> --check`
- Result: `PASS` | `FAIL`
- Notes: (Include any adjusted hex pairs or `--prefix` used)

## Visual & Accessibility Checklist

| Check | Light | Dark | Notes |
| --- | --- | --- | --- |
| Primary task clarity & reading order | [ ] | [ ] | |
| Pressed / disabled / loading / error states | [ ] | [ ] | |
| Empty / no-match / stale / unavailable states | [ ] | [ ] | |
| Narrow width (`320` logical units) | [ ] | [ ] | |
| Enlarged system font scaling | [ ] | [ ] | |
| Dark mode boundaries without shadows | N/A | [ ] | |
| Safe areas & open keyboard clearance | [ ] | [ ] | |
| Branded fonts loaded natively (zero silent fallback) | [ ] | [ ] | |
| Signature motion, gestures & haptics (interruptible) | [ ] | [ ] | |
| Reduced motion fallback (`useReducedMotion`) | [ ] | [ ] | |

## Performance Gate (`check.cjs`)

- **Report file:**
- **Device & refresh rate:** (e.g., Pixel 8, 120 Hz, physical release build)
- **Scenario tested:** (e.g., tab switch, drawer open/close, primary button press)
- **Command run:** `node docs/design/check.cjs <report.json>`
- **Exit code:** `0` (`PASS`) | `1` (`FAIL`) | `2` (`UNVERIFIED`)

| Metric | Baseline | Candidate | Budget |
| --- | --- | --- | --- |
| Runs | | | `>= 3` |
| Inputs | | | `>= 30` |
| Active frames | | | `>= 300` |
| Missed frames (%) | | | `<= 1.0%` & no regression |
| Press feedback p95 (ms) | | | `<= 50 ms` & no regression |
| Distinct trace files | | | 2 non-empty traces |

## Evidence & Artifacts

- Screenshots / recordings: (attach paths or links)
- Trace file paths:
  - Baseline:
  - Candidate:

## Open Risks / Unverified Items

- (List anything deferred, unavailable device hardware, or follow-up work. Never mark an `UNVERIFIED` gate as passed.)
