/**
 * lib/task-runner/registry.js
 *
 * Loads project task categories from:
 *   1. `eak.tasks.js` / `eak.tasks.cjs` / `scripts/task-runner/tasks.config.js`
 *   2. Auto-discovered `package.json` scripts (grouped by `//#` section headers or prefixes)
 */

const fs = require("node:fs");
const path = require("node:path");
const { detectPackageManager } = require("../pm");

const RUNNER_SCRIPT_NAMES = new Set(["s", "task", "menu"]);

const CONFIG_CANDIDATES = [
  "eak.tasks.js",
  "eak.tasks.cjs",
  path.join("scripts", "task-runner", "tasks.config.js"),
];

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function resolveProjectIdentity(projectRoot) {
  const appJson = readJsonSafe(path.join(projectRoot, "app.json"));
  const pkgJson = readJsonSafe(path.join(projectRoot, "package.json"));
  const expo = appJson?.expo || appJson || {};

  const appName = expo.name || pkgJson?.name || path.basename(projectRoot);
  const slug = expo.slug || pkgJson?.name || path.basename(projectRoot);
  return { appName, slug, pkgJson };
}

function inferEnvTag(name, command) {
  const combined = `${name} ${command}`;
  const match = combined.match(/\bAPP_ENV=([a-zA-Z0-9_-]+)/);
  if (match) return `.env.${match[1].toLowerCase()}`;
  if (/:local\b/.test(name)) return ".env.local";
  if (/:uat\b/.test(name)) return ".env.uat";
  if (/:prod\b/.test(name)) return ".env.prod";
  if (/:dev\b/.test(name)) return ".env.dev";
  return undefined;
}

function categorizeScript(name, command) {
  const lower = name.toLowerCase();
  const cmdLower = String(command || "").toLowerCase();

  if (lower.startsWith("android") || cmdLower.includes("expo-android-kit") || cmdLower.includes("eak ")) {
    if (lower.startsWith("build:") || cmdLower.includes(" apk") || cmdLower.includes(" dev-apk")) {
      return { id: "build", name: "Release & APK Builds", icon: "📦" };
    }
    if (lower.includes("doctor") || lower.includes("clean") || lower.includes("sync")) {
      return { id: "native", name: "Native Prebuild & Tools", icon: "🛠️" };
    }
    return { id: "android", name: "Android Native & Devices", icon: "🤖" };
  }
  if (lower.startsWith("start") || lower === "web" || lower === "dev") {
    return { id: "servers", name: "Dev Servers & Bundler", icon: "⚡" };
  }
  if (lower.startsWith("ios")) {
    return { id: "ios", name: "iOS Native & Simulators", icon: "🍎" };
  }
  if (lower.startsWith("build") || lower.startsWith("export")) {
    return { id: "build", name: "Release & APK Builds", icon: "📦" };
  }
  if (lower.startsWith("prebuild") || lower.startsWith("clean") || lower.startsWith("sync")) {
    return { id: "native", name: "Native Prebuild & Tools", icon: "🛠️" };
  }
  if (
    lower.startsWith("lint") ||
    lower.startsWith("format") ||
    lower.startsWith("typecheck") ||
    lower.startsWith("check") ||
    lower.startsWith("test") ||
    lower === "precommit"
  ) {
    return { id: "quality", name: "Quality & Verification", icon: "💎" };
  }
  return { id: "other", name: "Project Scripts", icon: "🔧" };
}

function discoverTasksFromPackageJson(pkgJson) {
  const scripts = pkgJson?.scripts || {};
  const entries = Object.entries(scripts);
  const hasSectionHeaders = entries.some(([k]) => k.startsWith("//#"));

  if (hasSectionHeaders) {
    const categories = [];
    let current = null;
    for (const [name, command] of entries) {
      if (RUNNER_SCRIPT_NAMES.has(name)) continue;
      if (name.startsWith("//#")) {
        const cleanTitle = name
          .replace(/^\/\/#\s*\d*\s*-*\s*/, "")
          .replace(/\s*-+\s*$/, "")
          .trim();
        const inferred = categorizeScript(cleanTitle.toLowerCase(), "");
        current = {
          id: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || `section-${categories.length + 1}`,
          name: cleanTitle || "Tasks",
          icon: inferred.icon,
          tasks: [],
        };
        categories.push(current);
        continue;
      }
      if (!current) {
        current = { id: "general", name: "Tasks", icon: "🔧", tasks: [] };
        categories.push(current);
      }
      current.tasks.push({
        name,
        command: String(command),
        description: String(command),
        env: inferEnvTag(name, command),
        tags: name.split(/[:_-]+/).filter(Boolean),
      });
    }
    return categories.filter((c) => c.tasks.length > 0);
  }

  const byId = new Map();
  const order = ["android", "servers", "ios", "build", "native", "quality", "other"];
  for (const [name, command] of entries) {
    if (RUNNER_SCRIPT_NAMES.has(name) || name.startsWith("//")) continue;
    const catMeta = categorizeScript(name, command);
    if (!byId.has(catMeta.id)) {
      byId.set(catMeta.id, { ...catMeta, tasks: [] });
    }
    byId.get(catMeta.id).tasks.push({
      name,
      command: String(command),
      description: String(command),
      env: inferEnvTag(name, command),
      tags: name.split(/[:_-]+/).filter(Boolean),
    });
  }

  return order.map((id) => byId.get(id)).filter(Boolean);
}

function loadTaskRegistry(projectRoot = process.cwd(), { configPath = null } = {}) {
  const { appName, slug, pkgJson } = resolveProjectIdentity(projectRoot);
  const pm = detectPackageManager(projectRoot);

  const candidates = configPath
    ? [path.resolve(projectRoot, configPath)]
    : CONFIG_CANDIDATES.map((rel) => path.join(projectRoot, rel));

  let loadedConfig = null;
  let resolvedConfigPath = null;
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      delete require.cache[require.resolve(candidate)];
      loadedConfig = require(candidate);
      resolvedConfigPath = candidate;
      break;
    }
  }

  const taskCategories = Array.isArray(loadedConfig?.taskCategories)
    ? loadedConfig.taskCategories
    : discoverTasksFromPackageJson(pkgJson);

  const allTasks = taskCategories.flatMap((c) => c.tasks || []);
  const taskMap = new Map(allTasks.map((t) => [t.name, t]));

  return {
    projectRoot,
    configPath: resolvedConfigPath,
    pm,
    title: loadedConfig?.title || `${appName} TASK HUB`,
    subtitle: loadedConfig?.subtitle || `${slug} • ${pm.name}`,
    appName,
    slug,
    taskCategories,
    allTasks,
    taskMap,
  };
}

module.exports = {
  loadTaskRegistry,
  discoverTasksFromPackageJson,
  resolveProjectIdentity,
};
