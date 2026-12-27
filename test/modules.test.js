const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const withAndroid16KbPageSize = require("../templates/plugin/page-size-16k.cjs");
const {
  upsertProject16KbBlock,
  upsertApp16KbBlock,
  ensureUncompressedJniPackaging,
} = withAndroid16KbPageSize;

const { applyGradleNativePatches, upsertGradlePropertiesText } = require("../templates/adapter/gradle-native.cjs");
const {
  buildRunScriptInvocation,
  discoverPrecommitPlan,
  runPrecommit,
  formatMs,
} = require("../templates/lib/precommit.cjs");
const {
  inspectIosEnvironment,
  listIosSimulators,
  cleanDerivedData,
  runIosCli,
} = require("../templates/lib/ios.cjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSyntheticAndroidTree(root) {
  const androidDir = path.join(root, "android");
  const appDir = path.join(androidDir, "app");
  fs.mkdirSync(appDir, { recursive: true });

  fs.writeFileSync(
    path.join(androidDir, "gradle.properties"),
    [
      "org.gradle.jvmargs=-Xmx1g",
      "kotlin.daemon.jvm.options=-Xmx2g",
      "org.gradle.configuration-cache.warn-on-ignored-problems=true",
      "android.useAndroidX=true",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(androidDir, "build.gradle"),
    [
      "buildscript {",
      "    repositories {",
      "        google()",
      "        mavenCentral()",
      "    }",
      "}",
      "allprojects {",
      "    repositories {",
      "        google()",
      "    }",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(appDir, "build.gradle"),
    [
      "android {",
      '    namespace "com.example.nativeapp"',
      "    defaultConfig {",
      '        applicationId "com.example.nativeapp"',
      '        versionName "1.0.0"',
      "    }",
      "    packagingOptions {",
      "        jniLibs {",
      "            useLegacyPackaging = true",
      "        }",
      "    }",
      "}",
      "react {",
      '    reactNativeDir = new File(["node", "-e", "console.log(1)"].execute(null, rootDir).text.trim())',
      "    enableBundleCompression = false",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(appDir, "proguard-rules.pro"),
    "# Existing proguard rules\n-keep class com.example.** { *; }\n",
    "utf8",
  );

  return androidDir;
}

test("page-size-16k.cjs loads without expo/config-plugins and patches idempotently", () => {
  assert.equal(typeof withAndroid16KbPageSize, "function");
  assert.equal(typeof upsertProject16KbBlock, "function");
  assert.equal(typeof upsertApp16KbBlock, "function");
  assert.equal(typeof ensureUncompressedJniPackaging, "function");

  const projectGradle = [
    "allprojects {}",
    "// @sbkm-16kb-page-size-start",
    "subprojects { /* old */ }",
    "// @sbkm-16kb-page-size-end",
    "// @expo-android-kit-16kb-page-size-start",
    "subprojects { /* duplicate */ }",
    "// @expo-android-kit-16kb-page-size-end",
    "",
  ].join("\n");

  const projOnce = upsertProject16KbBlock(projectGradle);
  assert.match(projOnce, /@kerf-16kb-page-size-start/);
  assert.match(projOnce, /@kerf-16kb-page-size-end/);
  assert.match(projOnce, /-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON/);
  assert.match(projOnce, /-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-z,max-page-size=16384/);
  assert.doesNotMatch(projOnce, /@sbkm-16kb-page-size-start/);
  assert.doesNotMatch(projOnce, /@expo-android-kit-16kb-page-size-start/);
  assert.equal(projOnce.match(/@kerf-16kb-page-size-start/g).length, 1);
  assert.equal(upsertProject16KbBlock(projOnce), projOnce);

  const appGradleLegacy = [
    "android {",
    "    defaultConfig {",
    '        versionName "2.0.0"',
    "        // @sbkm-app-16kb-page-size-start",
    "        externalNativeBuild {}",
    "        // @sbkm-app-16kb-page-size-end",
    "    }",
    "}",
    "",
  ].join("\n");

  const appOnce = upsertApp16KbBlock(appGradleLegacy);
  assert.match(appOnce, /@kerf-app-16kb-page-size-start/);
  assert.doesNotMatch(appOnce, /@sbkm-app-16kb-page-size-start/);
  assert.equal(appOnce.match(/@kerf-app-16kb-page-size-start/g).length, 1);
  assert.equal(upsertApp16KbBlock(appOnce), appOnce);

  // Supports AGP 8+ versionName = "1.0.0" syntax without existing markers
  const appGradleEq = 'android {\n    defaultConfig {\n        versionName = "1.0.0"\n    }\n}\n';
  const appEqOnce = upsertApp16KbBlock(appGradleEq);
  assert.match(appEqOnce, /@kerf-app-16kb-page-size-start/);
  assert.equal(upsertApp16KbBlock(appEqOnce), appEqOnce);
});

test("ensureUncompressedJniPackaging handles packagingOptions, AGP 8+ packaging, and legacy markers", () => {
  // No packaging block at all
  const bare = "android {\n    compileSdk 35\n}\n";
  const bareOnce = ensureUncompressedJniPackaging(bare);
  assert.match(bareOnce, /packagingOptions \{/);
  assert.match(bareOnce, /useLegacyPackaging = false \/\/ @kerf-16kb-uncompressed-jni/);
  assert.equal(ensureUncompressedJniPackaging(bareOnce), bareOnce);

  // AGP 8+ `packaging { jniLibs { ... } }` with legacy marker
  const agp8 = [
    "android {",
    "    packaging {",
    "        jniLibs {",
    "            useLegacyPackaging = true // @sbkm-16kb-uncompressed-jni",
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");
  const agp8Once = ensureUncompressedJniPackaging(agp8);
  assert.match(agp8Once, /packaging \{/);
  assert.doesNotMatch(agp8Once, /packagingOptions \{/);
  assert.match(agp8Once, /useLegacyPackaging = false \/\/ @kerf-16kb-uncompressed-jni/);
  assert.doesNotMatch(agp8Once, /@sbkm-16kb-uncompressed-jni/);
  assert.equal(ensureUncompressedJniPackaging(agp8Once), agp8Once);

  // AGP 8+ `packaging { resources { ... } }` without jniLibs
  const agp8NoJni = "android {\n    packaging {\n        resources {\n            excludes += ['a']\n        }\n    }\n}\n";
  const agp8NoJniOnce = ensureUncompressedJniPackaging(agp8NoJni);
  assert.match(agp8NoJniOnce, /jniLibs \{/);
  assert.match(agp8NoJniOnce, /useLegacyPackaging = false \/\/ @kerf-16kb-uncompressed-jni/);
  assert.equal(ensureUncompressedJniPackaging(agp8NoJniOnce), agp8NoJniOnce);

  // Expo SDK 58+ `findProperty('expo.useLegacyPackaging')` must not be corrupted by regex
  const expoSdk58 = [
    "android {",
    "    packagingOptions {",
    "        jniLibs {",
    "            def enableLegacyPackaging = findProperty('expo.useLegacyPackaging') ?: 'false'",
    "            useLegacyPackaging enableLegacyPackaging.toBoolean()",
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");
  const expoSdk58Once = ensureUncompressedJniPackaging(expoSdk58);
  assert.match(expoSdk58Once, /findProperty\('expo\.useLegacyPackaging'\) \?: 'false'/);
  assert.match(expoSdk58Once, /^\s+useLegacyPackaging = false \/\/ @kerf-16kb-uncompressed-jni$/m);
  assert.equal(ensureUncompressedJniPackaging(expoSdk58Once), expoSdk58Once);
});

test("gradle-native.cjs dry-run writes nothing, patches cleanly, and is strictly idempotent", () => {
  const dir = makeTempDir("kerf-gradle-native-");
  try {
    const androidDir = writeSyntheticAndroidTree(dir);
    const sharedKeystorePath = path.join(dir, "keys", "debug.keystore");
    fs.mkdirSync(path.dirname(sharedKeystorePath), { recursive: true });
    fs.writeFileSync(sharedKeystorePath, Buffer.from("FAKE_KEYSTORE_BYTES"));

    const originalProps = fs.readFileSync(path.join(androidDir, "gradle.properties"), "utf8");
    const originalRoot = fs.readFileSync(path.join(androidDir, "build.gradle"), "utf8");
    const originalApp = fs.readFileSync(path.join(androidDir, "app", "build.gradle"), "utf8");
    const originalPg = fs.readFileSync(path.join(androidDir, "app", "proguard-rules.pro"), "utf8");

    // Dry run must report changes without modifying disk
    const dry = applyGradleNativePatches(dir, {
      dryRun: true,
      config: { sharedDebugKeystore: "keys/debug.keystore" },
    });
    assert.equal(dry.dryRun, true);
    assert.ok(dry.changedFiles.length >= 4);
    assert.ok(dry.changedFiles.includes("android/gradle.properties"));
    assert.ok(dry.changedFiles.includes("android/build.gradle"));
    assert.ok(dry.changedFiles.includes("android/app/build.gradle"));
    assert.ok(dry.changedFiles.includes("android/app/proguard-rules.pro"));
    assert.ok(dry.changedFiles.includes("android/app/debug.keystore"));

    assert.equal(fs.readFileSync(path.join(androidDir, "gradle.properties"), "utf8"), originalProps);
    assert.equal(fs.readFileSync(path.join(androidDir, "build.gradle"), "utf8"), originalRoot);
    assert.equal(fs.readFileSync(path.join(androidDir, "app", "build.gradle"), "utf8"), originalApp);
    assert.equal(fs.readFileSync(path.join(androidDir, "app", "proguard-rules.pro"), "utf8"), originalPg);
    assert.equal(fs.existsSync(path.join(androidDir, "app", "debug.keystore")), false);

    // First real run patches all files
    const first = applyGradleNativePatches(dir, {
      config: { sharedDebugKeystore: "keys/debug.keystore" },
    });
    assert.equal(first.changedFiles.length, 5);
    assert.ok(first.appliedPlugins.includes("gradle-perf"));
    assert.ok(first.appliedPlugins.includes("cmake-cache"));
    assert.ok(first.appliedPlugins.includes("page-size-16k"));
    assert.ok(first.appliedPlugins.includes("size-opt"));
    assert.ok(first.appliedPlugins.includes("shared-keystore"));

    const nextProps = fs.readFileSync(path.join(androidDir, "gradle.properties"), "utf8");
    assert.match(nextProps, /^org\.gradle\.jvmargs=.*-XX:\+UseG1GC.*-XX:G1PeriodicGCInterval=60000.*-XX:\+G1PeriodicGCInvokesConcurrent.*-Dkotlin\.daemon\.jvm\.options=autoshutdownIdleSeconds=600,shutdownDelayMilliseconds=1000$/m);
    assert.match(nextProps, /^kotlin\.daemon\.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m -XX:\+UseG1GC -XX:G1PeriodicGCInterval=60000 -XX:\+G1PeriodicGCInvokesConcurrent$/m);
    assert.match(nextProps, /^org\.gradle\.daemon\.idletimeout=600000$/m);
    assert.doesNotMatch(nextProps, /^kotlin\.daemon\.jvm\.options=/m);
    assert.match(nextProps, /org\.gradle\.parallel=true/);
    assert.match(nextProps, /android\.useAndroidX=true/);
    assert.match(nextProps, /android\.enableShrinkResourcesInReleaseBuilds=true/);
    assert.doesNotMatch(nextProps, /warn-on-ignored-problems/);

    const nextRoot = fs.readFileSync(path.join(androidDir, "build.gradle"), "utf8");
    assert.match(nextRoot, /@expo-android-kit-cmake-cache-start/);
    assert.match(nextRoot, /@kerf-16kb-page-size-start/);

    const nextApp = fs.readFileSync(path.join(androidDir, "app", "build.gradle"), "utf8");
    assert.match(nextApp, /providers\.exec/);
    assert.match(nextApp, /@expo-android-kit-app-cmake-cache-start/);
    assert.match(nextApp, /@kerf-app-16kb-page-size-start/);
    assert.match(nextApp, /useLegacyPackaging = false \/\/ @kerf-16kb-uncompressed-jni/);
    assert.match(nextApp, /resourceConfigurations \+= \["en"\]/);
    assert.match(nextApp, /@expo-android-kit-packaging-excludes-start/);

    const nextPg = fs.readFileSync(path.join(androidDir, "app", "proguard-rules.pro"), "utf8");
    assert.match(nextPg, /-assumenosideeffects class android\.util\.Log/);

    // Second real run MUST report zero changed files (strict idempotency)
    const second = applyGradleNativePatches(dir, {
      config: { sharedDebugKeystore: "keys/debug.keystore" },
    });
    assert.deepEqual(second.changedFiles, []);
    assert.equal(second.skippedFiles.length, 5);

    // Direct CLI invocation with --dry-run exits 0
    const adapterPath = path.resolve(__dirname, "..", "templates", "adapter", "gradle-native.cjs");
    const cliRun = spawnSync(process.execPath, [adapterPath, "--dry-run", "--cwd", dir], {
      encoding: "utf8",
    });
    assert.equal(cliRun.status, 0, cliRun.stderr);
    assert.match(cliRun.stdout, /Would update 0 file\(s\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("upsertGradlePropertiesText preserves comments and unrelated keys cleanly", () => {
  const input = "# comment\nfoo=bar\nold=remove\nbaz:qux\n";
  const out = upsertGradlePropertiesText(input, [["foo", "new"], ["added", "1"]], ["old"]);
  assert.equal(out, "# comment\nfoo=new\nbaz:qux\nadded=1\n");
});

test("precommit.cjs discovers phases, respects --skip/--only, and executes real scripts", async () => {
  const dir = makeTempDir("kerf-precommit-");
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify(
        {
          name: "precommit-demo",
          packageManager: "npm@10.0.0",
          scripts: {
            "lint:fix": 'node -e "require(\'fs\').appendFileSync(\'order.log\', \'lint:fix\\n\')"',
            format: 'node -e "require(\'fs\').appendFileSync(\'order.log\', \'format\\n\')"',
            fmt: 'node -e "process.exit(99)"',
            typecheck: 'node -e "console.log(\'types ok\')"',
            lint: 'node -e "console.log(\'lint ok\')"',
            "android:check:strict": 'node -e "console.log(\'strict ok\')"',
            "android:check": 'node -e "process.exit(99)"',
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const plan = discoverPrecommitPlan(dir);
    assert.equal(plan.pm.name, "npm");
    assert.deepEqual(
      plan.phase1.map((s) => s.name),
      ["lint:fix", "format"], // picks format, ignores fmt
    );
    assert.deepEqual(
      plan.phase2.map((s) => s.name),
      ["typecheck", "lint", "android:check:strict"], // prefers android:check:strict over android:check
    );

    const skippedPlan = discoverPrecommitPlan(dir, { skip: ["lint,typecheck"] });
    assert.deepEqual(
      skippedPlan.phase2.map((s) => s.name),
      ["android:check:strict"],
    );
    assert.deepEqual(skippedPlan.skipped.sort(), ["lint", "typecheck"]);

    const onlyPhase1 = discoverPrecommitPlan(dir, { only: "phase1" });
    assert.equal(onlyPhase1.phase1.length, 2);
    assert.equal(onlyPhase1.phase2.length, 0);

    const onlyPhase2 = discoverPrecommitPlan(dir, { only: "phase2" });
    assert.equal(onlyPhase2.phase1.length, 0);
    assert.equal(onlyPhase2.phase2.length, 3);

    // Config override via kerf.json
    fs.writeFileSync(
      path.join(dir, "kerf.json"),
      JSON.stringify({ preferences: { precommit: { phase1: ["format"], phase2: ["lint"] } } }),
      "utf8",
    );
    const cfgPlan = discoverPrecommitPlan(dir);
    assert.equal(cfgPlan.configSource, "kerf.json");
    assert.deepEqual(
      cfgPlan.phase1.map((s) => s.name),
      ["format"],
    );
    assert.deepEqual(
      cfgPlan.phase2.map((s) => s.name),
      ["lint"],
    );
    fs.rmSync(path.join(dir, "kerf.json"));

    // Execute real Phase 1 -> Phase 2 pipeline
    const logs = [];
    let outBuf = "";
    const res = await runPrecommit(dir, {
      logger: (line) => logs.push(line),
      writeStdout: (chunk) => {
        outBuf += chunk;
      },
      writeStderr: () => {},
    });
    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(res.results.length, 5);
    assert.equal(
      fs.readFileSync(path.join(dir, "order.log"), "utf8").trim(),
      "lint:fix\nformat",
    );
    assert.match(outBuf, /types ok/);
    assert.match(outBuf, /lint ok/);
    assert.match(outBuf, /strict ok/);
    assert.match(logs.join("\n"), /=== Summary ===/);
    assert.match(logs.join("\n"), /TOTAL/);
    assert.equal(formatMs(1250), "1.25s");

    // Unsafe script names with Windows cmd.exe metacharacters are rejected
    for (const bad of ["lint&calc", "lint|dir", "a<b>c", "lint^x", "%PATH%", "bang!", "a\nb", "a\rb"]) {
      assert.throws(() => buildRunScriptInvocation("npm", bad), /Unsafe script name/);
    }
    assert.throws(() => buildRunScriptInvocation("npm", ""), /Invalid script name/);
    assert.deepEqual(buildRunScriptInvocation("bun", "typecheck").args, ["run", "typecheck"]);

    // Discovers preferences.precommit from tools/kerf/kerf.json via readKitManifest
    const kitDir = path.join(dir, "tools", "kerf");
    const kitLibDir = path.join(kitDir, "lib");
    fs.mkdirSync(kitLibDir, { recursive: true });
    for (const file of ["config.cjs", "pm.cjs", "precommit.cjs"]) {
      fs.copyFileSync(path.join(__dirname, "../templates/lib", file), path.join(kitLibDir, file));
    }
    fs.writeFileSync(
      path.join(kitDir, "kerf.json"),
      JSON.stringify({ preferences: { precommit: { phase1: ["format"], phase2: ["lint"] } } }),
      "utf8",
    );
    const copiedPrecommit = require(path.join(kitLibDir, "precommit.cjs"));
    const manifestPlan = copiedPrecommit.discoverPrecommitPlan(dir);
    assert.equal(manifestPlan.configSource, "tools/kerf/kerf.json");
    assert.deepEqual(manifestPlan.phase1.map((s) => s.name), ["format"]);
    assert.deepEqual(manifestPlan.phase2.map((s) => s.name), ["lint"]);

    // Dry-run does not execute scripts
    const dryRes = await runPrecommit(dir, {
      dryRun: true,
      logger: () => {},
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.results.length, 0);

    // Phase 1 failure aborts fast before Phase 2
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "fail-fast",
        packageManager: "npm@10.0.0",
        scripts: {
          "lint:fix": 'node -e "process.exit(2)"',
          lint: 'node -e "require(\'fs\').writeFileSync(\'should-not-exist\', \'x\')"',
        },
      }),
      "utf8",
    );
    const failRes = await runPrecommit(dir, {
      logger: () => {},
      writeStdout: () => {},
      writeStderr: () => {},
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.results.length, 1);
    assert.equal(fs.existsSync(path.join(dir, "should-not-exist")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ios.cjs reports unsupported cleanly on non-darwin and parses mocked darwin tools", () => {
  let spawned = false;
  const failSpawn = () => {
    spawned = true;
    throw new Error("Should not spawn on non-darwin");
  };

  for (const platform of ["win32", "linux"]) {
    const info = inspectIosEnvironment({ platform, spawnImpl: failSpawn });
    assert.equal(info.supported, false);
    assert.equal(info.platform, platform);
    assert.match(info.message, /macOS/i);

    const sims = listIosSimulators({ platform, spawnImpl: failSpawn });
    assert.equal(sims.supported, false);
    assert.deepEqual(sims.simulators, []);

    const cleaned = cleanDerivedData({ platform });
    assert.equal(cleaned.supported, false);
    assert.equal(cleaned.cleaned, false);

    assert.equal(runIosCli([], { platform, spawnImpl: failSpawn }), 0);
  }
  assert.equal(spawned, false);

  const dir = makeTempDir("kerf-ios-");
  try {
    const derivedDataDir = path.join(dir, "DerivedData");
    fs.mkdirSync(path.join(derivedDataDir, "MyApp"), { recursive: true });
    fs.writeFileSync(path.join(derivedDataDir, "MyApp", "artifact.bin"), Buffer.alloc(2048, 7));

    const mockSpawn = (cmd, args) => {
      if (cmd === "xcodebuild" && args[0] === "-version") {
        return { status: 0, stdout: "Xcode 16.2\nBuild version 16C5032a\n", stderr: "" };
      }
      if (cmd === "xcrun" && args[0] === "simctl") {
        return {
          status: 0,
          stdout: JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [
                { udid: "AAA-111", name: "iPhone 16 Pro", state: "Booted", isAvailable: true },
                { udid: "BBB-222", name: "Old Device", state: "Shutdown", isAvailable: false },
              ],
            },
          }),
          stderr: "",
        };
      }
      if (cmd === "ccache" && args[0] === "--version") {
        return { status: 0, stdout: "ccache version 4.10.2\n", stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "unexpected command" };
    };

    const env = inspectIosEnvironment({ platform: "darwin", spawnImpl: mockSpawn, derivedDataDir });
    assert.equal(env.supported, true);
    assert.equal(env.xcode.installed, true);
    assert.equal(env.xcode.version, "16.2");
    assert.equal(env.xcode.build, "16C5032a");
    assert.equal(env.simulators.count, 1);
    assert.equal(env.simulators.items[0].name, "iPhone 16 Pro");
    assert.equal(env.simulators.items[0].runtime, "iOS 18.2");
    assert.equal(env.derivedData.exists, true);
    assert.equal(env.derivedData.bytes, 2048);
    assert.equal(env.ccache.available, true);
    assert.equal(env.ccache.version, "4.10.2");

    // Dry-run cleanup keeps files intact
    const dryClean = cleanDerivedData({ platform: "darwin", derivedDataDir, dryRun: true });
    assert.equal(dryClean.cleaned, false);
    assert.equal(dryClean.bytesFreed, 2048);
    assert.equal(fs.existsSync(derivedDataDir), true);

    // Real cleanup removes DerivedData
    const realClean = cleanDerivedData({ platform: "darwin", derivedDataDir });
    assert.equal(realClean.cleaned, true);
    assert.equal(realClean.bytesFreed, 2048);
    assert.equal(fs.existsSync(derivedDataDir), false);

    // Malformed simctl JSON handled gracefully
    const badSims = listIosSimulators({
      platform: "darwin",
      spawnImpl: () => ({ status: 0, stdout: "{not json", stderr: "" }),
    });
    assert.equal(badSims.supported, true);
    assert.deepEqual(badSims.simulators, []);
    assert.match(badSims.error, /parse simctl JSON/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
