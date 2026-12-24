/**
 * src/scaffold.js
 *
 * Shadcn-style scaffolder & updater engine for expo-android-kit:
 *   detectProjectEnvironment | initProject | addModules | diffProject | updateProject
 */

const fs = require("node:fs");
const path = require("node:path");
const { TEMPLATES_ROOT, MODULES, PRESETS, expandModules } = require("./registry");
const { hashFile, summarizeLineDiff } = require("./hash");
const {
  SUPPORTED_PMS,
  detectPackageManager,
  getRuntimeCommand,
} = require("../templates/lib/pm.cjs");
const pkg = require("../package.json");

const DEFAULT_TARGET_DIR = "tools/android-kit";
const MANIFEST_FILENAME = "kit.json";
const SUPPORTED_VALIDATORS = new Set(["any", "zod/mini", "valibot"]);

function toPosix(p) {
  return String(p).replace(/\\/g, "/");
}

function getManifestPath(projectRoot, targetDir) {
  return path.join(projectRoot, targetDir, MANIFEST_FILENAME);
}

function findManifest(projectRoot, explicitDir = null) {
  if (explicitDir) {
    const p = getManifestPath(projectRoot, explicitDir);
    if (fs.existsSync(p)) {
      return { manifestPath: p, manifest: JSON.parse(fs.readFileSync(p, "utf8")) };
    }
    return null;
  }

  for (const candidate of [DEFAULT_TARGET_DIR, "scripts/android-kit", ".android-kit"]) {
    const p = getManifestPath(projectRoot, candidate);
    if (fs.existsSync(p)) {
      return { manifestPath: p, manifest: JSON.parse(fs.readFileSync(p, "utf8")) };
    }
  }
  return null;
}

function writeManifest(manifestPath, manifest) {
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

function hasSrcImportPattern(srcDir, regex) {
  if (!fs.existsSync(srcDir)) return false;
  const stack = [srcDir];
  let checked = 0;
  while (stack.length > 0 && checked < 400) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        stack.push(full);
      } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
        checked += 1;
        try {
          if (regex.test(fs.readFileSync(full, "utf8"))) return true;
        } catch {
          // Ignore unreadable files
        }
      }
    }
  }
  return false;
}

