---
version: "1.0"
name: Product Design System
description: Calm, high-contrast operational interface with mineral neutrals and cobalt actions
prefix: theme
colors:
  primary: "#1E4FD6"
  light:
    canvas: "#F4F5F7"
    halo: "#E6ECFA"
    surface: "#FFFFFF"
    ink: "#181C24"
    muted: "#525A66"
    line: "#DCE0E6"
    edge: "#737B87"
    focus: "#1D4ED8"
    action: "#1E4FD6"
    depth: "#163CA8"
    onAction: "#FFFFFF"
    rim: "#112D7F"
    tint: "#EBF0FC"
    danger: "#B42336"
    island: "#FFFFFF"
    shadow: "#11182724"
    brand: "#1A45B8"
    success: "#0F6A48"
    warning: "#8A4500"
    info: "#185696"
  dark:
    canvas: "#121418"
    halo: "#1E273A"
    surface: "#1D2128"
    ink: "#F3F5F8"
    muted: "#AEB5C2"
    line: "#303642"
    edge: "#7E8696"
    focus: "#8CB0FF"
    action: "#7AA4FF"
    depth: "#5C8DF7"
    onAction: "#0A101D"
    rim: "#C2D5FF"
    tint: "#1E2942"
    danger: "#FF949E"
    island: "#232831"
    shadow: "#00000070"
    brand: "#99BCFF"
    success: "#6CE0AC"
    warning: "#FFC07A"
    info: "#8CC8FF"
typography:
  display:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 32px
    fontWeight: 800
    lineHeight: 38px
  title:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
  heading:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
  metric:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
  body:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 22px
  compact:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  label:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
  action:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 700
    lineHeight: 20px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  gutter: 16px
  inset: 16px
  section: 24px
  row: 56px
  target: 48px
  button: 52px
rounded:
  small: 8px
  control: 12px
  button: 14px
  group: 18px
  sheet: 24px
  island: 28px
  full: 9999px
motion:
  fastMs: 120
  normalMs: 180
  panelInMs: 220
  panelOutMs: 160
  springDamping: 26
  springStiffness: 320
  springs:
    snappy:
      damping: 22
      stiffness: 380
      mass: 0.8
    tactile:
      damping: 26
      stiffness: 320
      mass: 1
    fluid:
      damping: 28
      stiffness: 220
      mass: 1
    sheet:
      damping: 30
      stiffness: 280
      mass: 1
  gestures:
    pressScale: 0.975
    swipeCommitRatio: 0.35
    swipeVelocityPx: 700
    detentHaptic: true
  layout:
    enabled: true
    preset: tactile
    maxStaggerItems: 6
    staggerStepMs: 35
  scroll:
    headerCollapseDistance: 96
    parallaxMaxOffset: 24
  reducedMotion:
    strategy: snap
    fallbackFadeMs: 100
---

# Product Design System

## Overview

Replace this paragraph with the real product story: who is holding the device,
what they are trying to finish quickly, and what mistake is most expensive.

Use the [4-stage workflow](docs/design/WORKFLOW.md) to move from a raw idea to
verified UI, and follow the [precedence matrix](docs/design/PRECEDENCE.md) when
combining design skills. The front matter above is the single source of truth
compiled by `design-tokens/index.cjs`.

### Decision Principles

1. **Protect the core action.** Keep the target object, key value, and current
   state visible together so the user never acts blind.
2. **Give the next step one clear home.** Promote the primary task above
   secondary stats, filters, or promotional surfaces.
3. **Keep work recoverable.** Preserve drafts, scroll position, and explicit
   reasons when an action is blocked or fails.
4. **Cut decorative noise.** Skip eyebrow pills, uppercase mono badges,
   equal-weight card trios, routine chevrons, and idle glow. Distinguish
   **pending**, **stale**, **unavailable**, and **zero** explicitly.
5. **Respect physical budgets.** Every ornament yields to frame deadlines and
   press-feedback latency.

## Colors

Use `canvas` behind the screen and `surface` for grouped content. Keep `surface`
visibly lifted above `canvas` in dark mode without relying on shadows alone.

Use `ink` for primary content, `muted` for supporting copy, `line` for
decorative dividers, `edge` for essential control boundaries, and `focus` for
active inputs or rings. Use `brand`, `success`, `warning`, `info`, and `danger`
as readable foregrounds on `surface`, always paired with an icon or explicit
text label.

