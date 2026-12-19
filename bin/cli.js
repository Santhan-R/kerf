#!/usr/bin/env node
/**
 * bin/cli.js
 *
 * Shadcn-style scaffolder & updater CLI for expo-android-kit:
 *   expo-android-kit init | add | list | diff | update
 */

const { MODULES, PRESETS } = require("../src/registry");
const {
  DEFAULT_TARGET_DIR,
  initProject,
  addModules,
  diffProject,
  updateProject,
} = require("../src/scaffold");
const pkg = require("../package.json");

function parseArgs(rawArgs) {
  const flags = new Set();
  const values = {};
  const positionals = [];

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === "--dir" || arg === "-d") {
      values.dir = rawArgs[++i];
    } else if (arg.startsWith("--dir=")) {
      values.dir = arg.slice(6);
    } else if (arg === "--preset" || arg === "-p") {
      values.preset = rawArgs[++i];
    } else if (arg.startsWith("--preset=")) {
      values.preset = arg.slice(9);
    } else if (arg.startsWith("--")) {
      flags.add(arg);
    } else {
      positionals.push(arg);
    }
  }

  return { flags, values, positionals };
}

function printHelp() {
  console.log(`
expo-android-kit v${pkg.version} — shadcn-style Expo & Android build kit

Usage:
  expo-android-kit init [options]           Scaffold modules into your repo (default: ${DEFAULT_TARGET_DIR})
  expo-android-kit add <module...>          Copy specific modules into your repo
  expo-android-kit list                     List available modules and presets
  expo-android-kit diff [--dir <path>]      Compare repo-owned files against upstream templates
  expo-android-kit update [module...]       Safely update untouched files while preserving customizations

Options:
  --dir <path>          Target directory in your repo (default: ${DEFAULT_TARGET_DIR})
  --preset <name>       Preset for init: ${Object.keys(PRESETS).join(" | ")} (default: default)
  --no-wire             Do not modify app.json or package.json during init
  --overwrite-scripts   Overwrite existing package.json scripts during init
  --force               Overwrite locally customized files during init/add/update
  --write-incoming      On update conflicts, write <file>.incoming for manual merge
  --dry-run             Preview update actions without writing files
`);
}

function cmdList() {
  console.log(`\nexpo-android-kit v${pkg.version} — Modules:\n`);
  for (const mod of Object.values(MODULES)) {
    const deps = mod.dependsOn.length > 0 ? ` (requires: ${mod.dependsOn.join(", ")})` : "";
    console.log(`  ${mod.name.padEnd(18)} ${mod.description}${deps}`);
  }
  console.log("\nPresets:\n");
  for (const [name, list] of Object.entries(PRESETS)) {
    console.log(`  ${name.padEnd(18)} ${list.join(", ")}`);
  }
  console.log("");
}

function cmdInit(parsed) {
  const res = initProject(process.cwd(), {
    dir: parsed.values.dir || DEFAULT_TARGET_DIR,
    preset: parsed.values.preset || "default",
    wire: !parsed.flags.has("--no-wire"),
    force: parsed.flags.has("--force"),
    overwriteScripts: parsed.flags.has("--overwrite-scripts"),
  });

  const written = res.results.filter((r) => r.status === "written").length;
  const skipped = res.results.filter((r) => r.status === "skipped-existing").length;
  console.log(`\n[expo-android-kit] Initialized in ${res.targetDir}/`);
  console.log(`  Modules:   ${res.modules.join(", ")}`);
  console.log(`  Files:     ${written} written, ${skipped} skipped (already modified)`);
  if (res.wiring.appJson?.wired) {
    console.log(`  app.json:  added plugin "${res.wiring.appJson.pluginPath}"`);
  }
  if (res.wiring.packageJson?.wired) {
    console.log(
      `  scripts:   added ${res.wiring.packageJson.added.join(", ")} (pm=${res.wiring.packageJson.pm})`,
    );
  }
  if (res.wiring.babelHint) {
    console.log(
      `  babel:     optional — add "${res.wiring.babelHint}" to plugins in babel.config.js`,
    );
  }
  console.log("\nYou own every file in that folder. Customize freely; run `expo-android-kit diff` later to check upstream updates.\n");
}

function cmdAdd(parsed) {
  const modules = parsed.positionals.slice(1);
  const res = addModules(process.cwd(), modules, {
    dir: parsed.values.dir || null,
    force: parsed.flags.has("--force"),
  });
  const written = res.results.filter((r) => r.status === "written").length;
  console.log(`\n[expo-android-kit] Added [${res.modules.join(", ")}] into ${res.targetDir}/ (${written} files written).\n`);
}

function cmdDiff(parsed) {
  const modules = parsed.positionals.slice(1);
  const report = diffProject(process.cwd(), {
    dir: parsed.values.dir || null,
    modules: modules.length > 0 ? modules : null,
  });

  console.log(`\n[expo-android-kit] Diff for ${report.targetDir}/ (manifest v${report.manifest.kitVersion} -> kit v${pkg.version}):\n`);
  for (const entry of report.entries) {
    const tag = {
      "up-to-date": "  up-to-date      ",
      "update-available": "↑ update-available",
      customized: "✎ customized      ",
      conflict: "! conflict        ",
      deleted: "✖ deleted         ",
    }[entry.status];
    const extra = entry.diff ? ` (+${entry.diff.added}/-${entry.diff.removed} lines)` : "";
    console.log(`  ${tag}  ${entry.file}${extra}`);
  }
  console.log("");
}

function cmdUpdate(parsed) {
  const modules = parsed.positionals.slice(1);
  const res = updateProject(process.cwd(), {
    dir: parsed.values.dir || null,
    modules: modules.length > 0 ? modules : null,
    force: parsed.flags.has("--force"),
    writeIncoming: parsed.flags.has("--write-incoming"),
    dryRun: parsed.flags.has("--dry-run"),
  });

  console.log(`\n[expo-android-kit] Update summary for ${res.targetDir}/:\n`);
  for (const item of res.actions) {
    if (item.action === "up-to-date") continue;
    const extra = item.incomingPath ? ` -> ${item.incomingPath}` : "";
    console.log(`  ${item.action.padEnd(20)} ${item.file}${extra}`);
  }
  console.log("");
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const cmd = parsed.positionals[0];

  switch (cmd) {
    case "init":
      cmdInit(parsed);
      break;
    case "add":
      cmdAdd(parsed);
      break;
    case "list":
      cmdList();
      break;
    case "diff":
      cmdDiff(parsed);
      break;
    case "update":
      cmdUpdate(parsed);
      break;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${cmd}`);
      printHelp();
      process.exit(1);
  }
}

try {
  main();
} catch (error) {
  console.error(`[expo-android-kit] Error: ${error.message}`);
  process.exit(1);
}
