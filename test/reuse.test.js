const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cache = require("../templates/lib/cache.cjs");
const adb = require("../templates/lib/adb.cjs");
const fp = require("../templates/lib/fingerprint.cjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withCacheDir(cacheDir, fn) {
  const prev = process.env.EAK_CACHE_DIR;
  process.env.EAK_CACHE_DIR = cacheDir;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.EAK_CACHE_DIR;
    else process.env.EAK_CACHE_DIR = prev;
  }
}

function copyTemplateFiles(targetDir, relFiles) {
  const templatesRoot = path.resolve(__dirname, "..", "templates");
  for (const rel of relFiles) {
    const src = path.join(templatesRoot, rel);
    const dst = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function writeMinimalExpoApp(projectRoot, { sharedDebugKeystore = null, flavors = false } = {}) {
  const pluginOpts = {};
  if (sharedDebugKeystore) pluginOpts.sharedDebugKeystore = sharedDebugKeystore;
  if (flavors) {
    pluginOpts.flavors = {
      enabled: true,
      environments: {
        dev: { applicationIdSuffix: ".dev", appNameSuffix: " (DEV)", schemeSuffix: "-dev" },
        prod: { applicationIdSuffix: "", appNameSuffix: "", schemeSuffix: "" },
      },
    };
  }
  fs.writeFileSync(
    path.join(projectRoot, "package.json"),
    JSON.stringify(
      {
        name: "reuse-demo",
        scripts: {
          lint: "eslint .",
          postinstall: "patch-package",
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  fs.writeFileSync(
    path.join(projectRoot, "app.json"),
    JSON.stringify(
      {
        expo: {
          name: "ReuseDemo",
          slug: "reuse-demo",
          version: "1.0.0",
          scheme: "reusedemo",
          android: { package: "com.example.reusedemo" },
          plugins: [["./tools/kerf/app.plugin.cjs", pluginOpts]],
        },
      },
      null,
      2,
    ),
    "utf8",
  );
}

test("cache.cjs verifies sidecar metadata, signing identity, rejects unknown fingerprints, and supports read-only inspect", () => {
  const dir = makeTempDir("kerf-cache-meta-");
  try {
    withCacheDir(path.join(dir, "cache"), () => {
      const apk = path.join(dir, "app-debug.apk");
      fs.writeFileSync(apk, Buffer.from("APK_PAYLOAD_123456"));

      const ksA = path.join(dir, "a.keystore");
      const ksB = path.join(dir, "b.keystore");
      fs.writeFileSync(ksA, Buffer.from("KEYSTORE_A"));
      fs.writeFileSync(ksB, Buffer.from("KEYSTORE_B"));
      const sigA = cache.getSigningIdentity(ksA);
      const sigB = cache.getSigningIdentity(ksB);
      assert.ok(sigA && sigB && sigA !== sigB);

      // Never save or reuse unknown fingerprints
      assert.equal(
        cache.saveApkToCache(apk, { slug: "demo", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "unknown" }),
        null,
      );
      assert.equal(
        cache.saveApkToCache(apk, { slug: "demo", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "" }),
        null,
      );
      assert.equal(
        cache.findCachedApk({ slug: "demo", flavor: "dev", buildType: "debug", abi: "arm64-v8a", fingerprint: "unknown" }),
        null,
      );

      const fullFp = "aabbccddeeff00112233445566778899";
      const meta = {
        slug: "demo",
        flavor: "dev",
        appId: "com.example.demo.dev",
        buildType: "debug",
        abi: "arm64-v8a",
        fingerprint: fullFp,
        signingIdentity: sigA,
      };
      const saved = cache.saveApkToCache(apk, meta);
      assert.ok(saved && fs.existsSync(saved));
      assert.ok(fs.existsSync(cache.getCachedApkMetaPath(saved)));

      // Stats count only .apk files, not .meta.json sidecars
      assert.equal(cache.getApkCacheStats().count, 1);

      // Exact match hits (both full and 16-char short hash)
      assert.equal(cache.findCachedApk(meta), saved);
      assert.equal(cache.findCachedApk({ ...meta, fingerprint: fullFp.slice(0, 16) }), saved);

      // Mismatches are rejected
      assert.equal(cache.findCachedApk({ ...meta, signingIdentity: sigB }), null);
      assert.equal(cache.findCachedApk({ ...meta, appId: "com.example.other.dev" }), null);
      assert.equal(cache.findCachedApk({ ...meta, flavor: "prod" }), null);
      assert.equal(cache.findCachedApk({ ...meta, buildType: "release" }), null);
      assert.equal(cache.findCachedApk({ ...meta, abi: "x86_64" }), null);
      assert.equal(cache.findCachedApk({ ...meta, fingerprint: "aabbccddeeff00119999999999999999" }), null);

      // Read-only inspectCachedApk does NOT touch mtime
      const oldTime = new Date(1700000000000);
      fs.utimesSync(saved, oldTime, oldTime);
      const inspected = cache.inspectCachedApk(meta);
      assert.equal(inspected.hit, true);
      assert.equal(inspected.reason, "verified-cache-hit");
      assert.equal(fs.statSync(saved).mtimeMs, oldTime.getTime());

      // findCachedApk({ touch: false }) also does NOT touch mtime
      assert.equal(cache.findCachedApk(meta, { touch: false }), saved);
      assert.equal(fs.statSync(saved).mtimeMs, oldTime.getTime());

      // Corrupted APK fails SHA-256 verification
      fs.writeFileSync(saved, Buffer.from("CORRUPTED_BYTES_!!"));
      assert.equal(cache.findCachedApk(meta), null);

      // Pruning removes sidecar metadata alongside stale APK
      fs.rmSync(saved, { force: true });
      const prevMax = process.env.EAK_APK_CACHE_MAX_PER_KEY;
      process.env.EAK_APK_CACHE_MAX_PER_KEY = "1";
      try {
        const s1 = cache.saveApkToCache(apk, { ...meta, fingerprint: "1111111111111111aaaa" });
        fs.utimesSync(s1, new Date(1000), new Date(1000));
        const s2 = cache.saveApkToCache(apk, { ...meta, fingerprint: "2222222222222222bbbb" });
        assert.ok(!fs.existsSync(s1));
        assert.ok(!fs.existsSync(cache.getCachedApkMetaPath(s1)));
        assert.ok(fs.existsSync(s2));
        assert.ok(fs.existsSync(cache.getCachedApkMetaPath(s2)));
      } finally {
        if (prevMax === undefined) delete process.env.EAK_APK_CACHE_MAX_PER_KEY;
        else process.env.EAK_APK_CACHE_MAX_PER_KEY = prevMax;
      }
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("adb.cjs parses modern dumpsys and verifies package, flavor, ABI, debuggable, signing identity & unknown fp", () => {
  const modernDumpsys = [
    "Packages:",
    "  Package [com.example.app.dev] (123456):",
    "    versionCode=42 minSdk=24 targetSdk=35",
    "    primaryCpuAbi=arm64-v8a",
    "    lastUpdateTime=2026-12-29 12:00:00",
    "    flags=[ DEBUGGABLE HAS_CODE ALLOW_CLEAR_USER_DATA ]",
    "    signatures=[PackageSignatures{abcd1234 version:3, signatures:[deadbeef], past signatures:[]}]",
    "    metaData={kerf.native_fingerprint=abcdef0123456789abcdef0123456789}",
  ].join("\n");

  const info = adb.parsePackageInfo(modernDumpsys);
  assert.equal(info.installed, true);
  assert.equal(info.packageName, "com.example.app.dev");
  assert.equal(info.versionCode, "42");
  assert.equal(info.primaryCpuAbi, "arm64-v8a");
  assert.equal(info.debuggable, true);
  assert.equal(info.signature, "deadbeef");
  assert.equal(info.metaFingerprint, "abcdef0123456789abcdef0123456789");

  // Unknown fingerprint in manifest is ignored
  const unknownDumpsys = modernDumpsys.replace(
    "abcdef0123456789abcdef0123456789",
    "unknown",
  );
  assert.equal(adb.parsePackageInfo(unknownDumpsys).metaFingerprint, null);

  const ledger = {
    fingerprint: "abcdef0123456789abcdef0123456789",
    lastUpdateTime: "2026-12-29 12:00:00",
    flavor: "dev",
    buildType: "debug",
    abi: "arm64-v8a",
    signingIdentity: "sha256:aaa111",
    packageSignature: "deadbeef",
  };

  const baseExpected = {
    fingerprint: "abcdef0123456789abcdef0123456789",
    flavor: "dev",
    buildType: "debug",
    abi: "arm64-v8a",
    signingIdentity: "sha256:aaa111",
  };

  assert.equal(adb.evaluateInstalledApp(info, ledger, "com.example.app.dev", baseExpected).matched, true);
  assert.equal(
    adb.evaluateInstalledApp(info, ledger, "com.example.app.dev", { ...baseExpected, fingerprint: "unknown" }).reason,
    "unknown-fingerprint",
  );
  assert.equal(
    adb.evaluateInstalledApp(info, ledger, "com.example.app.prod", baseExpected).reason,
    "package-mismatch",
  );
  assert.equal(
    adb.evaluateInstalledApp(info, ledger, "com.example.app.dev", { ...baseExpected, flavor: "prod" }).reason,
    "flavor-mismatch",
  );
  assert.equal(
    adb.evaluateInstalledApp(info, ledger, "com.example.app.dev", { ...baseExpected, abi: "x86_64" }).reason,
    "abi-mismatch",
  );
  assert.equal(
    adb.evaluateInstalledApp(info, ledger, "com.example.app.dev", { ...baseExpected, signingIdentity: "sha256:bbb222" }).reason,
    "signing-mismatch",
  );
  assert.equal(
    adb.evaluateInstalledApp({ ...info, debuggable: false }, ledger, "com.example.app.dev", baseExpected).reason,
    "not-debuggable",
  );
  assert.equal(
    adb.evaluateInstalledApp({ ...info, signature: "cafebabe" }, ledger, "com.example.app.dev", baseExpected).reason,
    "signing-mismatch",
  );
  assert.equal(
    adb.evaluateInstalledApp(info, null, "com.example.app.dev", baseExpected).reason,
    "signing-unverified",
  );
  // When signingIdentity is unavailable on both sides, matching manifest metadata still succeeds
  assert.equal(
    adb.evaluateInstalledApp(info, null, "com.example.app.dev", { ...baseExpected, signingIdentity: null }).matched,
    true,
  );
});

test("fingerprint.cjs tracks Reanimated/Worklets flags, Kerf plugins, patches, normalizes harmless scripts safely, and stores sanitized digests outside project", async () => {
  const dir = makeTempDir("kerf-fp-");
  const cacheDir = makeTempDir("kerf-fp-cache-");
  const origLoad = Module._load;
  const origResolve = Module._resolveFilename;

  try {
    withCacheDir(cacheDir, () => {});
    process.env.EAK_CACHE_DIR = cacheDir;

    const projectRoot = path.join(dir, "app");
    const kitDir = path.join(projectRoot, "tools", "kerf");
    fs.mkdirSync(path.join(projectRoot, "patches"), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, "node_modules", "react-native-reanimated", "src", "featureFlags"), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, "node_modules", "react-native-worklets", "src", "featureFlags"), { recursive: true });
    fs.mkdirSync(path.join(kitDir, "plugin"), { recursive: true });

    writeMinimalExpoApp(projectRoot);
    fs.writeFileSync(path.join(projectRoot, "patches", "foo+1.0.0.patch"), "--- a\n+++ b\n");
    fs.writeFileSync(
      path.join(projectRoot, "node_modules", "react-native-reanimated", "src", "featureFlags", "staticFlags.json"),
      JSON.stringify({ FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS: false }),
    );
    fs.writeFileSync(
      path.join(projectRoot, "node_modules", "react-native-worklets", "src", "featureFlags", "staticFlags.json"),
      JSON.stringify({ ENABLE_BUNDLE_MODE: false }),
    );
    fs.writeFileSync(path.join(kitDir, "plugin", "gradle-perf.cjs"), "// v1\n");

    const fakeExpoFp = {
      async createFingerprintAsync() {
        return {
          hash: "expo-base-hash",
          sources: [
            { type: "contents", id: "packageJson:scripts", contents: "SECRET_RAW_CONTENT", hash: "should-be-normalized" },
            { type: "file", filePath: path.join(projectRoot, "app.json"), hash: "app-json-hash" },
          ],
        };
      },
    };
    Module._resolveFilename = function (request, parent, isMain, opts) {
      if (request === "@expo/fingerprint") return "@expo/fingerprint";
      return origResolve.call(this, request, parent, isMain, opts);
    };
    Module._load = function (request, parent, isMain) {
      if (request === "@expo/fingerprint") return fakeExpoFp;
      return origLoad.call(this, request, parent, isMain);
    };

    const base = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.ok(fp.isKnownFingerprint(base.hash));
    assert.ok(base.sources["reanimated:staticFlags"]);
    assert.ok(base.sources["worklets:staticFlags"]);
    assert.ok(base.sources["kerf:plugin:gradle-perf.cjs"]);
    assert.ok(base.sources["patch:foo_1.0.0.patch"]);
    assert.ok(!JSON.stringify(base.sources).includes("SECRET_RAW_CONTENT"));

    // Digest stored strictly outside projectRoot
    const digestPath = fp.writeSourceDigest(projectRoot, base.hash, base.sources);
    assert.ok(digestPath.startsWith(cacheDir));
    assert.ok(!digestPath.startsWith(projectRoot));

    // Editing a harmless script (lint) must NOT change fingerprint
    const pkgPath = path.join(projectRoot, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.scripts.lint = "eslint src --max-warnings=0";
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    const afterHarmless = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.equal(afterHarmless.hash, base.hash);
    assert.deepEqual(afterHarmless.changed, []);

    // Injecting a native command inside `lint` MUST NOT be masked!
    pkg.scripts.lint = "eslint src && patch-package";
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    const afterNativeInLint = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.notEqual(afterNativeInLint.hash, base.hash);
    assert.ok(afterNativeInLint.changed.includes("root:package.json:scripts"));

    // Restore harmless lint
    pkg.scripts.lint = "eslint .";
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

    // Editing Reanimated staticFeatureFlags changes fingerprint and appears in diff
    fs.writeFileSync(
      path.join(projectRoot, "node_modules", "react-native-reanimated", "src", "featureFlags", "staticFlags.json"),
      JSON.stringify({ FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS: true }),
    );
    const afterReanimated = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.notEqual(afterReanimated.hash, base.hash);
    assert.ok(afterReanimated.changed.includes("reanimated:staticFlags"));

    // Editing Worklets staticFeatureFlags changes fingerprint
    fs.writeFileSync(
      path.join(projectRoot, "node_modules", "react-native-worklets", "src", "featureFlags", "staticFlags.json"),
      JSON.stringify({ ENABLE_BUNDLE_MODE: true }),
    );
    const afterWorklets = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.notEqual(afterWorklets.hash, afterReanimated.hash);
    assert.ok(afterWorklets.changed.includes("worklets:staticFlags"));

    // Editing local Kerf plugin changes fingerprint
    fs.writeFileSync(path.join(kitDir, "plugin", "gradle-perf.cjs"), "// v2\n");
    const afterPlugin = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.notEqual(afterPlugin.hash, afterWorklets.hash);
    assert.ok(afterPlugin.changed.includes("kerf:plugin:gradle-perf.cjs"));

    // Editing patch file changes fingerprint
    fs.writeFileSync(path.join(projectRoot, "patches", "foo+1.0.0.patch"), "--- a\n+++ b\n+new\n");
    const afterPatch = await fp.computeAndroidFingerprint(projectRoot, { kitDir });
    assert.notEqual(afterPatch.hash, afterPlugin.hash);
    assert.ok(afterPatch.changed.includes("patch:foo_1.0.0.patch"));

    // Sanitized digest contains NO absolute paths or raw contents
    const savedDigest = fp.readSourceDigest(projectRoot);
    const serialized = JSON.stringify(savedDigest);
    assert.ok(!serialized.includes("SECRET_RAW_CONTENT"));
    assert.ok(!serialized.includes(projectRoot.replace(/\\/g, "/")));
  } finally {
    Module._load = origLoad;
    Module._resolveFilename = origResolve;
    delete process.env.EAK_CACHE_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("cli.cjs --explain is strictly read-only and run/dev-apk bypass tools & prebuild on verified hits, while logging traces with whitelisted fields", () => {
  const dir = makeTempDir("kerf-cli-reuse-");
  const cacheDir = makeTempDir("kerf-cli-cache-");
  const eventsLogPath = path.join(dir, "events.json");

  try {
    const projectRoot = path.join(dir, "project");
    const kitDir = path.join(projectRoot, "tools", "kerf");
    fs.mkdirSync(kitDir, { recursive: true });
    copyTemplateFiles(kitDir, [
      "cli.cjs",
      "lib/config.cjs",
      "lib/env.cjs",
      "lib/pm.cjs",
      "lib/reveal.cjs",
      "lib/cache.cjs",
      "lib/adb.cjs",
      "lib/fingerprint.cjs",
      "lib/tools.cjs",
      "lib/build-log.cjs",
    ]);

    writeMinimalExpoApp(projectRoot, { sharedDebugKeystore: "keys/debug.keystore", flavors: true });
    fs.mkdirSync(path.join(projectRoot, "keys"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "keys", "debug.keystore"), Buffer.from("KS_V1"));
    const signingIdentity = cache.getSigningIdentity(path.join(projectRoot, "keys", "debug.keystore"));

    // Write fake prebuilt android/ tree and stamp
    fs.mkdirSync(path.join(projectRoot, "android", "app"), { recursive: true });
    const gradlewName = process.platform === "win32" ? "gradlew.bat" : "gradlew";
    fs.writeFileSync(path.join(projectRoot, "android", gradlewName), "@echo off\n");

    const knownFp = "11223344556677889900aabbccddeeff";
    fs.writeFileSync(path.join(projectRoot, "android", ".expo-native-fingerprint"), `${knownFp}\n`);

    // Seed APK cache using real cache module
    const seedApk = path.join(dir, "seed.apk");
    fs.writeFileSync(seedApk, Buffer.from("VALID_DEBUG_APK_BYTES"));
    withCacheDir(cacheDir, () => {
      cache.saveApkToCache(seedApk, {
        slug: "reuse-demo",
        flavor: "dev",
        appId: "com.example.reusedemo.dev",
        buildType: "debug",
        abi: "arm64-v8a",
        fingerprint: knownFp,
        signingIdentity,
      });
    });

    // Harness runs copied cli.cjs with stubbed build-log.cjs, tools.cjs, fingerprint.cjs, adb.cjs
    const harness = path.join(dir, "harness.cjs");
    fs.writeFileSync(
      harness,
      `
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const origLoad = Module._load;

const mode = process.env.TEST_MODE;
const logPath = process.env.TEST_LOG_PATH;
const knownFp = ${JSON.stringify(knownFp)};
const calls = [];
const traceEvents = [];
const traceFinishes = [];

const fakeBuildLog = {
  startBuild(root, command) {
    calls.push("build-log:startBuild:" + command);
    return {
      event(stage, fields) { traceEvents.push({ stage, fields }); },
      finish(status) { traceFinishes.push(status); },
    };
  },
  printHistory(root, parsed) {
    calls.push("build-log:printHistory:" + JSON.stringify({ flags: [...parsed.flags] }));
    console.log("HISTORY_OK");
  },
};

const fakeTools = {
  getToolsCacheRoot: () => process.env.EAK_CACHE_DIR,
  isDevDrivePath: () => false,
  ensureAndroidTools: async () => { calls.push("tools:ensureAndroidTools"); return { ok: true }; },
  resolveCmakeVersion: () => { calls.push("tools:resolveCmakeVersion"); return "3.22.1"; },
  resolveCompilerCacheLauncher: async (opts) => { calls.push("tools:resolveCompilerCacheLauncher:" + Boolean(opts && opts.autoInstall)); return null; },
  getCompilerLauncherGradleArgs: () => [],
  runGradleWithDiagnostics: (opts) => {
    calls.push("tools:runGradleWithDiagnostics:" + JSON.stringify({ profile: opts.profile, args: opts.args }));
    if (mode === "gradle-fail") return { status: 2, error: null, signal: null };
    if (mode === "gradle-sigint") return { status: null, error: null, signal: "SIGINT" };
    const apkDir = path.join(opts.androidDir, "app", "build", "outputs", "apk", "dev", "debug");
    fs.mkdirSync(apkDir, { recursive: true });
    fs.writeFileSync(path.join(apkDir, "app-dev-debug.apk"), Buffer.from("BUILT_APK"));
    return { status: 0, error: null, signal: null };
  },
};

const fakeFp = {
  readStamp: () => knownFp,
  hasAndroidProject: () => true,
  computeAndroidFingerprint: async () => {
    calls.push("fp:compute");
    if (mode === "unknown-fp") throw new Error("missing @expo/fingerprint");
    return { hash: knownFp, shortHash: knownFp.slice(0, 16), sources: {}, changed: ["kerf:plugin:gradle-perf.cjs"], hasPreviousDigest: true };
  },
  ensureAndroidPrebuilt: async () => {
    calls.push("fp:ensureAndroidPrebuilt");
    return { skipped: false, fingerprint: knownFp, shortFingerprint: knownFp.slice(0, 16), changed: ["kerf:plugin:gradle-perf.cjs"], recomputed: true };
  },
};

const realAdb = origLoad.call(Module, path.resolve(${JSON.stringify(kitDir)}, "lib/adb.cjs"), module, false);
const fakeAdb = {
  ...realAdb,
  listDevices: () => [{ serial: "FAKE-SER-1", state: "device", transport: "usb", model: "Pixel" }],
  selectDevice: (d) => d[0] || null,
  getDeviceAbi: () => "arm64-v8a",
  checkInstalledApp: (serial, appId, expected) => {
    calls.push("adb:checkInstalledApp:" + appId + ":" + (expected.flavor || ""));
    if (mode === "installed-hit" || mode === "explain-installed") {
      return { matched: true, reason: "verified-installed-hit", fingerprint: knownFp };
    }
    return { matched: false, reason: "not-installed", fingerprint: null };
  },
  installApk: () => { calls.push("adb:installApk"); },
  setupReversePorts: () => { calls.push("adb:reverse"); },
  detectLanIp: () => "192.168.1.10",
  launchApp: () => { calls.push("adb:launchApp"); },
};

Module._load = function (request, parent, isMain) {
  const norm = String(request || "").replace(/\\\\/g, "/");
  if (norm.endsWith("/build-log.cjs") || norm === "./lib/build-log.cjs") return fakeBuildLog;
  if (norm.endsWith("/tools.cjs") || norm === "./lib/tools.cjs") return fakeTools;
  if (norm.endsWith("/fingerprint.cjs") || norm === "./lib/fingerprint.cjs") return fakeFp;
  if (norm.endsWith("/adb.cjs") || norm === "./lib/adb.cjs") return fakeAdb;
  return origLoad.apply(this, arguments);
};

process.on("exit", () => {
  fs.writeFileSync(logPath, JSON.stringify({ calls, traceEvents, traceFinishes }));
});

const cliArgs = JSON.parse(process.env.TEST_CLI_ARGS);
process.argv = [process.execPath, path.resolve(${JSON.stringify(kitDir)}, "cli.cjs"), ...cliArgs];
require(path.resolve(${JSON.stringify(kitDir)}, "cli.cjs"));
`,
      "utf8",
    );

    function runHarness(cliArgs, mode) {
      fs.rmSync(eventsLogPath, { force: true });
      const res = spawnSync(process.execPath, [harness], {
        cwd: projectRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          APP_ENV: "dev",
          EAK_CACHE_DIR: cacheDir,
          TEST_MODE: mode,
          TEST_LOG_PATH: eventsLogPath,
          TEST_CLI_ARGS: JSON.stringify(cliArgs),
        },
      });
      const log = fs.existsSync(eventsLogPath)
        ? JSON.parse(fs.readFileSync(eventsLogPath, "utf8"))
        : { calls: [], traceEvents: [], traceFinishes: [] };
      return { res, log };
    }

    const allowedKeys = new Set([
      "status", "reason", "flavor", "abi", "buildType",
      "fingerprint", "changed", "cache", "profile", "workers",
    ]);

    // 1. run --explain (installed hit): zero trace, zero tools, zero prebuild, zero install, zero launch
    const expInstalled = runHarness(["run", "--explain"], "explain-installed");
    assert.equal(expInstalled.res.status, 0, expInstalled.res.stderr);
    assert.match(expInstalled.res.stdout, /skip-all \(installed-hit\)/);
    assert.match(expInstalled.res.stdout, /Tools check:\s+bypassed/);
    assert.match(expInstalled.res.stdout, /Prebuild:\s+bypassed/);
    assert.ok(!expInstalled.log.calls.some((c) => c.startsWith("build-log:")));
    assert.ok(!expInstalled.log.calls.includes("tools:ensureAndroidTools"));
    assert.ok(!expInstalled.log.calls.includes("fp:ensureAndroidPrebuilt"));
    assert.ok(!expInstalled.log.calls.includes("adb:installApk"));
    assert.ok(!expInstalled.log.calls.includes("adb:launchApp"));

    // 2. run (installed hit, --no-bundler): bypasses tools/prebuild/install, finishes trace success
    const runHit = runHarness(["run", "--no-bundler"], "installed-hit");
    assert.equal(runHit.res.status, 0, runHit.res.stderr);
    assert.ok(!runHit.log.calls.includes("tools:ensureAndroidTools"));
    assert.ok(!runHit.log.calls.includes("fp:ensureAndroidPrebuilt"));
    assert.ok(!runHit.log.calls.includes("adb:installApk"));
    assert.ok(runHit.log.calls.includes("adb:launchApp"));
    assert.deepEqual(runHit.log.traceFinishes, ["success"]);
    for (const ev of runHit.log.traceEvents) {
      for (const k of Object.keys(ev.fields)) {
        assert.ok(allowedKeys.has(k), `Unexpected trace field: ${k}`);
      }
      assert.ok(!JSON.stringify(ev.fields).includes("FAKE-SER-1"), "Serial leaked into trace!");
    }

    // 3. dev-apk (cache hit): bypasses tools, prebuild, and Gradle
    const devHit = runHarness(["dev-apk", "--no-open"], "cache-hit");
    assert.equal(devHit.res.status, 0, devHit.res.stderr);
    assert.match(devHit.res.stdout, /cache hit/i);
    assert.ok(!devHit.log.calls.includes("tools:ensureAndroidTools"));
    assert.ok(!devHit.log.calls.includes("fp:ensureAndroidPrebuilt"));
    assert.ok(!devHit.log.calls.some((c) => c.startsWith("tools:runGradleWithDiagnostics")));
    assert.deepEqual(devHit.log.traceFinishes, ["success"]);

    // 4. dev-apk --explain (cache hit): read-only, does not touch mtime or start trace
    const cachedApkFile = fs.readdirSync(path.join(cacheDir, "apk-cache")).find((f) => f.endsWith(".apk"));
    const cachedApkPath = path.join(cacheDir, "apk-cache", cachedApkFile);
    const oldTime = new Date(1700000000000);
    fs.utimesSync(cachedApkPath, oldTime, oldTime);
    const devExplain = runHarness(["dev-apk", "--explain"], "cache-hit");
    assert.equal(devExplain.res.status, 0, devExplain.res.stderr);
    assert.match(devExplain.res.stdout, /reuse-cached \(apk-cache-hit\)/);
    assert.equal(fs.statSync(cachedApkPath).mtimeMs, oldTime.getTime());
    assert.ok(!devExplain.log.calls.some((c) => c.startsWith("build-log:")));

    // 5. dev-apk --force-build --profile: bypasses cache, calls runGradleWithDiagnostics with profile=true
    const devForce = runHarness(["dev-apk", "--force-build", "--profile", "--no-open"], "cache-hit");
    assert.equal(devForce.res.status, 0, devForce.res.stderr);
    assert.ok(devForce.log.calls.includes("tools:ensureAndroidTools"));
    assert.ok(devForce.log.calls.includes("fp:ensureAndroidPrebuilt"));
    assert.ok(devForce.log.calls.some((c) => c.includes("tools:runGradleWithDiagnostics") && c.includes('"profile":true')));
    assert.ok(devForce.log.traceEvents.some((ev) => ev.fields.profile === "enabled"));
    assert.deepEqual(devForce.log.traceFinishes, ["success"]);

    // 6. run --no-bundler with Gradle failure exits with Gradle's exit code & finishes trace 'failed'
    const runFail = runHarness(["run", "--force-build", "--no-bundler"], "gradle-fail");
    assert.equal(runFail.res.status, 2);
    assert.deepEqual(runFail.log.traceFinishes, ["failed"]);

    // 7. run --no-bundler with unknown fingerprint never reuses cache or installed hit
    const runUnknown = runHarness(["run", "--no-bundler"], "unknown-fp");
    assert.equal(runUnknown.res.status, 0, runUnknown.res.stderr);
    assert.ok(runUnknown.log.calls.includes("tools:ensureAndroidTools"));
    assert.ok(runUnknown.log.calls.includes("fp:ensureAndroidPrebuilt"));

    // 8. history delegates to build-log.printHistory
    const hist = runHarness(["history", "--json"], "normal");
    assert.equal(hist.res.status, 0, hist.res.stderr);
    assert.match(hist.res.stdout, /HISTORY_OK/);
    assert.ok(hist.log.calls.some((c) => c.startsWith("build-log:printHistory:")));

    // 9. --help documents history, --profile, and --explain
    const help = spawnSync(process.execPath, [path.join(kitDir, "cli.cjs"), "--help"], {
      cwd: projectRoot,
      encoding: "utf8",
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /\bhistory\b/);
    assert.match(help.stdout, /--profile/);
    assert.match(help.stdout, /--explain/);

    // 10. Partial install without lib/build-log.cjs still runs cleanly (lazy import)
    fs.rmSync(path.join(kitDir, "lib/build-log.cjs"), { force: true });
    const partial = runHarness(["run", "--no-bundler"], "installed-hit");
    assert.equal(partial.res.status, 0, partial.res.stderr);
    assert.ok(partial.log.calls.includes("adb:launchApp"));
    assert.ok(!partial.log.calls.some((c) => c.startsWith("build-log:")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});
