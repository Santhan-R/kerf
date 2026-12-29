#!/usr/bin/env node
/**
 * bin/cli.js
 *
 * Shadcn-style scaffolder & updater CLI for kerf:
 *   kerf init | add | list | diff | update | skills
 */

const readline = require("node:readline/promises");
const { CATEGORY_ORDER, MODULES, PRESETS } = require("../src/registry");
const {
  DEFAULT_TARGET_DIR,
  detectProjectEnvironment,
  initProject,
  addModules,
  diffProject,
  updateProject,
} = require("../src/scaffold");
const {
  DEFAULT_SKILLS_DIR,
  SKILL_CATALOG,
  SKILL_PACKS,
  installSkills,
  updateSkills,
  checkSkillsStatus,
} = require("../src/skills");
const pkg = require("../package.json");

const CATEGORY_LABELS = {
  universal: "Universal",
  android: "Android",
  rn: "React Native",
  ios: "iOS",
  adapter: "Adapters",
};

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
    } else if (arg === "--surface") {
      values.surface = rawArgs[++i];
    } else if (arg.startsWith("--surface=")) {
      values.surface = arg.slice(10);
    } else if (arg === "--pm") {
      values.pm = rawArgs[++i];
    } else if (arg.startsWith("--pm=")) {
      values.pm = arg.slice(5);
    } else if (arg === "--validator") {
      values.validator = rawArgs[++i];
    } else if (arg.startsWith("--validator=")) {
      values.validator = arg.slice(12);
    } else if (arg === "--skills") {
      values.skills = rawArgs[++i];
    } else if (arg.startsWith("--skills=")) {
      values.skills = arg.slice(9);
    } else if (arg === "--skills-dir") {
      values.skillsDir = rawArgs[++i];
    } else if (arg.startsWith("--skills-dir=")) {
      values.skillsDir = arg.slice(13);
    } else if (arg === "-y" || arg === "--yes") {
      flags.add("--yes");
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
kerf v${pkg.version} — shadcn-style engineering & design kit

Usage:
  kerf init [options]                Scaffold modules into your repo (default: ${DEFAULT_TARGET_DIR})
  kerf add <module...>               Copy specific modules into your repo
  kerf list                          List available modules and presets
  kerf diff [--dir <path>]           Compare repo-owned files against upstream templates
  kerf update [module...]            Safely update untouched files while preserving customizations
  kerf skills <subcommand> [args]    Manage upstream agent skills (list | packs | add | update | status)

Options:
  --dir <path>              Target directory in your repo (default: ${DEFAULT_TARGET_DIR})
  --preset <name>           Preset for init: ${Object.keys(PRESETS).join(" | ")} (default: default)
  --surface <name>          Alias for target surface preset: expo-mobile | native-android | web | minimal
  --skills <pack-or-csv>    Install upstream agent skills during init (e.g. mobile-default, taste,expo-animation, none)
  --skills-dir <path>       Target directory for agent skills (default: ${DEFAULT_SKILLS_DIR})
  -y, --yes                 Skip interactive prompts and accept auto-detected defaults
  --pm <bun|pnpm|yarn|npm>  Override detected package manager during init
  --validator <policy>      Validator hygiene policy: any | zod/mini | valibot
  --no-open-output          Do not auto-open OS file explorer after build:apk
  --no-enforce-expo-image   Allow react-native <Image> imports even when expo-image is installed
  --no-wire                 Do not modify app.json or package.json during init
  --overwrite-scripts       Overwrite existing package.json scripts during init
  --force                   Overwrite locally customized files during init/add/update/skills
  --write-incoming          On update conflicts, write <file>.incoming for manual merge
  --dry-run                 Preview update or skills actions without writing files
`);
}

function cmdList() {
  console.log(`\nkerf v${pkg.version} — Modules:\n`);
  for (const category of CATEGORY_ORDER) {
    const mods = Object.values(MODULES).filter((m) => m.category === category);
    if (mods.length === 0) continue;
    console.log(`  [${CATEGORY_LABELS[category] || category}]`);
    for (const mod of mods) {
      const deps = mod.dependsOn.length > 0 ? ` (requires: ${mod.dependsOn.join(", ")})` : "";
      console.log(`    ${mod.name.padEnd(18)} ${mod.description}${deps}`);
    }
    console.log("");
  }

  console.log("Presets:\n");
  for (const [name, list] of Object.entries(PRESETS)) {
    console.log(`  ${name.padEnd(18)} ${list.join(", ")}`);
  }
  console.log("\nUpstream agent skills: run `kerf skills list` or `kerf skills packs`.\n");
}

function cmdSkillsList(parsed) {
  const projectRoot = process.cwd();
  const status = checkSkillsStatus(projectRoot, {
    skillsDir: parsed.values.skillsDir || undefined,
  });
  const byId = new Map(status.skills.map((s) => [s.id, s]));

  console.log(`\nkerf v${pkg.version} — Agent Skills Catalog:\n`);
  for (const skill of Object.values(SKILL_CATALOG)) {
    const lockEntry = byId.get(skill.id);
    const state = lockEntry ? `[${lockEntry.status}]`.padEnd(11) : "".padEnd(11);
    console.log(`  ${skill.id.padEnd(28)} ${state} ${skill.repo} — ${skill.description}`);
  }

  console.log("\nPacks:\n");
  for (const [pack, list] of Object.entries(SKILL_PACKS)) {
    console.log(`  ${pack.padEnd(18)} ${list.join(", ")}`);
  }

  if (status.exists) {
    console.log(`\nLockfile: ${status.lockPath} (${status.skills.length} installed, dir: ${status.skillsDir})\n`);
  } else {
    console.log(`\nNo skills-lock.json found yet. Install with: kerf skills add mobile-default\n`);
  }
}

function cmdSkillsPacks() {
  console.log(`\nkerf v${pkg.version} — Skill Packs:\n`);
  for (const [pack, list] of Object.entries(SKILL_PACKS)) {
    console.log(`  ${pack.padEnd(18)} ${list.join(", ")}`);
  }
  console.log("");
}

async function cmdSkillsAdd(parsed) {
  const items = parsed.positionals.slice(2);
  if (items.length === 0) {
    throw new Error(
      `Specify at least one pack or skill to add. Run \`kerf skills list\` or \`kerf skills packs\`.`,
    );
  }
  const res = await installSkills(process.cwd(), items, {
    skillsDir: parsed.values.skillsDir || undefined,
    force: parsed.flags.has("--force"),
    dryRun: parsed.flags.has("--dry-run"),
  });
  console.log(`\n[kerf] Skills (${res.skillsDir}):`);
  for (const item of res.results) {
    const suffix = item.message ? ` — ${item.message}` : "";
    console.log(
      `  ${item.status.padEnd(18)} ${item.folder} (${item.repo}@${item.ref}, ${item.fileCount} files)${suffix}`,
    );
  }
  console.log("");
}

