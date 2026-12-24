const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { evaluate, checkReport } = require("./check.cjs");

const baseline = {
  runs: 3,
  inputs: 30,
  frames: 300,
  missed: 3,
  p95Ms: 50,
  trace: "before.trace",
};

const validReport = {
  device: "fixture-device",
  hz: 60,
  release: true,
  physical: true,
  scenario: "primary-action-press",
  baseline,
  candidate: { ...baseline, trace: "after.trace" },
};

test("evaluate passes within budget and fails on budget exceed or regression", () => {
  assert.equal(evaluate(validReport), 0);
  assert.equal(
    evaluate({ ...validReport, candidate: { ...validReport.candidate, missed: 4 } }),
    1
  );
  assert.equal(
    evaluate({ ...validReport, candidate: { ...validReport.candidate, p95Ms: 51 } }),
    1
  );
  // Regression against a stricter baseline (0 missed frames) fails even though 3/300 == 1%.
  assert.equal(
    evaluate({ ...validReport, baseline: { ...baseline, missed: 0 } }),
    1
  );
});

test("evaluate returns UNVERIFIED (2) for incomplete or non-release evidence", () => {
  const invalidCases = [
    { physical: false },
    { release: false },
    { candidate: baseline },
    { candidate: { ...validReport.candidate, runs: 2 } },
    { candidate: { ...validReport.candidate, inputs: 29 } },
    { candidate: { ...validReport.candidate, frames: 299 } },
    { hz: 0 },
    { device: "" },
    { baseline: null },
  ];

  for (const delta of invalidCases) {
    assert.equal(evaluate({ ...validReport, ...delta }), 2);
  }
});

test("checkReport requires distinct, existing, non-empty trace files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "design-kit-check-"));
  const reportFile = path.join(dir, "report.json");
  const beforeFile = path.join(dir, "before.trace");
  const afterFile = path.join(dir, "after.trace");

  const runCheck = (candidateDelta = {}) => {
    fs.writeFileSync(
      reportFile,
      JSON.stringify({
        ...validReport,
        candidate: { ...validReport.candidate, ...candidateDelta },
      })
    );
    return checkReport(reportFile);
  };

  try {
    assert.equal(checkReport(undefined), 2);
    assert.equal(checkReport(path.join(dir, "missing.json")), 2);

    fs.writeFileSync(beforeFile, "baseline-trace");
    // Missing candidate trace -> UNVERIFIED
    assert.equal(runCheck(), 2);

    // Empty candidate trace -> UNVERIFIED
    fs.writeFileSync(afterFile, "");
    assert.equal(runCheck(), 2);

    // Distinct non-empty trace pointing at the same file via relative path -> UNVERIFIED
    fs.writeFileSync(afterFile, "candidate-trace");
    assert.equal(runCheck({ trace: "./before.trace" }), 2);

    // Distinct non-empty files within budget -> PASS
    assert.equal(runCheck(), 0);

    // Distinct non-empty files over feedback budget -> FAIL
    assert.equal(runCheck({ p95Ms: 62 }), 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
