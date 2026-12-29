const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const tools = require("../templates/lib/tools.cjs");
const {
  buildCmakeSubprojectsSnippet,
  buildAppCmakeSnippet,
  upsertCmakeBlock,
  upsertAppCmakeBlock,
} = require("../templates/plugin/cmake-cache.cjs");
const { withGradlePerf } = require("../templates/plugin/gradle-perf.cjs");
const { applyGradleNativePatches } = require("../templates/adapter/gradle-native.cjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFakeGradle(androidDir, scriptBody) {
  if (process.platform === "win32") {
    const driverPath = path.join(androidDir, "fake-gradle-driver.js");
    fs.writeFileSync(driverPath, scriptBody, "utf8");
    const batPath = path.join(androidDir, "gradlew.bat");
    fs.writeFileSync(
      batPath,
      `@echo off\r\n"${process.execPath}" "%~dp0fake-gradle-driver.js" %*\r\nexit /b %ERRORLEVEL%\r\n`,
      "utf8",
    );
    return batPath;
  }
  const shPath = path.join(androidDir, "gradlew");
  const driverPath = path.join(androidDir, "fake-gradle-driver.js");
  fs.writeFileSync(driverPath, scriptBody, "utf8");
  fs.writeFileSync(
    shPath,
    `#!/usr/bin/env sh\nexec "${process.execPath}" "${driverPath}" "$@"\n`,
    "utf8",
  );
  fs.chmodSync(shPath, 0o755);
  return shPath;
}

