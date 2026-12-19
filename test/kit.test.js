const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { initProject, addModules, diffProject, updateProject } = require("../src/scaffold");
const {
  resolvePluginOptions,
  extractPluginOptions,
  resolveProjectConfig,
} = require("../templates/lib/config.cjs");
const { detectPackageManager, getRunScriptPrefix, getExecSpec } = require("../templates/lib/pm.cjs");
const { buildCcacheEnv } = require("../templates/lib/tools.cjs");
const { saveApkToCache, getApkCacheStats } = require("../templates/lib/cache.cjs");
const { patchProvidersExec } = require("../templates/plugin/gradle-perf.cjs");
const { upsertCmakeBlock, upsertAppCmakeBlock } = require("../templates/plugin/cmake-cache.cjs");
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

test("scaffolder CLI --help and list work", () => {
  const binPath = path.resolve(__dirname, "..", "bin", "cli.js");
  const help = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /expo-android-kit init/);

  const list = spawnSync(process.execPath, [binPath, "list"], { encoding: "utf8" });
  assert.equal(list.status, 0);
  assert.match(list.stdout, /task-runner/);
  assert.match(list.stdout, /gradle-perf/);
});
