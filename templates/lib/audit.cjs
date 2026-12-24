/**
 * lib/audit.cjs
 *
 * Zero-dependency Layer 4 post-build APK / Metro sourcemap / R8 mapping.txt /
 * aapt2 configuration analyzer and CI size-regression budget gate.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectConfig } = require("./config.cjs");
const { findAndroidSdk } = require("./tools.cjs");

const DEFAULT_BUDGET_FILE = "android-size-budget.json";

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatKiB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/**
 * Pure-Node ZIP Central Directory reader (zero external dependencies).
 * Returns exact entry name, compressed size, uncompressed size, and method.
 */
function readZipEntries(zipPath) {
  const buf = fs.readFileSync(zipPath);
  const len = buf.length;
  if (len < 22) {
    throw new Error(`Invalid ZIP/APK file (too small): ${zipPath}`);
  }

  // Locate End of Central Directory (signature 0x06054b50) scanning backwards (max comment 64 KiB)
  const minOffset = Math.max(0, len - 65557);
  let eocdOffset = -1;
  for (let i = len - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Could not find ZIP End of Central Directory in ${zipPath}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= len; idx += 1) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString("utf8", cursor + 46, cursor + 46 + fileNameLen);

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor += 46 + fileNameLen + extraLen + commentLen;
  }

  return { totalBytes: len, entries };
}

function analyzeApkZip(apkPath) {
  const { totalBytes, entries } = readZipEntries(apkPath);

  const buckets = {
    lib_so: 0,
    js_hbc: 0,
    assets_other: 0,
    res_total: 0,
    dex_total: 0,
    resources_arsc: 0,
    meta_inf_misc: 0,
  };

  const nativeLibs = {};
  const resByExt = {};
  let ttfCount = 0;
  let ttfBytes = 0;
  let bundleCompressed = null;
  let bundleUncompressedBytes = 0;

  for (const e of entries) {
    const size = e.compressedSize;
    if (e.name.startsWith("lib/")) {
      buckets.lib_so += size;
      if (e.name.endsWith(".so")) {
        nativeLibs[e.name] = size;
      }
    } else if (
      e.name === "assets/index.android.bundle" ||
      e.name.endsWith("/index.android.bundle")
    ) {
      buckets.js_hbc += size;
      bundleCompressed = e.method !== 0;
      bundleUncompressedBytes = e.uncompressedSize;
    } else if (e.name.startsWith("assets/")) {
      buckets.assets_other += size;
    } else if (e.name.startsWith("res/")) {
      buckets.res_total += size;
      const ext = (path.extname(e.name) || "(none)").toLowerCase();
      if (!resByExt[ext]) resByExt[ext] = { count: 0, bytes: 0 };
      resByExt[ext].count += 1;
      resByExt[ext].bytes += size;
      if (ext === ".ttf" || ext === ".otf") {
        ttfCount += 1;
        ttfBytes += size;
      }
    } else if (/^classes\d*\.dex$/.test(e.name)) {
      buckets.dex_total += size;
    } else if (e.name === "resources.arsc") {
      buckets.resources_arsc += size;
    } else {
      buckets.meta_inf_misc += size;
    }
  }

  const topNativeLibs = Object.entries(nativeLibs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, bytes]) => ({ name, bytes }));

  return {
    apkPath,
    apkTotalBytes: totalBytes,
    entryCount: entries.length,
    buckets,
    ttfCount,
    ttfBytes,
    bundleCompressed,
    bundleUncompressedBytes,
    nativeLibCount: Object.keys(nativeLibs).length,
    nativeLibs,
    topNativeLibs,
    resByExt,
  };
}

function extractPackageName(sourcePath) {
  const normalized = String(sourcePath || "").replace(/\\/g, "/");
  const nmIdx = normalized.lastIndexOf("node_modules/");
  if (nmIdx === -1) {
    return normalized.startsWith("src/") || normalized.includes("/src/") ? "(app)" : "(other)";
  }
  const tail = normalized.slice(nmIdx + "node_modules/".length);
  const parts = tail.split("/");
  if (parts[0].startsWith("@") && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] || "(unknown)";
}