function detectProjectEnvironment(projectRoot = process.cwd()) {
  const pm = detectPackageManager(projectRoot);
  const pkgPath = path.join(projectRoot, "package.json");
  let deps = {};
  if (fs.existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      deps = { ...(parsed.dependencies || {}), ...(parsed.devDependencies || {}) };
    } catch {
      deps = {};
    }
  }

  const hasValibot = Boolean(deps.valibot);
  const hasZod = Boolean(deps.zod);
  const usesZodMini =
    hasZod && hasSrcImportPattern(path.join(projectRoot, "src"), /from\s+["']zod\/mini["']/);

  let detectedValidator = "none";
  let recommendedValidatorPolicy = "any";
  if (hasValibot && !hasZod) {
    detectedValidator = "valibot";
    recommendedValidatorPolicy = "valibot";
  } else if (usesZodMini) {
    detectedValidator = "zod/mini";
    recommendedValidatorPolicy = "zod/mini";
  } else if (hasZod) {
    detectedValidator = "zod";
    recommendedValidatorPolicy = "any";
  }

  const hasExpoImage = Boolean(deps["expo-image"]);
  const hasGoogleFonts = Object.keys(deps).some((name) => name.startsWith("@expo-google-fonts/"));

  return {
    packageManager: pm.name,
    packageManagerSource: pm.source,
    detectedValidator,
    recommendedValidatorPolicy,
    hasExpoImage,
    hasGoogleFonts,
  };
}

function resolvePreferences(projectRoot, existingPrefs = {}, overrides = {}) {
  const detected = detectProjectEnvironment(projectRoot);
  const pmCandidate = overrides.packageManager || existingPrefs.packageManager || detected.packageManager;
  const packageManager = SUPPORTED_PMS.has(pmCandidate) ? pmCandidate : detected.packageManager;

  const openOutput =
    typeof overrides.openOutput === "boolean"
      ? overrides.openOutput
      : typeof existingPrefs.openOutput === "boolean"
        ? existingPrefs.openOutput
        : true;

  const incomingHygiene = overrides.hygiene || {};
  const existingHygiene = existingPrefs.hygiene || {};
  const validatorCandidate =
    incomingHygiene.validator ||
    existingHygiene.validator ||
    detected.recommendedValidatorPolicy;
  const validator = SUPPORTED_VALIDATORS.has(validatorCandidate) ? validatorCandidate : "any";

  const enforceExpoImage =
    typeof incomingHygiene.enforceExpoImage === "boolean"
      ? incomingHygiene.enforceExpoImage
      : typeof existingHygiene.enforceExpoImage === "boolean"
        ? existingHygiene.enforceExpoImage
        : detected.hasExpoImage;

  return {
    packageManager,
    openOutput,
    hygiene: {
      validator,
      enforceExpoImage,
    },
  };
}

function copyTemplateFile(projectRoot, targetDir, relFile, { force = false } = {}) {
  const srcPath = path.join(TEMPLATES_ROOT, relFile);
  const dstPath = path.join(projectRoot, targetDir, relFile);
  const templateHash = hashFile(srcPath);

  if (fs.existsSync(dstPath) && !force) {
    const existingHash = hashFile(dstPath);
    if (existingHash === templateHash) {
      return { file: relFile, status: "unchanged", sha256: templateHash };
    }
    return { file: relFile, status: "skipped-existing", sha256: existingHash };
  }

  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.copyFileSync(srcPath, dstPath);
  return { file: relFile, status: "written", sha256: templateHash };
}

function wireAppJson(projectRoot, targetDir) {
  const appJsonPath = path.join(projectRoot, "app.json");
  if (!fs.existsSync(appJsonPath)) return { wired: false, reason: "no-app-json" };

  try {
    const parsed = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
    const expo = parsed.expo || parsed;
    if (!Array.isArray(expo.plugins)) {
      expo.plugins = [];
    }

    const pluginRel = `./${toPosix(path.join(targetDir, "app.plugin.cjs"))}`;
    const alreadyPresent = expo.plugins.some((entry) => {
      const name = Array.isArray(entry) ? entry[0] : entry;
      return (
        typeof name === "string" &&
        (name === pluginRel ||
          name === "expo-android-kit" ||
          name.endsWith("/app.plugin.cjs"))
      );
    });

    if (alreadyPresent) {
      return { wired: false, reason: "already-configured" };
    }

    expo.plugins.push(pluginRel);
    fs.writeFileSync(appJsonPath, JSON.stringify(parsed, null, 2) + "\n", "utf8");
    return { wired: true, pluginPath: pluginRel };
  } catch (error) {
    return { wired: false, reason: error.message };
  }
}

function wirePackageJsonScripts(
  projectRoot,
  targetDir,
  modules,
  { overwriteScripts = false, packageManager = null } = {},
) {
  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return { wired: false, added: [] };

  const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (!parsed.scripts || typeof parsed.scripts !== "object") {
    parsed.scripts = {};
  }

  const pmName =
    packageManager && SUPPORTED_PMS.has(packageManager)
      ? packageManager
      : detectPackageManager(projectRoot).name;
  const runtime = getRuntimeCommand(pmName);
  const cliRel = `./${toPosix(path.join(targetDir, "cli.cjs"))}`;
  const invoke = `${runtime} ${cliRel}`;

  const desired = {
    android: `${invoke} run`,
    "android:usb": `${invoke} run --usb`,
    "android:wifi": `${invoke} wifi`,
    "android:doctor": `${invoke} doctor`,
    "android:open": `${invoke} open`,
    "build:apk": `${invoke} apk`,
    "build:dev-apk": `${invoke} dev-apk`,
    "clean:native": `${invoke} clean`,
  };

  if (modules.includes("hygiene")) {
    desired["android:check"] = `${invoke} check`;
    desired["android:check:strict"] = `${invoke} check --strict`;
  }
  if (modules.includes("audit")) {
    desired["android:audit"] = `${invoke} audit`;
  }
  if (modules.includes("bench")) {
    desired["android:bench"] = `${invoke} bench`;
  }
  if (modules.includes("task-runner")) {
    desired.s = `${invoke} menu`;
    desired.menu = `${invoke} menu`;
  }

  const added = [];
  for (const [name, cmd] of Object.entries(desired)) {
    if (overwriteScripts || !Object.prototype.hasOwnProperty.call(parsed.scripts, name)) {
      parsed.scripts[name] = cmd;
      added.push(name);
    }
  }

  if (added.length > 0) {
    fs.writeFileSync(pkgPath, JSON.stringify(parsed, null, 2) + "\n", "utf8");
  }
  return { wired: added.length > 0, added, pm: pmName };
}

function initProject(
  projectRoot = process.cwd(),
  {
    dir = DEFAULT_TARGET_DIR,
    preset = "default",
    modules = null,
    wire = true,
    force = false,
    overwriteScripts = false,
    preferences = {},
  } = {},
) {
  const targetDir = toPosix(dir).replace(/^\.\//, "").replace(/\/+$/, "");
  const requested = modules && modules.length > 0 ? modules : PRESETS[preset];
  if (!requested) {
    throw new Error(`Unknown preset "${preset}". Available presets: ${Object.keys(PRESETS).join(", ")}`);
  }

  const expanded = expandModules(requested);
  const existing = findManifest(projectRoot, targetDir);
  const manifest = existing?.manifest || {
    schemaVersion: 1,
    kitVersion: pkg.version,
    dir: targetDir,
    modules: [],
    preferences: {},
    files: {},
  };

  const resolvedPrefs = resolvePreferences(projectRoot, manifest.preferences, preferences);
  manifest.preferences = resolvedPrefs;

  const results = [];
  for (const modName of expanded) {
    const mod = MODULES[modName];
    for (const relFile of mod.files) {
      const res = copyTemplateFile(projectRoot, targetDir, relFile, { force });
      results.push({ ...res, module: modName });
      if (res.status === "written" || !manifest.files[relFile]) {
        manifest.files[relFile] = { sha256: res.sha256, module: modName };
      }
    }
    if (!manifest.modules.includes(modName)) {
      manifest.modules.push(modName);
    }
  }

  manifest.kitVersion = pkg.version;
  manifest.dir = targetDir;
  const manifestPath = getManifestPath(projectRoot, targetDir);
  writeManifest(manifestPath, manifest);

  const wiring = {
    appJson: wire && expanded.includes("core") ? wireAppJson(projectRoot, targetDir) : { wired: false },
    packageJson: wire
      ? wirePackageJsonScripts(projectRoot, targetDir, expanded, {
          overwriteScripts,
          packageManager: resolvedPrefs.packageManager,
        })
      : { wired: false, added: [] },
    babelHint: expanded.includes("babel-lucide")
      ? `./${toPosix(path.join(targetDir, "babel.cjs"))}`
      : null,
    metroHint: expanded.includes("metro-perf")
      ? `./${toPosix(path.join(targetDir, "metro.cjs"))}`
      : null,
  };

  return {
    targetDir,
    manifestPath,
    modules: expanded,
    preferences: resolvedPrefs,
    results,
    wiring,
  };
}

function addModules(projectRoot = process.cwd(), moduleNames = [], { dir = null, force = false } = {}) {
  if (!moduleNames || moduleNames.length === 0) {
    throw new Error(`Specify at least one module to add. Available: ${Object.keys(MODULES).join(", ")}`);
  }

  const existing = findManifest(projectRoot, dir);
  const targetDir = existing?.manifest?.dir || toPosix(dir || DEFAULT_TARGET_DIR);
  return initProject(projectRoot, {
    dir: targetDir,
    modules: moduleNames,
    wire: false,
    force,
  });
}

function diffProject(projectRoot = process.cwd(), { dir = null, modules = null } = {}) {
  const found = findManifest(projectRoot, dir);
  if (!found) {
    throw new Error(
      `No ${MANIFEST_FILENAME} found in ${projectRoot}. Run \`expo-android-kit init\` first.`,
    );
  }

  const { manifest, manifestPath } = found;
  const targetDir = manifest.dir || DEFAULT_TARGET_DIR;
  const filterModules = modules && modules.length > 0 ? new Set(expandModules(modules)) : null;

  const entries = [];
  for (const [relFile, meta] of Object.entries(manifest.files || {})) {
    if (filterModules && !filterModules.has(meta.module)) continue;

    const localPath = path.join(projectRoot, targetDir, relFile);
    const templatePath = path.join(TEMPLATES_ROOT, relFile);
    if (!fs.existsSync(templatePath)) continue;

    const templateHash = hashFile(templatePath);
    if (!fs.existsSync(localPath)) {
      entries.push({ file: relFile, module: meta.module, status: "deleted", templateHash });
      continue;
    }

    const localHash = hashFile(localPath);
    const baseHash = meta.sha256;

    if (localHash === templateHash) {
      entries.push({ file: relFile, module: meta.module, status: "up-to-date", localHash, templateHash });
    } else if (localHash === baseHash) {
      const diff = summarizeLineDiff(
        fs.readFileSync(localPath, "utf8"),
        fs.readFileSync(templatePath, "utf8"),
      );
      entries.push({
        file: relFile,
        module: meta.module,
        status: "update-available",
        localHash,
        templateHash,
        diff,
      });
    } else if (templateHash === baseHash) {
      entries.push({ file: relFile, module: meta.module, status: "customized", localHash, templateHash });
    } else {
      const diff = summarizeLineDiff(
        fs.readFileSync(localPath, "utf8"),
        fs.readFileSync(templatePath, "utf8"),
      );
      entries.push({
        file: relFile,
        module: meta.module,
        status: "conflict",
        localHash,
        templateHash,
        diff,
      });
    }
  }

  return { targetDir, manifestPath, manifest, entries };
}

function updateProject(
  projectRoot = process.cwd(),
  { dir = null, modules = null, force = false, writeIncoming = false, dryRun = false } = {},
) {
  const report = diffProject(projectRoot, { dir, modules });
  const { targetDir, manifestPath, manifest, entries } = report;
  const actions = [];

  for (const entry of entries) {
    const srcPath = path.join(TEMPLATES_ROOT, entry.file);
    const dstPath = path.join(projectRoot, targetDir, entry.file);

    if (entry.status === "update-available" || entry.status === "deleted") {
      if (!dryRun) {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
        manifest.files[entry.file] = { sha256: entry.templateHash, module: entry.module };
      }
      actions.push({ file: entry.file, action: dryRun ? "would-update" : "updated" });
    } else if (entry.status === "conflict") {
      if (force) {
        if (!dryRun) {
          fs.copyFileSync(srcPath, dstPath);
          manifest.files[entry.file] = { sha256: entry.templateHash, module: entry.module };
        }
        actions.push({ file: entry.file, action: dryRun ? "would-overwrite" : "overwritten" });
      } else if (writeIncoming) {
        const incomingPath = `${dstPath}.incoming`;
        if (!dryRun) {
          fs.copyFileSync(srcPath, incomingPath);
        }
        actions.push({
          file: entry.file,
          action: dryRun ? "would-write-incoming" : "wrote-incoming",
          incomingPath,
        });
      } else {
        actions.push({ file: entry.file, action: "skipped-customized" });
      }
    } else if (entry.status === "customized") {
      actions.push({ file: entry.file, action: "kept-customized" });
    } else {
      actions.push({ file: entry.file, action: "up-to-date" });
    }
  }

  if (!dryRun) {
    manifest.kitVersion = pkg.version;
    writeManifest(manifestPath, manifest);
  }

  return { targetDir, manifestPath, actions };
}

module.exports = {
  DEFAULT_TARGET_DIR,
  MANIFEST_FILENAME,
  SUPPORTED_VALIDATORS,
  detectProjectEnvironment,
  findManifest,
  initProject,
  addModules,
  diffProject,
  updateProject,
};
