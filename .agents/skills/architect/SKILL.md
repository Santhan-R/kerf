---
name: architect
description: Plan a substantial expo-android-kit module, Gradle/CMake optimization, scaffolder feature, or cross-SDK update against the shadcn-style zero-dependency architecture.
---

# Architect — expo-android-kit

Use for an explicit architecture/implementation-plan request or a substantial feature needing unresolved design choices. Do not impose a planning ceremony on routine fixes or restart planning for an already-approved implementation.

- Restore current context through `AGENTS.md`, `memory.md`, and `context/*`.
- Inspect `src/registry.js`, `src/scaffold.js`, and relevant files under `templates/` before proposing a new structure.
- Preserve core invariants: zero runtime dependencies, `.cjs` templates (ESM/CJS/monorepo-safe), lazy `expo/config-plugins` requires, no hardcoded machine/org paths, idempotent Gradle markers, and safe `diff`/`update` behavior that never clobbers user edits.
- Check `docs/TBD/ENTERPRISE-ROADMAP.md` to see if the proposed feature aligns with planned Tier 1–3 items.
- Ask only questions that materially change the implementation and aren't answered already.
- Deliver an ordered plan with affected files, registry/template impact, test cases for `test/kit.test.js`, and doc updates.
- Record durable decisions in `context/architecture.md` and update `context/progress-tracker.md` when handing off a substantial plan.
