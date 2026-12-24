/**
 * lib/precommit.cjs
 *
 * Generalized, multi-package-manager parallelized pre-commit pipeline runner
 * (works in Expo, React Native, Web, and monorepo projects under Bun/pnpm/yarn/npm).
 *
 * Phase 1 (serial mutating): auto-discovers lint:fix and format (or fmt).
 * Phase 2 (parallel read-only): auto-discovers design:test, design:check,
 *   typecheck, lint, format:check, check:health, android:check:strict (preferred
 *   over android:check).
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { detectPackageManager } = require("./pm.cjs");

const DEFAULT_PHASE1_MUTATORS = ["lint:fix"];
const DEFAULT_PHASE1_FORMAT_CANDIDATES = ["format", "fmt"];
const DEFAULT_PHASE2_CHECKS = [
  "design:test",
  "design:check",
  "typecheck",
  "lint",
  "format:check",
  "check:health",
];
const DEFAULT_ANDROID_CHECK_CANDIDATES = ["android:check:strict", "android:check"];
const UNSAFE_SCRIPT_NAME_RE = /[&|<>^%!\r\n]/;

function formatMs(ms) {
  return `${(ms / 1000).toFixed(2)}s`;
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readPrecommitConfig(projectRoot) {
  const kerfConfigPath = path.join(projectRoot, "kerf.config.cjs");
  if (fs.existsSync(kerfConfigPath)) {
    try {
      const resolved = require.resolve(kerfConfigPath);
      delete require.cache[resolved];
      const loaded = require(resolved);
      const precommit = loaded?.precommit || loaded?.preferences?.precommit;
      if (precommit && typeof precommit === "object") {
        return { config: precommit, source: "kerf.config.cjs" };
      }
    } catch {
      // Ignore malformed optional config file.
    }
  }

  try {
    const { readKitManifest } = require("./config.cjs");
    const kitDir = path.resolve(__dirname, "..");
    const kitManifest = readKitManifest(kitDir);
    const kitPrecommit = kitManifest?.preferences?.precommit || kitManifest?.precommit;
    if (kitPrecommit && typeof kitPrecommit === "object") {
      const filename = fs.existsSync(path.join(kitDir, "kerf.json")) ? "kerf.json" : "kit.json";
      const rel = path.relative(projectRoot, path.join(kitDir, filename)).replace(/\\/g, "/");
      const source = rel && !rel.startsWith("..") ? rel : filename;
      return { config: kitPrecommit, source };
    }
  } catch {
    // Ignore missing optional config helper or malformed manifest.
  }

  const kerfJson = readJsonIfExists(path.join(projectRoot, "kerf.json"));
  const jsonPrecommit = kerfJson?.preferences?.precommit || kerfJson?.precommit;
  if (jsonPrecommit && typeof jsonPrecommit === "object") {
    return { config: jsonPrecommit, source: "kerf.json" };
  }

  return { config: null, source: null };
}

function normalizeSkipSet(skip) {
  const set = new Set();
  if (!skip) return set;
  const items = Array.isArray(skip) ? skip : [skip];
  for (const item of items) {
    for (const part of String(item).split(",")) {
      const trimmed = part.trim();
      if (trimmed) set.add(trimmed);
    }
  }
  return set;
}

function normalizeOnly(only) {
  if (!only) return null;
  const value = String(only).trim().toLowerCase();
  if (value === "phase1" || value === "phase2") return value;
  throw new Error(`Invalid --only value "${only}". Expected "phase1" or "phase2".`);
}

function buildRunScriptInvocation(pmName, scriptName) {
  if (typeof scriptName !== "string" || !scriptName.trim()) {
    throw new Error(`Invalid script name: ${JSON.stringify(scriptName)}`);
  }
  if (UNSAFE_SCRIPT_NAME_RE.test(scriptName)) {
    throw new Error(
      `Unsafe script name "${scriptName}": contains shell metacharacters forbidden on Windows cmd.exe.`,
    );
  }
  switch (pmName) {
    case "bun":
      return { cmd: "bun", args: ["run", scriptName], useShell: false };
    case "pnpm":
      return { cmd: "pnpm", args: ["run", scriptName], useShell: process.platform === "win32" };
    case "yarn":
      return { cmd: "yarn", args: ["run", scriptName], useShell: process.platform === "win32" };
    default:
      return { cmd: "npm", args: ["run", scriptName], useShell: process.platform === "win32" };
  }
}

function makeStep(pmName, scriptName) {
  const inv = buildRunScriptInvocation(pmName, scriptName);
  return {
    name: scriptName,
    script: scriptName,
    cmd: inv.cmd,
    args: inv.args,
    useShell: inv.useShell,
  };
}

function discoverPrecommitPlan(projectRoot = process.cwd(), options = {}) {
  const root = path.resolve(projectRoot);
  const pkg = readJsonIfExists(path.join(root, "package.json")) || {};
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const pm = options.pm ? { name: options.pm, source: "option" } : detectPackageManager(root);

  const fileCfg = readPrecommitConfig(root);
  const config = options.config && typeof options.config === "object" ? options.config : fileCfg.config;
  const configSource = options.config ? "option" : fileCfg.source;

  const skipSet = normalizeSkipSet(options.skip);
  const only = normalizeOnly(options.only);
  const dryRun = Boolean(options.dryRun);

  let phase1Names = [];
  if (config && Array.isArray(config.phase1)) {
    phase1Names = config.phase1.filter((name) => Object.prototype.hasOwnProperty.call(scripts, name));
  } else {
    for (const name of DEFAULT_PHASE1_MUTATORS) {
      if (Object.prototype.hasOwnProperty.call(scripts, name)) {
        phase1Names.push(name);
      }
    }
    for (const candidate of DEFAULT_PHASE1_FORMAT_CANDIDATES) {
      if (Object.prototype.hasOwnProperty.call(scripts, candidate)) {
        phase1Names.push(candidate);
        break;
      }
    }
  }

  let phase2Names = [];
  if (config && Array.isArray(config.phase2)) {
    phase2Names = config.phase2.filter((name) => Object.prototype.hasOwnProperty.call(scripts, name));
  } else {
    for (const name of DEFAULT_PHASE2_CHECKS) {
      if (Object.prototype.hasOwnProperty.call(scripts, name)) {
        phase2Names.push(name);
      }
    }
    for (const candidate of DEFAULT_ANDROID_CHECK_CANDIDATES) {
      if (Object.prototype.hasOwnProperty.call(scripts, candidate)) {
        phase2Names.push(candidate);
        break;
      }
    }
  }

  const skipped = [];
  const filterSkipped = (names) => {
    const out = [];
    for (const name of names) {
      if (skipSet.has(name)) {
        skipped.push(name);
      } else if (!out.includes(name)) {
        out.push(name);
      }
    }
    return out;
  };

  let filteredPhase1 = filterSkipped(phase1Names);
  let filteredPhase2 = filterSkipped(phase2Names);

  if (only === "phase1") {
    filteredPhase2 = [];
  } else if (only === "phase2") {
    filteredPhase1 = [];
  }

  return {
    projectRoot: root,
    pm,
    configSource,
    only,
    dryRun,
    skipped,
    phase1: filteredPhase1.map((name) => makeStep(pm.name, name)),
    phase2: filteredPhase2.map((name) => makeStep(pm.name, name)),
  };
}

function resolveSpawnArgs(step) {
  if (step.useShell && process.platform === "win32") {
    return {
      cmd: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", step.cmd, ...step.args],
    };
  }
  return { cmd: step.cmd, args: step.args };
}

function runSerialStep(step, { cwd, env, spawnSyncImpl, logger }) {
  const start = Date.now();
  const { cmd, args } = resolveSpawnArgs(step);
  logger(`\n[precommit] > ${step.name} (${step.cmd} ${step.args.join(" ")})`);
  const result = spawnSyncImpl(cmd, args, {
    cwd,
    env,
    stdio: "inherit",
  });
  const elapsed = Date.now() - start;
  const code = result?.status ?? 1;
  const ok = code === 0;
  logger(`[precommit] ${ok ? "PASS" : "FAIL"} ${step.name} (${formatMs(elapsed)})`);
  return { label: step.name, phase: "phase1", ok, elapsed, code };
}

function runParallelStep(step, { cwd, env, spawnImpl }) {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = "";
    let stderr = "";
    const { cmd, args } = resolveSpawnArgs(step);
    const child = spawnImpl(cmd, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.stdout) {
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
    }
    child.on("error", (err) => {
      const elapsed = Date.now() - start;
      resolve({
        label: step.name,
        phase: "phase2",
        ok: false,
        elapsed,
        code: 1,
        stdout,
        stderr: stderr + (err?.message ? `${err.message}\n` : ""),
      });
    });
    child.on("close", (code) => {
      const elapsed = Date.now() - start;
      const exitCode = code ?? 1;
      resolve({
        label: step.name,
        phase: "phase2",
        ok: exitCode === 0,
        elapsed,
        code: exitCode,
        stdout,
        stderr,
      });
    });
  });
}

function formatSummary(results, totalElapsed) {
  const lines = ["", "[precommit] === Summary ==="];
  const labelWidth = Math.max(16, ...results.map((r) => r.label.length + 2));
  for (const res of results) {
    lines.push(`  ${res.ok ? "PASS" : "FAIL"}  ${res.label.padEnd(labelWidth)} ${formatMs(res.elapsed)}`);
  }
  lines.push(`  ${"TOTAL".padEnd(labelWidth + 6)} ${formatMs(totalElapsed)}`);
  lines.push("");
  return lines.join("\n");
}

async function runPrecommit(projectRoot = process.cwd(), options = {}) {
  const plan = discoverPrecommitPlan(projectRoot, options);
  const logger = options.logger || ((msg) => console.log(msg));
  const writeStdout = options.writeStdout || ((text) => process.stdout.write(text));
  const writeStderr = options.writeStderr || ((text) => process.stderr.write(text));
  const env = options.env || process.env;
  const spawnImpl = options.spawnImpl || spawn;
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync;

  if (plan.dryRun) {
    logger(`[precommit] Dry run (pm: ${plan.pm.name}${plan.configSource ? `, config: ${plan.configSource}` : ""})`);
    if (plan.phase1.length > 0) {
      logger("  Phase 1 (serial):");
      for (const step of plan.phase1) {
        logger(`    - ${step.name}: ${step.cmd} ${step.args.join(" ")}`);
      }
    } else {
      logger("  Phase 1 (serial): (none)");
    }
    if (plan.phase2.length > 0) {
      logger("  Phase 2 (parallel):");
      for (const step of plan.phase2) {
        logger(`    - ${step.name}: ${step.cmd} ${step.args.join(" ")}`);
      }
    } else {
      logger("  Phase 2 (parallel): (none)");
    }
    if (plan.skipped.length > 0) {
      logger(`  Skipped: ${plan.skipped.join(", ")}`);
    }
    return { ok: true, dryRun: true, plan, results: [], totalMs: 0, exitCode: 0 };
  }

  const totalStart = Date.now();
  const results = [];

  for (const step of plan.phase1) {
    const res = runSerialStep(step, { cwd: plan.projectRoot, env, spawnSyncImpl, logger });
    results.push(res);
    if (!res.ok) {
      const totalMs = Date.now() - totalStart;
      logger(formatSummary(results, totalMs));
      return { ok: false, dryRun: false, plan, results, totalMs, exitCode: res.code || 1 };
    }
  }

  if (plan.phase2.length > 0) {
    const names = plan.phase2.map((s) => s.name).join(", ");
    logger(`\n[precommit] > Running read-only checks in parallel (${names})...`);
    const phase2Results = await Promise.all(
      plan.phase2.map((step) => runParallelStep(step, { cwd: plan.projectRoot, env, spawnImpl })),
    );
    for (const res of phase2Results) {
      logger(`\n[precommit] ${res.ok ? "PASS" : "FAIL"} ${res.label} (${formatMs(res.elapsed)})`);
      if (res.stdout && res.stdout.trim()) writeStdout(res.stdout);
      if (res.stderr && res.stderr.trim()) writeStderr(res.stderr);
      results.push(res);
    }
  }

  const totalMs = Date.now() - totalStart;
  logger(formatSummary(results, totalMs));

  const failed = results.find((r) => !r.ok);
  return {
    ok: !failed,
    dryRun: false,
    plan,
    results,
    totalMs,
    exitCode: failed ? failed.code || 1 : 0,
  };
}

function parsePrecommitArgs(argv) {
  const skip = [];
  let only = null;
  let dryRun = false;
  let help = false;
  let cwd = process.cwd();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--skip") {
      if (i + 1 < argv.length) skip.push(argv[(i += 1)]);
    } else if (arg.startsWith("--skip=")) {
      skip.push(arg.slice("--skip=".length));
    } else if (arg === "--only") {
      if (i + 1 < argv.length) only = argv[(i += 1)];
    } else if (arg.startsWith("--only=")) {
      only = arg.slice("--only=".length);
    } else if (arg === "--cwd") {
      if (i + 1 < argv.length) cwd = path.resolve(argv[(i += 1)]);
    } else if (arg.startsWith("--cwd=")) {
      cwd = path.resolve(arg.slice("--cwd=".length));
    }
  }

  return { skip, only, dryRun, help, cwd };
}

async function runPrecommitCli(argv = process.argv.slice(2), options = {}) {
  const parsed = parsePrecommitArgs(argv);
  if (parsed.help) {
    console.log(
      [
        "Usage: node precommit.cjs [options]",
        "",
        "Options:",
        "  --skip <names>        Skip script(s) (repeatable or comma-separated)",
        "  --only <phase1|phase2> Run only serial mutators (phase1) or parallel checks (phase2)",
        "  --dry-run             Print discovered plan without executing scripts",
        "  --cwd <dir>           Project root directory (default: cwd)",
        "  -h, --help            Show this help message",
      ].join("\n"),
    );
    return 0;
  }

  const result = await runPrecommit(parsed.cwd, {
    ...options,
    skip: parsed.skip,
    only: parsed.only,
    dryRun: parsed.dryRun,
  });
  return result.exitCode;
}

if (require.main === module) {
  runPrecommitCli()
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      console.error(error?.message || error);
      process.exit(1);
    });
}

module.exports = {
  buildRunScriptInvocation,
  discoverPrecommitPlan,
  runPrecommit,
  formatMs,
  runPrecommitCli,
};
