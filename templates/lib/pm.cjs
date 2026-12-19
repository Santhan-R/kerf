/**
 * lib/pm.cjs
 *
 * Package manager detection & execution helpers supporting bun, pnpm, yarn, and npm.
 */

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const SUPPORTED_PMS = new Set(["bun", "pnpm", "yarn", "npm"]);

const LOCKFILE_PRIORITY = [
  { files: ["bun.lock", "bun.lockb"], pm: "bun" },
  { files: ["pnpm-lock.yaml"], pm: "pnpm" },
  { files: ["yarn.lock"], pm: "yarn" },
  { files: ["package-lock.json", "npm-shrinkwrap.json"], pm: "npm" },
];

function findBinOnPath(name) {
  const cmd = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(cmd, [name], {
    encoding: "utf8",
    timeout: 3000,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0 || !result.stdout) return null;
  return (
    String(result.stdout)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || null
  );
}

function readPackageManagerField(projectRoot) {
  const pkgPath = path.join(projectRoot, "package.json");
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const field = String(pkg.packageManager || "").trim().toLowerCase();
    const match = field.match(/^(bun|pnpm|yarn|npm)(?:@|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function detectPackageManager(projectRoot = process.cwd()) {
  const forced = (process.env.EAK_PM || process.env.EXPO_ANDROID_KIT_PM || "").trim().toLowerCase();
  if (SUPPORTED_PMS.has(forced)) {
    return { name: forced, source: "env" };
  }

  const fromField = readPackageManagerField(projectRoot);
  if (fromField) {
    return { name: fromField, source: "package.json" };
  }

  let dir = path.resolve(projectRoot);
  for (let depth = 0; depth < 3; depth += 1) {
    for (const entry of LOCKFILE_PRIORITY) {
      for (const file of entry.files) {
        if (fs.existsSync(path.join(dir, file))) {
          return { name: entry.pm, source: file };
        }
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  for (const candidate of ["bun", "pnpm", "yarn", "npm"]) {
    if (findBinOnPath(candidate)) {
      return { name: candidate, source: "path" };
    }
  }

  return { name: "npm", source: "default" };
}

function getRunScriptPrefix(pmName) {
  switch (pmName) {
    case "bun":
      return "bun run";
    case "pnpm":
      return "pnpm run";
    case "yarn":
      return "yarn";
    default:
      return "npm run";
  }
}

function getRuntimeCommand(pmName) {
  return pmName === "bun" ? "bun --no-env-file" : "node";
}

function getExecSpec(pmName, bin, binArgs = []) {
  if (pmName === "bun") {
    const bunPath = findBinOnPath("bun");
    if (bunPath) {
      return {
        cmd: bunPath,
        args: ["--no-env-file", bin, ...binArgs],
        useShell: false,
      };
    }
  }

  if (pmName === "pnpm") {
    return {
      cmd: "pnpm",
      args: ["exec", bin, ...binArgs],
      useShell: process.platform === "win32",
    };
  }

  if (pmName === "yarn") {
    return {
      cmd: "yarn",
      args: [bin, ...binArgs],
      useShell: process.platform === "win32",
    };
  }

  return {
    cmd: "npx",
    args: [bin, ...binArgs],
    useShell: process.platform === "win32",
  };
}

function spawnPackageExec(projectRoot, bin, binArgs, { env = process.env, stdio = "inherit", sync = false } = {}) {
  const pm = detectPackageManager(projectRoot);
  const spec = getExecSpec(pm.name, bin, binArgs);

  if (spec.useShell && process.platform === "win32") {
    const comspec = process.env.ComSpec || "cmd.exe";
    const cmdArgs = ["/d", "/s", "/c", spec.cmd, ...spec.args];
    return sync
      ? spawnSync(comspec, cmdArgs, { cwd: projectRoot, env, stdio })
      : spawn(comspec, cmdArgs, { cwd: projectRoot, env, stdio });
  }

  return sync
    ? spawnSync(spec.cmd, spec.args, { cwd: projectRoot, env, stdio })
    : spawn(spec.cmd, spec.args, { cwd: projectRoot, env, stdio });
}

module.exports = {
  SUPPORTED_PMS,
  detectPackageManager,
  getRunScriptPrefix,
  getRuntimeCommand,
  getExecSpec,
  spawnPackageExec,
};
