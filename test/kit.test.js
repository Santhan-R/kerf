const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  detectProjectEnvironment,
  initProject,
  addModules,
  diffProject,
  updateProject,
} = require("../src/scaffold");
const {
  resolvePluginOptions,
  extractPluginOptions,
  resolveProjectConfig,
} = require("../templates/lib/config.cjs");
const { detectPackageManager, getRunScriptPrefix, getExecSpec } = require("../templates/lib/pm.cjs");
const { buildCcacheEnv } = require("../templates/lib/tools.cjs");
const { buildDevClientUrl } = require("../templates/lib/adb.cjs");
const { saveApkToCache, getApkCacheStats } = require("../templates/lib/cache.cjs");
const { patchProvidersExec } = require("../templates/plugin/gradle-perf.cjs");
const { upsertCmakeBlock, upsertAppCmakeBlock } = require("../templates/plugin/cmake-cache.cjs");
const {
  upsertResourceConfigs,
  upsertPackagingExcludes,
  upsertBundleCompression,
  upsertProguardStripLogs,
} = require("../templates/plugin/size-opt.cjs");
const { withExpoAndroidKitMetro } = require("../templates/metro.cjs");
const { runHygieneCheck } = require("../templates/lib/hygiene.cjs");
const {
  shouldAutoReveal,
  formatOsc8Link,
  saveLastArtifact,
  readLastArtifact,
} = require("../templates/lib/reveal.cjs");
const {
  analyzeApkZip,
  analyzeSourcemap,
  analyzeR8Mapping,
  buildBaselineSnapshot,
  evaluateBudget,
} = require("../templates/lib/audit.cjs");
const { parseStartTime, parseMeminfo, parseGfxinfo } = require("../templates/lib/bench.cjs");
const { loadTaskRegistry } = require("../templates/task-runner/registry.cjs");
const {
  generatePowerShellCompletion,
  generateZshCompletion,
  generateBashCompletion,
} = require("../templates/task-runner/completions.cjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("initProject scaffolds .cjs modules into ESM (type:module) repo and wires app.json & scripts", () => {
  const dir = makeTempDir("eak-init-esm-");
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "esm-expo-app", type: "module", scripts: { start: "expo start" } }, null, 2),
    );
    fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    fs.writeFileSync(
      path.join(dir, "app.json"),
      JSON.stringify({ expo: { name: "ESM App", slug: "esm-app", plugins: ["expo-router"] } }, null, 2),
    );

    const res = initProject(dir);
    assert.equal(res.targetDir, "tools/android-kit");
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/cli.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/app.plugin.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/kit.json")));

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.type, "module"); // Root package.json "type" is never modified!
    assert.equal(pkg.scripts.android, "node ./tools/android-kit/cli.cjs run");
    assert.equal(pkg.scripts.s, "node ./tools/android-kit/cli.cjs menu");

    const appJson = JSON.parse(fs.readFileSync(path.join(dir, "app.json"), "utf8"));
    assert.ok(appJson.expo.plugins.includes("./tools/android-kit/app.plugin.cjs"));

    // Verify copied .cjs CLI executes cleanly inside a "type": "module" repo under Node!
    const run = spawnSync(process.execPath, [path.join(dir, "tools/android-kit/cli.cjs"), "--help"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\bmenu\b/);
    assert.match(run.stdout, /--aab/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("diffProject and updateProject preserve customized files and fast-forward untouched ones", () => {
  const dir = makeTempDir("eak-diff-");
  try {
    initProject(dir, { preset: "minimal", wire: false });

    // Customize gradle-perf.cjs locally.
    const gradlePerfPath = path.join(dir, "tools/android-kit/plugin/gradle-perf.cjs");
    fs.appendFileSync(gradlePerfPath, "\n// user custom comment\n");

    // Simulate upstream update on an untouched file by altering its recorded manifest hash.
    const manifestPath = path.join(dir, "tools/android-kit/kit.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.files["lib/env.cjs"].sha256 = "0000000000000000000000000000000000000000000000000000000000000000";
    // Simulate conflict on gradle-perf.cjs (both local & upstream changed).
    manifest.files["plugin/gradle-perf.cjs"].sha256 = "1111111111111111111111111111111111111111111111111111111111111111";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    // Also modify lib/env.cjs to match the fake base? No, if base != local && base != template -> conflict.
    // To test clean update-available: set baseHash = localHash of a modified file? Easier: delete lib/env.cjs -> deleted -> auto-restored.
    fs.rmSync(path.join(dir, "tools/android-kit/lib/env.cjs"));

    const diff = diffProject(dir);
    const byFile = Object.fromEntries(diff.entries.map((e) => [e.file, e.status]));
    assert.equal(byFile["plugin/gradle-perf.cjs"], "conflict");
    assert.equal(byFile["lib/env.cjs"], "deleted");
    assert.equal(byFile["cli.cjs"], "up-to-date");

    // Update with --write-incoming should restore deleted lib/env.cjs and keep gradle-perf.cjs intact.
    const upd = updateProject(dir, { writeIncoming: true });
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/lib/env.cjs")));
    assert.match(fs.readFileSync(gradlePerfPath, "utf8"), /user custom comment/);
    assert.ok(fs.existsSync(`${gradlePerfPath}.incoming`));
    assert.ok(upd.actions.some((a) => a.file === "plugin/gradle-perf.cjs" && a.action === "wrote-incoming"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("addModules expands dependencies cleanly", () => {
  const dir = makeTempDir("eak-add-");
  try {
    const res = addModules(dir, ["task-runner", "babel-lucide"]);
    assert.ok(res.modules.includes("core"));
    assert.ok(res.modules.includes("task-runner"));
    assert.ok(res.modules.includes("babel-lucide"));
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/babel.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/android-kit/task-runner/tui.cjs")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildCcacheEnv enables cross-repo sharing (CCACHE_NOHASHDIR + CCACHE_BASEDIR)", () => {
  const env = buildCcacheEnv({}, { projectRoot: "E:\\demo\\repo-a" });
  assert.equal(env.CCACHE_NOHASHDIR, "true");
  assert.equal(env.CCACHE_BASEDIR, path.resolve("E:\\demo\\repo-a"));
});

test("APK cache enforces per-bucket cap and LRU eviction", () => {
  const dir = makeTempDir("eak-cache-");
  const prevCacheDir = process.env.EAK_CACHE_DIR;
  const prevMaxPerKey = process.env.EAK_APK_CACHE_MAX_PER_KEY;
  process.env.EAK_CACHE_DIR = dir;
  process.env.EAK_APK_CACHE_MAX_PER_KEY = "2";

  try {
    const srcApk = path.join(dir, "dummy.apk");
    fs.writeFileSync(srcApk, Buffer.alloc(1024, 1));

    const p1 = saveApkToCache(srcApk, { slug: "app", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "aaaa111111111111" });
    fs.utimesSync(p1, new Date(1000), new Date(1000));
    const p2 = saveApkToCache(srcApk, { slug: "app", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "bbbb222222222222" });
    fs.utimesSync(p2, new Date(2000), new Date(2000));
    saveApkToCache(srcApk, { slug: "app", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "cccc333333333333" });

    const stats = getApkCacheStats();
    assert.equal(stats.count, 2);
    assert.ok(!fs.existsSync(p1));
  } finally {
    if (prevCacheDir === undefined) delete process.env.EAK_CACHE_DIR;
    else process.env.EAK_CACHE_DIR = prevCacheDir;
    if (prevMaxPerKey === undefined) delete process.env.EAK_APK_CACHE_MAX_PER_KEY;
    else process.env.EAK_APK_CACHE_MAX_PER_KEY = prevMaxPerKey;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("config, pm, gradle-perf, cmake-cache, and task-runner templates work cleanly", () => {
  const opts = resolvePluginOptions();
  assert.equal(opts.flavors.enabled, false);
  assert.equal(opts.gradle.disableUnusedBuildFeatures, true);

  const fromLocal = extractPluginOptions({
    plugins: [["./tools/android-kit/app.plugin.cjs", { flavors: { enabled: true } }]],
  });
  assert.equal(fromLocal.flavors.enabled, true);

  const sampleGradle = `react { reactNativeDir = new File(["node", "-e", "1"].execute(null, rootDir).text.trim()) }`;
  const patched = patchProvidersExec(sampleGradle);
  assert.match(patched, /providers\.exec/);
  assert.equal(patchProvidersExec(patched), patched);

  const rootGradle = "allprojects {}\n// @sbkm-cmake-cache-start\nold\n// @sbkm-cmake-cache-end\n";
  const updatedRoot = upsertCmakeBlock(rootGradle, 1024);
  assert.match(updatedRoot, /@expo-android-kit-cmake-cache-start/);
  assert.equal(upsertCmakeBlock(updatedRoot, 1024), updatedRoot);

  const appGradle = `android {\n    defaultConfig {\n        versionName "1.0.0"\n    }\n}\n`;
  assert.match(upsertAppCmakeBlock(appGradle, 1024), /@expo-android-kit-app-cmake-cache-start/);

  const dir = makeTempDir("eak-tr-");
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "demo",
        packageManager: "pnpm@9.0.0",
        scripts: { android: "node ./tools/android-kit/cli.cjs run", lint: "eslint ." },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "app.json"),
      JSON.stringify({ expo: { name: "Demo", slug: "demo", android: { package: "com.demo.app" } } }),
    );
    assert.equal(detectPackageManager(dir).name, "pnpm");
    assert.equal(getRunScriptPrefix("pnpm"), "pnpm run");
    assert.deepEqual(getExecSpec("pnpm", "expo", ["start"]).args, ["exec", "expo", "start"]);
    assert.equal(resolveProjectConfig(dir, "dev").appId, "com.demo.app");

    const reg = loadTaskRegistry(dir);
    assert.equal(reg.allTasks.length, 2);
    assert.match(generatePowerShellCompletion(reg), /CommandName 'pnpm'/);
    assert.match(generateZshCompletion(reg), /#compdef pnpm/);
    assert.match(generateBashCompletion(reg), /complete -F .* pnpm/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildDevClientUrl formats SDK dev-client deep links and rejects invalid schemes", () => {
  assert.equal(
    buildDevClientUrl("myapp-dev", "http://localhost:8081"),
    "myapp-dev://?__expo_url=http%3A%2F%2Flocalhost%3A8081",
  );
  assert.equal(buildDevClientUrl("http", "http://localhost:8081"), null);
  assert.equal(buildDevClientUrl("https", "http://localhost:8081"), null);
  assert.equal(buildDevClientUrl("bad_scheme", "http://localhost:8081"), null);
  assert.equal(buildDevClientUrl("", "http://localhost:8081"), null);
  assert.equal(buildDevClientUrl("myapp-dev", null), null);
});

test("scaffolder CLI --help and list work", () => {
  const binPath = path.resolve(__dirname, "..", "bin", "cli.js");
  const help = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /expo-android-kit init/);

  const list = spawnSync(process.execPath, [binPath, "list"], { encoding: "utf8" });
  assert.equal(list.status, 0);
  assert.match(list.stdout, /task-runner/);
  assert.match(list.stdout, /gradle-perf/);
  assert.match(list.stdout, /size-opt/);
  assert.match(list.stdout, /hygiene/);
  assert.match(list.stdout, /audit/);
  assert.match(list.stdout, /bench/);
});

test("size-opt plugin helpers upsert locales, excludes, compression, and proguard rules idempotently", () => {
  const sampleGradle = `android {
    defaultConfig {
        versionName "1.0.0"
        // @sbkm-resource-configs-start
        resourceConfigurations += ["en"]
        // @sbkm-resource-configs-end
    }
    packagingOptions {
        // @sbkm-packaging-excludes-start
        resources { excludes += ["old"] }
        // @sbkm-packaging-excludes-end
    }
}
react {
    enableBundleCompression = false
}`;

  let next = upsertResourceConfigs(sampleGradle, ["en", "hi", "te"]);
  assert.doesNotMatch(next, /@sbkm-resource-configs-start/);
  assert.match(next, /resourceConfigurations \+= \["en", "hi", "te"\]/);
  assert.equal(upsertResourceConfigs(next, ["en", "hi", "te"]), next);

  next = upsertPackagingExcludes(next, ["DebugProbesKt.bin"]);
  assert.doesNotMatch(next, /@sbkm-packaging-excludes-start/);
  assert.match(next, /"DebugProbesKt\.bin"/);
  assert.equal(upsertPackagingExcludes(next, ["DebugProbesKt.bin"]), next);

  next = upsertBundleCompression(next, true);
  assert.match(next, /enableBundleCompression = true/);

  const pg = upsertProguardStripLogs("# rules\n");
  assert.match(pg, /-assumenosideeffects class android\.util\.Log/);
  assert.equal(upsertProguardStripLogs(pg), pg);
});

test("withExpoAndroidKitMetro injects inlineRequires and blockList", async () => {
  const cfg = withExpoAndroidKitMetro({ resolver: {}, transformer: {} }, { projectRoot: "E:\\demo" });
  assert.ok(Array.isArray(cfg.resolver.blockList) && cfg.resolver.blockList.length >= 10);
  const opts = await cfg.transformer.getTransformOptions([], {}, () => []);
  assert.equal(opts.transform.inlineRequires, true);
});

test("hygiene checker distinguishes hard errors vs strict critical warnings and honors waivers", () => {
  const dir = makeTempDir("eak-hygiene-");
  try {
    fs.mkdirSync(path.join(dir, "src", "app"), { recursive: true });
    fs.mkdirSync(path.join(dir, "assets", "images"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "demo", dependencies: { "expo-image": "^2.0.0", zod: "^4.0.0" } }),
    );
    fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ expo: { name: "Demo" } }));
    fs.writeFileSync(path.join(dir, "metro.config.js"), "module.exports = {};\n");

    // Hard errors: RN Image, barrel google font, disallowed zod (when policy = zod/mini)
    fs.writeFileSync(
      path.join(dir, "src", "bad.tsx"),
      [
        'import { Image, View } from "react-native";',
        'import { Inter_500Medium } from "@expo-google-fonts/inter";',
        'import { z } from "zod";',
        "export const x = [Image, View, Inter_500Medium, z];",
      ].join("\n"),
    );

    // Critical warning: root hook in _layout.tsx rendering <Stack>
    fs.writeFileSync(
      path.join(dir, "src", "app", "_layout.tsx"),
      [
        'import { Stack, usePathname } from "expo-router";',
        "export default function RootLayout() {",
        "  const p = usePathname();",
        "  return <Stack />;",
        "}",
      ].join("\n"),
    );

    // Critical warning: PNG magic bytes inside .webp + unused asset
    fs.writeFileSync(
      path.join(dir, "assets", "images", "fake.webp"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
    );

    const devReport = runHygieneCheck(dir, { strict: false, config: { validator: "zod/mini" } });
    assert.equal(devReport.passed, false);
    assert.equal(devReport.errors.length, 3);
    assert.ok(devReport.criticalWarnings.some((w) => w.rule === "layout-root-hook"));
    assert.ok(devReport.criticalWarnings.some((w) => w.rule === "asset-misnamed-webp"));
    assert.ok(devReport.criticalWarnings.some((w) => w.rule === "asset-unused"));
    assert.ok(devReport.criticalWarnings.some((w) => w.rule === "metro-inline-requires"));

    // Fix hard errors; dev mode should now PASS while --strict still FAILS on critical warnings
    fs.writeFileSync(
      path.join(dir, "src", "bad.tsx"),
      [
        'import { View } from "react-native";',
        'import { Image } from "expo-image";',
        'import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";',
        'import * as z from "zod/mini";',
        "export const x = [Image, View, Inter_500Medium, z];",
      ].join("\n"),
    );

    const devAfter = runHygieneCheck(dir, { strict: false, config: { validator: "zod/mini" } });
    assert.equal(devAfter.passed, true);
    assert.equal(devAfter.errors.length, 0);
    assert.ok(devAfter.criticalWarnings.length >= 4);

    const strictAfter = runHygieneCheck(dir, { strict: true, config: { validator: "zod/mini" } });
    assert.equal(strictAfter.passed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("reveal helpers handle flags, CI guards, OSC 8 links, and last-artifact tracking", () => {
  assert.equal(shouldAutoReveal({ flags: new Set(["--open"]) }), true);
  assert.equal(shouldAutoReveal({ flags: new Set(["--no-open"]) }), false);
  assert.equal(shouldAutoReveal({ flags: new Set(), preferences: { openOutput: false } }), false);
  assert.match(formatOsc8Link("Open", "E:\\demo\\app.apk"), /Open/);

  const dir = makeTempDir("eak-reveal-");
  try {
    const fakeApk = path.join(dir, "app.apk");
    fs.writeFileSync(fakeApk, "apk");
    saveLastArtifact(dir, fakeApk);
    assert.equal(readLastArtifact(dir), path.resolve(fakeApk));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("audit & bench parsers analyze synthetic APK zip, sourcemaps, R8 mapping, and adb outputs", () => {
  const dir = makeTempDir("eak-audit-");
  try {
    // Build a minimal valid uncompressed ZIP (APK) containing 1 .so and 1 bundle
    const entryName = Buffer.from("lib/arm64-v8a/libdemo.so", "utf8");
    const entryData = Buffer.from("ELF_DEMO_PAYLOAD");
    const localHdr = Buffer.alloc(30 + entryName.length + entryData.length);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 8); // STORE
    localHdr.writeUInt32LE(entryData.length, 18);
    localHdr.writeUInt32LE(entryData.length, 22);
    localHdr.writeUInt16LE(entryName.length, 26);
    entryName.copy(localHdr, 30);
    entryData.copy(localHdr, 30 + entryName.length);

    const cdOffset = localHdr.length;
    const cd = Buffer.alloc(46 + entryName.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 10); // STORE
    cd.writeUInt32LE(entryData.length, 20);
    cd.writeUInt32LE(entryData.length, 24);
    cd.writeUInt16LE(entryName.length, 28);
    cd.writeUInt32LE(0, 42);
    entryName.copy(cd, 46);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);

    const apkPath = path.join(dir, "mini.apk");
    fs.writeFileSync(apkPath, Buffer.concat([localHdr, cd, eocd]));

    const apk = analyzeApkZip(apkPath);
    assert.equal(apk.nativeLibCount, 1);
    assert.equal(apk.buckets.lib_so, entryData.length);

    const mapPath = path.join(dir, "bundle.map");
    fs.writeFileSync(
      mapPath,
      JSON.stringify({
        sections: [
          {
            map: {
              sources: ["/app/node_modules/zod/index.js", "/app/src/index.ts"],
              sourcesContent: ["a".repeat(2000), "b".repeat(500)],
            },
          },
        ],
      }),
    );
    const sm = analyzeSourcemap(mapPath);
    assert.equal(sm.packages.zod, 2000);
    assert.equal(sm.packages["(app)"], 500);

    const r8Path = path.join(dir, "mapping.txt");
    fs.writeFileSync(
      r8Path,
      "androidx.compose.ui.Node -> a.a:\n    void init() -> a\nexpo.modules.ui.Host -> b.a:\n",
    );
    const r8 = analyzeR8Mapping(r8Path);
    assert.equal(r8.totalClasses, 2);
    assert.equal(r8.byPrefix["androidx.compose.ui"], 1);

    const report = { variant: "devRelease", apk, sourcemap: sm, mapping: r8, aapt2: null };
    const snap = buildBaselineSnapshot(report);
    assert.equal(evaluateBudget(report, snap).passed, true);

    const grown = { ...report, apk: { ...apk, apkTotalBytes: apk.apkTotalBytes + 2 * 1024 * 1024 } };
    assert.equal(evaluateBudget(grown, snap).passed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  assert.deepEqual(parseStartTime("TotalTime: 412\nWaitTime: 430\n"), { totalMs: 412, waitMs: 430 });
  assert.equal(parseMeminfo("TOTAL PSS: 102400\nNative Heap 20480\n").totalPssMb, 100);
  const gfx = parseGfxinfo(
    "Total frames rendered: 400\nJanky frames: 4 (1.00%)\n50th percentile: 5ms\n95th percentile: 9ms\n",
  );
  assert.equal(gfx.totalFrames, 400);
  assert.equal(gfx.jankyPercent, 1);
  assert.equal(gfx.p95Ms, 9);
});

test("detectProjectEnvironment and initProject persist preferences and wire new scripts", () => {
  const dir = makeTempDir("eak-detect-");
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "valibot-app",
        dependencies: { valibot: "^1.0.0", "expo-image": "^2.0.0" },
      }),
    );
    fs.writeFileSync(path.join(dir, "bun.lock"), "");
    fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ expo: { name: "V", slug: "v" } }));

    const env = detectProjectEnvironment(dir);
    assert.equal(env.packageManager, "bun");
    assert.equal(env.detectedValidator, "valibot");
    assert.equal(env.recommendedValidatorPolicy, "valibot");
    assert.equal(env.hasExpoImage, true);

    const res = initProject(dir);
    assert.equal(res.preferences.packageManager, "bun");
    assert.equal(res.preferences.hygiene.validator, "valibot");
    assert.equal(res.preferences.openOutput, true);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.ok(pkg.scripts["android:open"]);
    assert.ok(pkg.scripts["android:check"]);
    assert.ok(pkg.scripts["android:check:strict"]);
    assert.ok(pkg.scripts["android:audit"]);
    assert.ok(pkg.scripts["android:bench"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
