# AI Workflow Rules — kerf

- Follow `AGENTS.md` startup protocol and read `context/*` + `memory.md` before planning or editing.
- When adding or modifying any file under `templates/`, update `src/registry.js` so every template file belongs to exactly one module and add or update test coverage under `test/`.
- Always run `node --test test/*.test.js` (and `node --test templates/design-kit/check.test.cjs` when touching `design-kit`) before declaring work complete.
- Never hardcode machine-specific paths (`E:\DevCache`, `D:\Android`) in `src/` or `templates/`; document machine-specific tuning in `docs/MACHINE-SETUP.md`.
- Keep `docs/TBD/ENTERPRISE-ROADMAP.md` updated as deferred ideas are completed or refined.
- Update `context/progress-tracker.md` and `memory.md` after meaningful milestones.
