/**
 * lib/bench.cjs
 *
 * Repeatable physical-device Android release benchmark runner:
 *   1. Cold-start TTID (`am force-stop` + `am start-activity -W`, N runs -> median & p90)
 *   2. Frame smoothness (`dumpsys gfxinfo <pkg> framestats` -> jank % & p50/p90/p95/p99)
 *   3. Memory footprint (`dumpsys meminfo <pkg>` -> TOTAL PSS, Native/Dalvik Heap, Graphics)
 */

const { spawnSync } = require("node:child_process");
const { resolveProjectConfig } = require("./config.cjs");
const { listDevices, selectDevice } = require("./adb.cjs");

function adbShell(serial, shellArgs, timeout = 20000) {
  const res = spawnSync("adb", ["-s", serial, "shell", ...shellArgs], {
    encoding: "utf8",
    timeout,
  });
  return {
    ok: res.status === 0,
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || ""),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function parseStartTime(output) {
  const totalMatch = output.match(/TotalTime:\s*(\d+)/);
  const waitMatch = output.match(/WaitTime:\s*(\d+)/);
  return {
    totalMs: totalMatch ? Number.parseInt(totalMatch[1], 10) : null,
    waitMs: waitMatch ? Number.parseInt(waitMatch[1], 10) : null,
  };
}

function parseMeminfo(output) {
  const totalPssMatch = output.match(/TOTAL\s+PSS:\s*(\d+)/i) || output.match(/TOTAL\s+(\d+)/);
  const nativeHeapMatch = output.match(/Native Heap\s+(\d+)/i);
  const dalvikHeapMatch = output.match(/Dalvik Heap\s+(\d+)/i);
  const graphicsMatch = output.match(/Graphics:\s*(\d+)/i) || output.match(/GL mtrack\s+(\d+)/i);

  const toMb = (m) => (m ? Number((Number.parseInt(m[1], 10) / 1024).toFixed(2)) : null);
  return {
    totalPssMb: toMb(totalPssMatch),
    nativeHeapMb: toMb(nativeHeapMatch),
    dalvikHeapMb: toMb(dalvikHeapMatch),
    graphicsMb: toMb(graphicsMatch),
  };
}

function parseGfxinfo(output) {
  const totalMatch = output.match(/Total frames rendered:\s*(\d+)/);
  const jankyMatch = output.match(/Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/);
  const p50Match = output.match(/50th percentile:\s*(\d+)ms/);
  const p90Match = output.match(/90th percentile:\s*(\d+)ms/);
  const p95Match = output.match(/95th percentile:\s*(\d+)ms/);
  const p99Match = output.match(/99th percentile:\s*(\d+)ms/);

  return {
    totalFrames: totalMatch ? Number.parseInt(totalMatch[1], 10) : 0,
    jankyFrames: jankyMatch ? Number.parseInt(jankyMatch[1], 10) : 0,
    jankyPercent: jankyMatch ? Number.parseFloat(jankyMatch[2]) : 0,
    p50Ms: p50Match ? Number.parseInt(p50Match[1], 10) : null,
    p90Ms: p90Match ? Number.parseInt(p90Match[1], 10) : null,
    p95Ms: p95Match ? Number.parseInt(p95Match[1], 10) : null,
    p99Ms: p99Match ? Number.parseInt(p99Match[1], 10) : null,
  };
}

function isAppDebuggable(serial, appId) {
  const dump = adbShell(serial, ["dumpsys", "package", appId]);
  if (!dump.ok) return null;
  return /flags=\[[^\]]*\bDEBUGGABLE\b[^\]]*\]/.test(dump.stdout);
}