function analyzeSourcemap(mapPath) {
  if (!mapPath || !fs.existsSync(mapPath)) return null;
  const raw = JSON.parse(fs.readFileSync(mapPath, "utf8"));
  const pkgBytes = new Map();
  let totalRawBytes = 0;
  let moduleCount = 0;

  function consumeMap(mapObj) {
    if (!mapObj || !Array.isArray(mapObj.sources) || !Array.isArray(mapObj.sourcesContent)) return;
    for (let i = 0; i < mapObj.sources.length; i += 1) {
      const content = mapObj.sourcesContent[i];
      if (typeof content !== "string") continue;
      const bytes = Buffer.byteLength(content, "utf8");
      const pkg = extractPackageName(mapObj.sources[i]);
      pkgBytes.set(pkg, (pkgBytes.get(pkg) || 0) + bytes);
      totalRawBytes += bytes;
      moduleCount += 1;
    }
  }

  if (Array.isArray(raw.sections)) {
    for (const section of raw.sections) {
      consumeMap(section.map);
    }
  } else {
    consumeMap(raw);
  }

  const packages = Object.fromEntries(pkgBytes.entries());
  const topPackages = [...pkgBytes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([name, bytes]) => ({ name, bytes }));

  return {
    mapPath,
    totalRawBytes,
    moduleCount,
    packages,
    topPackages,
  };
}

function analyzeR8Mapping(mappingPath) {
  if (!mappingPath || !fs.existsSync(mappingPath)) return null;
  const content = fs.readFileSync(mappingPath, "utf8");
  const lines = content.split(/\r?\n/);
  const prefixCounts = new Map();
  let totalClasses = 0;

  for (const line of lines) {
    if (!line || line.startsWith(" ") || line.startsWith("#")) continue;
    const arrowIdx = line.indexOf(" -> ");
    if (arrowIdx === -1 || !line.endsWith(":")) continue;
    const fullName = line.slice(0, arrowIdx).trim();
    totalClasses += 1;

    const parts = fullName.split(".");
    const prefix =
      parts.length >= 3 && (parts[0] === "expo" || parts[0] === "androidx" || parts[0] === "com")
        ? `${parts[0]}.${parts[1]}.${parts[2]}`
        : parts.slice(0, 2).join(".");
    prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
  }

  const byPrefix = Object.fromEntries(prefixCounts.entries());
  const topPrefixes = [...prefixCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([prefix, count]) => ({ prefix, count }));

  return {
    mappingPath,
    totalClasses,
    byPrefix,
    topPrefixes,
  };
}

