/**
 * lib/task-runner/tui.js
 *
 * Zero-dependency interactive TUI dashboard for categorized project tasks.
 */

const readline = require("node:readline");
const { spawn, spawnSync } = require("node:child_process");
const {
  colors,
  symbols,
  stripAnsi,
  padEndVisual,
  truncateVisual,
  renderBanner,
  renderCard,
} = require("./styles");

function formatEnvTag(env) {
  if (!env) return "        ";
  if (env === ".env.local") return `${colors.accentDeep}[local]${colors.reset} `;
  if (env === ".env.dev") return `${colors.cyan}[dev]${colors.reset}   `;
  if (env === ".env.uat") return `${colors.magenta}[uat]${colors.reset}   `;
  if (env === ".env.prod" || env === "production") return `${colors.error}[prod]${colors.reset}  `;
  return `${colors.accentMuted}[env]${colors.reset}   `;
}

class TaskRunnerTUI {
  constructor(registry) {
    this.registry = registry;
    this.taskCategories = registry.taskCategories;
    this.allTasks = registry.allTasks;
    this.selectedTaskIndex = 0;
    this.searchQuery = "";
    this.filteredTasks = [...this.allTasks];
    this.flatEntries = [];
    this.isExecuting = false;
    this.isRawMode = false;
    this.onKeypress = null;
    this.onResize = null;
    this.refreshFilter();
  }

  refreshFilter() {
    const q = this.searchQuery.trim().toLowerCase();

    if (!q) {
      this.filteredTasks = [...this.allTasks];
    } else {
      this.filteredTasks = this.allTasks.filter((t) => {
        return (
          t.name.toLowerCase().includes(q) ||
          String(t.description || "").toLowerCase().includes(q) ||
          (t.env && t.env.toLowerCase().includes(q)) ||
          (t.tags && t.tags.some((tag) => tag.toLowerCase().includes(q)))
        );
      });
    }

    if (this.selectedTaskIndex >= this.filteredTasks.length) {
      this.selectedTaskIndex = Math.max(0, this.filteredTasks.length - 1);
    }

    this.rebuildFlatEntries();
  }

  rebuildFlatEntries() {
    this.flatEntries = [];
    let currentTaskFlatIndex = 0;

    for (const cat of this.taskCategories) {
      const matchingTasks = cat.tasks.filter((t) =>
        this.filteredTasks.some((ft) => ft.name === t.name),
      );

      if (matchingTasks.length > 0) {
        this.flatEntries.push({ type: "category", category: cat });
        for (const t of matchingTasks) {
          this.flatEntries.push({
            type: "task",
            task: t,
            flatIndex: currentTaskFlatIndex++,
          });
        }
      }
    }
  }

  jumpCategory(forward = true) {
    if (this.filteredTasks.length === 0) return;

    const currentTask = this.filteredTasks[this.selectedTaskIndex];
    if (!currentTask) return;

    const visibleCategories = this.taskCategories.filter((cat) =>
      cat.tasks.some((t) => this.filteredTasks.some((ft) => ft.name === t.name)),
    );

    const currentCatIndex = visibleCategories.findIndex((c) =>
      c.tasks.some((t) => t.name === currentTask.name),
    );
    if (currentCatIndex === -1) return;

    const targetCatIndex = forward
      ? (currentCatIndex + 1) % visibleCategories.length
      : (currentCatIndex - 1 + visibleCategories.length) % visibleCategories.length;

    const targetCat = visibleCategories[targetCatIndex];
    const targetFirstEntry = this.flatEntries.find(
      (e) => e.type === "task" && targetCat.tasks.some((t) => t.name === e.task.name),
    );

    if (targetFirstEntry && targetFirstEntry.flatIndex !== undefined) {
      this.selectedTaskIndex = targetFirstEntry.flatIndex;
    }
  }