async function cmdSkillsUpdate(parsed) {
  const items = parsed.positionals.slice(2);
  const res = await updateSkills(process.cwd(), items.length > 0 ? items : null, {
    skillsDir: parsed.values.skillsDir || undefined,
    force: parsed.flags.has("--force"),
    dryRun: parsed.flags.has("--dry-run"),
  });
  if (res.results.length === 0) {
    console.log("\n[kerf] No installed skills found in skills-lock.json.\n");
    return;
  }
  console.log(`\n[kerf] Skills update (${res.skillsDir}):`);
  for (const item of res.results) {
    const suffix = item.message ? ` — ${item.message}` : "";
    console.log(
      `  ${item.status.padEnd(18)} ${item.folder} (${item.repo}@${item.ref}, ${item.fileCount} files)${suffix}`,
    );
  }
  console.log("");
}

function cmdSkillsStatus(parsed) {
  const status = checkSkillsStatus(process.cwd(), {
    skillsDir: parsed.values.skillsDir || undefined,
  });
  if (!status.exists) {
    console.log(`\n[kerf] No skills-lock.json found at ${status.lockPath}\n`);
    return;
  }
  console.log(`\n[kerf] Skills status (${status.skillsDir}):`);
  for (const skill of status.skills) {
    console.log(`  ${skill.status.toUpperCase().padEnd(10)} ${skill.folder} (${skill.repo}@${skill.ref})`);
  }
  console.log("");
  if (!status.ok) {
    process.exitCode = 1;
  }
}

async function cmdSkills(parsed) {
  const sub = parsed.positionals[1];
  switch (sub) {
    case undefined:
    case "list":
      cmdSkillsList(parsed);
      break;
    case "packs":
      cmdSkillsPacks();
      break;
    case "add":
      await cmdSkillsAdd(parsed);
      break;
    case "update":
      await cmdSkillsUpdate(parsed);
      break;
    case "status":
      cmdSkillsStatus(parsed);
      break;
    default:
      throw new Error(
        `Unknown skills subcommand "${sub}". Available: list, packs, add, update, status`,
      );
  }
}

