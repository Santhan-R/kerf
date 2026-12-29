const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  parseFrontMatter,
  parseDesignMarkdown,
  compileTokens,
  hexToRgba,
  relativeLuminance,
  contrastRatio,
  validateContrast,
  emitUniwindCss,
  emitStandardCss,
  checkFontWiring,
  syncDesignTokens,
} = require("../templates/design-tokens/index.cjs");

const { evaluate, checkReport } = require("../templates/design-kit/check.cjs");

const DESIGN_TEMPLATE_PATH = path.resolve(
  __dirname,
  "..",
  "templates",
  "design-kit",
  "DESIGN.template.md"
);
const TOKENS_CLI_PATH = path.resolve(
  __dirname,
  "..",
  "templates",
  "design-tokens",
  "index.cjs"
);

function makeTempDir(prefix = "kerf-design-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("DESIGN.template.md compiles cleanly and passes all WCAG 2.1 checks", () => {
  const markdown = fs.readFileSync(DESIGN_TEMPLATE_PATH, "utf8");
  const tokens = compileTokens(markdown);

  assert.equal(Object.keys(tokens.colors.light).length, Object.keys(tokens.colors.dark).length);
  assert.equal(tokens.spacing.gutter, 16);
  assert.equal(tokens.rounded.button, 14);
  assert.equal(tokens.type.body.fontSize, 16);
  assert.equal(tokens.type.body.fontWeight, 400);
  assert.equal(tokens.type.body.lineHeight, 22);
  assert.equal(tokens.motion.normalMs, 180);
  assert.equal(tokens.motion.springs.snappy.stiffness, 380);
  assert.equal(tokens.motion.springs.sheet.damping, 30);
  assert.equal(tokens.motion.gestures.pressScale, 0.975);
  assert.equal(tokens.motion.gestures.detentHaptic, true);
  assert.equal(tokens.motion.layout.maxStaggerItems, 6);
  assert.equal(tokens.motion.scroll.headerCollapseDistance, 96);
  assert.equal(tokens.motion.reducedMotion.strategy, "snap");

  const contrast = validateContrast(tokens.colors);
  assert.equal(
    contrast.ok,
    true,
    `Expected DESIGN.template.md to pass contrast gate, got failures:\n${contrast.failures
      .map((f) => f.message)
      .join("\n")}`
  );
  assert.ok(contrast.checks.length >= 26, "Expected checks across both light and dark modes");
});

test("parseFrontMatter handles nested mappings, comments, quotes, numbers, booleans, and alpha hex", () => {
  const parsed = parseFrontMatter(`
# Top comment
name: "My App: Studio" # inline comment
version: 2
enabled: true
disabled: false
emptyVal: null
prefix: brand

colors:
  light:
    canvas: "#FFFFFF" # white
    shadow: "#11223344" # alpha hex
    short: "#abc"
    bare: #123456
  dark:
    canvas: '#121212'
    shadow: "#00000080"
    short: "#def"
    bare: "#654321"

typography:
  body:
    fontFamily: "Inter"
    fontAlias: "AppBody"
    fontSize: 16px
    fontWeight: "400"
    lineHeight: 1.5

spacing:
  sm: 8px
  lg: 24
`);

  assert.equal(parsed.name, "My App: Studio");
  assert.equal(parsed.version, 2);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.disabled, false);
  assert.equal(parsed.emptyVal, null);
  assert.equal(parsed.colors.light.shadow, "#11223344");
  assert.equal(parsed.colors.light.bare, "#123456");

  const tokens = compileTokens(parsed);
  assert.equal(tokens.spacing.sm, 8);
  assert.equal(tokens.spacing.lg, 24);
  assert.equal(tokens.type.body.fontFamily, "AppBody");
  assert.equal(tokens.type.body.sourceFontFamily, "Inter");
  assert.equal(tokens.type.body.fontWeight, 400);
  assert.equal(tokens.type.body.lineHeight, 1.5);

  const rgba = hexToRgba("#11223380");
  assert.equal(rgba.r, 0x11);
  assert.equal(rgba.g, 0x22);
  assert.equal(rgba.b, 0x33);
  assert.ok(Math.abs(rgba.a - 128 / 255) < 0.001);

  assert.equal(hexToRgba("#abc").r, 0xaa);
  assert.equal(relativeLuminance("#ffffff"), 1);
  assert.equal(relativeLuminance("#000000"), 0);
  assert.ok(Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 0.01);
  // Semi-transparent black over white yields gray with lower contrast than pure black.
  const translucent = contrastRatio("#00000080", "#ffffff", "light");
  assert.ok(translucent > 3.5 && translucent < 4.5);
});