  render() {
    if (this.isExecuting) return;

    const termWidth = Math.max(70, Math.min(100, process.stdout.columns || 80));
    const termHeight = process.stdout.rows || 24;
    const buffer = [];

    const bannerLines = renderBanner(termWidth, {
      title: this.registry.title,
      subtitle: this.registry.subtitle,
    });
    buffer.push(...bannerLines);
    buffer.push("");

    const searchMatchCount = `${colors.accentMuted}(${this.filteredTasks.length} tasks matching)${colors.reset}`;
    const searchPrefix = ` ${colors.bold}${colors.accentBright}Search:${colors.reset} `;
    const queryDisplay = this.searchQuery
      ? `${colors.white}${colors.underline}${this.searchQuery}${colors.reset}`
      : `${colors.dim}type to filter...${colors.reset}`;

    buffer.push(`${searchPrefix}${queryDisplay}  ${searchMatchCount}`);
    buffer.push(`${colors.accentDark}${symbols.box.h.repeat(termWidth - 2)}${colors.reset}`);

    const maxListLines = Math.max(6, termHeight - bannerLines.length - 12);

    if (this.filteredTasks.length === 0) {
      buffer.push("");
      buffer.push(
        `   ${colors.accentDeep}${symbols.cross} No tasks match '${this.searchQuery}'${colors.reset}`,
      );
      buffer.push(`   ${colors.dim}Press Backspace to refine search${colors.reset}`);
      buffer.push("");
    } else {
      let selectedFlatIdx = 0;
      for (let i = 0; i < this.flatEntries.length; i += 1) {
        const e = this.flatEntries[i];
        if (e.type === "task" && e.flatIndex === this.selectedTaskIndex) {
          selectedFlatIdx = i;
          break;
        }
      }

      let startIdx = 0;
      if (selectedFlatIdx > maxListLines - 3) {
        startIdx = selectedFlatIdx - (maxListLines - 3);
      }
      const visibleEntries = this.flatEntries.slice(startIdx, startIdx + maxListLines);

      for (const entry of visibleEntries) {
        if (entry.type === "category") {
          buffer.push(
            `\n ${colors.bold}${colors.accentPrimary}${entry.category.icon || "•"}  ${entry.category.name.toUpperCase()}${colors.reset}`,
          );
        } else if (entry.task) {
          const isSelected = entry.flatIndex === this.selectedTaskIndex;
          const task = entry.task;

          const pointer = isSelected
            ? `${colors.accentBright}${symbols.pointer} ${symbols.bullet}${colors.reset}`
            : `  ${colors.darkGray}${symbols.circle}${colors.reset}`;

          const nameCol = isSelected
            ? `${colors.bold}${colors.accentBright}${padEndVisual(task.name, 22)}${colors.reset}`
            : `${colors.white}${padEndVisual(task.name, 22)}${colors.reset}`;

          const envTag = formatEnvTag(task.env);
          const availableDescWidth = Math.max(15, termWidth - 32 - stripAnsi(envTag).length);
          const descCol = isSelected
            ? `${colors.white}${truncateVisual(task.description || task.command, availableDescWidth)}${colors.reset}`
            : `${colors.gray}${truncateVisual(task.description || task.command, availableDescWidth)}${colors.reset}`;

          buffer.push(` ${pointer} ${nameCol} ${envTag}${descCol}`);
        }
      }
    }

    buffer.push("");

    const currentTask = this.filteredTasks[this.selectedTaskIndex];
    if (currentTask) {
      const currentCategory = this.taskCategories.find((c) =>
        c.tasks.some((t) => t.name === currentTask.name),
      );
      const envStr = currentTask.env
        ? `${colors.bold}${colors.accentBright}${currentTask.env}${colors.reset}`
        : `${colors.dim}default${colors.reset}`;

      const cardLines = [
        `${colors.bold}${colors.accentBright}${currentTask.name}${colors.reset}  ${colors.dim}•${colors.reset}  ${colors.accentPrimary}${currentCategory ? currentCategory.name : ""}${colors.reset}  ${colors.dim}•${colors.reset}  Env: ${envStr}`,
        `${colors.white}${currentTask.description || currentTask.command}${colors.reset}`,
        `${colors.accentMuted}Cmd:  ${colors.reset}${colors.accentBright}${colors.bold}${currentTask.command}${colors.reset}`,
      ];

      buffer.push(...renderCard("TASK PREVIEW", cardLines, termWidth));
    }

    process.stdout.write("\x1b[H\x1b[J" + buffer.join("\n"));
  }