function readJsonl(filePath) {
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test("cmake-cache removes invalid -DCMAKE_CXX_FLAGS_INIT=-fno-pch-timestamp from both blocks", () => {
  const sub = buildCmakeSubprojectsSnippet(1024);
  const app = buildAppCmakeSnippet(1024);
  assert.doesNotMatch(sub, /fno-pch-timestamp/);
  assert.doesNotMatch(sub, /CMAKE_CXX_FLAGS_INIT/);
  assert.doesNotMatch(app, /fno-pch-timestamp/);
  assert.doesNotMatch(app, /CMAKE_CXX_FLAGS_INIT/);
  assert.match(sub, /-DCMAKE_C_COMPILER_LAUNCHER=/);
  assert.match(sub, /-DCMAKE_CXX_COMPILER_LAUNCHER=/);
  assert.match(app, /-DCMAKE_C_COMPILER_LAUNCHER=/);
  assert.match(app, /-DCMAKE_CXX_COMPILER_LAUNCHER=/);

  const rootUpserted = upsertCmakeBlock("allprojects {}\n", 1024);
  const appUpserted = upsertAppCmakeBlock(
    'android {\n  defaultConfig {\n    versionName "1.0.0"\n  }\n}\n',
    1024,
  );
  assert.doesNotMatch(rootUpserted, /fno-pch-timestamp/);
  assert.doesNotMatch(appUpserted, /fno-pch-timestamp/);
  assert.equal(upsertCmakeBlock(rootUpserted, 1024), rootUpserted);
  assert.equal(upsertAppCmakeBlock(appUpserted, 1024), appUpserted);
});

test("gradle-perf and gradle-native do not globally force org.gradle.vfs.watch=true", () => {
  const Module = require("node:module");
  const origLoad = Module._load;
  const propsDefault = [];
  const propsExplicitFalse = [];
  const propsExplicitTrue = [];

  const runWithProps = (targetProps, gradleOpts) => {
    const fakeConfigPlugins = {
      withGradleProperties: (cfg, fn) => fn({ ...cfg, modResults: targetProps }),
      withAppBuildGradle: (cfg) => cfg,
      withProjectBuildGradle: (cfg) => cfg,
    };
    try {
      Module._load = function (request) {
        if (request === "expo/config-plugins") return fakeConfigPlugins;
        return origLoad.apply(this, arguments);
      };
      withGradlePerf({ name: "Demo" }, { gradle: gradleOpts });
    } finally {
      Module._load = origLoad;
    }
    return Object.fromEntries(targetProps.map((p) => [p.key, p.value]));
  };

  assert.equal(runWithProps(propsDefault, {})["org.gradle.vfs.watch"], undefined);
  assert.equal(runWithProps(propsExplicitFalse, { watchFs: false })["org.gradle.vfs.watch"], "false");
  assert.equal(runWithProps(propsExplicitTrue, { watchFs: true })["org.gradle.vfs.watch"], "true");

  const dir = makeTempDir("kerf-vfs-native-");
  try {
    const androidDir = path.join(dir, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    fs.writeFileSync(path.join(androidDir, "gradle.properties"), "android.useAndroidX=true\n", "utf8");
    applyGradleNativePatches(dir, {});
    const patched = fs.readFileSync(path.join(androidDir, "gradle.properties"), "utf8");
    assert.doesNotMatch(patched, /org\.gradle\.vfs\.watch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runGradleWithDiagnostics streams live output, parses tasks/summary/config-cache, measures ccache statslog, and cleans temp raw stats", () => {
  const dir = makeTempDir("kerf-gradle-ok-");
  try {
    const androidDir = path.join(dir, "android with spaces");
    fs.mkdirSync(androidDir, { recursive: true });
    const traceFile = path.join(dir, "logs", "build.jsonl");
    const sentinelIntermediate = path.join(androidDir, "app", ".cxx", "keep.o");
    fs.mkdirSync(path.dirname(sentinelIntermediate), { recursive: true });
    fs.writeFileSync(sentinelIntermediate, "OBJ", "utf8");

    writeFakeGradle(
      androidDir,
      `
const fs = require("node:fs");
const args = process.argv.slice(2);
const statsLog = process.env.CCACHE_STATSLOG;
if (!statsLog) {
  console.error("missing CCACHE_STATSLOG");
  process.exit(9);
}
// Write realistic ccache statslog including source path comments that must never leak.
fs.appendFileSync(statsLog, [
  "# C:\\\\secret\\\\private\\\\repo\\\\src\\\\foo.cpp",
  "direct_cache_hit",
  "local_storage_hit",
  "# /Users/secret/bar.cpp",
  "preprocessed_cache_hit",
  "# /Users/secret/baz.cpp",
  "cache_miss",
  "# /Users/secret/link.o",
  "called_for_link",
  ""
].join("\\n"), "utf8");

// Save received args and private-env check in temp marker inside androidDir for test verification.
fs.writeFileSync(
  require("node:path").join(process.cwd(), "captured-meta.json"),
  JSON.stringify({
    args,
    hasPrivateTrace: Boolean(process.env.KERF_PRIVATE_TRACE_FILE),
    hasPrivateSidecar: Boolean(process.env.KERF_PRIVATE_SIDECAR_FILE),
    hasPrivateEvents: Boolean(process.env.KERF_PRIVATE_SIDECAR_EVENTS),
    statsLogPath: statsLog,
  }),
  "utf8"
);

console.log("\\x1b[32m> Task :app:compileDebugKotlin\\x1b[0m");
console.log("> Task :app:mergeDebugResources FROM-CACHE");
console.log("> Task :app:processDebugManifest UP-TO-DATE");
console.log("> Task C:\\\\Users\\\\secret\\\\not-a-task.cpp");
console.log("Reusing configuration cache.");
console.log("3 actionable tasks: 1 executed, 1 from cache, 1 up-to-date");
`,
    );

    const emitted = [];
    const trace = {
      file: traceFile,
      event(stage, fields) {
        emitted.push({ stage, ...fields });
      },
    };

    const res = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "-PandroidCompilerLauncher=ccache", "-Pnote=a&b"],
      env: {
        ...process.env,
        EAK_GRADLE_WORKERS: "4",
        ANDROID_COMPILER_LAUNCHER: "/opt/bin/ccache",
        SECRET_TOKEN: "super-secret-value-123",
      },
      trace,
      profile: true,
    });

    assert.equal(res.status, 0);
    assert.equal(res.signal, null);
    assert.equal(res.error, undefined);

    // Check args & private env stripping.
    const meta = JSON.parse(fs.readFileSync(path.join(androidDir, "captured-meta.json"), "utf8"));
    assert.ok(meta.args.includes(":app:assembleDebug"));
    assert.ok(meta.args.includes("--profile"));
    assert.ok(meta.args.includes("--max-workers=4"));
    assert.ok(meta.args.includes("-Pnote=a&b"));
    assert.equal(meta.hasPrivateTrace, false);
    assert.equal(meta.hasPrivateSidecar, false);
    assert.equal(meta.hasPrivateEvents, false);

    // Temp raw ccache statslog MUST be deleted after build.
    assert.equal(fs.existsSync(meta.statsLogPath), false);

    // Native intermediate MUST be preserved.
    assert.equal(fs.existsSync(sentinelIntermediate), true);

    // Main process trace.event received start + final summary with exact fields.
    assert.equal(emitted.length, 2);
    assert.equal(emitted[0].stage, "gradle");
    assert.equal(emitted[0].status, "start");
    assert.equal(emitted[0].cache, "ccache");
    assert.equal(emitted[0].profile, "enabled");
    assert.equal(emitted[0].workers, 4);

    const summary = emitted[1];
    assert.equal(summary.stage, "gradle");
    assert.equal(summary.status, "ok");
    assert.equal(summary.cache, "ccache");
    assert.equal(summary.profile, "enabled");
    assert.equal(summary.workers, 4);
    assert.equal(summary.executed, 1);
    assert.equal(summary.fromCache, 1);
    assert.equal(summary.upToDate, 1);
    assert.equal(summary.total, 3);
    assert.equal(summary.ccacheHits, 2);
    assert.equal(summary.ccacheMisses, 1);
    assert.equal(summary.ccacheUncacheable, 1);
    assert.equal(summary.configurationCache, "reused");
    assert.equal(typeof summary.durationMs, "number");
    assert.ok(summary.durationMs >= 0);

    // trace.file received live sanitized JSONL task events matching build-log.cjs v1 schema.
    const jsonlRaw = fs.readFileSync(traceFile, "utf8");
    const jsonl = readJsonl(traceFile);
    assert.ok(
      jsonl.some(
        (e) =>
          e.v === 1 &&
          e.type === "event" &&
          e.stage === "gradle-task" &&
          e.task === ":app:compileDebugKotlin" &&
          e.status === "executed" &&
          typeof e.elapsedMs === "number" &&
          typeof e.deltaMs === "number",
      ),
    );
    assert.ok(jsonl.some((e) => e.stage === "gradle-task" && e.task === ":app:mergeDebugResources" && e.status === "from-cache"));
    assert.ok(jsonl.some((e) => e.stage === "gradle-task" && e.task === ":app:processDebugManifest" && e.status === "up-to-date"));
    assert.doesNotMatch(jsonlRaw, /super-secret-value-123/);
    assert.doesNotMatch(jsonlRaw, /Users\/secret/);
    assert.doesNotMatch(jsonlRaw, /C:\\\\secret/);
    assert.doesNotMatch(jsonlRaw, /not-a-task/);
    assert.doesNotMatch(jsonlRaw, /emulator-/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runGradleWithDiagnostics handles nonzero exit, sanitizes raw errors/serials/paths, and replays sidecar events when trace.file is absent", () => {
  const dir = makeTempDir("kerf-gradle-fail-");
  try {
    const androidDir = path.join(dir, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    writeFakeGradle(
      androidDir,
      `
console.log("> Task :app:compileDebugKotlin");
console.log("> Task :app:compileDebugKotlin FAILED");
console.error("FAILURE: Build failed with an exception.");
console.error("ERROR at /Users/alice/secret/App.kt:42 device=R5CR1234567 TOKEN=ghp_supersecret");
process.exit(2);
`,
    );

    const events = [];
    const res = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "--max-workers=2"],
      env: {
        ...process.env,
        EAK_GRADLE_WORKERS: "invalid-zero",
        API_KEY: "do-not-leak-me",
      },
      trace: {
        event(stage, fields) {
          events.push({ stage, ...fields });
        },
      },
    });

    assert.equal(res.status, 2);
    assert.equal(res.signal, null);
    assert.ok(events.some((e) => e.status === "start" && e.workers === 2));
    assert.ok(events.some((e) => e.stage === "gradle-task" && e.status === "failed" && e.task === ":app:compileDebugKotlin"));
    const finalEvent = events[events.length - 1];
    assert.equal(finalEvent.status, "error");
    assert.equal(finalEvent.reason, "task-failed");
    assert.equal(finalEvent.workers, 2);

    const serialized = JSON.stringify(events);
    assert.doesNotMatch(serialized, /alice\/secret/);
    assert.doesNotMatch(serialized, /R5CR1234567/);
    assert.doesNotMatch(serialized, /ghp_supersecret/);
    assert.doesNotMatch(serialized, /do-not-leak-me/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runGradleWithDiagnostics respects existing --watch-fs/--no-watch-fs and retries once with --no-watch-fs on watcher error", () => {
  const dir = makeTempDir("kerf-gradle-watchfs-");
  try {
    const androidDir = path.join(dir, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    writeFakeGradle(
      androidDir,
      `
const args = process.argv.slice(2);
const hasNoWatchFs = args.includes("--no-watch-fs");
const hasWatchFs = args.includes("--watch-fs");
require("node:fs").appendFileSync(
  require("node:path").join(process.cwd(), "attempts.log"),
  JSON.stringify({ args }) + "\\n",
  "utf8"
);
if (!hasNoWatchFs && !hasWatchFs) {
  console.error("NativeException: Couldn't add watch, error = 1 (ERROR_INVALID_FUNCTION)");
  process.exit(1);
}
console.log("Watching the file system is disabled");
console.log("1 actionable task: 1 executed");
process.exit(0);
`,
    );

    const traceFile = path.join(dir, "watch.jsonl");
    const events = [];
    const res = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug"],
      env: { ...process.env, EAK_GRADLE_WORKERS: "0" },
      trace: {
        file: traceFile,
        event(stage, fields) {
          events.push({ stage, ...fields });
        },
      },
    });

    assert.equal(res.status, 0);
    const attempts = fs
      .readFileSync(path.join(androidDir, "attempts.log"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));

    if (tools.isDevDrivePath(androidDir)) {
      // On ReFS temp dir, --no-watch-fs is injected proactively on attempt 1.
      assert.equal(attempts.length, 1);
      assert.ok(attempts[0].args.includes("--no-watch-fs"));
    } else {
      // On non-ReFS temp dir, fallback retries once with --no-watch-fs.
      assert.equal(attempts.length, 2);
      assert.ok(!attempts[0].args.includes("--no-watch-fs"));
      assert.ok(attempts[1].args.includes("--no-watch-fs"));
      assert.ok(events.some((e) => e.status === "retry" && e.reason === "watch-fs-fallback"));
    }
    const finalEvent = events[events.length - 1];
    assert.equal(finalEvent.status, "ok");
    assert.equal(finalEvent.watchFs, false);
    assert.equal(finalEvent.workers, undefined);

    // Explicit --watch-fs must be respected (no auto --no-watch-fs injected).
    fs.rmSync(path.join(androidDir, "attempts.log"), { force: true });
    const explicitRes = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "--watch-fs"],
      env: process.env,
    });
    assert.equal(explicitRes.status, 0);
    const explicitAttempts = fs
      .readFileSync(path.join(androidDir, "attempts.log"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l));
    assert.equal(explicitAttempts.length, 1);
    assert.ok(explicitAttempts[0].args.includes("--watch-fs"));
    assert.ok(!explicitAttempts[0].args.includes("--no-watch-fs"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runGradleWithDiagnostics respects existing --max-workers and handles trace.file-only mode", () => {
  const dir = makeTempDir("kerf-gradle-fileonly-");
  try {
    const androidDir = path.join(dir, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    const traceFile = path.join(dir, "only.jsonl");
    writeFakeGradle(
      androidDir,
      `
const args = process.argv.slice(2);
if (args.filter((a) => a.startsWith("--max-workers")).length !== 1) process.exit(7);
console.log("> Task :app:clean UP-TO-DATE");
console.log("Configuration cache entry stored.");
console.log("1 actionable task: 1 up-to-date");
`,
    );

    const res = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:clean", "--max-workers=3", "--no-watch-fs"],
      env: { ...process.env, EAK_GRADLE_WORKERS: "8" },
      trace: { file: traceFile },
    });
    assert.equal(res.status, 0);

    const lines = readJsonl(traceFile);
    assert.ok(lines.some((e) => e.status === "start" && e.workers === 3 && e.watchFs === false));
    assert.ok(lines.some((e) => e.status === "up-to-date" && e.task === ":app:clean"));
    assert.ok(
      lines.some(
        (e) =>
          e.status === "ok" &&
          e.workers === 3 &&
          e.upToDate === 1 &&
          e.total === 1 &&
          e.configurationCache === "stored",
      ),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tools.cjs wrapper works under Bun if available", (t) => {
  const bunCheck = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (bunCheck.status !== 0) {
    t.skip("bun not installed");
    return;
  }

  const dir = makeTempDir("kerf-gradle-bun-");
  try {
    const androidDir = path.join(dir, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    const traceFile = path.join(dir, "bun.jsonl");
    writeFakeGradle(
      androidDir,
      `
console.log("> Task :app:compileDebugJavaWithJavac FROM-CACHE");
console.log("1 actionable task: 1 from cache");
`,
    );
    const toolsPath = path.resolve(__dirname, "..", "templates", "lib", "tools.cjs");
    const runner = `
const tools = require(${JSON.stringify(toolsPath)});
const res = tools.runGradleWithDiagnostics({
  androidDir: ${JSON.stringify(androidDir)},
  args: [":app:compileDebugJavaWithJavac", "--no-watch-fs"],
  trace: { file: ${JSON.stringify(traceFile)} },
});
if (res.status !== 0) process.exit(1);
`;
    const run = spawnSync("bun", ["--no-env-file", "-e", runner], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const events = readJsonl(traceFile);
    assert.ok(events.some((e) => e.stage === "gradle-task" && e.task === ":app:compileDebugJavaWithJavac" && e.status === "from-cache"));
    assert.ok(events.some((e) => e.stage === "gradle" && e.status === "ok" && e.fromCache === 1 && e.total === 1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

if (process.platform === "win32") {
  test("Windows getVolumeFileSystem detects ReFS on E: drive when present and NTFS on C:", () => {
    if (fs.existsSync("C:\\")) {
      const cFs = tools.getVolumeFileSystem("C:\\");
      assert.equal(cFs, "NTFS");
    }
    if (fs.existsSync("E:\\")) {
      const eFs = tools.getVolumeFileSystem("E:\\");
      assert.equal(eFs, "ReFS");
      assert.equal(tools.isDevDrivePath("E:\\"), true);
    }
  });
}

test("runGradleWithDiagnostics integrates cleanly with build-log.cjs startBuild/readBuildLogs", () => {
  const buildLog = require("../templates/lib/build-log.cjs");
  const dir = makeTempDir("kerf-gradle-buildlog-");
  const prevCache = process.env.EAK_CACHE_DIR;
  process.env.EAK_CACHE_DIR = path.join(dir, "cache");
  try {
    const projectRoot = path.join(dir, "project");
    const androidDir = path.join(projectRoot, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "package.json"), JSON.stringify({ name: "demo-app" }), "utf8");
    writeFakeGradle(
      androidDir,
      `
console.log("> Task :app:compileDebugKotlin");
console.log("> Task :app:mergeDebugResources FROM-CACHE");
console.log("Reusing configuration cache.");
console.log("2 actionable tasks: 1 executed, 1 from cache");
const io = require('node:fs');
io.mkdirSync('build/reports/profile', { recursive: true });
io.writeFileSync('build/reports/profile/profile-2026-12-29-15-39-53.html',
  '<td>Configuring Projects</td><td class="numeric">0.123s</td>' +
  '<td class="indentPath">:rn:buildCMakeDebug[arm64-v8a]</td><td class="numeric">1m2.500s</td>');
`,
    );

    const trace = buildLog.startBuild(projectRoot, "build:apk");
    const res = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "--no-watch-fs"],
      trace,
      profile: true,
    });
    assert.equal(res.status, 0);
    trace.finish("success");

    const logs = buildLog.readBuildLogs(projectRoot);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].outcome, "success");
    assert.equal(logs[0].malformedLines, 0);
    assert.equal(logs[0].gradleTasks.total, 2);
    assert.equal(logs[0].gradleTasks.executed, 1);
    assert.equal(logs[0].gradleTasks.fromCache, 1);
    assert.equal(logs[0].cache.configurationCache, "reused");
    assert.equal(logs[0].cache.watchFs, false);
    assert.equal(logs[0].gradleTasks.slowest[0].task, ":rn:buildCMakeDebug[arm64-v8a]");
    assert.equal(logs[0].gradleTasks.slowest[0].durationMs, 62500);
    assert.ok(logs[0].slowStages.some(s => s.stage === "gradle-configuration" && s.durationMs === 123));
    assert.equal(typeof logs[0].workers, "number");
    assert.equal(typeof logs[0].nativeConcurrency, "number");
    assert.equal(typeof logs[0].ninjaJobs, "number");
    assert.equal(typeof logs[0].ninjaLinkJobs, "number");
  } finally {
    if (prevCache === undefined) delete process.env.EAK_CACHE_DIR;
    else process.env.EAK_CACHE_DIR = prevCache;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("computeAdaptiveConcurrency scales across machine profiles, rebalances overrides, and honors opt-outs", () => {
  const GiB = 1024 ** 3;
  const profiles = [
    {
      name: "4T x64 / 8GB",
      host: { logicalCpus: 4, totalMemBytes: 8 * GiB, arch: "x64" },
      expected: { gradleWorkers: 2, nativeConcurrency: 1, ninjaCompileJobs: 2, ninjaLinkJobs: 1 },
    },
    {
      name: "8T x64 / 23.6GB",
      host: { logicalCpus: 8, totalMemBytes: 23.6 * GiB, arch: "x64" },
      expected: { gradleWorkers: 6, nativeConcurrency: 1, ninjaCompileJobs: 6, ninjaLinkJobs: 2 },
    },
    {
      name: "12C arm64 / 18GB",
      host: { logicalCpus: 12, totalMemBytes: 18 * GiB, arch: "arm64" },
      expected: { gradleWorkers: 4, nativeConcurrency: 1, ninjaCompileJobs: 9, ninjaLinkJobs: 2 },
    },
    {
      name: "16T x64 / 32GB",
      host: { logicalCpus: 16, totalMemBytes: 32 * GiB, arch: "x64" },
      expected: { gradleWorkers: 9, nativeConcurrency: 2, ninjaCompileJobs: 6, ninjaLinkJobs: 2 },
    },
    {
      name: "32T x64 / 64GB",
      host: { logicalCpus: 32, totalMemBytes: 64 * GiB, arch: "x64" },
      expected: { gradleWorkers: 12, nativeConcurrency: 3, ninjaCompileJobs: 8, ninjaLinkJobs: 2 },
    },
  ];

  for (const p of profiles) {
    const res = tools.computeAdaptiveConcurrency({}, p.host);
    assert.equal(res.gradleWorkers, p.expected.gradleWorkers, `${p.name} gradleWorkers`);
    assert.equal(res.nativeConcurrency, p.expected.nativeConcurrency, `${p.name} nativeConcurrency`);
    assert.equal(res.ninjaCompileJobs, p.expected.ninjaCompileJobs, `${p.name} ninjaCompileJobs`);
    assert.equal(res.ninjaLinkJobs, p.expected.ninjaLinkJobs, `${p.name} ninjaLinkJobs`);
  }

  // Overriding EAK_NATIVE_CONCURRENCY=2 rebalances per-Ninja compile jobs automatically.
  const rebalanced = tools.computeAdaptiveConcurrency(
    { EAK_NATIVE_CONCURRENCY: "2" },
    { logicalCpus: 8, totalMemBytes: 23.6 * GiB, arch: "x64" },
  );
  assert.equal(rebalanced.nativeConcurrency, 2);
  assert.equal(rebalanced.ninjaCompileJobs, 3);
  assert.equal(rebalanced.ninjaLinkJobs, 1);

  // Explicit per-knob positive overrides win without disabling other knobs.
  const custom = tools.computeAdaptiveConcurrency(
    { EAK_GRADLE_WORKERS: "5", EAK_NINJA_JOBS: "7", EAK_NINJA_LINK_JOBS: "3" },
    { logicalCpus: 8, totalMemBytes: 23.6 * GiB, arch: "x64" },
  );
  assert.equal(custom.gradleWorkers, 5);
  assert.equal(custom.nativeConcurrency, 1);
  assert.equal(custom.ninjaCompileJobs, 7);
  assert.equal(custom.ninjaLinkJobs, 3);

  // Individual opt-outs ("0" / "off") and global EAK_CONCURRENCY=off.
  const offOne = tools.computeAdaptiveConcurrency(
    { EAK_GRADLE_WORKERS: "0", EAK_NINJA_JOBS: "off" },
    { logicalCpus: 8, totalMemBytes: 23.6 * GiB, arch: "x64" },
  );
  assert.equal(offOne.gradleWorkers, null);
  assert.equal(offOne.disabled.gradleWorkers, true);
  assert.equal(offOne.nativeConcurrency, 1);
  assert.equal(offOne.ninjaCompileJobs, null);
  assert.equal(offOne.disabled.ninjaCompileJobs, true);
  assert.equal(offOne.ninjaLinkJobs, 2);

  const globalOff = tools.computeAdaptiveConcurrency(
    { EAK_CONCURRENCY: "off", EAK_NINJA_LINK_JOBS: "1" },
    { logicalCpus: 16, totalMemBytes: 32 * GiB, arch: "x64" },
  );
  assert.equal(globalOff.gradleWorkers, null);
  assert.equal(globalOff.nativeConcurrency, null);
  assert.equal(globalOff.ninjaCompileJobs, null);
  assert.equal(globalOff.ninjaLinkJobs, 1);
  assert.equal(globalOff.disabled.gradleWorkers, true);
  assert.equal(globalOff.disabled.nativeConcurrency, true);
  assert.equal(globalOff.disabled.ninjaCompileJobs, true);
  assert.equal(globalOff.disabled.ninjaLinkJobs, false);
});

test("cmake-cache emits BuildService limiter and CMAKE_JOB_POOLS idempotently without fno-pch-timestamp", () => {
  const sub = buildCmakeSubprojectsSnippet(1024);
  const app = buildAppCmakeSnippet(1024);

  assert.match(sub, /abstract class KerfNativeBuildService/);
  assert.match(sub, /kerfNativeBuildLimiter/);
  assert.match(sub, /usesService\(kerfNativeBuildLimiter\)/);
  assert.match(sub, /CMAKE_JOB_POOLS=/);
  assert.match(sub, /CMAKE_JOB_POOL_COMPILE=compile/);
  assert.match(sub, /CMAKE_JOB_POOL_LINK=link/);
  assert.match(sub, /EAK_CONCURRENCY/);
  assert.doesNotMatch(sub, /fno-pch-timestamp/);

  assert.match(app, /CMAKE_JOB_POOLS=/);
  assert.match(app, /CMAKE_JOB_POOL_COMPILE=compile/);
  assert.match(app, /CMAKE_JOB_POOL_LINK=link/);
  assert.match(app, /EAK_CONCURRENCY/);
  assert.doesNotMatch(app, /fno-pch-timestamp/);

  const rootUpserted = upsertCmakeBlock("allprojects {}\n", 1024);
  assert.equal(upsertCmakeBlock(rootUpserted, 1024), rootUpserted);
  const appUpserted = upsertAppCmakeBlock(
    'android {\n  defaultConfig {\n    versionName "1.0.0"\n  }\n}\n',
    1024,
  );
  assert.equal(upsertAppCmakeBlock(appUpserted, 1024), appUpserted);
});

test("runGradleWithDiagnostics forwards adaptive concurrency args, honors opt-outs, respects explicit props, and prints summary in history", () => {
  const buildLog = require("../templates/lib/build-log.cjs");
  const dir = makeTempDir("kerf-gradle-concurrency-");
  const prevCache = process.env.EAK_CACHE_DIR;
  process.env.EAK_CACHE_DIR = path.join(dir, "cache");
  try {
    const projectRoot = path.join(dir, "app");
    const androidDir = path.join(projectRoot, "android");
    fs.mkdirSync(androidDir, { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "package.json"), JSON.stringify({ name: "conc-app" }), "utf8");
    writeFakeGradle(
      androidDir,
      `
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync("args.json", JSON.stringify(args), "utf8");
console.log("1 actionable task: 1 executed");
`,
    );

    const expectedAuto = tools.computeAdaptiveConcurrency({});
    const trace = buildLog.startBuild(projectRoot, "run");
    const autoRes = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "--no-watch-fs"],
      env: { ...process.env },
      trace,
    });
    assert.equal(autoRes.status, 0);
    trace.finish("success");

    const autoArgs = JSON.parse(fs.readFileSync(path.join(androidDir, "args.json"), "utf8"));
    assert.ok(autoArgs.includes(`--max-workers=${expectedAuto.gradleWorkers}`));
    assert.ok(autoArgs.includes(`-PandroidNativeBuildConcurrency=${expectedAuto.nativeConcurrency}`));
    assert.ok(autoArgs.includes(`-PandroidCmakeCompileJobs=${expectedAuto.ninjaCompileJobs}`));
    assert.ok(autoArgs.includes(`-PandroidCmakeLinkJobs=${expectedAuto.ninjaLinkJobs}`));
    assert.ok(autoArgs.every((a) => !a.includes(";")));

    const logs = buildLog.readBuildLogs(projectRoot);
    assert.equal(logs[0].workers, expectedAuto.gradleWorkers);
    assert.equal(logs[0].nativeConcurrency, expectedAuto.nativeConcurrency);
    assert.equal(logs[0].ninjaJobs, expectedAuto.ninjaCompileJobs);
    assert.equal(logs[0].ninjaLinkJobs, expectedAuto.ninjaLinkJobs);

    const origLog = console.log;
    const printed = [];
    console.log = (...items) => printed.push(items.join(" "));
    try {
      buildLog.printHistory(projectRoot, { flags: new Set(["--last"]), positionals: ["history"] });
    } finally {
      console.log = origLog;
    }
    const summaryText = printed.join("\n");
    assert.match(
      summaryText,
      new RegExp(
        `workers=${expectedAuto.gradleWorkers} \\| native=${expectedAuto.nativeConcurrency} \\| ninja=${expectedAuto.ninjaCompileJobs}/${expectedAuto.ninjaLinkJobs}`,
      ),
    );

    // Opt-out via EAK_CONCURRENCY=off emits =0 props and omits --max-workers.
    const offRes = tools.runGradleWithDiagnostics({
      androidDir,
      args: [":app:assembleDebug", "--no-watch-fs"],
      env: { ...process.env, EAK_CONCURRENCY: "off" },
    });
    assert.equal(offRes.status, 0);
    const offArgs = JSON.parse(fs.readFileSync(path.join(androidDir, "args.json"), "utf8"));
    assert.ok(!offArgs.some((a) => a.startsWith("--max-workers")));
    assert.ok(offArgs.includes("-PandroidNativeBuildConcurrency=0"));
    assert.ok(offArgs.includes("-PandroidCmakeCompileJobs=0"));
    assert.ok(offArgs.includes("-PandroidCmakeLinkJobs=0"));

    // Explicit -P props are respected and never duplicated.
    const explicitRes = tools.runGradleWithDiagnostics({
      androidDir,
      args: [
        ":app:assembleDebug",
        "--no-watch-fs",
        "--max-workers=3",
        "-PandroidNativeBuildConcurrency=2",
        "-PandroidCmakeCompileJobs=4",
        "-PandroidCmakeLinkJobs=1",
      ],
      env: { ...process.env, EAK_GRADLE_WORKERS: "9", EAK_NATIVE_CONCURRENCY: "5" },
    });
    assert.equal(explicitRes.status, 0);
    const explicitArgs = JSON.parse(fs.readFileSync(path.join(androidDir, "args.json"), "utf8"));
    assert.equal(explicitArgs.filter((a) => a.startsWith("--max-workers")).length, 1);
    assert.equal(explicitArgs.filter((a) => a.startsWith("-PandroidNativeBuildConcurrency=")).length, 1);
    assert.equal(explicitArgs.filter((a) => a.startsWith("-PandroidCmakeCompileJobs=")).length, 1);
    assert.equal(explicitArgs.filter((a) => a.startsWith("-PandroidCmakeLinkJobs=")).length, 1);
    assert.ok(explicitArgs.includes("-PandroidNativeBuildConcurrency=2"));
    assert.ok(explicitArgs.includes("-PandroidCmakeCompileJobs=4"));
    assert.ok(explicitArgs.includes("-PandroidCmakeLinkJobs=1"));
  } finally {
    if (prevCache === undefined) delete process.env.EAK_CACHE_DIR;
    else process.env.EAK_CACHE_DIR = prevCache;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("invalidateStaleAutolinkingCache clears RN autolinking.json pointing at removed node_modules layouts", () => {
  const dir = makeTempDir("kerf-autolinking-");
  try {
    const androidDir = path.join(dir, "android");
    const cacheDir = path.join(androidDir, "build", "generated", "autolinking");
    const cacheFile = path.join(cacheDir, "autolinking.json");
    const freshRnRoot = path.join(dir, "node_modules", "react-native");
    fs.mkdirSync(path.join(freshRnRoot, "android"), { recursive: true });
    const staleWorklets = path.join(
      dir,
      "node_modules",
      ".pnpm",
      "react-native-worklets@0.13._deadbeef",
      "node_modules",
      "react-native-worklets",
    );
    const staleConfig = {
      reactNativePath: freshRnRoot,
      dependencies: {
        "react-native-worklets": {
          root: staleWorklets,
          platforms: { android: { sourceDir: path.join(staleWorklets, "android") } },
        },
      },
    };

    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(staleConfig), "utf8");
    fs.writeFileSync(path.join(cacheDir, "package.json.sha"), "deadbeef", "utf8");

    const warnings = [];
    const res = tools.invalidateStaleAutolinkingCache(androidDir, {
      logger: { warn: (msg) => warnings.push(msg) },
    });
    assert.equal(res.invalidated, true);
    assert.equal(res.reason, "stale-paths");
    assert.ok(res.missing.includes(staleWorklets));
    assert.ok(res.missing.includes(path.join(staleWorklets, "android")));
    assert.equal(fs.existsSync(cacheDir), false);
    assert.match(warnings.join("\n"), /Cleared stale autolinking cache/);

    // Fresh caches referencing existing node_modules are preserved.
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({
        reactNativePath: freshRnRoot,
        dependencies: {
          demo: { root: dir, platforms: { android: { sourceDir: androidDir } } },
        },
      }),
      "utf8",
    );
    const fresh = tools.invalidateStaleAutolinkingCache(androidDir, {
      logger: { warn: () => { throw new Error("fresh cache must not warn"); } },
    });
    assert.equal(fresh.invalidated, false);
    assert.equal(fresh.reason, "fresh");
    assert.equal(fs.existsSync(cacheFile), true);

    // Missing, malformed, and cleanup-error cases are handled without throwing.
    fs.rmSync(cacheDir, { recursive: true, force: true });
    assert.equal(tools.invalidateStaleAutolinkingCache(androidDir).reason, "missing");
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, "{not json", "utf8");
    assert.equal(tools.invalidateStaleAutolinkingCache(androidDir).reason, "unreadable");

    // runGradleWithDiagnostics performs the invalidation before launching Gradle.
    const fakeAndroid = path.join(dir, "fake-android");
    const fakeCacheDir = path.join(fakeAndroid, "build", "generated", "autolinking");
    fs.mkdirSync(fakeCacheDir, { recursive: true });
    fs.writeFileSync(path.join(fakeCacheDir, "autolinking.json"), JSON.stringify(staleConfig), "utf8");
    writeFakeGradle(
      fakeAndroid,
      'require("node:fs").writeFileSync(require("node:path").join(__dirname, "ran.txt"), "ok");',
    );
    const prevWarn = console.warn;
    console.warn = () => {};
    try {
      const gradleRes = tools.runGradleWithDiagnostics({
        androidDir: fakeAndroid,
        args: [":app:tasks", "--no-watch-fs"],
        env: { ...process.env },
      });
      assert.equal(gradleRes.status, 0);
    } finally {
      console.warn = prevWarn;
    }
    assert.equal(fs.existsSync(fakeCacheDir), false);
    assert.equal(fs.existsSync(path.join(fakeAndroid, "ran.txt")), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
