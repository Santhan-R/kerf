---
name: remember
description: Restore or save expo-android-kit session checkpoints so Codex and AGY can resume work across chats and agent handoffs.
---

# Remember — expo-android-kit

Use for session restoration, handoff, meaningful work checkpoints, and `/remember save` or `/remember restore`.

## Restore

1. Follow `AGENTS.md` startup protocol without recursively invoking this skill.
2. Read `memory.md`, `context/progress-tracker.md`, and any recent checkpoints under `context/sessions/`.
3. Inspect `git status --short` and relevant files.
4. Briefly report current task, last verified state, blockers, and next action. Continue authorized work without unnecessary confirmation rounds.

## Save

Save at the end of meaningful work, before a handoff, or when explicitly requested.

1. Create an individually named checkpoint under `context/sessions/YYYY-MM-DD-short-task.md`.
2. Capture objective, changes/decisions, affected files, verification commands run (`node --test test/*.test.js`), remaining work, and next action.
3. Re-read `memory.md` and `context/progress-tracker.md` before applying narrow updates.
4. Never persist secrets, tokens, keystore passwords, or private paths outside repository-relative paths.
