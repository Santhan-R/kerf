---
name: auto-commit
description: Auto-generate a beautiful conventional commit message based on untracked/unstaged/staged changes in the repository, with optional commit (-c) and branch (-b) arguments.
---

# auto-commit

When the user asks you to auto-commit, create a commit message, or invoke `/auto-commit`, follow these exact steps:

## Arguments & Flags

Parse any flags passed alongside `/auto-commit`:

- **(no flags)**: Generate and present the conventional commit title + detailed Markdown body only. Do **not** run `git commit`.
- **`-c` / `--commit`**: Stage all changes (`git add -A`) and commit on the **currently active branch** using the generated commit title and body.
- **`-b <branch>` / `--branch <branch>`**: Target branch for committing.
  - Check if `<branch>` exists locally (`git show-ref --verify --quiet refs/heads/<branch>`).
  - If it exists, switch to it (`git checkout <branch>`).
  - If it does not exist, create and switch to it (`git checkout -b <branch>`).
  - Stage all changes (`git add -A`) and commit onto that branch. (Never push or force-push unless the user explicitly asks.)
- **`<ticket-id>` / `-t <ticket-id>`**: Optional ticket reference. If provided, end the commit body with `refs: <ticket-id>` (e.g., `refs: EVK-5`). If not provided, omit it.

## Workflow

1. **Run the verification suite**: Always run `node --test test/*.test.js` before proceeding. Ensure all tests pass cleanly with zero errors. If there are any failures, resolve them first.
2. **Inspect changes**: Look for all untracked, unstaged, and staged changes (`git status --short` and `git diff --stat`) and understand the scope of newly added files and directories.
3. **Create a commit title**:
   `<type>(scope): <short description>`

   | Type         | Use For                                             |
   | ------------ | --------------------------------------------------- |
   | **feat**     | Introducing a new feature                           |
   | **fix**      | Fixing a bug or incorrect behavior                  |
   | **refactor** | Code restructuring without changing functionality   |
   | **perf**     | Performance improvements                            |
   | **test**     | Adding or updating tests                            |
   | **docs**     | Documentation changes                               |
   | **chore**    | Dependency updates, config changes, or tooling work |

4. **Create a detailed Markdown commit body**:
   - Use emojis for section headers (e.g., 🎯 **Objective**, 🏛️ **Architecture & Features**, 🎨 **Design System**, 🛠️ **Tooling & Scripts**, 📚 **Documentation**, 🧹 **Housekeeping**).
   - Group related changes into distinct sections.
   - Use bullet points and bold text to highlight specific components, hooks, or files changed.
   - **Strictly Relative Repository Paths**: Use paths relative to the repository root only (e.g., `src/app/...`, `src/features/...`, `README.md`). NEVER include absolute file paths, Windows drive letters (e.g., `C:`, `E:`), or `file://` URLs anywhere in the commit description, message, or skill output.
   - Elaborate on the "why" and "what" of the changes, not just a list of files.
5. **Execute or Present**:
   - If `-b <branch>` was passed: switch/create `<branch>`, `git add -A`, and `git commit -m "<title>" -m "<body>"`.
   - Else if `-c` / `--commit` was passed: `git add -A` and `git commit -m "<title>" -m "<body>"` on the current active branch.
   - Otherwise: present the generated commit title and body to the user without committing.
