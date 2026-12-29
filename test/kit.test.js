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
  findManifest,
  diffProject,
  updateProject,
} = require("../src/scaffold");
const { CATEGORY_ORDER, MODULES, PRESETS, TEMPLATES_ROOT } = require("../src/registry");
const {
  isKitPluginName,
  readKitManifest,
  resolvePluginOptions,
  extractPluginOptions,
  resolveProjectConfig,
} = require("../templates/lib/config.cjs");
const { detectPackageManager, getRunScriptPrefix, getExecSpec } = require("../templates/lib/pm.cjs");
const { buildCcacheEnv } = require("../templates/lib/tools.cjs");
const { buildDevClientUrl } = require("../templates/lib/adb.cjs");
const { saveApkToCache, getApkCacheStats } = require("../templates/lib/cache.cjs");
const {
  DEFAULT_GRADLE_JVM_ARGS,
  DEFAULT_KOTLIN_DAEMON_JVM_ARGS,
  DEFAULT_DAEMON_IDLE_TIMEOUT_MS,
  DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC,
  DEPRECATED_PROPERTIES,
  buildEffectiveGradleJvmArgs,
  withGradlePerf,
  patchProvidersExec,
} = require("../templates/plugin/gradle-perf.cjs");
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
    assert.equal(res.targetDir, "tools/kerf");
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/cli.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/app.plugin.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/kerf.json")));

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.type, "module"); // Root package.json "type" is never modified!
    assert.equal(pkg.scripts.android, "node ./tools/kerf/cli.cjs run");
    assert.equal(pkg.scripts.start, "expo start");
    assert.equal(pkg.scripts["android:metro"], "node ./tools/kerf/cli.cjs metro");
    assert.equal(pkg.scripts["android:history"], "node ./tools/kerf/cli.cjs history");
    assert.equal(pkg.scripts["android:explain"], "node ./tools/kerf/cli.cjs run --explain");
    assert.equal(pkg.scripts.s, "node ./tools/kerf/cli.cjs menu");

    const appJson = JSON.parse(fs.readFileSync(path.join(dir, "app.json"), "utf8"));
    assert.ok(appJson.expo.plugins.includes("./tools/kerf/app.plugin.cjs"));

    // Verify copied .cjs CLI executes cleanly inside a "type": "module" repo under Node!
    const run = spawnSync(process.execPath, [path.join(dir, "tools/kerf/cli.cjs"), "--help"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\bmenu\b/);
    assert.match(run.stdout, /--aab/);
    assert.match(run.stdout, /\bstop-daemons\b/);
    assert.match(run.stdout, /\bdesign\b/);
    assert.match(run.stdout, /\bprecommit\b/);
    assert.match(run.stdout, /\bskills\b/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("older Android manifests gain new helpers without replacing untracked user files", () => {
  const root = makeTempDir("kerf-upgrade-");
  try {
    const { manifestPath, targetDir } = initProject(root, { modules: ["android-cli"], wire: false });
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const file = "lib/build-log.cjs";
    const helper = path.join(root, targetDir, file);
    delete manifest.files[file];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    fs.unlinkSync(helper);
    const options = { modules: ["android-cli"] };
    const status = () => diffProject(root, options).entries.find((item) => item.file === file).status;
    assert.equal(status(), "new");
    updateProject(root, { ...options, dryRun: true });
    updateProject(root, { modules: ["core"] });
    assert.equal(fs.existsSync(helper), false);
    fs.writeFileSync(helper, "// app helper\n");
    assert.equal(status(), "conflict");
    updateProject(root, options);
    assert.equal(fs.readFileSync(helper, "utf8"), "// app helper\n");
    assert.equal(status(), "conflict");
    fs.unlinkSync(helper);
    updateProject(root, options);
    assert.equal(status(), "up-to-date");
    assert.equal(typeof require(helper).startBuild, "function");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("diffProject and updateProject preserve customized files and fast-forward untouched ones", () => {
  const dir = makeTempDir("eak-diff-");
  try {
    initProject(dir, { preset: "minimal", wire: false });

    // Customize gradle-perf.cjs locally.
    const gradlePerfPath = path.join(dir, "tools/kerf/plugin/gradle-perf.cjs");
    fs.appendFileSync(gradlePerfPath, "\n// user custom comment\n");

    // Simulate upstream update on an untouched file by altering its recorded manifest hash.
    const manifestPath = path.join(dir, "tools/kerf/kerf.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.files["lib/env.cjs"].sha256 = "0000000000000000000000000000000000000000000000000000000000000000";
    // Simulate conflict on gradle-perf.cjs (both local & upstream changed).
    manifest.files["plugin/gradle-perf.cjs"].sha256 = "1111111111111111111111111111111111111111111111111111111111111111";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    // Also modify lib/env.cjs to match the fake base? No, if base != local && base != template -> conflict.
    // To test clean update-available: set baseHash = localHash of a modified file? Easier: delete lib/env.cjs -> deleted -> auto-restored.
    fs.rmSync(path.join(dir, "tools/kerf/lib/env.cjs"));

    const diff = diffProject(dir);
    const byFile = Object.fromEntries(diff.entries.map((e) => [e.file, e.status]));
    assert.equal(byFile["plugin/gradle-perf.cjs"], "conflict");
    assert.equal(byFile["lib/env.cjs"], "deleted");
    assert.equal(byFile["cli.cjs"], "up-to-date");

    // Update with --write-incoming should restore deleted lib/env.cjs and keep gradle-perf.cjs intact.
    const upd = updateProject(dir, { writeIncoming: true });
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/lib/env.cjs")));
    assert.match(fs.readFileSync(gradlePerfPath, "utf8"), /user custom comment/);
    assert.ok(fs.existsSync(`${gradlePerfPath}.incoming`));
    assert.ok(upd.actions.some((a) => a.file === "plugin/gradle-perf.cjs" && a.action === "wrote-incoming"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("addModules expands dependencies and resolves babel-lucide alias cleanly", () => {
  const dir = makeTempDir("eak-add-");
  try {
    const res = addModules(dir, ["task-runner", "babel-lucide"]);
    assert.ok(res.modules.includes("core"));
    assert.ok(res.modules.includes("task-runner"));
    assert.ok(res.modules.includes("babel-unbarrel"));
    assert.ok(!res.modules.includes("babel-lucide"));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/babel.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/task-runner/tui.cjs")));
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

test("gradle-perf defaults, buildEffectiveGradleJvmArgs, and withGradlePerf prevent daemon RAM hoarding", () => {
  assert.match(DEFAULT_GRADLE_JVM_ARGS, /-Xmx2g/);
  assert.match(DEFAULT_GRADLE_JVM_ARGS, /-XX:\+UseG1GC/);
  assert.match(DEFAULT_GRADLE_JVM_ARGS, /-XX:G1PeriodicGCInterval=60000/);
  assert.match(DEFAULT_GRADLE_JVM_ARGS, /-XX:\+G1PeriodicGCInvokesConcurrent/);
  assert.match(DEFAULT_KOTLIN_DAEMON_JVM_ARGS, /-Xmx1536m/);
  assert.match(DEFAULT_KOTLIN_DAEMON_JVM_ARGS, /-XX:\+UseG1GC/);
  assert.equal(DEFAULT_DAEMON_IDLE_TIMEOUT_MS, 600000);
  assert.equal(DEFAULT_KOTLIN_IDLE_TIMEOUT_SEC, 600);
  assert.ok(DEPRECATED_PROPERTIES.includes("kotlin.daemon.jvm.options"));

  const effective = buildEffectiveGradleJvmArgs("-Xmx3g", 600);
  assert.equal(
    effective,
    "-Xmx3g -Dkotlin.daemon.jvm.options=autoshutdownIdleSeconds=600,shutdownDelayMilliseconds=1000",
  );
  // Idempotent / no duplicate flag when already present
  assert.equal(buildEffectiveGradleJvmArgs(effective, 300), effective);
  // Non-positive or invalid idle timeout leaves jvmArgs unchanged
  assert.equal(buildEffectiveGradleJvmArgs("-Xmx3g", 0), "-Xmx3g");
  assert.equal(buildEffectiveGradleJvmArgs("-Xmx3g", null), "-Xmx3g");

  const opts = resolvePluginOptions();
  assert.equal(opts.gradle.jvmArgs, DEFAULT_GRADLE_JVM_ARGS);
  assert.equal(opts.gradle.kotlinDaemonJvmArgs, DEFAULT_KOTLIN_DAEMON_JVM_ARGS);
  assert.equal(opts.gradle.daemonIdleTimeoutMs, 600000);
  assert.equal(opts.gradle.kotlinDaemonIdleTimeoutSec, 600);

  const Module = require("node:module");
  const origLoad = Module._load;
  const props = [{ type: "property", key: "kotlin.daemon.jvm.options", value: "-Xmx2g" }];
  const fakeConfigPlugins = {
    withGradleProperties: (cfg, fn) => fn({ ...cfg, modResults: props }),
    withAppBuildGradle: (cfg) => cfg,
    withProjectBuildGradle: (cfg) => cfg,
  };
  try {
    Module._load = function (request) {
      if (request === "expo/config-plugins") return fakeConfigPlugins;
      return origLoad.apply(this, arguments);
    };
    withGradlePerf({ name: "Demo" }, {});
  } finally {
    Module._load = origLoad;
  }
  const propMap = Object.fromEntries(props.map((p) => [p.key, p.value]));
  assert.equal(propMap["kotlin.daemon.jvm.options"], undefined);
  assert.equal(propMap["kotlin.daemon.jvmargs"], DEFAULT_KOTLIN_DAEMON_JVM_ARGS);
  assert.equal(propMap["org.gradle.daemon.idletimeout"], "600000");
  assert.match(
    propMap["org.gradle.jvmargs"],
    /-Dkotlin\.daemon\.jvm\.options=autoshutdownIdleSeconds=600,shutdownDelayMilliseconds=1000/,
  );
  assert.match(propMap["org.gradle.jvmargs"], /-XX:\+UseG1GC/);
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

test("scaffolder CLI --help, list, skills list, and skills packs work", () => {
  const binPath = path.resolve(__dirname, "..", "bin", "cli.js");
  const help = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /kerf init/);
  assert.match(help.stdout, /kerf skills/);

  const list = spawnSync(process.execPath, [binPath, "list"], { encoding: "utf8" });
  assert.equal(list.status, 0, list.stderr);
  for (const cat of ["[Universal]", "[Android]", "[React Native]", "[iOS]", "[Adapters]"]) {
    assert.match(list.stdout, new RegExp(cat.replace(/[[\]]/g, "\\$&")));
  }
  assert.match(list.stdout, /task-runner/);
  assert.match(list.stdout, /gradle-perf/);
  assert.match(list.stdout, /page-size-16k/);
  assert.match(list.stdout, /design-tokens/);
  assert.match(list.stdout, /design-kit/);
  assert.match(list.stdout, /babel-unbarrel/);
  assert.match(list.stdout, /gradle-native/);
  assert.match(list.stdout, /ios-cli/);
  assert.match(list.stdout, /kerf skills list/);

  const skillsList = spawnSync(process.execPath, [binPath, "skills", "list"], { encoding: "utf8" });
  assert.equal(skillsList.status, 0, skillsList.stderr);
  assert.match(skillsList.stdout, /Agent Skills Catalog/);
  assert.match(skillsList.stdout, /expo-animation/);

  const skillsPacks = spawnSync(process.execPath, [binPath, "skills", "packs"], { encoding: "utf8" });
  assert.equal(skillsPacks.status, 0, skillsPacks.stderr);
  assert.match(skillsPacks.stdout, /mobile-default/);
  assert.match(skillsPacks.stdout, /web-default/);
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

    // New perf rules: unstable Zustand selectors + redundant theme-following StatusBar
    fs.writeFileSync(
      path.join(dir, "src", "app", "_layout.tsx"),
      [
        'import { Stack } from "expo-router";',
        'import { StatusBar } from "expo-status-bar";',
        "export default function RootLayout() {",
        '  return <><StatusBar style="dark" /><Stack /></>;',
        "}",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(dir, "src", "screen.tsx"),
      [
        'import { StatusBar } from "expo-status-bar";',
        "export function Screen({ isDark }: { isDark: boolean }) {",
        "  const msgs = useChatStore((s) => s.byId['1'] ?? []);",
        "  const unread = useNotifStore((s) => s.items.filter((i) => !i.read).length);",
        '  const safe = useChatStore((s) => s.byId["1"] ?? EMPTY);',
        '  return <><StatusBar style={isDark ? "light" : "dark"} /><StatusBar style="light" /></>;',
        "}",
      ].join("\n"),
    );
    const perfReport = runHygieneCheck(dir, { strict: true, config: { validator: "zod/mini" } });
    const zustandFindings = perfReport.criticalWarnings.filter(
      (w) => w.rule === "zustand-unstable-selector",
    );
    const statusBarFindings = perfReport.criticalWarnings.filter(
      (w) => w.rule === "redundant-theme-status-bar",
    );
    assert.equal(zustandFindings.length, 2);
    assert.equal(statusBarFindings.length, 1);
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
    assert.ok(pkg.scripts["android:stop-daemons"]);
    assert.equal(pkg.scripts["android:stop-daemons"], "bun --no-env-file ./tools/kerf/cli.cjs stop-daemons");
    assert.ok(pkg.scripts["android:check"]);
    assert.ok(pkg.scripts["android:check:strict"]);
    assert.ok(pkg.scripts["android:audit"]);
    assert.ok(pkg.scripts["android:bench"]);
    assert.ok(pkg.scripts.precommit);
    assert.ok(pkg.scripts["design:sync"]);
    assert.ok(pkg.scripts["design:check"]);
    assert.ok(pkg.scripts["design:test"]);
    assert.ok(pkg.scripts["skills:verify"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("registry integrity: every template file belongs to exactly one module and exists", () => {
  const owners = new Map();
  for (const [modName, mod] of Object.entries(MODULES)) {
    assert.ok(CATEGORY_ORDER.includes(mod.category), `Invalid category for ${modName}: ${mod.category}`);
    for (const relFile of mod.files) {
      const fullPath = path.join(TEMPLATES_ROOT, relFile);
      assert.ok(fs.existsSync(fullPath), `Missing template file for ${modName}: ${relFile}`);
      assert.ok(
        !owners.has(relFile),
        `Duplicate template ownership for ${relFile}: ${owners.get(relFile)} and ${modName}`,
      );
      owners.set(relFile, modName);
    }
    for (const dep of mod.dependsOn) {
      assert.ok(MODULES[dep], `Unknown dependency ${dep} declared by ${modName}`);
    }
  }

  function walkTemplates(dir, prefix = "") {
    const found = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) found.push(...walkTemplates(full, rel));
      else if (entry.isFile()) found.push(rel);
    }
    return found;
  }

  const allTemplateFiles = walkTemplates(TEMPLATES_ROOT).sort();
  const unregistered = allTemplateFiles.filter((f) => !owners.has(f));
  assert.deepEqual(unregistered, [], `Unregistered template files: ${unregistered.join(", ")}`);
  assert.equal(owners.size, allTemplateFiles.length);

  // Verify preset names resolve cleanly
  assert.deepEqual(PRESETS.default, PRESETS["expo-mobile"]);
  assert.deepEqual(PRESETS.native, PRESETS["native-android"]);
});

test("initProject preset web copies zero Android/Expo files and runs CLI in ESM repo", () => {
  const dir = makeTempDir("kerf-web-");
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "web-app", type: "module", scripts: { dev: "vite" } }, null, 2),
    );
    const res = initProject(dir, { preset: "web", preferences: { packageManager: "npm" } });
    assert.equal(res.targetDir, "tools/kerf");
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/lib/adb.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/lib/tools.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/app.plugin.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/babel.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/metro.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/design-tokens/index.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/design-kit/PRECEDENCE.md")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/lib/precommit.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/skills/sync.cjs")));
    assert.ok(res.wiring.designKitHint);
    assert.equal(res.wiring.gradleNativeHint, null);
    assert.equal(res.wiring.babelHint, null);
    assert.equal(res.wiring.metroHint, null);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.scripts.precommit, "node ./tools/kerf/cli.cjs precommit");
    assert.equal(pkg.scripts["design:sync"], "node ./tools/kerf/cli.cjs design --target css");
    assert.equal(pkg.scripts["design:check"], "node ./tools/kerf/cli.cjs design --target css --check");
    assert.equal(pkg.scripts["design:test"], "node --test ./tools/kerf/design-kit/check.test.cjs");
    assert.equal(pkg.scripts["skills:verify"], "node ./tools/kerf/cli.cjs skills verify");
    assert.equal(pkg.scripts.menu, "node ./tools/kerf/cli.cjs menu");
    assert.equal(pkg.scripts.s, "node ./tools/kerf/cli.cjs menu");
    assert.equal(pkg.scripts.android, undefined);
    assert.equal(pkg.scripts["android:stop-daemons"], undefined);
    assert.equal(pkg.scripts["build:apk"], undefined);

    const doctor = spawnSync(process.execPath, [path.join(dir, "tools/kerf/cli.cjs"), "doctor"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.match(doctor.stdout, /=== kerf doctor ===/);
    assert.doesNotMatch(doctor.stdout, /Android SDK:/);

    const designHelp = spawnSync(
      process.execPath,
      [path.join(dir, "tools/kerf/cli.cjs"), "design", "--help"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(designHelp.status, 0, designHelp.stderr);
    assert.match(designHelp.stdout, /--target/);

    const missingAndroid = spawnSync(
      process.execPath,
      [path.join(dir, "tools/kerf/cli.cjs"), "wifi"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.notEqual(missingAndroid.status, 0);
    assert.match(missingAndroid.stderr, /npx kerf add android-cli/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("initProject preset native-android omits Expo/Babel/Metro and does not touch app.json", () => {
  const dir = makeTempDir("kerf-native-");
  try {
    const appJsonContent = JSON.stringify({ expo: { name: "KeepMe", plugins: [] } }, null, 2);
    fs.writeFileSync(path.join(dir, "app.json"), appJsonContent);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "native-app" }, null, 2));

    const res = initProject(dir, { preset: "native-android", preferences: { packageManager: "npm" } });
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/adapter/gradle-native.cjs")));
    assert.ok(fs.existsSync(path.join(dir, "tools/kerf/plugin/page-size-16k.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/app.plugin.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/babel.cjs")));
    assert.ok(!fs.existsSync(path.join(dir, "tools/kerf/metro.cjs")));
    assert.equal(res.wiring.appJson.wired, false);
    assert.ok(res.wiring.gradleNativeHint);
    assert.equal(fs.readFileSync(path.join(dir, "app.json"), "utf8"), appJsonContent);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.equal(pkg.scripts["android:patch"], "node ./tools/kerf/cli.cjs gradle-patch");
    assert.equal(pkg.scripts["android:doctor"], "node ./tools/kerf/cli.cjs doctor");
    assert.equal(pkg.scripts["android:stop-daemons"], "node ./tools/kerf/cli.cjs stop-daemons");
    assert.equal(pkg.scripts["design:sync"], undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("initProject preset expo-mobile wires app.plugin.cjs with 16KB plugin and all new modules", () => {
  const dir = makeTempDir("kerf-expo-");
  try {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "expo-app" }, null, 2));
    fs.writeFileSync(path.join(dir, "app.json"), JSON.stringify({ expo: { name: "ExpoApp" } }, null, 2));

    const res = initProject(dir, { preset: "expo-mobile" });
    for (const rel of [
      "plugin/page-size-16k.cjs",
      "design-kit/PRECEDENCE.md",
      "design-tokens/index.cjs",
      "lib/precommit.cjs",
      "skills/sync.cjs",
      "app.plugin.cjs",
    ]) {
      assert.ok(fs.existsSync(path.join(dir, "tools/kerf", rel)), `Missing ${rel}`);
    }
    assert.equal(res.wiring.appJson.wired, true);
    assert.ok(res.wiring.designKitHint);

    const appPlugin = require(path.join(dir, "tools/kerf/app.plugin.cjs"));
    assert.equal(typeof appPlugin, "function");
    assert.equal(appPlugin.withKerf, appPlugin);
    assert.equal(appPlugin.withExpoAndroidKit, appPlugin);

    // Verify all 6 plugins match app.plugin.cjs's contract and withKerf composes all 6
    const expectedPlugins = [
      ["./plugin/gradle-perf.cjs", "withGradlePerf"],
      ["./plugin/cmake-cache.cjs", "withCmakeCache"],
      ["./plugin/page-size-16k.cjs", "withAndroid16KbPageSize"],
      ["./plugin/product-flavors.cjs", "withProductFlavors"],
      ["./plugin/shared-keystore.cjs", "withSharedKeystore"],
      ["./plugin/size-opt.cjs", "withSizeOptimization"],
    ];
    for (const [relPath, exportName] of expectedPlugins) {
      const mod = require(path.join(dir, "tools/kerf", relPath));
      assert.equal(typeof mod[exportName], "function", `${relPath} missing named export ${exportName}`);
    }

    const Module = require("node:module");
    const origLoad = Module._load;
    const modCalls = [];
    const fakeConfigPlugins = {
      withGradleProperties(cfg, fn) {
        modCalls.push("withGradleProperties");
        return fn({ ...cfg, modResults: [] });
      },
      withAppBuildGradle(cfg, fn) {
        modCalls.push("withAppBuildGradle");
        return fn({
          ...cfg,
          modResults: {
            language: "groovy",
            contents: 'android {\n  defaultConfig {\n    versionName "1.0.0"\n  }\n}\n',
          },
        });
      },
      withProjectBuildGradle(cfg, fn) {
        modCalls.push("withProjectBuildGradle");
        return fn({ ...cfg, modResults: { language: "groovy", contents: "allprojects {}\n" } });
      },
      withAndroidManifest(cfg, fn) {
        modCalls.push("withAndroidManifest");
        return fn({ ...cfg, modResults: { manifest: { application: [{}] } } });
      },
      withDangerousMod(cfg, [platform]) {
        modCalls.push(`withDangerousMod:${platform}`);
        return cfg;
      },
    };
    const capturedAppGradle = [];
    const capturedProjectGradle = [];
    fakeConfigPlugins.withAppBuildGradle = (cfg, fn) => {
      modCalls.push("withAppBuildGradle");
      const out = fn({
        ...cfg,
        modResults: {
          language: "groovy",
          contents: 'android {\n  defaultConfig {\n    versionName "1.0.0"\n  }\n}\n',
        },
      });
      capturedAppGradle.push(out.modResults.contents);
      return out;
    };
    fakeConfigPlugins.withProjectBuildGradle = (cfg, fn) => {
      modCalls.push("withProjectBuildGradle");
      const out = fn({
        ...cfg,
        modResults: { language: "groovy", contents: "allprojects {}\n" },
      });
      capturedProjectGradle.push(out.modResults.contents);
      return out;
    };

    try {
      Module._load = function (request, parent, isMain) {
        if (request === "expo/config-plugins") return fakeConfigPlugins;
        return origLoad.apply(this, arguments);
      };
      const outCfg = appPlugin(
        { name: "ExpoApp", slug: "expo-app" },
        { sharedDebugKeystore: "keys/debug.keystore" },
      );
      assert.ok(outCfg);
    } finally {
      Module._load = origLoad;
    }

    // All 6 plugins registered their modifiers:
    // gradle-perf (1 props, 1 app, 1 proj), cmake-cache (1 proj, 1 app), page-size-16k (1 proj, 1 app),
    // product-flavors (1 app, 1 manifest), shared-keystore (1 dangerous), size-opt (1 props, 1 app, 1 dangerous/finalized)
    assert.equal(modCalls.filter((c) => c === "withGradleProperties").length, 2);
    assert.equal(modCalls.filter((c) => c === "withProjectBuildGradle").length, 3);
    assert.equal(modCalls.filter((c) => c === "withAppBuildGradle").length, 5);
    assert.equal(modCalls.filter((c) => c === "withAndroidManifest").length, 1);
    assert.equal(modCalls.filter((c) => c === "withDangerousMod:android").length, 2);
    assert.ok(
      capturedProjectGradle.some((c) => c.includes("@kerf-rn-dir-ext")),
      "gradle-perf.cjs REACT_NATIVE_NODE_MODULES_DIR patch must be invoked by withKerf",
    );
    assert.ok(
      capturedProjectGradle.some((c) => c.includes("@kerf-16kb-page-size-start")),
      "page-size-16k.cjs project Gradle patch must be invoked by withKerf",
    );
    assert.ok(
      capturedAppGradle.some((c) => c.includes("@kerf-app-16kb-page-size-start")),
      "page-size-16k.cjs app Gradle patch must be invoked by withKerf",
    );

    // Ensure config helpers accept both kerf and expo-android-kit plugin names
    assert.equal(isKitPluginName("kerf"), true);
    assert.equal(isKitPluginName("expo-android-kit"), true);
    assert.equal(isKitPluginName("./tools/kerf/app.plugin.cjs"), true);
    assert.ok(readKitManifest(path.join(dir, "tools/kerf")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy tools/android-kit/kit.json repo is discovered, diffed, updated, and extended without duplicate manifest", () => {
  const dir = makeTempDir("kerf-legacy-");
  try {
    const legacyDir = path.join(dir, "tools/android-kit");
    fs.mkdirSync(path.join(legacyDir, "lib"), { recursive: true });
    const envTemplate = path.join(TEMPLATES_ROOT, "lib/env.cjs");
    fs.copyFileSync(envTemplate, path.join(legacyDir, "lib/env.cjs"));
    const legacyManifestPath = path.join(legacyDir, "kit.json");
    fs.writeFileSync(
      legacyManifestPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          kitVersion: "0.2.0",
          dir: "tools/android-kit",
          modules: ["core"],
          preferences: { packageManager: "npm", openOutput: true, hygiene: { validator: "any", enforceExpoImage: false } },
          files: {
            "lib/env.cjs": { sha256: "0000000000000000000000000000000000000000000000000000000000000000", module: "core" },
          },
        },
        null,
        2,
      ),
    );

    const found = findManifest(dir);
    assert.ok(found);
    assert.equal(path.resolve(found.manifestPath), path.resolve(legacyManifestPath));
    assert.ok(readKitManifest(legacyDir));

    const diff = diffProject(dir);
    assert.equal(diff.targetDir, "tools/android-kit");
    assert.equal(diff.entries[0].status, "up-to-date");

    const upd = updateProject(dir);
    assert.equal(path.resolve(upd.manifestPath), path.resolve(legacyManifestPath));
    assert.ok(!fs.existsSync(path.join(legacyDir, "kerf.json")));

    const added = addModules(dir, ["babel-lucide"]);
    assert.equal(added.targetDir, "tools/android-kit");
    assert.ok(added.modules.includes("babel-unbarrel"));
    assert.ok(fs.existsSync(path.join(legacyDir, "babel.cjs")));
    assert.ok(!fs.existsSync(path.join(legacyDir, "kerf.json")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("detectProjectEnvironment detects web, electron, tauri, pwa, expo-mobile, native-android, and unknown surfaces", () => {
  const cases = [
    {
      label: "tanstack-react-start",
      setup(d) {
        fs.writeFileSync(
          path.join(d, "package.json"),
          JSON.stringify({ dependencies: { "@tanstack/react-start": "^1.0.0" }, devDependencies: { vite: "^6.0.0" } }),
        );
      },
      expected: { detectedSurface: "web", detectedFramework: "@tanstack/react-start", recommendedPreset: "web" },
    },
    {
      label: "electron",
      setup(d) {
        fs.writeFileSync(
          path.join(d, "package.json"),
          JSON.stringify({ devDependencies: { electron: "^35.0.0", vite: "^6.0.0" } }),
        );
      },
      expected: { detectedSurface: "web", detectedFramework: "electron", recommendedPreset: "web" },
    },
    {
      label: "tauri-api",
      setup(d) {
        fs.writeFileSync(
          path.join(d, "package.json"),
          JSON.stringify({ dependencies: { "@tauri-apps/api": "^2.0.0" }, devDependencies: { vite: "^6.0.0" } }),
        );
      },
      expected: { detectedSurface: "web", detectedFramework: "@tauri-apps/api", recommendedPreset: "web" },
    },
    {
      label: "pwa-manifest",
      setup(d) {
        fs.mkdirSync(path.join(d, "public"), { recursive: true });
        fs.writeFileSync(path.join(d, "public", "manifest.webmanifest"), JSON.stringify({ name: "My PWA" }));
      },
      expected: { detectedSurface: "web", detectedFramework: "pwa", recommendedPreset: "web" },
    },
    {
      label: "expo",
      setup(d) {
        fs.writeFileSync(
          path.join(d, "package.json"),
          JSON.stringify({ dependencies: { expo: "^53.0.0", "react-native": "0.79.0" } }),
        );
        fs.mkdirSync(path.join(d, "android"), { recursive: true });
        fs.writeFileSync(path.join(d, "android", "build.gradle.kts"), "");
      },
      expected: { detectedSurface: "expo-mobile", detectedFramework: "expo", recommendedPreset: "expo-mobile" },
    },
    {
      label: "native-android-kts",
      setup(d) {
        fs.mkdirSync(path.join(d, "android"), { recursive: true });
        fs.writeFileSync(path.join(d, "android", "build.gradle.kts"), "plugins {}");
      },
      expected: { detectedSurface: "native-android", detectedFramework: "gradle-kts", recommendedPreset: "native-android" },
    },
    {
      label: "unknown",
      setup() {},
      expected: { detectedSurface: "unknown", detectedFramework: "none", recommendedPreset: "minimal" },
    },
  ];

  for (const tc of cases) {
    const dir = makeTempDir(`kerf-surface-${tc.label}-`);
    try {
      tc.setup(dir);
      const env = detectProjectEnvironment(dir);
      assert.equal(env.detectedSurface, tc.expected.detectedSurface, `${tc.label}: detectedSurface`);
      assert.equal(env.detectedFramework, tc.expected.detectedFramework, `${tc.label}: detectedFramework`);
      assert.equal(env.recommendedPreset, tc.expected.recommendedPreset, `${tc.label}: recommendedPreset`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // Verify --surface flag works as CLI alias for preset
  const webDir = makeTempDir("kerf-surface-cli-");
  try {
    fs.writeFileSync(path.join(webDir, "package.json"), JSON.stringify({ name: "cli-web", type: "module" }));
    const binPath = path.resolve(__dirname, "..", "bin", "cli.js");
    const run = spawnSync(process.execPath, [binPath, "init", "--surface", "web", "--yes"], {
      cwd: webDir,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(webDir, "tools/kerf/design-kit/references/craft-toolbox.md")));
    assert.ok(fs.existsSync(path.join(webDir, "tools/kerf/design-kit/references/mobile-motion-stack.md")));
    assert.ok(fs.existsSync(path.join(webDir, "tools/kerf/design-kit/references/web-inspiration.md")));
    assert.ok(fs.existsSync(path.join(webDir, "tools/kerf/design-kit/references/web-motion-stack.md")));
    assert.ok(fs.existsSync(path.join(webDir, "tools/kerf/design-kit/references/media-3d-stack.md")));
    assert.ok(!fs.existsSync(path.join(webDir, "tools/kerf/lib/adb.cjs")));
  } finally {
    fs.rmSync(webDir, { recursive: true, force: true });
  }
});
