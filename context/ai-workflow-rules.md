# AI Workflow Rules — expo-android-kit

- Follow `AGENTS.md` startup protocol and read `context/*` + `memory.md` before planning or editing.
- When adding or modifying any file under `templates/`, update `src/registry.js` if new files/modules are introduced and add or update test coverage in `test/kit.test.js`.
- Always run `node --test test/*.test.js` before declaring work complete.
- Never hardcode machine-specific paths (`E:\DevCache`, `D:\Android`) in `src/` or `templates/`; document machine-specific tuning in `docs/MACHINE-SETUP.md`.
- Keep `docs/TBD/ENTERPRISE-ROADMAP.md` updated as deferred ideas are completed or refined.
- Update `context/progress-tracker.md` and `memory.md` after meaningful milestones.