  start() {
    process.stdin.setEncoding("utf-8");
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      this.isRawMode = true;
    }

    process.stdout.write("\x1b[?25l");
    readline.emitKeypressEvents(process.stdin);

    this.onKeypress = (str, key) => {
      if (this.isExecuting) return;

      if ((key && key.ctrl && key.name === "c") || (key && key.name === "escape")) {
        this.exit();
        return;
      }

      if (key && key.name === "return") {
        const selected = this.filteredTasks[this.selectedTaskIndex];
        if (selected) {
          this.executeTask(selected);
        }
        return;
      }

      if (key && key.name === "up") {
        if (this.selectedTaskIndex > 0) {
          this.selectedTaskIndex -= 1;
          this.render();
        }
        return;
      }

      if (key && key.name === "down") {
        if (this.selectedTaskIndex < this.filteredTasks.length - 1) {
          this.selectedTaskIndex += 1;
          this.render();
        }
        return;
      }

      if (key && key.name === "tab") {
        this.jumpCategory(!key.shift);
        this.render();
        return;
      }

      if (key && key.name === "backspace") {
        if (this.searchQuery.length > 0) {
          this.searchQuery = this.searchQuery.slice(0, -1);
          this.refreshFilter();
          this.render();
        }
        return;
      }

      if (key && key.name === "q" && !this.searchQuery) {
        this.exit();
        return;
      }

      if (str && str.length === 1 && (!key || (!key.ctrl && !key.meta))) {
        this.searchQuery += str;
        this.refreshFilter();
        this.render();
      }
    };

    this.onResize = () => {
      this.render();
    };

    process.stdin.on("keypress", this.onKeypress);
    process.stdout.on("resize", this.onResize);
    this.render();
  }

  cleanupTerminal(clearScreen = false) {
    if (this.onKeypress) {
      process.stdin.off("keypress", this.onKeypress);
      this.onKeypress = null;
    }
    if (this.onResize) {
      process.stdout.off("resize", this.onResize);
      this.onResize = null;
    }
    if (this.isRawMode && process.stdin.isTTY) {
      process.stdin.setRawMode(false);
      this.isRawMode = false;
    }
    process.stdin.pause();
    process.stdout.write(clearScreen ? "\x1b[?25h\x1b[H\x1b[J" : "\x1b[?25h\n");
  }

  exit() {
    this.cleanupTerminal(false);
    process.exit(0);
  }

  executeTask(task) {
    this.isExecuting = true;
    this.cleanupTerminal(true);

    console.log(
      `${colors.accentBright}${symbols.sparkle} Running: ${colors.bold}${task.name}${colors.reset} ${colors.accentMuted}(${task.command})${colors.reset}\n`,
    );

    const child = spawn(task.command, {
      cwd: this.registry.projectRoot,
      stdio: "inherit",
      shell: true,
      env: process.env,
    });

    const handleSignal = () => {
      if (child.pid) {
        if (process.platform === "win32") {
          spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          try {
            process.kill(-child.pid, "SIGINT");
          } catch {
            try {
              process.kill(child.pid, "SIGINT");
            } catch {
              // Ignore already exited
            }
          }
        }
      }
      process.exit(130);
    };
    process.on("SIGINT", handleSignal);
    process.on("SIGTERM", handleSignal);

    child.on("close", (code) => {
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
      process.exit(code || 0);
    });
  }
}

module.exports = {
  TaskRunnerTUI,
  formatEnvTag,
};