Primary buttons pair `action` / `depth` with `onAction` foreground and `rim`
edge. Verify all semantic pairs with `design-tokens/index.cjs --check` (4.5:1
for normal text, 3.0:1 for essential control boundaries).

| Role | Light | Dark | Purpose |
| --- | --- | --- | --- |
| Workspace | `canvas` | `canvas` | Screen background and safe areas |
| Surface | `surface` | `surface` | Grouped cards, forms, and list sections |
| Selection | `tint` + `brand` | `tint` + `brand` | Selected rows and subtle highlights |
| Primary action | `action` to `depth` | `action` to `depth` | Main commitment button with `onAction` text |
| Control edge | `edge` / `focus` | `edge` / `focus` | Input borders, outline buttons, focus rings |

## Typography

Use the heading family for identity anchors and screen titles, and the body
family for forms, navigation, and dense operational values. Apply tabular
numerals to prices, counts, timestamps, and dashboard metrics.

Allow system text scaling and multiline reflow. Never clip critical identifiers
or truncate currency values.

## Layout & Spacing

Follow the 4-point grid declared in the front matter:

- `gutter` / `inset`: `16` logical units
- `section`: `24` logical units between distinct groups
- `row`: `56` minimum height (allow growth for wrapping and errors)
- `target`: `48` minimum interactive touch target
- `button`: `52` primary action height

At narrow widths (`320` logical units), stack secondary metadata beneath titles
and collapse non-essential columns before shrinking type. Reserve scroll
clearance for bottom navigation, floating actions, safe areas, and the open
software keyboard.

## Elevation & Depth

Use color layers before shadows: `canvas` -> `surface` -> `island`. Use `line`
for inset row dividers and a restrained shadow only where one layer floats
above another. Verify boundaries in dark mode with shadows disabled.

## Motion & Performance Gate

Prefer UI-thread `transform`, `opacity`, `interpolateColor`, and Reanimated
`useAnimatedProps` / `LinearTransition.springify()` over JS-thread layout
changes. Interruptible taps and gestures retarget from the current position;
reduced motion snaps cleanly (or cross-fades within `reducedMotion.fallbackFadeMs`).
Never block a state commit on animation completion.

| Intent Token | Spring (`damping` / `stiffness` / `mass`) | Primary Use |
| --- | --- | --- |
| `motion.springs.snappy` | `22 / 380 / 0.8` | Press compression (`pressScale`), toggles, icon morphs, rolling numeric counters |
| `motion.springs.tactile` | `26 / 320 / 1.0` | Sliding pill indicators, swipe-action settle, layout reorder/filter transitions |
| `motion.springs.fluid` | `28 / 220 / 1.0` | SVG progress rings, multi-part state reveals, shared-axis transitions |
| `motion.springs.sheet` | `30 / 280 / 1.0` | Native bottom sheets (`TrueSheet`), drawers, modal detents (zero annoying bounce) |

Pair physical haptics with gesture detents (`detentHaptic: true`) and cap list
staggering to `maxStaggerItems` (`<= 6`) on user-triggered updates only (never
stagger initial mount of long feeds or run idle infinite loops at rest).

| Gate | Requirement |
| --- | --- |
| Frame budget | `<= 1%` missed frames at native refresh (`16.67 ms` @ 60 Hz, `8.33 ms` @ 120 Hz) |
| Press feedback | Input-to-first-visible feedback `p95 <= 50 ms`, no regression vs. baseline |
| Sample size | Physical **release** build; `>= 3` runs, `>= 30` inputs, `>= 300` frames |
| Verification | Run `check.cjs` with two distinct non-empty trace files |

## Component & State Requirements

Every interactive control must define: **default**, **pressed**, **disabled**,
**loading**, **error**, and (for collections) **empty** / **no-match** states.
Outline and secondary buttons use a `surface` fill and crisp `edge` border
rather than transparent boxes on `canvas`.

## Do's and Don'ts

| Do | Avoid |
| --- | --- |
| Keep one primary task clearly above supporting metrics | Dashboards of equal-weight cards before the first action |
| Pair every status color with an icon or explicit label | A colored dot as the only status indicator |
| Keep failed drafts editable with inline error messages | Resetting form inputs or hiding errors in transient toasts |
| Distinguish zero, unknown/stale, and unavailable states | Showing `0` when data failed to load |
| Verify light, dark, narrow width, and enlarged text | Approving UI from a single desktop screenshot |