async function runBench(
  projectRoot = process.cwd(),
  {
    appEnv = process.env.APP_ENV || "dev",
    runs = 5,
    deviceSerial = null,
    settleMs = 1500,
    skipGfx = false,
  } = {},
) {
  const cfg = resolveProjectConfig(projectRoot, appEnv);
  const device = selectDevice(listDevices(), deviceSerial);
  if (!device) {
    throw new Error("No connected Android device found for benchmarking.");
  }

  const component = `${cfg.appId}/${cfg.namespace}.MainActivity`;
  const debuggable = isAppDebuggable(device.serial, cfg.appId);
  const iterations = Math.max(1, Math.min(25, Number(runs) || 5));

  if (!skipGfx) {
    adbShell(device.serial, ["dumpsys", "gfxinfo", cfg.appId, "reset"]);
  }

  const coldStartTotals = [];
  const coldStartWaits = [];

  for (let i = 0; i < iterations; i += 1) {
    adbShell(device.serial, ["am", "force-stop", cfg.appId]);
    await sleep(900);
    const launch = adbShell(device.serial, ["am", "start-activity", "-W", "-n", component]);
    const parsed = parseStartTime(launch.stdout);
    if (parsed.totalMs !== null) coldStartTotals.push(parsed.totalMs);
    if (parsed.waitMs !== null) coldStartWaits.push(parsed.waitMs);
    await sleep(settleMs);
  }

  const sortedTotals = [...coldStartTotals].sort((a, b) => a - b);
  const memRaw = adbShell(device.serial, ["dumpsys", "meminfo", cfg.appId]);
  const meminfo = parseMeminfo(memRaw.stdout);

  const gfxRaw = skipGfx ? null : adbShell(device.serial, ["dumpsys", "gfxinfo", cfg.appId]);
  const gfxinfo = gfxRaw ? parseGfxinfo(gfxRaw.stdout) : null;

  return {
    device: {
      serial: device.serial,
      model: device.model || "unknown",
      transport: device.transport,
    },
    appId: cfg.appId,
    component,
    debuggable,
    runs: iterations,
    coldStart: {
      samplesMs: coldStartTotals,
      minMs: sortedTotals[0] ?? null,
      medianMs: percentile(sortedTotals, 50),
      p90Ms: percentile(sortedTotals, 90),
      maxMs: sortedTotals[sortedTotals.length - 1] ?? null,
    },
    meminfo,
    gfxinfo,
  };
}

function printBenchReport(report) {
  console.log(`\n=== expo-android-kit bench (${report.appId}) ===`);
  console.log(
    `  Device: ${report.device.model} (${report.device.serial}, ${report.device.transport})`,
  );
  if (report.debuggable) {
    console.log(
      "  [WARN] Installed APK is DEBUGGABLE! Benchmark a minified release APK for accurate numbers.",
    );
  }
  console.log(
    `\n  Cold-Start TTID (${report.runs} runs): median=${report.coldStart.medianMs} ms | p90=${report.coldStart.p90Ms} ms | min=${report.coldStart.minMs} ms | max=${report.coldStart.maxMs} ms`,
  );
  console.log(`    Samples: [${report.coldStart.samplesMs.join(", ")}] ms`);

  console.log("\n  Memory (dumpsys meminfo):");
  console.log(
    `    TOTAL PSS=${report.meminfo.totalPssMb ?? "?"} MB | Native Heap=${report.meminfo.nativeHeapMb ?? "?"} MB | Dalvik=${report.meminfo.dalvikHeapMb ?? "?"} MB | Graphics=${report.meminfo.graphicsMb ?? "?"} MB`,
  );

  if (report.gfxinfo) {
    console.log("\n  Frame Timing (dumpsys gfxinfo):");
    console.log(
      `    Frames=${report.gfxinfo.totalFrames} | Janky=${report.gfxinfo.jankyFrames} (${report.gfxinfo.jankyPercent}%) | p50=${report.gfxinfo.p50Ms ?? "?"}ms p90=${report.gfxinfo.p90Ms ?? "?"}ms p95=${report.gfxinfo.p95Ms ?? "?"}ms p99=${report.gfxinfo.p99Ms ?? "?"}ms`,
    );
  }
  console.log("");
}

module.exports = {
  parseStartTime,
  parseMeminfo,
  parseGfxinfo,
  runBench,
  printBenchReport,
};