const SURFACE_CHOICES = {
  "1": "expo-mobile",
  "2": "native-android",
  "3": "web",
  "4": "minimal",
  "expo-mobile": "expo-mobile",
  "native-android": "native-android",
  web: "web",
  minimal: "minimal",
  default: "default",
  native: "native",
};

const ANDROID_OR_RN_PRESETS = new Set([
  "expo-mobile",
  "default",
  "native-android",
  "native",
  "minimal",
]);

function normalizeSurfaceChoice(value, fallback) {
  if (!value) return fallback;
  const key = String(value).trim().toLowerCase();
  return SURFACE_CHOICES[key] || key;
}

async function promptPreferences(projectRoot, parsed) {
  const detected = detectProjectEnvironment(projectRoot);
  const explicitPreset = parsed.values.preset || parsed.values.surface || null;
  let chosenPreset = explicitPreset || "default";
  const preferences = {
    packageManager: parsed.values.pm || undefined,
    openOutput: parsed.flags.has("--no-open-output") ? false : undefined,
    hygiene: {
      validator: parsed.values.validator || undefined,
      enforceExpoImage: parsed.flags.has("--no-enforce-expo-image") ? false : undefined,
    },
  };

  const interactive =
    Boolean(process.stdin.isTTY && process.stdout.isTTY) &&
    !parsed.flags.has("--yes") &&
    !process.env.CI;

  if (!interactive) {
    return { preferences, preset: chosenPreset };
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("\n[kerf] Project environment detected:");
    console.log(`  Detected surface: ${detected.detectedSurface} (${detected.detectedFramework})`);
    console.log(`  Package manager:  ${detected.packageManager} (from ${detected.packageManagerSource})`);
    console.log(`  Validator:        ${detected.detectedValidator}`);
    console.log("");

    if (!explicitPreset) {
      const defaultSurface =
        detected.detectedSurface === "unknown" ? "expo-mobile" : detected.recommendedPreset;
      console.log(
        "  [1] expo-mobile (Expo / React Native)  [2] native-android (Kotlin / Nitro / Gradle)  [3] web (Web / TanStack Start / Vite / Next / PWA / Electron / Tauri)  [4] minimal",
      );
      const ans = (await rl.question(`Target surface / preset [1-4 or name] (${defaultSurface}): `))
        .trim()
        .toLowerCase();
      chosenPreset = normalizeSurfaceChoice(ans, defaultSurface);
    }

    const includesAndroidOrRn = ANDROID_OR_RN_PRESETS.has(chosenPreset);

    if (includesAndroidOrRn) {
      console.log(`  expo-image:       ${detected.hasExpoImage ? "installed" : "not installed"}`);
    }

    if (!preferences.packageManager) {
      const ans = (
        await rl.question(`Package manager [bun/pnpm/yarn/npm] (${detected.packageManager}): `)
      )
        .trim()
        .toLowerCase();
      if (ans) preferences.packageManager = ans;
    }

    if (!preferences.hygiene.validator) {
      const defVal = detected.recommendedValidatorPolicy;
      const ans = (
        await rl.question(`Validator hygiene policy [any/zod/mini/valibot] (${defVal}): `)
      )
        .trim()
        .toLowerCase();
      if (ans) preferences.hygiene.validator = ans;
    }

    if (includesAndroidOrRn) {
      if (preferences.hygiene.enforceExpoImage === undefined && detected.hasExpoImage) {
        const ans = (await rl.question("Hard-fail `react-native` <Image> in favor of `expo-image`? [Y/n]: "))
          .trim()
          .toLowerCase();
        if (ans === "n" || ans === "no") {
          preferences.hygiene.enforceExpoImage = false;
        } else {
          preferences.hygiene.enforceExpoImage = true;
        }
      }

      if (preferences.openOutput === undefined) {
        const ans = (
          await rl.question("Auto-reveal built APKs/AABs in your OS file explorer? [Y/n]: ")
        )
          .trim()
          .toLowerCase();
        if (ans === "n" || ans === "no") {
          preferences.openOutput = false;
        } else {
          preferences.openOutput = true;
        }
      }
    }
  } finally {
    rl.close();
  }

  return { preferences, preset: chosenPreset };
}

