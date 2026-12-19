/**
 * task-runner/index.cjs
 *
 * Interactive TUI task runner entrypoint (owned by your repo).
 */

const { spawn, spawnSync } = require("node:child_process");
const { loadTaskRegistry } = require("./registry.cjs");
const { TaskRunnerTUI, formatEnvTag } = require("./tui.cjs");
const { syncPackageJsonScripts } = require("./sync.cjs");
const {
  generatePowerShellCompletion,
  generateZshCompletion,
  generateBashCompletion,
} = require("./completions.cjs");
const { colors, symbols, padEndVisual } = require("./styles.cjs");
const { getRunScriptPrefix } = require("../lib/pm.cjs");

function printHelp(registry) {
  const runPrefix = getRunScriptPrefix(registry.pm.name);
  console.log(`
${colors.bold}${colors.accentBright}${symbols.sparkle} ${registry.title}${colors.reset}
${colors.dim}Categorized Script Manager & Interactive TUI (${registry.subtitle})${colors.reset}

${colors.bold}${colors.accentPrimary}USAGE:${colors.reset}
  ${colors.white}${runPrefix} s${colors.reset}                       Open interactive TUI task dashboard
  ${colors.white}${runPrefix} s <task>${colors.reset}                Run a specific task directly
  ${colors.white}${runPrefix} s --list${colors.reset}                Print formatted table of all categorized tasks
  ${colors.white}${runPrefix} s --sync${colors.reset}                Sync package.json scripts with tasks config
  ${colors.white}${runPrefix} s --completion [shell]${colors.reset}  Output shell autocompletion (powershell, zsh, bash)
  ${colors.white}${runPrefix} s --help${colors.reset}                Show this help screen
`);
}

function printList(registry) {
  console.log(
    `\n${colors.bold}${colors.accentBright}${symbols.sparkle} ${registry.title} REGISTRY${colors.reset}\n`,
  );

  for (const cat of registry.taskCategories) {
    console.log(
      `${colors.bold}${colors.accentPrimary}${cat.icon || "•"}  ${cat.name.toUpperCase()}${colors.reset}`,
    );
    for (const task of cat.tasks) {
      const envTag = formatEnvTag(task.env);
      console.log(
        `  ${colors.bold}${colors.accentBright}${padEndVisual(task.name, 22)}${colors.reset} ${envTag} ${colors.gray}${task.description || task.command}${colors.reset}`,
      );
    }
    console.log("");
  }
}

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-pid, "SIGINT");
    } catch {
      try {
        process.kill(pid, "SIGINT");
      } catch {
        // Ignore already exited
      }
    }
  }
}

function runTaskRunner(
  rawArgs = [],
  { projectRoot = process.cwd(), configPath = null, cliPath = null } = {},
) {
  const registry = loadTaskRegistry(projectRoot, { configPath });

  if (rawArgs.length === 0) {
    const tui = new TaskRunnerTUI(registry);
    tui.start();
    return;
  }

  const firstArg = rawArgs[0];

  if (firstArg === "--help" || firstArg === "-h") {
    printHelp(registry);
    return;
  }

  if (firstArg === "--list" || firstArg === "-l") {
    printList(registry);
    return;
  }

  if (firstArg === "--sync") {
    if (!registry.configPath) {
      console.warn(
        `${colors.accentMuted}No tasks config file found (eak.tasks.cjs / eak.tasks.js / scripts/task-runner/tasks.config.js). Nothing to sync.${colors.reset}`,
      );
      return;
    }
    const result = syncPackageJsonScripts(registry, { cliPath });
    if (result.success) {
      console.log(
        `\n${colors.accentBright}${symbols.sparkle} Synced ${colors.bold}${result.count}${colors.reset}${colors.accentBright} scripts to package.json successfully!${colors.reset}\n`,
      );
    }
    return;
  }

  if (firstArg === "--completion") {
    const shell = (rawArgs[1] || "powershell").toLowerCase();
    if (shell === "zsh") {
      console.log(generateZshCompletion(registry));
    } else if (shell === "bash") {
      console.log(generateBashCompletion(registry));
    } else {
      console.log(generatePowerShellCompletion(registry));
    }
    return;
  }

  const task = registry.taskMap.get(firstArg);
  if (task) {
    console.log(
      `${colors.accentBright}${symbols.sparkle} Running: ${colors.bold}${task.name}${colors.reset} ${colors.accentMuted}(${task.command})${colors.reset}\n`,
    );
    const child = spawn(task.command, {
      cwd: registry.projectRoot,
      stdio: "inherit",
      shell: true,
      env: process.env,
    });
    const handleSignal = () => {
      killProcessTree(child.pid);
      process.exit(130);
    };
    process.on("SIGINT", handleSignal);
    process.on("SIGTERM", handleSignal);
    child.on("close", (code) => {
      process.off("SIGINT", handleSignal);
      process.off("SIGTERM", handleSignal);
      process.exit(code || 0);
    });
    return;
  }

  const runPrefix = getRunScriptPrefix(registry.pm.name);
  console.error(`\n${colors.error}${symbols.cross} Unknown task: '${firstArg}'${colors.reset}\n`);
  const suggestions = registry.allTasks
    .filter(
      (t) =>
        t.name.includes(firstArg) ||
        firstArg.includes(t.name) ||
        (t.tags && t.tags.some((tag) => tag.includes(firstArg))),
    )
    .slice(0, 3);

  if (suggestions.length > 0) {
    console.log(`${colors.accentPrimary}Did you mean one of these?${colors.reset}`);
    for (const s of suggestions) {
      console.log(
        `  ${colors.bold}${colors.accentBright}${runPrefix} s ${s.name}${colors.reset} - ${colors.gray}${s.description || s.command}${colors.reset}`,
      );
    }
    console.log("");
  }

  console.log(
    `${colors.dim}Run ${colors.reset}${colors.accentPrimary}${runPrefix} s${colors.reset}${colors.dim} to browse all tasks interactively.${colors.reset}\n`,
  );
  process.exit(1);
}

module.exports = {
  runTaskRunner,
  loadTaskRegistry,
  TaskRunnerTUI,
  syncPackageJsonScripts,
  generatePowerShellCompletion,
  generateZshCompletion,
  generateBashCompletion,
};
