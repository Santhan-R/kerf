/**
 * task-runner/sync.cjs
 *
 * Synchronizes package.json scripts with a project's task registry.
 */

const fs = require("node:fs");
const path = require("node:path");
const { colors, symbols } = require("./styles.cjs");
const { getRuntimeCommand } = require("../lib/pm.cjs");

function syncPackageJsonScripts(registry, { cliPath = null } = {}) {
  const packageJsonPath = path.join(registry.projectRoot, "package.json");
  try {
    const raw = fs.readFileSync(packageJsonPath, "utf8");
    const pkg = JSON.parse(raw);

    const runtime = getRuntimeCommand(registry.pm.name);
    const relCli = cliPath
      ? `./${path.relative(registry.projectRoot, cliPath).replace(/\\/g, "/")}`
      : "./tools/android-kit/cli.cjs";
    const menuCmd = `${runtime} ${relCli} menu`;

    const newScripts = {
      s: menuCmd,
      task: menuCmd,
      menu: menuCmd,
    };

    let sectionIdx = 1;
    for (const cat of registry.taskCategories) {
      newScripts[`//# ${sectionIdx++} --- ${cat.name.toUpperCase()} ---`] = "";
      for (const task of cat.tasks) {
        newScripts[task.name] = task.command;
      }
    }

    pkg.scripts = newScripts;

    fs.writeFileSync(packageJsonPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    return { success: true, count: registry.allTasks.length + 3 };
  } catch (error) {
    console.error(
      `${colors.error}${symbols.cross} Failed to sync package.json:${colors.reset}`,
      error,
    );
    return { success: false, count: 0 };
  }
}

module.exports = {
  syncPackageJsonScripts,
};