async function cmdInit(parsed) {
  const projectRoot = process.cwd();
  const { preferences, preset } = await promptPreferences(projectRoot, parsed);

  const res = initProject(projectRoot, {
    dir: parsed.values.dir || DEFAULT_TARGET_DIR,
    preset,
    wire: !parsed.flags.has("--no-wire"),
    force: parsed.flags.has("--force"),
    overwriteScripts: parsed.flags.has("--overwrite-scripts"),
    preferences,
  });

  const written = res.results.filter((r) => r.status === "written").length;
  const skipped = res.results.filter((r) => r.status === "skipped-existing").length;
  console.log(`\n[kerf] Initialized in ${res.targetDir}/`);
  console.log(`  Modules:     ${res.modules.join(", ")}`);
  console.log(`  Files:       ${written} written, ${skipped} skipped (already modified)`);
  console.log(
    `  Preferences: pm=${res.preferences.packageManager}, validator=${res.preferences.hygiene.validator}, enforceExpoImage=${res.preferences.hygiene.enforceExpoImage}, openOutput=${res.preferences.openOutput}`,
  );
  if (res.wiring.appJson?.wired) {
    console.log(`  app.json:    added plugin "${res.wiring.appJson.pluginPath}"`);
  }
  if (res.wiring.packageJson?.wired) {
    console.log(
      `  scripts:     added ${res.wiring.packageJson.added.join(", ")} (pm=${res.wiring.packageJson.pm})`,
    );
  }
  if (res.wiring.babelHint) {
    console.log(
      `  babel:       optional — add "${res.wiring.babelHint}" to plugins in babel.config.js`,
    );
  }
  if (res.wiring.metroHint) {
    console.log(
      `  metro:       optional — wrap getDefaultConfig with withExpoAndroidKitMetro from "${res.wiring.metroHint}"`,
    );
  }
  if (res.wiring.designKitHint) {
    console.log(
      `  design-kit:  see "${res.wiring.designKitHint.precedence}" and "${res.wiring.designKitHint.workflow}"`,
    );
  }
  if (res.wiring.gradleNativeHint) {
    console.log(
      `  gradle:      run \`android:patch\` or "${res.wiring.gradleNativeHint}" to patch Gradle/CMake directly`,
    );
  }

  const skillsArg = parsed.values.skills;
  if (skillsArg && skillsArg.trim().toLowerCase() !== "none") {
    const skillRes = await installSkills(projectRoot, skillsArg, {
      skillsDir: parsed.values.skillsDir || undefined,
      force: parsed.flags.has("--force"),
      dryRun: parsed.flags.has("--dry-run"),
    });
    console.log(
      `  skills:      ${skillRes.results.length} processed in ${skillRes.skillsDir} (${skillRes.downloads} download(s))`,
    );
    for (const item of skillRes.results) {
      const suffix = item.message ? ` — ${item.message}` : "";
      console.log(`               - ${item.status.padEnd(18)} ${item.folder}${suffix}`);
    }
  }

  console.log(
    "\nYou own every file in that folder. Customize freely; run `kerf diff` later to check upstream updates.\n",
  );
}

function cmdAdd(parsed) {
  const modules = parsed.positionals.slice(1);
  const res = addModules(process.cwd(), modules, {
    dir: parsed.values.dir || null,
    force: parsed.flags.has("--force"),
  });
  const written = res.results.filter((r) => r.status === "written").length;
  console.log(`\n[kerf] Added [${res.modules.join(", ")}] into ${res.targetDir}/ (${written} files written).\n`);
}

function cmdDiff(parsed) {
  const modules = parsed.positionals.slice(1);
  const report = diffProject(process.cwd(), {
    dir: parsed.values.dir || null,
    modules: modules.length > 0 ? modules : null,
  });

  console.log(`\n[kerf] Diff for ${report.targetDir}/ (manifest v${report.manifest.kitVersion} -> kerf v${pkg.version}):\n`);
  for (const entry of report.entries) {
    const tag = {
      "up-to-date": "  up-to-date      ",
      "update-available": "↑ update-available",
      new: "+ new             ",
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

  console.log(`\n[kerf] Update summary for ${res.targetDir}/:\n`);
  for (const item of res.actions) {
    if (item.action === "up-to-date") continue;
    const extra = item.incomingPath ? ` -> ${item.incomingPath}` : "";
    console.log(`  ${item.action.padEnd(20)} ${item.file}${extra}`);
  }
  console.log("");
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const cmd = parsed.positionals[0];

  switch (cmd) {
    case "init":
      await cmdInit(parsed);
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
    case "skills":
      await cmdSkills(parsed);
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

main().catch((error) => {
  console.error(`[kerf] Error: ${error.message}`);
  process.exit(1);
});