function findAapt2() {
  const sdk = findAndroidSdk();
  if (!sdk) return null;
  const buildToolsDir = path.join(sdk, "build-tools");
  if (!fs.existsSync(buildToolsDir)) return null;

  const versions = fs
    .readdirSync(buildToolsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();

  const exeName = process.platform === "win32" ? "aapt2.exe" : "aapt2";
  for (const ver of versions) {
    const candidate = path.join(buildToolsDir, ver, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function analyzeAapt2Configs(apkPath) {
  const aapt2 = findAapt2();
  if (!aapt2) return null;
  const res = spawnSync(aapt2, ["dump", "configurations", apkPath], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (res.status !== 0 || !res.stdout) return null;

  const configs = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const locales = configs.filter((c) => /^[a-z]{2}(?:-r[A-Z]{2}|-b\+[A-Za-z+]+)?$/.test(c));

  return {
    configCount: configs.length,
    localeCount: locales.length,
    locales,
  };
}

function findLatestReleaseApk(projectRoot, cfg) {
  const androidDir = path.join(projectRoot, "android");
  const candidates = [];
  if (cfg.flavorsEnabled) {
    candidates.push(path.join(androidDir, "app", "build", "outputs", "apk", cfg.flavor, "release"));
  }
  candidates.push(path.join(androidDir, "app", "build", "outputs", "apk", "release"));

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const apks = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".apk"))
      .map((f) => {
        const full = path.join(dir, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    if (apks.length > 0) return apks[0].full;
  }
  return null;
}

function detectWarnings(projectRoot, apk, sourcemap, mapping, aapt2) {
  const warnings = [];
  const pkgPath = path.join(projectRoot, "package.json");
  const appJsonPath = path.join(projectRoot, "app.json");
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, "utf8")) : {};
  const appJson = fs.existsSync(appJsonPath)
    ? JSON.parse(fs.readFileSync(appJsonPath, "utf8"))
    : {};
  const expo = appJson.expo || appJson;
  const deps = pkg.dependencies || {};

  // Dormant expo-updates check
  if (deps["expo-updates"] && !expo.updates?.url) {
    warnings.push({
      id: "dormant-expo-updates",
      message:
        "`expo-updates` is installed (~0.9 MiB native/DEX), but `app.json` has no `updates.url` configured.",
    });
  }

  // Font bloat tripwire
  if (apk.ttfCount > 10) {
    warnings.push({
      id: "font-count-high",
      message: `${apk.ttfCount} font files (${formatMiB(apk.ttfBytes)}) bundled in res/. Check for barrel @expo-google-fonts imports.`,
    });
  }

  // JS package tripwires
  if (sourcemap) {
    const lucideBytes = sourcemap.packages.lucide || 0;
    const lucideRnBytes = sourcemap.packages["lucide-react-native"] || 0;
    const zodBytes = sourcemap.packages.zod || 0;
    if (lucideBytes > 25 * 1024) {
      warnings.push({
        id: "lucide-barrel",
        message: `\`lucide\` raw JS is ${formatKiB(lucideBytes)} (>25 KiB) — verify Babel un-barreler is active.`,
      });
    }
    if (lucideRnBytes > 60 * 1024) {
      warnings.push({
        id: "lucide-rn-barrel",
        message: `\`lucide-react-native\` raw JS is ${formatKiB(lucideRnBytes)} (>60 KiB) — verify Babel un-barreler is active.`,
      });
    }
    if (zodBytes > 250 * 1024) {
      warnings.push({
        id: "zod-heavy",
        message: `\`zod\` raw JS is ${formatKiB(zodBytes)} — consider testing Metro tree shaking, \`zod/mini\`, or \`valibot\`.`,
      });
    }
  }

  // Release dev-client leak check (Expo SDK leaves ~5 tiny stub classes in release)
  if (mapping) {
    const devLauncherCount = mapping.byPrefix["expo.modules.devlauncher"] || 0;
    const devMenuCount = mapping.byPrefix["expo.modules.devmenu"] || 0;
    if (devLauncherCount + devMenuCount > 15) {
      warnings.push({
        id: "dev-client-release-leak",
        message: `Release DEX contains expo-dev-client classes (devlauncher=${devLauncherCount}, devmenu=${devMenuCount}).`,
      });
    }
  }

  // Excessive Android locales check
  if (aapt2 && aapt2.localeCount > 15) {
    warnings.push({
      id: "locales-unstripped",
      message: `${aapt2.localeCount} locales found in resources.arsc (${formatMiB(apk.buckets.resources_arsc)}). Configure \`sizeOptimization.locales\` in app.json.`,
    });
  }

  return warnings;
}

function buildBaselineSnapshot(report) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    variant: report.variant,
    tolerances: {
      apkTotalDeltaBytes: 512 * 1024, // +512 KiB
      bucketDeltaBytes: 256 * 1024, // +256 KiB
      maxTtfCount: Math.max(report.apk.ttfCount, 8),
      maxLocales: report.aapt2 ? Math.max(report.aapt2.localeCount, 8) : null,
      allowNewNativeLibs: false,
    },
    baseline: {
      apkTotalBytes: report.apk.apkTotalBytes,
      buckets: report.apk.buckets,
      ttfCount: report.apk.ttfCount,
      nativeLibs: Object.keys(report.apk.nativeLibs).sort(),
      jsRawBytes: report.sourcemap ? report.sourcemap.totalRawBytes : null,
      dexClasses: report.mapping ? report.mapping.totalClasses : null,
      localeCount: report.aapt2 ? report.aapt2.localeCount : null,
    },
  };
}

function evaluateBudget(report, budgetSpec) {
  const failures = [];
  const b = budgetSpec.baseline || {};
  const t = budgetSpec.tolerances || {};

  if (typeof b.apkTotalBytes === "number" && typeof t.apkTotalDeltaBytes === "number") {
    const delta = report.apk.apkTotalBytes - b.apkTotalBytes;
    if (delta > t.apkTotalDeltaBytes) {
      failures.push(
        `APK total grew by +${formatKiB(delta)} (budget tolerance: +${formatKiB(t.apkTotalDeltaBytes)})`,
      );
    }
  }

  if (b.buckets && typeof t.bucketDeltaBytes === "number") {
    for (const [key, baseVal] of Object.entries(b.buckets)) {
      const currVal = report.apk.buckets[key] || 0;
      const delta = currVal - baseVal;
      if (delta > t.bucketDeltaBytes) {
        failures.push(
          `Bucket \`${key}\` grew by +${formatKiB(delta)} (${formatMiB(baseVal)} -> ${formatMiB(currVal)})`,
        );
      }
    }
  }

  if (typeof t.maxTtfCount === "number" && report.apk.ttfCount > t.maxTtfCount) {
    failures.push(`Font count ${report.apk.ttfCount} exceeds ceiling ${t.maxTtfCount}`);
  }

  if (report.aapt2 && typeof t.maxLocales === "number" && report.aapt2.localeCount > t.maxLocales) {
    failures.push(`Locale count ${report.aapt2.localeCount} exceeds ceiling ${t.maxLocales}`);
  }

  if (t.allowNewNativeLibs === false && Array.isArray(b.nativeLibs)) {
    const baseSet = new Set(b.nativeLibs);
    const added = Object.keys(report.apk.nativeLibs).filter((lib) => !baseSet.has(lib));
    if (added.length > 0) {
      failures.push(
        `New native .so libraries added: ${added.map((n) => `${path.basename(n)} (${formatKiB(report.apk.nativeLibs[n])})`).join(", ")}`,
      );
    }
  }

  return { passed: failures.length === 0, failures };
}

function runAudit(
  projectRoot = process.cwd(),
  { appEnv = process.env.APP_ENV || "dev", apkPath = null, budgetPath = null } = {},
) {
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const resolvedApk = apkPath
    ? path.resolve(projectRoot, apkPath)
    : findLatestReleaseApk(projectRoot, cfg);
  if (!resolvedApk || !fs.existsSync(resolvedApk)) {
    throw new Error(
      `No release APK found for variant "${cfg.releaseVariant}". Build one first (e.g. \`build:apk -- --minify\`) or pass \`--apk <path>\`.`,
    );
  }

  const androidDir = path.join(projectRoot, "android");
  const variant = cfg.releaseVariant;
  const mapPath = path.join(
    androidDir,
    "app",
    "build",
    "intermediates",
    "sourcemaps",
    "react",
    variant,
    "index.android.bundle.packager.map",
  );
  const mappingPath = path.join(
    androidDir,
    "app",
    "build",
    "outputs",
    "mapping",
    variant,
    "mapping.txt",
  );

  const apk = analyzeApkZip(resolvedApk);
  const sourcemap = analyzeSourcemap(mapPath);
  const mapping = analyzeR8Mapping(mappingPath);
  const aapt2 = analyzeAapt2Configs(resolvedApk);
  const warnings = detectWarnings(projectRoot, apk, sourcemap, mapping, aapt2);

  const report = {
    variant,
    apk,
    sourcemap,
    mapping,
    aapt2,
    warnings,
    budget: null,
  };

  const resolvedBudgetPath = budgetPath
    ? path.resolve(projectRoot, budgetPath)
    : fs.existsSync(path.join(projectRoot, DEFAULT_BUDGET_FILE))
      ? path.join(projectRoot, DEFAULT_BUDGET_FILE)
      : null;

  if (resolvedBudgetPath && fs.existsSync(resolvedBudgetPath)) {
    const spec = JSON.parse(fs.readFileSync(resolvedBudgetPath, "utf8"));
    report.budget = {
      path: resolvedBudgetPath,
      ...evaluateBudget(report, spec),
    };
  }

  return report;
}

function printAuditReport(report) {
  const { apk, sourcemap, mapping, aapt2, warnings, budget } = report;
  const totalMb = (apk.apkTotalBytes / (1000 * 1000)).toFixed(2);
  console.log(`\n=== expo-android-kit audit (${report.variant}) ===`);
  console.log(`  APK:     ${apk.apkPath}`);
  console.log(
    `  Size:    ${totalMb} MB (${formatMiB(apk.apkTotalBytes)}) | ${apk.entryCount} zip entries | HBC=${apk.bundleCompressed ? "DEFLATE (compressed)" : "STORE (mmap)"}`,
  );

  console.log("\n  Buckets:");
  const bucketRows = [
    ["lib/ (.so)", apk.buckets.lib_so, `${apk.nativeLibCount} libs`],
    [
      "assets/index.android.bundle",
      apk.buckets.js_hbc,
      `uncompressed ${formatMiB(apk.bundleUncompressedBytes)}`,
    ],
    ["res/", apk.buckets.res_total, `${apk.ttfCount} fonts (${formatMiB(apk.ttfBytes)})`],
    [
      "classes*.dex",
      apk.buckets.dex_total,
      mapping ? `${mapping.totalClasses} mapped classes` : "unminified / no mapping.txt",
    ],
    [
      "resources.arsc",
      apk.buckets.resources_arsc,
      aapt2 ? `${aapt2.configCount} configs (${aapt2.localeCount} locales)` : "aapt2 unavailable",
    ],
    ["assets (other) + META-INF/misc", apk.buckets.assets_other + apk.buckets.meta_inf_misc, ""],
  ];
  for (const [label, bytes, note] of bucketRows) {
    console.log(
      `    ${label.padEnd(32)} ${formatMiB(bytes).padStart(10)}${note ? `  (${note})` : ""}`,
    );
  }

  if (sourcemap) {
    console.log(
      `\n  Top JS Packages (${formatMiB(sourcemap.totalRawBytes)} raw across ${sourcemap.moduleCount} modules):`,
    );
    for (const pkg of sourcemap.topPackages.slice(0, 10)) {
      console.log(`    ${pkg.name.padEnd(34)} ${formatKiB(pkg.bytes).padStart(10)}`);
    }
  }

  if (mapping) {
    console.log(`\n  Top R8 DEX Packages (${mapping.totalClasses} total classes):`);
    for (const item of mapping.topPrefixes.slice(0, 8)) {
      console.log(`    ${item.prefix.padEnd(34)} ${String(item.count).padStart(6)} classes`);
    }
  }

  if (warnings.length > 0) {
    console.log(`\n  Findings & Opportunities (${warnings.length}):`);
    for (const w of warnings) {
      console.log(`    [!] (${w.id}) ${w.message}`);
    }
  }

  if (budget) {
    console.log(
      `\n  Budget Gate (${path.basename(budget.path)}): ${budget.passed ? "PASS" : "FAIL"}`,
    );
    for (const fail of budget.failures) {
      console.log(`    [FAIL] ${fail}`);
    }
  }
  console.log("");
}

module.exports = {
  DEFAULT_BUDGET_FILE,
  readZipEntries,
  analyzeApkZip,
  analyzeSourcemap,
  analyzeR8Mapping,
  buildBaselineSnapshot,
  evaluateBudget,
  runAudit,
  printAuditReport,
};
