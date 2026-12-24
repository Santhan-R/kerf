/**
 * templates/design-kit/check.cjs
 *
 * Zero-dependency physical release-build performance gate.
 * Exit codes:
 *   0 — PASS (within budgets and no regression vs baseline)
 *   1 — FAIL (frame/feedback budget exceeded or regressed vs baseline)
 *   2 — UNVERIFIED (missing, incomplete, non-release, or duplicate trace evidence)
 */

const fs = require("node:fs");
const path = require("node:path");

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const isSafeIntAtLeast = (value, min) => Number.isSafeInteger(value) && value >= min;
const isPositiveNumber = (value) => Number.isFinite(value) && value > 0;

function isValidSample(sample) {
  if (!sample || !isNonEmptyString(sample.trace)) return false;
  return [
    isSafeIntAtLeast(sample.runs, 3),
    isSafeIntAtLeast(sample.inputs, 30),
    isSafeIntAtLeast(sample.frames, 300),
    isSafeIntAtLeast(sample.missed, 0),
    sample.missed <= sample.frames,
    isPositiveNumber(sample.p95Ms),
  ].every(Boolean);
}

function isMeasuredReport(report) {
  if (!report || typeof report !== "object") return false;
  return [
    isNonEmptyString(report.device),
    isNonEmptyString(report.scenario),
    report.physical === true,
    report.release === true,
    isPositiveNumber(report.hz),
  ].every(Boolean);
}

function compareSamples(baseline, candidate) {
  const feedbackLimit = Math.min(50, baseline.p95Ms);
  const missLimit = Math.min(0.01, baseline.missed / baseline.frames);
  const candidateMissRate = candidate.missed / candidate.frames;
  return candidate.p95Ms > feedbackLimit || candidateMissRate > missLimit ? 1 : 0;
}

/**
 * Evaluate parsed benchmark report metrics without reading trace files from disk.
 * Returns 0 (PASS), 1 (FAIL), or 2 (UNVERIFIED).
 */
function evaluate(report) {
  if (!isMeasuredReport(report)) return 2;
  const { baseline, candidate } = report;
  if (!isValidSample(baseline) || !isValidSample(candidate) || baseline.trace === candidate.trace) {
    return 2;
  }
  return compareSamples(baseline, candidate);
}

function readTraceIdentity(reportFile, sample) {
  const resolved = fs.realpathSync(path.resolve(path.dirname(reportFile), sample.trace));
  const stats = fs.statSync(resolved, { bigint: true });
  if (!stats.isFile() || stats.size === 0n) {
    throw new Error(`Expected a non-empty trace file: ${resolved}`);
  }
  return stats.ino === 0n ? resolved : `${stats.dev}/${stats.ino}`;
}

/**
 * Load a JSON benchmark report and verify both metrics and distinct non-empty trace files.
 * Returns 0 (PASS), 1 (FAIL), or 2 (UNVERIFIED).
 */
function checkReport(reportFile) {
  if (!isNonEmptyString(reportFile)) return 2;
  try {
    const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    const result = evaluate(report);
    if (result === 2) return 2;
    const beforeId = readTraceIdentity(reportFile, report.baseline);
    const afterId = readTraceIdentity(reportFile, report.candidate);
    return beforeId === afterId ? 2 : result;
  } catch {
    return 2;
  }
}

const MESSAGES = [
  "PASS",
  "FAIL: feedback or frame budget exceeded or regressed",
  "UNVERIFIED: provide complete physical release measurements and two distinct non-empty traces",
];

if (require.main === module) {
  const status = checkReport(process.argv[2]);
  console.log(MESSAGES[status]);
  process.exitCode = status;
}

module.exports = {
  evaluate,
  checkReport,
};
