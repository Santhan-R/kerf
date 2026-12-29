const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  DEFAULT_MAX_LOGS,
  getProjectId,
  getBuildLogsDir,
  sanitizeFields,
  sanitizeCommand,
  readBuildLogs,
  startBuild,
  printHistory,
} = require("../templates/lib/build-log.cjs");
const { MODULES } = require("../src/registry");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function captureConsoleLog(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    const result = fn();
    return { result, output: lines.join("\n") };
  } finally {
    console.log = orig;
  }
}

function readJsonlLines(filePath) {
  return fs
    .readFileSync(filePath, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function writeSyntheticProject(root, { name = "@demo/my-app", gradleVersion = "8.10.2", rnVersion = "0.79.5", expoVersion = "53.0.4", agpVersion = "8.7.2", kotlinVersion = "2.0.21" } = {}) {
  fs.mkdirSync(path.join(root, "node_modules", "react-native"), { recursive: true });
  fs.mkdirSync(path.join(root, "node_modules", "expo"), { recursive: true });
  fs.mkdirSync(path.join(root, "android", "gradle", "wrapper"), { recursive: true });

  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name }, null, 2));
  fs.writeFileSync(path.join(root, "node_modules", "react-native", "package.json"), JSON.stringify({ version: rnVersion }));
  fs.writeFileSync(path.join(root, "node_modules", "expo", "package.json"), JSON.stringify({ version: expoVersion }));
  fs.writeFileSync(
    path.join(root, "android", "gradle", "wrapper", "gradle-wrapper.properties"),
    `distributionUrl=https\\://services.gradle.org/distributions/gradle-${gradleVersion}-bin.zip\n`,
  );
  fs.writeFileSync(
    path.join(root, "android", "build.gradle"),
    [
      "buildscript {",
      "  ext {",
      `    kotlinVersion = "${kotlinVersion}"`,
      "  }",
      "  dependencies {",
      `    classpath("com.android.tools.build:gradle:${agpVersion}")`,
      "  }",
      "}",
      "",
    ].join("\n"),
  );
}

test("build-log.cjs is registered in android-cli module", () => {
  assert.ok(MODULES["android-cli"].files.includes("lib/build-log.cjs"));
});

