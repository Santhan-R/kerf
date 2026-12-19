const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  resolvePluginOptions,
  extractPluginOptions,
  resolveProjectConfig,
} = require("../lib/config");
const { detectPackageManager, getRunScriptPrefix, getExecSpec } = require("../lib/pm");
const { patchProvidersExec } = require("../plugin/gradle-perf");
const { upsertCmakeBlock, upsertAppCmakeBlock } = require("../plugin/cmake-cache");
const { loadTaskRegistry } = require("../lib/task-runner/registry");
const {
  generatePowerShellCompletion,
  generateZshCompletion,
  generateBashCompletion,
} = require("../lib/task-runner/completions");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("config defaults are safe and opt-in for OSS projects", () => {
  const opts = resolvePluginOptions();
  assert.equal(opts.flavors.enabled, false);
  assert.equal(opts.sharedDebugKeystore, null);
  assert.equal(opts.releaseSigningWithDebugKeystore, false);

  const fromExpo = extractPluginOptions({
    plugins: [["expo-android-kit", { flavors: { enabled: true }, sharedDebugKeystore: "keys/debug.keystore" }]],
  });
  assert.equal(fromExpo.flavors.enabled, true);
  assert.equal(fromExpo.sharedDebugKeystore, "keys/debug.keystore");
});

test("resolveProjectConfig handles single-flavor and multi-flavor apps", () => {
  const dir = makeTempDir("eak-cfg-");
  try {
    fs.writeFileSync(
      path.join(dir, "app.json"),
      JSON.stringify({
        expo: {
          name: "Demo App",
          slug: "demo-app",
          scheme: "demoapp",
          android: { package: "com.example.demo" },
          plugins: ["expo-android-kit"],
        },
      }),
    );

    const single = resolveProjectConfig(dir, "dev");
    assert.equal(single.flavorsEnabled, false);
    assert.equal(single.appId, "com.example.demo");
    assert.equal(single.debugVariant, "debug");

    fs.writeFileSync(
      path.join(dir, "app.json"),
      JSON.stringify({
        expo: {
          name: "Demo App",
          slug: "demo-app",
          scheme: "demoapp",
          android: { package: "com.example.demo" },
          plugins: [["expo-android-kit", { flavors: { enabled: true } }]],
        },
      }),
    );

    const multi = resolveProjectConfig(dir, "uat");
    assert.equal(multi.flavorsEnabled, true);
    assert.equal(multi.flavor, "uat");
    assert.equal(multi.appId, "com.example.demo.uat");
    assert.equal(multi.scheme, "demoapp-uat");
    assert.equal(multi.debugVariant, "uatDebug");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("detectPackageManager detects lockfiles, packageManager field, and env override", () => {
  const dir = makeTempDir("eak-pm-");
  const prevEnv = process.env.EAK_PM;
  delete process.env.EAK_PM;

  try {
    fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    assert.equal(detectPackageManager(dir).name, "pnpm");
    assert.equal(getRunScriptPrefix("pnpm"), "pnpm run");
    assert.deepEqual(getExecSpec("pnpm", "expo", ["start"]).args, ["exec", "expo", "start"]);

    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ packageManager: "yarn@4.5.0" }));
    assert.equal(detectPackageManager(dir).name, "yarn");
    assert.equal(getRunScriptPrefix("yarn"), "yarn");

    process.env.EAK_PM = "npm";
    assert.equal(detectPackageManager(dir).name, "npm");
    assert.equal(getRunScriptPrefix("npm"), "npm run");
  } finally {
    if (prevEnv === undefined) delete process.env.EAK_PM;
    else process.env.EAK_PM = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("patchProvidersExec rewrites legacy node.execute calls idempotently", () => {
  const sample = `
react {
    reactNativeDir = new File(["node", "--print", "require.resolve('react-native/package.json')"].execute(null, rootDir).text.trim()).getParentFile().getAbsoluteFile()
}
`;
  const once = patchProvidersExec(sample);
  assert.match(once, /providers\.exec\s*\{\s*workingDir\(rootDir\);\s*commandLine\("node"/);
  assert.doesNotMatch(once, /\.execute\(null,\s*rootDir\)/);
  assert.equal(patchProvidersExec(once), once);
});

test("cmake-cache upserts idempotently and migrates legacy markers", () => {
  const rootGradle = "allprojects {}\n// @sbkm-cmake-cache-start\nold\n// @sbkm-cmake-cache-end\n";
  const updatedRoot = upsertCmakeBlock(rootGradle, 1024);
  assert.match(updatedRoot, /@expo-android-kit-cmake-cache-start/);
  assert.doesNotMatch(updatedRoot, /@sbkm-cmake-cache-start/);
  assert.equal(upsertCmakeBlock(updatedRoot, 1024), updatedRoot);

  const appGradle = `android {\n    defaultConfig {\n        versionName "1.0.0"\n    }\n}\n`;
  const updatedApp = upsertAppCmakeBlock(appGradle, 1024);
  assert.match(updatedApp, /@expo-android-kit-app-cmake-cache-start/);
  assert.equal(upsertAppCmakeBlock(updatedApp, 1024), updatedApp);
});

test("task-runner auto-discovers package.json scripts and generates completions", () => {
  const dir = makeTempDir("eak-tasks-");
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "my-expo-app",
        packageManager: "pnpm@9.0.0",
        scripts: {
          s: "eak menu",
          android: "eak run",
          "build:apk": "eak apk",
          lint: "eslint .",
        },
      }),
    );

    const registry = loadTaskRegistry(dir);
    assert.equal(registry.pm.name, "pnpm");
    assert.equal(registry.allTasks.length, 3);
    assert.ok(registry.taskMap.has("android"));
    assert.ok(registry.taskMap.has("build:apk"));
    assert.ok(registry.taskMap.has("lint"));

    const ps = generatePowerShellCompletion(registry);
    assert.match(ps, /CommandName 'pnpm'/);
    assert.match(ps, /CommandName 'eak'/);
    assert.match(generateZshCompletion(registry), /#compdef pnpm eak/);
    assert.match(generateBashCompletion(registry), /complete -F .* pnpm/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI --help prints expected commands", () => {
  const binPath = path.resolve(__dirname, "..", "bin", "expo-android-kit.js");
  const res = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /Usage: eak <command>/);
  assert.match(res.stdout, /\bmenu\b/);
  assert.match(res.stdout, /\bdoctor\b/);
});