test("compileTokens rejects light/dark color role mismatches with clear error", () => {
  const md = `---
name: Mismatch
colors:
  light:
    canvas: "#ffffff"
    surface: "#f8f9fa"
    onlyLight: "#123456"
  dark:
    canvas: "#111111"
    surface: "#222222"
    onlyDark: "#abcdef"
---
# Mismatch
`;

  assert.throws(
    () => compileTokens(parseDesignMarkdown(md)),
    /missing in dark: onlyLight.*extra in dark \(missing in light\): onlyDark/
  );
});

test("low-contrast palette fails validateContrast and CLI --check with exact ratios", () => {
  const dir = makeTempDir();
  try {
    const designFile = path.join(dir, "DESIGN.md");
    fs.writeFileSync(
      designFile,
      `---
name: Low Contrast
colors:
  light:
    canvas: "#FFFFFF"
    surface: "#FFFFFF"
    ink: "#111111"
    muted: "#BBBBBB"
    edge: "#EEEEEE"
    focus: "#1D4ED8"
    action: "#1E4FD6"
    depth: "#163CA8"
    onAction: "#FFFFFF"
    brand: "#1A45B8"
    success: "#0F6A48"
    warning: "#8A4500"
    info: "#185696"
    danger: "#B42336"
  dark:
    canvas: "#121418"
    surface: "#1D2128"
    ink: "#F3F5F8"
    muted: "#444850"
    edge: "#7E8696"
    focus: "#8CB0FF"
    action: "#7AA4FF"
    depth: "#5C8DF7"
    onAction: "#0A101D"
    brand: "#99BCFF"
    success: "#6CE0AC"
    warning: "#FFC07A"
    info: "#8CC8FF"
    danger: "#FF949E"
---
# Low Contrast
`,
      "utf8"
    );

    const parsed = compileTokens(fs.readFileSync(designFile, "utf8"));
    const report = validateContrast(parsed.colors);
    assert.equal(report.ok, false);
    assert.ok(
      report.failures.some(
        (f) => f.mode === "dark" && f.fgKey === "muted" && f.bgKey === "surface" && /\d+\.\d{2}:1 < 4\.5:1/.test(f.message)
      )
    );
    assert.ok(
      report.failures.some((f) => f.mode === "light" && f.fgKey === "edge" && f.bgKey === "surface")
    );

    const cliRes = spawnSync(
      process.execPath,
      [
        TOKENS_CLI_PATH,
        "--design",
        designFile,
        "--target",
        "json",
        "--out-json",
        path.join(dir, "tokens.json"),
        "--check",
      ],
      { encoding: "utf8" }
    );
    assert.equal(cliRes.status, 1);
    assert.match(cliRes.stderr, /dark: muted \(#444850\) on surface \(#1d2128\) = \d+\.\d{2}:1 < 4\.5:1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("uniwind, css, and json emitters are idempotent and --check detects drift", () => {
  const dir = makeTempDir();
  try {
    const designFile = path.join(dir, "DESIGN.md");
    fs.copyFileSync(DESIGN_TEMPLATE_PATH, designFile);

    // --- uniwind ---
    const uniwindCss = path.join(dir, "global.css");
    const uniwindJson = path.join(dir, "uniwind-tokens.json");
    const starterUniwind = `@import "tailwindcss";

@theme {
  @variant light {
      --color-custom-keep: #123456;
      --color-theme-stale: #000000;
  }
  @variant dark {
      --color-custom-keep: #abcdef;
  }
}
`;
    fs.writeFileSync(uniwindCss, starterUniwind, "utf8");

    const sync1 = syncDesignTokens({
      cwd: dir,
      designPath: designFile,
      target: "uniwind",
      outJsonPath: uniwindJson,
      outCssPath: uniwindCss,
    });
    assert.equal(sync1.ok, true);
    const firstCss = fs.readFileSync(uniwindCss, "utf8");
    assert.match(firstCss, /--color-custom-keep: #123456;/);
    assert.match(firstCss, /--color-theme-on-action: #ffffff;/);
    assert.doesNotMatch(firstCss, /--color-theme-stale:/);

    // Idempotent second run produces byte-identical output.
    const tokens = compileTokens(fs.readFileSync(designFile, "utf8"));
    assert.equal(emitUniwindCss(firstCss, tokens), firstCss);

    const checkOk = syncDesignTokens({
      cwd: dir,
      designPath: designFile,
      target: "uniwind",
      outJsonPath: uniwindJson,
      outCssPath: uniwindCss,
      check: true,
    });
    assert.equal(checkOk.ok, true);
    assert.deepEqual(checkOk.drift, []);

    // Mutate CSS to simulate drift.
    fs.writeFileSync(
      uniwindCss,
      firstCss.replace("--color-theme-canvas: #f4f5f7;", "--color-theme-canvas: #eeeeee;"),
      "utf8"
    );
    const checkDrift = syncDesignTokens({
      cwd: dir,
      designPath: designFile,
      target: "uniwind",
      outJsonPath: uniwindJson,
      outCssPath: uniwindCss,
      check: true,
    });
    assert.equal(checkDrift.ok, false);
    assert.deepEqual(checkDrift.drift, [uniwindCss]);

    // --- css ---
    const stdCss = path.join(dir, "tokens.css");
    const stdJson = path.join(dir, "std-tokens.json");
    fs.writeFileSync(stdCss, "body { margin: 0; }\n", "utf8");

    const stdSync = syncDesignTokens({
      cwd: dir,
      designPath: designFile,
      target: "css",
      outJsonPath: stdJson,
      outCssPath: stdCss,
    });
    assert.equal(stdSync.ok, true);
    const firstStd = fs.readFileSync(stdCss, "utf8");
    assert.match(firstStd, /body \{ margin: 0; \}/);
    assert.match(firstStd, /\/\* @kerf-design-tokens-start \*\//);
    assert.match(firstStd, /:root \{/);
    assert.match(firstStd, /\[data-theme="dark"\] \{/);
    assert.match(firstStd, /--space-theme-gutter: 16px;/);
    assert.match(firstStd, /--radius-theme-button: 14px;/);
    assert.equal(emitStandardCss(firstStd, tokens), firstStd);

    // Updating an existing marker-bounded block preserves surrounding CSS and drops prefix when absent.
    const noPrefixTokens = { ...tokens, meta: { ...tokens.meta, prefix: undefined } };
    const replacedStd = emitStandardCss(
      `${firstStd}/* footer keep */\n`,
      noPrefixTokens
    );
    assert.match(replacedStd, /body \{ margin: 0; \}/);
    assert.match(replacedStd, /\/\* footer keep \*\//);
    assert.match(replacedStd, /--space-gutter: 16px;/);
    assert.match(replacedStd, /--radius-button: 14px;/);
    assert.doesNotMatch(replacedStd, /--space-theme-gutter:/);

    // --- json ---
    const jsonOnly = path.join(dir, "native-tokens.json");
    const jsonRes = spawnSync(
      process.execPath,
      [
        TOKENS_CLI_PATH,
        "--design",
        designFile,
        "--target",
        "json",
        "--out-json",
        jsonOnly,
        "--json",
      ],
      { encoding: "utf8" }
    );
    assert.equal(jsonRes.status, 0);
    const summary = JSON.parse(jsonRes.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.outCssPath, null);
    assert.ok(fs.existsSync(jsonOnly));

    // Drift detection via CLI --check on json output.
    fs.writeFileSync(jsonOnly, "{}\n", "utf8");
    const driftRes = spawnSync(
      process.execPath,
      [TOKENS_CLI_PATH, "--design", designFile, "--target", "json", "--out-json", jsonOnly, "--check"],
      { encoding: "utf8" }
    );
    assert.equal(driftRes.status, 1);
    assert.match(driftRes.stderr, /drift detected/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("templates/design-kit/check.cjs reports PASS (0), FAIL (1), and UNVERIFIED (2)", () => {
  const dir = makeTempDir("kerf-perf-");
  try {
    const before = path.join(dir, "before.trace");
    const after = path.join(dir, "after.trace");
    const reportPath = path.join(dir, "report.json");
    fs.writeFileSync(before, "trace-before", "utf8");
    fs.writeFileSync(after, "trace-after", "utf8");

    const base = { runs: 3, inputs: 30, frames: 300, missed: 3, p95Ms: 48, trace: "before.trace" };
    const report = {
      device: "pixel-fixture",
      hz: 60,
      release: true,
      physical: true,
      scenario: "button-press",
      baseline: base,
      candidate: { ...base, p95Ms: 46, missed: 2, trace: "after.trace" },
    };

    assert.equal(evaluate(report), 0);
    fs.writeFileSync(reportPath, JSON.stringify(report), "utf8");
    assert.equal(checkReport(reportPath), 0);

    // Regression / budget fail -> 1
    fs.writeFileSync(
      reportPath,
      JSON.stringify({ ...report, candidate: { ...report.candidate, p95Ms: 55 } }),
      "utf8"
    );
    assert.equal(checkReport(reportPath), 1);

    // Non-release -> 2
    fs.writeFileSync(reportPath, JSON.stringify({ ...report, release: false }), "utf8");
    assert.equal(checkReport(reportPath), 2);

    // Duplicate trace path -> 2
    fs.writeFileSync(
      reportPath,
      JSON.stringify({ ...report, candidate: { ...report.candidate, trace: "./before.trace" } }),
      "utf8"
    );
    assert.equal(checkReport(reportPath), 2);

    // Empty trace -> 2
    fs.writeFileSync(after, "", "utf8");
    fs.writeFileSync(reportPath, JSON.stringify(report), "utf8");
    assert.equal(checkReport(reportPath), 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("design-tokens CLI auto-detects css target when marker block exists without @variant light {", () => {
  const dir = makeTempDir("kerf-design-autodetect-");
  try {
    const designFile = path.join(dir, "DESIGN.md");
    const cssFile = path.join(dir, "styles.css");
    const jsonFile = path.join(dir, "tokens.json");
    fs.copyFileSync(DESIGN_TEMPLATE_PATH, designFile);

    // First write with explicit --target css
    const initCss = spawnSync(
      process.execPath,
      [
        TOKENS_CLI_PATH,
        "--design",
        designFile,
        "--target",
        "css",
        "--out-json",
        jsonFile,
        "--out-css",
        cssFile,
      ],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(initCss.status, 0, initCss.stderr);
    assert.match(fs.readFileSync(cssFile, "utf8"), /\/\* @kerf-design-tokens-start \*\//);

    // Running --check WITHOUT --target should auto-select "css" and pass
    const autoCheck = spawnSync(
      process.execPath,
      [TOKENS_CLI_PATH, "--design", designFile, "--out-json", jsonFile, "--out-css", cssFile, "--check"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(autoCheck.status, 0, autoCheck.stderr);
    assert.match(autoCheck.stdout, /\(css,/);

    // If CSS contains @variant light {, omitting --target should still default to "uniwind"
    const uniwindFile = path.join(dir, "uniwind.css");
    fs.writeFileSync(
      uniwindFile,
      '/* @kerf-design-tokens-start */\n@variant light {\n}\n@variant dark {\n}\n',
      "utf8",
    );
    const autoUniwind = syncDesignTokens({
      cwd: dir,
      designPath: designFile,
      outJsonPath: jsonFile,
      outCssPath: uniwindFile,
    });
    assert.equal(autoUniwind.target, "uniwind");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("compileTokens validates structured motion contract and rejects invalid spring/gesture values", () => {
  const base = {
    colors: {
      light: { canvas: "#ffffff" },
      dark: { canvas: "#111111" },
    },
  };

  assert.throws(
    () =>
      compileTokens({
        ...base,
        motion: { springs: { snappy: { damping: -5, stiffness: 300 } } },
      }),
    /motion\.springs\.snappy\.damping/
  );

  assert.throws(
    () =>
      compileTokens({
        ...base,
        motion: { gestures: { swipeCommitRatio: 1.5 } },
      }),
    /motion\.gestures\.swipeCommitRatio/
  );

  assert.throws(
    () =>
      compileTokens({
        ...base,
        motion: { gestures: { detentHaptic: "yes" } },
      }),
    /motion\.gestures\.detentHaptic/
  );
});

test("checkFontWiring warns on Expo/RN repos with branded fonts and stays silent when wired or non-RN", () => {
  const dir = makeTempDir("kerf-font-wiring-");
  try {
    const designFile = path.join(dir, "DESIGN.md");
    const outJson = path.join(dir, "tokens.json");
    fs.copyFileSync(DESIGN_TEMPLATE_PATH, designFile);
    const tokens = compileTokens(fs.readFileSync(designFile, "utf8"));

    // No package.json -> no warning
    assert.deepEqual(checkFontWiring(dir, tokens), []);

    // Web package.json -> no warning
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "web-app", dependencies: { react: "19.0.0" } }),
      "utf8"
    );
    assert.deepEqual(checkFontWiring(dir, tokens), []);

    // Expo repo without font loader or font assets -> emits advisory warning (exit 0 on sync)
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "expo-app", dependencies: { expo: "~54.0.0" } }),
      "utf8"
    );
    const warnings = checkFontWiring(dir, tokens);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Inter/);
    assert.match(warnings[0], /Plus Jakarta Sans/);

    const cliRes = spawnSync(
      process.execPath,
      [TOKENS_CLI_PATH, "--design", designFile, "--target", "json", "--out-json", outJson, "--json"],
      { cwd: dir, encoding: "utf8" }
    );
    assert.equal(cliRes.status, 0);
    const summary = JSON.parse(cliRes.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.warnings.length, 1);

    // Adding a bundled .ttf under assets/fonts silences the warning
    fs.mkdirSync(path.join(dir, "assets", "fonts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "assets", "fonts", "Inter-Regular.ttf"), "fake-ttf");
    assert.deepEqual(checkFontWiring(dir, tokens), []);

    // Removing the font file and adding expo-font dependency also silences the warning
    fs.rmSync(path.join(dir, "assets"), { recursive: true, force: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "expo-app",
        dependencies: { expo: "~54.0.0", "expo-font": "~14.0.0" },
      }),
      "utf8"
    );
    assert.deepEqual(checkFontWiring(dir, tokens), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