test("same-named checkouts in one cache keep separate histories, including early CLI failures", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kerf-separation-"));
  try {
    const cli = path.resolve(__dirname, "../templates/cli.cjs");
    const env = { ...process.env, APP_ENV: "unconfigured", EAK_CACHE_DIR: path.join(root, "cache") };
    const invoke = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {
      cwd, env, encoding: "utf8", timeout: 10000,
    });
    const projects = ["first", "second"].map((name) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "same-name" }));
      return dir;
    });
    const history = (dir) => JSON.parse(invoke(dir, "history", "--json").stdout);
    for (const dir of projects) {
      assert.equal(history(dir).count, 0);
      const fail = invoke(dir, "apk", "--aab", "--require-env");
      assert.equal(fail.status, 1, fail.stderr);
    }
    const [first, second] = projects.map(history);
    assert.notEqual(first.logDir, second.logDir);
    for (const data of [first, second]) {
      assert.equal(data.count, 1);
      assert.equal(data.builds[0].command, "aab");
      assert.equal(data.builds[0].outcome, "failed");
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("startBuild stores JSONL outside repo under EAK_CACHE_DIR, announces path, records versions, and tracks elapsed/delta timing", () => {
  const repoDir = makeTempDir("kerf-blog-repo-");
  const cacheDir = makeTempDir("kerf-blog-cache-");
  try {
    writeSyntheticProject(repoDir);

    withEnv({ EAK_CACHE_DIR: cacheDir }, () => {
      const { result: trace, output } = captureConsoleLog(() =>
        startBuild(repoDir, "apk --aab"),
      );

      assert.ok(path.isAbsolute(trace.file));
      assert.ok(trace.file.startsWith(path.join(cacheDir, "build-logs")));
      assert.ok(!trace.file.startsWith(repoDir));
      assert.ok(output.includes(trace.file), "startBuild must announce log path in terminal");
      assert.ok(fs.existsSync(trace.file));

      trace.event("prebuild", {
        status: "skipped",
        reason: "fingerprint-match",
        flavor: "dev",
        abi: "arm64-v8a",
        buildType: "release",
        fingerprint: "a1b2c3d4e5f60708",
        changed: ["app.json", "gradle.properties", "@expo/fingerprint"],
      });

      trace.event("gradle-task", {
        task: ":app:assembleRelease",
        status: "executed",
        durationMs: 1234,
      });

      trace.event("gradle", {
        status: "ok",
        cache: "ccache",
        profile: "release",
        workers: 4,
        executed: 12,
        fromCache: 30,
        upToDate: 58,
        total: 100,
        ccacheHits: 90,
        ccacheMisses: 10,
        ccacheUncacheable: 2,
        watchFs: false,
        configurationCache: true,
        durationMs: 4500,
      });

      trace.finish("success");
      // Idempotent repeat finish calls must not append extra lines.
      trace.finish("failed");
      trace.finish("interrupted");

      const lines = readJsonlLines(trace.file);
      assert.equal(lines.length, 5); // start + 3 events + 1 finish

      const [start, ev1, ev2, ev3, finish] = lines;
      assert.equal(start.type, "start");
      assert.equal(start.command, "apk --aab");
      assert.equal(start.projectId, getProjectId(repoDir));
      assert.equal(start.os.platform, process.platform);
      assert.equal(start.os.arch, process.arch);
      assert.ok(start.runtime.name === "node" || start.runtime.name === "bun");
      assert.equal(start.versions.gradle, "8.10.2");
      assert.equal(start.versions.reactNative, "0.79.5");
      assert.equal(start.versions.expo, "53.0.4");
      assert.equal(start.versions.agp, "8.7.2");
      assert.equal(start.versions.kotlin, "2.0.21");

      assert.equal(ev1.stage, "prebuild");
      assert.equal(typeof ev1.elapsedMs, "number");
      assert.equal(typeof ev1.deltaMs, "number");
      assert.deepEqual(ev1.changed, ["app.json", "gradle.properties", "@expo/fingerprint"]);

      assert.equal(ev2.stage, "gradle-task");
      assert.equal(ev2.task, ":app:assembleRelease");
      assert.equal(ev2.status, "executed");
      assert.equal(ev2.durationMs, 1234);

      assert.equal(ev3.stage, "gradle");
      assert.equal(ev3.workers, 4);
      assert.equal(ev3.ccacheHits, 90);
      assert.equal(ev3.watchFs, false);
      assert.equal(ev3.configurationCache, true);
      assert.ok(ev3.elapsedMs >= ev2.elapsedMs);
      assert.ok(ev2.elapsedMs >= ev1.elapsedMs);

      assert.equal(finish.type, "finish");
      assert.equal(finish.outcome, "success");
      assert.ok(finish.elapsedMs >= ev3.elapsedMs);
    });
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("strict privacy & field sanitization strips hostnames, env vars, raw paths, device IDs, raw errors, and unknown keys", () => {
  const repoDir = makeTempDir("kerf-blog-priv-");
  const cacheDir = makeTempDir("kerf-blog-priv-cache-");
  const fakeSecret = "super_secret_token_9f8e7d6c";
  const host = os.hostname();
  const deviceSerial = "192.168.1.42:5555";

  try {
    withEnv({ EAK_CACHE_DIR: cacheDir, KERF_TEST_SECRET: fakeSecret }, () => {
      const sanitized = sanitizeFields({
        // Allowed valid
        status: "ok",
        reason: "cache-hit",
        flavor: "prod",
        abi: "arm64-v8a",
        buildType: "release",
        fingerprint: "DEADBEEF12345678",
        changed: [
          "app.json",
          "android/build.gradle",
          "@expo/config",
          "C:\\Users\\Alice\\secret\\app.json",
          "/home/alice/repo/package.json",
          "\\\\server\\share\\file",
          "../outside/file",
          "https://evil.example.com/token?x=1",
          "alice@example.com",
          "emulator-5554",
          deviceSerial,
          fakeSecret,
          "bad value with spaces",
        ],
        task: ":foo:bar",
        workers: 8.4,
        watchFs: false,
        configurationCache: "reused",
        durationMs: 250,
        // Disallowed keys that must be dropped
        hostname: host,
        env: { KERF_TEST_SECRET: fakeSecret },
        device: deviceSerial,
        deviceId: "emulator-5554",
        serial: deviceSerial,
        path: repoDir,
        cwd: repoDir,
        error: `Error: ENOENT ${repoDir}\\secret.txt`,
        stack: "at Object.<anonymous> (/secret/path.js:1:1)",
        stdout: "RAW GRADLE LOG LINE",
        stderr: "FAILURE: Build failed with an exception",
        secret: fakeSecret,
        extra: "nope",
      });

      assert.deepEqual(Object.keys(sanitized).sort(), [
        "abi",
        "buildType",
        "changed",
        "configurationCache",
        "durationMs",
        "fingerprint",
        "flavor",
        "reason",
        "status",
        "task",
        "watchFs",
        "workers",
      ]);
      assert.equal(sanitized.fingerprint, "deadbeef12345678");
      assert.equal(sanitized.workers, 8);
      // Note: fakeSecret has only [a-z0-9_] so let's verify paths/URLs/emails/serials were dropped!
      assert.ok(!sanitized.changed.some((x) => x.includes("Users")));
      assert.ok(!sanitized.changed.some((x) => x.includes("/home/")));
      assert.ok(!sanitized.changed.some((x) => x.includes("server")));
      assert.ok(!sanitized.changed.some((x) => x.includes("..")));
      assert.ok(!sanitized.changed.some((x) => x.includes("https://")));
      assert.ok(!sanitized.changed.some((x) => x.includes("alice@")));
      assert.ok(!sanitized.changed.some((x) => x.includes("emulator-5554")));
      assert.ok(!sanitized.changed.includes(deviceSerial));
      assert.ok(!sanitized.changed.some((x) => x.includes(" ")));
      assert.ok(sanitized.changed.includes("app.json"));
      assert.ok(sanitized.changed.includes("android/build.gradle"));
      assert.ok(sanitized.changed.includes("@expo/config"));

      // Reject dangerous values even inside allowed fields
      assert.deepEqual(
        sanitizeFields({
          reason: `Error: ENOENT ${repoDir}`,
          status: deviceSerial,
          task: deviceSerial,
          abi: "arm64;rm -rf /",
          fingerprint: "not-hex-at-all!",
          workers: -5,
          durationMs: Number.NaN,
          watchFs: "false",
          executed: "10",
          configurationCache: "bad value with spaces",
        }),
        {},
      );
      assert.equal(sanitizeFields({ task: "/abs/path/task" }).task, undefined);
      assert.equal(sanitizeFields({ reason: "C:secret" }).reason, undefined);

      assert.equal(sanitizeCommand(`apk --aab --device=${deviceSerial} ${repoDir}`), "apk --aab --device");
      assert.equal(sanitizeCommand(`run --device ABC123SERIAL -d OTHER_SERIAL`), "run --device");

      const { result: trace } = captureConsoleLog(() =>
        startBuild(repoDir, `run --device=${deviceSerial} ${repoDir}`),
      );
      trace.event("error", {
        status: "failed",
        reason: "Command failed: secret",
        error: `Raw stack at ${repoDir}`,
        hostname: host,
        env: { KERF_TEST_SECRET: fakeSecret },
        deviceId: deviceSerial,
      });
      trace.finish("failed");

      const raw = fs.readFileSync(trace.file, "utf8");
      assert.ok(!raw.includes(host), "JSONL must not contain hostname");
      assert.ok(!raw.includes(fakeSecret), "JSONL must not contain env secrets");
      assert.ok(!raw.includes(repoDir), "JSONL must not contain raw projectRoot path");
      assert.ok(!raw.includes(repoDir.replace(/\\/g, "\\\\")), "JSONL must not contain escaped raw path");
      assert.ok(!raw.includes(deviceSerial), "JSONL must not contain device serial");
      assert.ok(!raw.includes("Raw stack"), "JSONL must not contain raw error text");
    });
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("process.exit fallback records outcome synchronously including nonzero exit, and leaks no listeners", () => {
  const repoDir = makeTempDir("kerf-blog-exit-");
  const cacheDir = makeTempDir("kerf-blog-exit-cache-");
  const modPath = path.resolve(__dirname, "..", "templates", "lib", "build-log.cjs");

  try {
    // Listener cleanup check in-process
    withEnv({ EAK_CACHE_DIR: cacheDir }, () => {
      const baseExit = process.listenerCount("exit");
      const baseInt = process.listenerCount("SIGINT");
      const baseTerm = process.listenerCount("SIGTERM");

      for (let i = 0; i < 10; i += 1) {
        const { result: t } = captureConsoleLog(() => startBuild(repoDir, "run"));
        t.event("gradle", { status: "ok", durationMs: 5 });
        t.finish("success");
      }

      assert.equal(process.listenerCount("exit"), baseExit);
      assert.equal(process.listenerCount("SIGINT"), baseInt);
      assert.equal(process.listenerCount("SIGTERM"), baseTerm);
    });

    // Subprocess exiting with nonzero code without calling .finish()
    const failScript = [
      `const { startBuild } = require(${JSON.stringify(modPath)});`,
      `const t = startBuild(${JSON.stringify(repoDir)}, "apk");`,
      `t.event("gradle", { status: "running" });`,
      `console.log("LOGFILE=" + t.file);`,
      `process.exit(2);`,
    ].join("\n");

    const failRun = spawnSync(process.execPath, ["-e", failScript], {
      env: { ...process.env, EAK_CACHE_DIR: cacheDir },
      encoding: "utf8",
    });
    assert.equal(failRun.status, 2);
    const failMatch = failRun.stdout.match(/LOGFILE=(.+)/);
    assert.ok(failMatch, `Expected LOGFILE in stdout, got: ${failRun.stdout}`);
    const failLines = readJsonlLines(failMatch[1].trim());
    const failFinish = failLines.find((l) => l.type === "finish");
    assert.ok(failFinish, "exit fallback must write finish record on process.exit(2)");
    assert.equal(failFinish.outcome, "failed");
    assert.equal(failFinish.exitCode, 2);
    assert.equal(failFinish.reason, "process-exit");

    // Subprocess exiting with 0 without calling .finish()
    const okScript = [
      `const { startBuild } = require(${JSON.stringify(modPath)});`,
      `const t = startBuild(${JSON.stringify(repoDir)}, "run");`,
      `console.log("LOGFILE=" + t.file);`,
      `process.exit(0);`,
    ].join("\n");

    const okRun = spawnSync(process.execPath, ["-e", okScript], {
      env: { ...process.env, EAK_CACHE_DIR: cacheDir },
      encoding: "utf8",
    });
    assert.equal(okRun.status, 0);
    const okMatch = okRun.stdout.match(/LOGFILE=(.+)/);
    assert.ok(okMatch);
    const okLines = readJsonlLines(okMatch[1].trim());
    const okFinish = okLines.find((l) => l.type === "finish");
    assert.ok(okFinish);
    assert.equal(okFinish.outcome, "success");
    assert.equal(okFinish.exitCode, 0);
    assert.equal(okFinish.reason, "process-exit");
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("bounded retention keeps newest logs per project and concurrent builds create distinct files", () => {
  const repoDir = makeTempDir("kerf-blog-ret-");
  const cacheDir = makeTempDir("kerf-blog-ret-cache-");
  try {
    withEnv({ EAK_CACHE_DIR: cacheDir, EAK_BUILD_LOG_RETENTION: "5" }, () => {
      assert.equal(DEFAULT_MAX_LOGS, 100);
      const files = new Set();
      for (let i = 0; i < 8; i += 1) {
        const { result: t } = captureConsoleLog(() => startBuild(repoDir, "run"));
        assert.ok(!files.has(t.file), "concurrent/rapid builds must never collide on filename");
        files.add(t.file);
        t.finish("success");
      }

      const dir = getBuildLogsDir(repoDir);
      const remaining = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
      assert.equal(remaining.length, 5);
    });
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("unwritable EAK_CACHE_DIR fails gracefully without throwing or impacting builds", () => {
  const repoDir = makeTempDir("kerf-blog-ro-");
  const blockerFile = path.join(repoDir, "not-a-dir");
  fs.writeFileSync(blockerFile, "block", "utf8");
  try {
    withEnv({ EAK_CACHE_DIR: blockerFile }, () => {
      assert.doesNotThrow(() => {
        const trace = startBuild(repoDir, "apk");
        trace.event("prebuild", { status: "ok" });
        trace.finish("success");
      });
    });
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("printHistory supports default, --last concise agent summary, --json, and survives truncated/corrupt lines", () => {
  const repoDir = makeTempDir("kerf-blog-hist-");
  const cacheDir = makeTempDir("kerf-blog-hist-cache-");
  try {
    writeSyntheticProject(repoDir);

    withEnv({ EAK_CACHE_DIR: cacheDir }, () => {
      // Empty history
      const emptyJson = captureConsoleLog(() =>
        printHistory(repoDir, { flags: new Set(["--json"]) }),
      );
      const parsedEmpty = JSON.parse(emptyJson.output);
      assert.equal(parsedEmpty.count, 0);
      assert.deepEqual(parsedEmpty.builds, []);

      // Run 1: failed + truncated trailing line (simulating mid-write kill)
      const { result: t1 } = captureConsoleLog(() => startBuild(repoDir, "run"));
      t1.event("prebuild", { status: "ok", durationMs: 2000 });
      // Detach listeners cleanly, then strip finish line, backdate ts, and append truncated garbage
      // to deterministically simulate SIGKILL mid-write before Run 2.
      t1.finish("interrupted");
      const rawLines = fs
        .readFileSync(t1.file, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter((l) => !l.includes('"type":"finish"'))
        .map((line, idx) => {
          if (idx === 0) {
            const obj = JSON.parse(line);
            obj.ts = "2020-01-01T00:00:00.000Z";
            return JSON.stringify(obj);
          }
          return line;
        });
      fs.writeFileSync(t1.file, `${rawLines.join("\n")}\n{"truncated":tru\n`, "utf8");

      // Run 2: latest complete build
      const { result: t2 } = captureConsoleLog(() => startBuild(repoDir, "apk --aab"));
      t2.event("prebuild", {
        status: "ok",
        flavor: "prod",
        buildType: "release",
        abi: "arm64-v8a",
        fingerprint: "abcdef0123456789",
        changed: ["app.json", "gradle.properties"],
        durationMs: 12000,
      });
      t2.event("apk-cache", { status: "miss" });
      t2.event("gradle-task", { task: ":app:buildCMakeRelWithDebInfo", status: "executed", durationMs: 31000 });
      t2.event("gradle-task", { task: ":app:mergeDexRelease", status: "from-cache", durationMs: 8000 });
      t2.event("gradle", {
        status: "ok",
        cache: "ccache",
        ccacheHits: 140,
        ccacheMisses: 12,
        ccacheUncacheable: 3,
        watchFs: false,
        configurationCache: true,
        durationMs: 48000,
      });
      t2.finish("success");

      // Ensure Run 2 sorts strictly after Run 1 even if created in same ms
      const list = readBuildLogs(repoDir);
      assert.equal(list.length, 2);
      const incomplete = list.find((s) => s.file === t1.file);
      assert.ok(incomplete);
      assert.equal(incomplete.outcome, "incomplete");
      assert.equal(incomplete.malformedLines, 1);

      // Default text mode
      const def = captureConsoleLog(() => printHistory(repoDir, { flags: new Set() }));
      assert.match(def.output, /Build History/);
      assert.match(def.output, /history --last/);
      assert.match(def.output, /history --json/);

      // --last concise agent summary
      const last = captureConsoleLog(() =>
        printHistory(repoDir, { flags: new Set(["--last"]) }),
      );
      assert.match(last.output, /Build Summary \(last\)/);
      assert.match(last.output, /Outcome: success/);
      assert.match(last.output, /Wall time:/);
      assert.match(last.output, /Slow stages:/);
      assert.match(last.output, /gradle/);
      assert.match(last.output, /:app:buildCMakeRelWithDebInfo/);
      assert.match(last.output, /ccache/);
      assert.match(last.output, /app\.json/);
      assert.ok(last.output.includes(path.basename(t2.file)));
      assert.ok(!last.output.includes(path.dirname(t2.file)));
      const old = captureConsoleLog(() => printHistory(repoDir, {
        positionals: ["history", incomplete.runId.slice(-8)],
      }));
      assert.match(old.output, /incomplete/);
      assert.equal(old.result.file, t1.file);
      assert.throws(() => printHistory(repoDir, { positionals: ["history", "../"] }), /build ID/);
      assert.doesNotMatch(last.output, /FAILURE: Build failed/);

      // --json machine-readable
      const jsonAll = captureConsoleLog(() =>
        printHistory(repoDir, { flags: new Set(["--json"]) }),
      );
      const allData = JSON.parse(jsonAll.output);
      assert.equal(allData.count, 2);
      assert.equal(allData.builds[0].file, t2.file);
      assert.equal(allData.builds[0].versions.gradle, "8.10.2");

      // --json --last
      const jsonLast = captureConsoleLog(() =>
        printHistory(repoDir, { flags: new Set(["--json", "--last"]) }),
      );
      const lastData = JSON.parse(jsonLast.output);
      assert.equal(lastData.build.file, t2.file);
      assert.equal(lastData.build.outcome, "success");
      assert.equal(lastData.build.gradleTasks.slowest[0].task, ":app:buildCMakeRelWithDebInfo");
    });
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});
