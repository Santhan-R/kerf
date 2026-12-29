/**
 * templates/design-tokens/index.cjs
 *
 * Zero-dependency DESIGN.md YAML front-matter compiler, WCAG 2.1 contrast gate,
 * and pluggable CSS/JSON emitter. Works identically on Node 18+ and Bun.
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_DESIGN_PATH = "DESIGN.md";
const DEFAULT_TARGET = "uniwind";
const DEFAULT_OUT_JSON = "src/lib/design-tokens.json";
const DEFAULT_OUT_CSS = "src/global.css";
const DEFAULT_PREFIX = "theme";

const CSS_MARKER_START = "/* @kerf-design-tokens-start */";
const CSS_MARKER_END = "/* @kerf-design-tokens-end */";

const CONTRAST_RULES = [
  { fg: "ink", bg: "canvas", min: 4.5 },
  { fg: "ink", bg: "surface", min: 4.5 },
  { fg: "muted", bg: "canvas", min: 4.5 },
  { fg: "muted", bg: "surface", min: 4.5 },
  { fg: "brand", bg: "surface", min: 4.5 },
  { fg: "danger", bg: "surface", min: 4.5 },
  { fg: "success", bg: "surface", min: 4.5 },
  { fg: "warning", bg: "surface", min: 4.5 },
  { fg: "info", bg: "surface", min: 4.5 },
  { fg: "onAction", bg: "action", min: 4.5 },
  { fg: "onAction", bg: "depth", min: 4.5 },
  { fg: "edge", bg: "canvas", min: 3.0 },
  { fg: "edge", bg: "surface", min: 3.0 },
  { fg: "focus", bg: "canvas", min: 3.0 },
  { fg: "focus", bg: "surface", min: 3.0 },
];

/**
 * Strip inline `#` comments outside single or double quotes.
 * Preserves quoted strings verbatim and preserves unquoted hex color tokens like `#fff`.
 */
function stripInlineComment(line) {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];

    if (inDouble) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }

    if (inSingle) {
      if (ch === "'" && line[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") inSingle = false;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === "#") {
      if (i === 0 || /\s/.test(line[i - 1])) {
        const rest = line.slice(i);
        // Treat bare hex literal after ":" (e.g. `canvas: #F4F5F7`) as a value, not a comment.
        const before = line.slice(0, i);
        if (/:\s+$/.test(before) && /^#[0-9a-fA-F]{3,8}(?:\s|$)/.test(rest)) {
          continue;
        }
        return line.slice(0, i);
      }
    }
  }

  return line;
}

function unescapeDoubleQuoted(raw, lineNum) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) {
      throw new Error(`Invalid trailing escape in double-quoted string on line ${lineNum}`);
    }
    const esc = raw[i];
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === '"') out += '"';
    else if (esc === "\\") out += "\\";
    else if (esc === "/") out += "/";
    else out += esc;
  }
  return out;
}

function parseScalar(raw, lineNum) {
  const trimmed = raw.trim();
  if (trimmed === "") return "";

  if (trimmed.startsWith('"')) {
    if (trimmed.length < 2 || !trimmed.endsWith('"')) {
      throw new Error(`Unterminated double-quoted string on line ${lineNum}: ${trimmed}`);
    }
    return unescapeDoubleQuoted(trimmed.slice(1, -1), lineNum);
  }

  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) {
      throw new Error(`Unterminated single-quoted string on line ${lineNum}: ${trimmed}`);
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }

  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null" || trimmed === "~") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);

  return trimmed;
}

/**
 * Split a YAML mapping line into `{ key, value }` on the first `:` outside quotes.
 */
function splitKeyValue(content, lineNum) {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];

    if (inDouble) {
      if (ch === "\\" && i + 1 < content.length) {
        i += 1;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }

    if (inSingle) {
      if (ch === "'" && content[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") inSingle = false;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }

    if (ch === ":") {
      const next = content[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const rawKey = content.slice(0, i).trim();
        if (!rawKey) {
          throw new Error(`Empty YAML key on line ${lineNum}`);
        }
        const key =
          (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
          (rawKey.startsWith("'") && rawKey.endsWith("'"))
            ? String(parseScalar(rawKey, lineNum))
            : rawKey;
        const value = content.slice(i + 1);
        return { key, value };
      }
    }
  }

  throw new Error(`Expected "key: value" mapping on line ${lineNum}: ${content}`);
}

/**
 * Zero-dependency YAML front-matter parser supporting nested mappings,
 * quoted/unquoted strings, numbers, booleans, null, inline comments, and blank lines.
 */
function parseFrontMatter(yamlText) {
  const normalized = String(yamlText).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const root = {};
  const stack = [{ indent: -1, target: root }];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];

    if (/^\s*$/.test(rawLine)) continue;

    const indentMatch = rawLine.match(/^([ \t]*)/);
    const indentStr = indentMatch ? indentMatch[1] : "";
    if (indentStr.includes("\t")) {
      throw new Error(`Tabs are not supported for YAML indentation on line ${lineNum}`);
    }

    const withoutComment = stripInlineComment(rawLine);
    if (/^\s*$/.test(withoutComment)) continue;

    const indent = indentStr.length;
    const content = withoutComment.slice(indent).trimEnd();
    const { key, value } = splitKeyValue(content, lineNum);

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }

    const parent = stack[stack.length - 1].target;
    if (value.trim() === "") {
      const child = {};
      parent[key] = child;
      stack.push({ indent, target: child });
    } else {
      parent[key] = parseScalar(value, lineNum);
    }
  }

  return root;
}

/**
 * Extract and parse YAML front matter from a DESIGN.md document.
 */
function parseDesignMarkdown(markdown) {
  const normalized = String(markdown).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const match = normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) {
    throw new Error("DESIGN.md is missing leading YAML front matter bounded by --- lines");
  }
  return parseFrontMatter(match[1]);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseDimension(value, label) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?px$/i.test(trimmed)) {
      return Number.parseFloat(trimmed);
    }
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return Number.parseFloat(trimmed);
    }
  }
  throw new Error(`Expected a logical px dimension or number for ${label}, got: ${String(value)}`);
}

function parseFontWeight(value, label) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  throw new Error(`Expected a numeric fontWeight for ${label}, got: ${String(value)}`);
}

function parseLineHeight(value, label) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?px$/i.test(trimmed)) {
      return Number.parseFloat(trimmed);
    }
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return Number.parseFloat(trimmed);
    }
  }
  throw new Error(`Expected a numeric or px lineHeight for ${label}, got: ${String(value)}`);
}

/**
 * Parse `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA` into `{ r, g, b, a }`.
 */
function hexToRgba(hex) {
  if (typeof hex !== "string") {
    throw new Error(`Expected hex color string, got: ${String(hex)}`);
  }
  const trimmed = hex.trim();
  const match = trimmed.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!match) {
    throw new Error(`Invalid hex color: "${hex}" (expected #RGB, #RGBA, #RRGGBB, or #RRGGBBAA)`);
  }

  let digits = match[1];
  if (digits.length === 3 || digits.length === 4) {
    digits = digits
      .split("")
      .map((c) => c + c)
      .join("");
  }

  const r = Number.parseInt(digits.slice(0, 2), 16);
  const g = Number.parseInt(digits.slice(2, 4), 16);
  const b = Number.parseInt(digits.slice(4, 6), 16);
  const a = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;

  return { r, g, b, a };
}

function compositeRgba(fg, bg) {
  const alpha = fg.a;
  const inv = 1 - alpha;
  return {
    r: fg.r * alpha + bg.r * inv,
    g: fg.g * alpha + bg.g * inv,
    b: fg.b * alpha + bg.b * inv,
    a: 1,
  };
}

/**
 * Compute WCAG 2.1 relative luminance for a hex string or `{ r, g, b }` object.
 */
function relativeLuminance(color) {
  const rgba = typeof color === "string" ? hexToRgba(color) : color;
  const toLinear = (channel) => {
    const s = Math.max(0, Math.min(1, channel / 255));
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgba.r) + 0.7152 * toLinear(rgba.g) + 0.0722 * toLinear(rgba.b);
}

/**
 * Compute WCAG 2.1 contrast ratio between foreground and background colors.
 * Composites alpha-bearing foregrounds over the background color.
 */
function contrastRatio(fgColor, bgColor, mode = "light") {
  const rawBg = typeof bgColor === "string" ? hexToRgba(bgColor) : bgColor;
  const baseBackdrop =
    mode === "dark" ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  const opaqueBg = rawBg.a < 1 ? compositeRgba(rawBg, baseBackdrop) : rawBg;

  const rawFg = typeof fgColor === "string" ? hexToRgba(fgColor) : fgColor;
  const effectiveFg = rawFg.a < 1 ? compositeRgba(rawFg, opaqueBg) : rawFg;

  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(opaqueBg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);

  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Validate WCAG 2.1 contrast pairs across both `light` and `dark` palettes.
 */
function validateContrast(colors) {
  const checks = [];
  const failures = [];

  for (const mode of ["light", "dark"]) {
    const palette = colors && colors[mode];
    if (!isPlainObject(palette)) continue;

    for (const rule of CONTRAST_RULES) {
      if (palette[rule.fg] === undefined || palette[rule.bg] === undefined) continue;

      const fgHex = String(palette[rule.fg]).toLowerCase();
      const bgHex = String(palette[rule.bg]).toLowerCase();
      const rawRatio = contrastRatio(fgHex, bgHex, mode);
      const ratio = Math.round(rawRatio * 100) / 100;
      const pass = rawRatio >= rule.min;
      const message = pass
        ? `${mode}: ${rule.fg} (${fgHex}) on ${rule.bg} (${bgHex}) = ${rawRatio.toFixed(2)}:1 >= ${rule.min.toFixed(1)}:1`
        : `${mode}: ${rule.fg} (${fgHex}) on ${rule.bg} (${bgHex}) = ${rawRatio.toFixed(2)}:1 < ${rule.min.toFixed(1)}:1`;

      const record = {
        mode,
        fgKey: rule.fg,
        bgKey: rule.bg,
        fg: fgHex,
        bg: bgHex,
        ratio,
        min: rule.min,
        pass,
        message,
      };
      checks.push(record);
      if (!pass) failures.push(record);
    }
  }

  return {
    ok: failures.length === 0,
    checks,
    failures,
  };
}

const SYSTEM_FONT_FAMILIES = new Set([
  "system",
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "sans-serif",
  "serif",
  "monospace",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sf pro",
  "sf pro display",
  "sf pro text",
  "sf mono",
  "roboto",
  "helvetica",
  "helvetica neue",
  "arial",
  "georgia",
  "times new roman",
  "courier new",
  "menlo",
  "consolas",
]);

function assertPositiveNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Expected a positive number for ${label}, got: ${String(value)}`);
  }
  return value;
}

function assertNonNegativeNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Expected a non-negative number for ${label}, got: ${String(value)}`);
  }
  return value;
}

function normalizeMotion(motion) {
  if (!isPlainObject(motion)) {
    throw new Error("DESIGN.md motion must be a mapping");
  }

  const out = { ...motion };

  if (motion.springs !== undefined) {
    if (!isPlainObject(motion.springs)) {
      throw new Error("DESIGN.md motion.springs must be a mapping");
    }
    const springs = {};
    for (const [name, spec] of Object.entries(motion.springs)) {
      if (!isPlainObject(spec)) {
        throw new Error(`motion.springs.${name} must be a mapping`);
      }
      const normalized = { ...spec };
      normalized.damping = assertPositiveNumber(spec.damping, `motion.springs.${name}.damping`);
      normalized.stiffness = assertPositiveNumber(
        spec.stiffness,
        `motion.springs.${name}.stiffness`
      );
      if (spec.mass !== undefined) {
        normalized.mass = assertPositiveNumber(spec.mass, `motion.springs.${name}.mass`);
      }
      springs[name] = normalized;
    }
    out.springs = springs;
  }

  if (motion.gestures !== undefined) {
    if (!isPlainObject(motion.gestures)) {
      throw new Error("DESIGN.md motion.gestures must be a mapping");
    }
    const gestures = { ...motion.gestures };
    if (gestures.pressScale !== undefined) {
      assertPositiveNumber(gestures.pressScale, "motion.gestures.pressScale");
      if (gestures.pressScale > 1.2) {
        throw new Error(
          `Expected motion.gestures.pressScale <= 1.2, got: ${String(gestures.pressScale)}`
        );
      }
    }
    if (gestures.swipeCommitRatio !== undefined) {
      assertPositiveNumber(gestures.swipeCommitRatio, "motion.gestures.swipeCommitRatio");
      if (gestures.swipeCommitRatio > 1) {
        throw new Error(
          `Expected motion.gestures.swipeCommitRatio <= 1, got: ${String(gestures.swipeCommitRatio)}`
        );
      }
    }
    if (gestures.swipeVelocityPx !== undefined) {
      assertPositiveNumber(gestures.swipeVelocityPx, "motion.gestures.swipeVelocityPx");
    }
    if (gestures.detentHaptic !== undefined && typeof gestures.detentHaptic !== "boolean") {
      throw new Error(
        `Expected a boolean for motion.gestures.detentHaptic, got: ${String(gestures.detentHaptic)}`
      );
    }
    out.gestures = gestures;
  }

  if (motion.layout !== undefined) {
    if (!isPlainObject(motion.layout)) {
      throw new Error("DESIGN.md motion.layout must be a mapping");
    }
    const layout = { ...motion.layout };
    if (layout.maxStaggerItems !== undefined) {
      assertNonNegativeNumber(layout.maxStaggerItems, "motion.layout.maxStaggerItems");
    }
    if (layout.staggerStepMs !== undefined) {
      assertNonNegativeNumber(layout.staggerStepMs, "motion.layout.staggerStepMs");
    }
    out.layout = layout;
  }

  if (motion.scroll !== undefined) {
    if (!isPlainObject(motion.scroll)) {
      throw new Error("DESIGN.md motion.scroll must be a mapping");
    }
    const scroll = { ...motion.scroll };
    if (scroll.headerCollapseDistance !== undefined) {
      assertNonNegativeNumber(
        scroll.headerCollapseDistance,
        "motion.scroll.headerCollapseDistance"
      );
    }
    if (scroll.parallaxMaxOffset !== undefined) {
      assertNonNegativeNumber(scroll.parallaxMaxOffset, "motion.scroll.parallaxMaxOffset");
    }
    out.scroll = scroll;
  }

  if (motion.reducedMotion !== undefined) {
    if (!isPlainObject(motion.reducedMotion)) {
      throw new Error("DESIGN.md motion.reducedMotion must be a mapping");
    }
    const reducedMotion = { ...motion.reducedMotion };
    if (reducedMotion.fallbackFadeMs !== undefined) {
      assertNonNegativeNumber(
        reducedMotion.fallbackFadeMs,
        "motion.reducedMotion.fallbackFadeMs"
      );
    }
    out.reducedMotion = reducedMotion;
  }

  return out;
}

function hasFontFilesInDir(dirPath, maxDepth = 2) {
  if (maxDepth < 0 || !fs.existsSync(dirPath)) return false;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isFile() && /\.(?:ttf|otf)$/i.test(entry.name)) {
      return true;
    }
    if (entry.isDirectory() && maxDepth > 0) {
      if (hasFontFilesInDir(path.join(dirPath, entry.name), maxDepth - 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Advisory check for Expo / React Native repos: warns when DESIGN.md declares
 * non-system branded font families without detected font-loading wiring
 * (`expo-font`, `@expo-google-fonts/*`, app config font plugin, or bundled `.ttf`/`.otf`).
 */
function checkFontWiring(cwd, tokens) {
  const pkgPath = path.join(cwd, "package.json");
  if (!fs.existsSync(pkgPath)) return [];

  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return [];
  }

  const allDeps = {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {}),
  };
  if (!allDeps.expo && !allDeps["react-native"]) {
    return [];
  }

  const declaredFamilies = new Set();
  for (const spec of Object.values((tokens && tokens.type) || {})) {
    const raw = (spec && (spec.sourceFontFamily || spec.fontFamily)) || "";
    const trimmed = String(raw).trim();
    if (!trimmed) continue;
    if (SYSTEM_FONT_FAMILIES.has(trimmed.toLowerCase())) continue;
    declaredFamilies.add(trimmed);
  }

  if (declaredFamilies.size === 0) return [];

  const depNames = Object.keys(allDeps);
  const hasFontDep = depNames.some(
    (name) => name === "expo-font" || name.startsWith("@expo-google-fonts/")
  );
  if (hasFontDep) return [];

  const appConfigCandidates = ["app.json", "app.config.js", "app.config.ts", "app.config.cjs"];
  for (const candidate of appConfigCandidates) {
    const full = path.join(cwd, candidate);
    if (!fs.existsSync(full)) continue;
    try {
      const content = fs.readFileSync(full, "utf8");
      if (/expo-font|\.(?:ttf|otf)\b/i.test(content)) {
        return [];
      }
    } catch {
      // Ignore unreadable config file
    }
  }

  const fontDirs = ["assets/fonts", "src/assets/fonts", "fonts", "assets"];
  for (const rel of fontDirs) {
    if (hasFontFilesInDir(path.join(cwd, rel), rel === "assets" ? 1 : 2)) {
      return [];
    }
  }

  const list = Array.from(declaredFamilies).sort().join(", ");
  return [
    `Declared branded font(s) [${list}] have no detected Expo/RN font loader (expo-font, @expo-google-fonts/*, or bundled .ttf/.otf in assets/fonts/). Native builds will silently fall back to system fonts — wire fonts via expo-font or declare system families in DESIGN.md.`,
  ];
}

function normalizeColorMap(map, label) {
  const out = {};
  for (const [key, value] of Object.entries(map)) {
    // Validate every color token upfront so bad hex fails early.
    hexToRgba(value);
    out[key] = String(value).trim().toLowerCase();
  }
  if (Object.keys(out).length === 0) {
    throw new Error(`${label} must define at least one color role`);
  }
  return out;
}

/**
 * Compile parsed front matter (or markdown) into normalized design tokens.
 */
function compileTokens(input) {
  const frontMatter = typeof input === "string" ? parseDesignMarkdown(input) : input;
  if (!isPlainObject(frontMatter)) {
    throw new Error("Expected parsed DESIGN.md front matter object");
  }

  const { colors, spacing, rounded, typography, motion } = frontMatter;
  if (!isPlainObject(colors) || !isPlainObject(colors.light) || !isPlainObject(colors.dark)) {
    throw new Error("DESIGN.md front matter must define colors.light and colors.dark mappings");
  }

  const lightKeys = Object.keys(colors.light).sort();
  const darkKeys = Object.keys(colors.dark).sort();
  const lightSet = new Set(lightKeys);
  const darkSet = new Set(darkKeys);
  const missingInDark = lightKeys.filter((key) => !darkSet.has(key));
  const extraInDark = darkKeys.filter((key) => !lightSet.has(key));

  if (missingInDark.length > 0 || extraInDark.length > 0) {
    const parts = [];
    if (missingInDark.length > 0) {
      parts.push(`missing in dark: ${missingInDark.join(", ")}`);
    }
    if (extraInDark.length > 0) {
      parts.push(`extra in dark (missing in light): ${extraInDark.join(", ")}`);
    }
    throw new Error(`Theme color role mismatch between light and dark (${parts.join("; ")})`);
  }

  const normalizedColors = {};
  if (typeof colors.primary === "string") {
    hexToRgba(colors.primary);
    normalizedColors.primary = colors.primary.trim().toLowerCase();
  }
  normalizedColors.light = normalizeColorMap(colors.light, "colors.light");
  normalizedColors.dark = normalizeColorMap(colors.dark, "colors.dark");

  const normalizedSpacing = {};
  if (spacing !== undefined) {
    if (!isPlainObject(spacing)) {
      throw new Error("DESIGN.md spacing must be a mapping");
    }
    for (const [key, value] of Object.entries(spacing)) {
      normalizedSpacing[key] = parseDimension(value, `spacing.${key}`);
    }
  }

  const normalizedRounded = {};
  if (rounded !== undefined) {
    if (!isPlainObject(rounded)) {
      throw new Error("DESIGN.md rounded must be a mapping");
    }
    for (const [key, value] of Object.entries(rounded)) {
      normalizedRounded[key] = parseDimension(value, `rounded.${key}`);
    }
  }

  const normalizedType = {};
  if (typography !== undefined) {
    if (!isPlainObject(typography)) {
      throw new Error("DESIGN.md typography must be a mapping");
    }
    for (const [role, spec] of Object.entries(typography)) {
      if (!isPlainObject(spec)) {
        throw new Error(`typography.${role} must be a mapping`);
      }
      if (!spec.fontFamily || typeof spec.fontFamily !== "string") {
        throw new Error(`typography.${role}.fontFamily must be a non-empty string`);
      }
      const entry = {
        fontFamily:
          typeof spec.fontAlias === "string" && spec.fontAlias.trim()
            ? spec.fontAlias.trim()
            : spec.fontFamily.trim(),
        fontSize: parseDimension(spec.fontSize, `typography.${role}.fontSize`),
        fontWeight: parseFontWeight(spec.fontWeight, `typography.${role}.fontWeight`),
      };
      if (typeof spec.fontAlias === "string" && spec.fontAlias.trim()) {
        entry.sourceFontFamily = spec.fontFamily.trim();
      }
      if (spec.lineHeight !== undefined) {
        entry.lineHeight = parseLineHeight(spec.lineHeight, `typography.${role}.lineHeight`);
      }
      if (spec.letterSpacing !== undefined) {
        entry.letterSpacing = spec.letterSpacing;
      }
      normalizedType[role] = entry;
    }
  }

  const result = {
    meta: {
      name: typeof frontMatter.name === "string" ? frontMatter.name : undefined,
      version: frontMatter.version !== undefined ? String(frontMatter.version) : undefined,
      description:
        typeof frontMatter.description === "string" ? frontMatter.description : undefined,
      prefix:
        typeof frontMatter.prefix === "string" && frontMatter.prefix.trim()
          ? frontMatter.prefix.trim()
          : undefined,
    },
    colors: normalizedColors,
    spacing: normalizedSpacing,
    rounded: normalizedRounded,
    type: normalizedType,
  };

  if (motion !== undefined) {
    result.motion = normalizeMotion(motion);
  }

  return result;
}

function toKebabCase(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

function resolvePrefix(tokens, options) {
  const raw = (options && options.prefix) || (tokens.meta && tokens.meta.prefix) || DEFAULT_PREFIX;
  const prefix = String(raw).trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(prefix)) {
    throw new Error(`Invalid CSS token prefix "${raw}" (expected lowercase alphanumeric/hyphen)`);
  }
  return prefix;
}

function findVariantBlock(css, mode) {
  const pattern = new RegExp(`@variant\\s+${mode}\\s*\\{`);
  const match = pattern.exec(css);
  if (!match) {
    throw new Error(`Missing "@variant ${mode} {" block in target CSS`);
  }
  const openBraceIndex = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = openBraceIndex; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return {
          start: openBraceIndex + 1,
          end: i,
        };
      }
    }
  }
  throw new Error(`Unterminated "@variant ${mode} {" block in target CSS`);
}

/**
 * Idempotently update `@variant light { ... }` and `@variant dark { ... }` in Uniwind CSS,
 * replacing only `--color-<prefix>-*` declarations.
 */
function emitUniwindCss(existingCss, tokens, options = {}) {
  const prefix = resolvePrefix(tokens, options);
  const roles = Object.keys(tokens.colors.light);
  let css = String(existingCss).replace(/\r\n/g, "\n");
  const varPattern = new RegExp(`^([ \\t]*)--color-${prefix}-[^:]+:[^;]+;[ \\t]*$`);

  for (const mode of ["light", "dark"]) {
    const block = findVariantBlock(css, mode);
    const body = css.slice(block.start, block.end);
    const lines = body.split("\n");

    let indent = "      ";
    let firstVarLineIndex = -1;
    const preserved = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = line.match(varPattern);
      if (match) {
        if (firstVarLineIndex === -1) {
          firstVarLineIndex = preserved.length;
          indent = match[1] || indent;
        }
        continue;
      }
      preserved.push(line);
    }

    if (firstVarLineIndex === -1) {
      // Infer indentation from an existing declaration line inside the variant block if present.
      const declLine = lines.find((line) => /^[ \t]+--|\S/.test(line) && line.trim().length > 0);
      if (declLine) {
        const leading = declLine.match(/^([ \t]*)/);
        if (leading && leading[1]) indent = leading[1];
      }
    }

    const generatedLines = roles.map(
      (role) => `${indent}--color-${prefix}-${toKebabCase(role)}: ${tokens.colors[mode][role]};`
    );

    let nextBody;
    if (firstVarLineIndex !== -1) {
      preserved.splice(firstVarLineIndex, 0, ...generatedLines);
      nextBody = preserved.join("\n");
    } else if (body.trim().length === 0) {
      const closingIndent = body.includes("\n") ? body.slice(body.lastIndexOf("\n") + 1) : "";
      nextBody = `\n${generatedLines.join("\n")}\n${closingIndent}`;
    } else {
      const leadingNewline = body.startsWith("\n") ? "" : "\n";
      nextBody = `${leadingNewline}\n${generatedLines.join("\n")}${body}`;
    }

    css = css.slice(0, block.start) + nextBody + css.slice(block.end);
  }

  return css;
}

/**
 * Generate or idempotently update a marker-bounded standard CSS custom-property block.
 */
function emitStandardCss(existingCss, tokens, options = {}) {
  const rawPrefix =
    (options && options.prefix) || (tokens.meta && tokens.meta.prefix) || "";
  const prefixSegment = rawPrefix ? `${resolvePrefix(tokens, options)}-` : "";
  const roles = Object.keys(tokens.colors.light);

  const rootLines = roles.map(
    (role) => `  --color-${prefixSegment}${toKebabCase(role)}: ${tokens.colors.light[role]};`
  );
  for (const [key, value] of Object.entries(tokens.spacing || {})) {
    rootLines.push(`  --space-${prefixSegment}${toKebabCase(key)}: ${value}px;`);
  }
  for (const [key, value] of Object.entries(tokens.rounded || {})) {
    rootLines.push(`  --radius-${prefixSegment}${toKebabCase(key)}: ${value}px;`);
  }

  const darkLines = roles.map(
    (role) => `  --color-${prefixSegment}${toKebabCase(role)}: ${tokens.colors.dark[role]};`
  );

  const block = [
    CSS_MARKER_START,
    ":root {",
    ...rootLines,
    "}",
    "",
    '[data-theme="dark"] {',
    ...darkLines,
    "}",
    CSS_MARKER_END,
  ].join("\n");

  const normalized = String(existingCss || "").replace(/\r\n/g, "\n");
  const startIdx = normalized.indexOf(CSS_MARKER_START);
  const endIdx = normalized.indexOf(CSS_MARKER_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return (
      normalized.slice(0, startIdx) +
      block +
      normalized.slice(endIdx + CSS_MARKER_END.length)
    );
  }

  if (normalized.trim().length === 0) {
    return `${block}\n`;
  }

  const suffix = normalized.endsWith("\n") ? "\n" : "\n\n";
  return `${normalized}${suffix}${block}\n`;
}

function buildJsonPayload(tokens) {
  const payload = {
    colors: tokens.colors,
    spacing: tokens.spacing,
    rounded: tokens.rounded,
    type: tokens.type,
  };
  if (tokens.motion !== undefined) {
    payload.motion = tokens.motion;
  }
  return payload;
}

function normalizeText(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function writeFileEnsuringDir(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

/**
 * Compile DESIGN.md, run WCAG contrast validation, and sync or check target files.
 */
function syncDesignTokens(options = {}) {
  const cwd = options.cwd || process.cwd();
  const designPath = path.resolve(cwd, options.designPath || DEFAULT_DESIGN_PATH);
  const outJsonPath = path.resolve(cwd, options.outJsonPath || DEFAULT_OUT_JSON);
  const outCssPath = path.resolve(cwd, options.outCssPath || DEFAULT_OUT_CSS);
  let target =
    options.target !== undefined && options.target !== null
      ? String(options.target).toLowerCase()
      : null;
  if (!target) {
    if (fs.existsSync(outCssPath)) {
      const existingCss = fs.readFileSync(outCssPath, "utf8");
      if (existingCss.includes(CSS_MARKER_START) && !existingCss.includes("@variant light {")) {
        target = "css";
      }
    }
  }
  if (!target) {
    target = DEFAULT_TARGET;
  }
  const check = Boolean(options.check);
  const runContrast = options.contrast !== false;

  if (!["uniwind", "css", "json"].includes(target)) {
    throw new Error(`Unsupported target "${target}". Expected one of: uniwind, css, json`);
  }

  if (!fs.existsSync(designPath)) {
    throw new Error(`DESIGN.md not found at ${designPath}`);
  }

  const markdown = fs.readFileSync(designPath, "utf8");
  const tokens = compileTokens(markdown);
  const prefix =
    target === "uniwind"
      ? resolvePrefix(tokens, options)
      : options.prefix || (tokens.meta && tokens.meta.prefix) || DEFAULT_PREFIX;

  const contrast = runContrast
    ? validateContrast(tokens.colors)
    : { ok: true, checks: [], failures: [], skipped: true };

  const jsonContent = JSON.stringify(buildJsonPayload(tokens), null, 2) + "\n";
  let cssContent = null;

  if (target === "uniwind") {
    if (!fs.existsSync(outCssPath)) {
      throw new Error(`Target CSS file not found for uniwind emitter: ${outCssPath}`);
    }
    const existingCss = fs.readFileSync(outCssPath, "utf8");
    cssContent = emitUniwindCss(existingCss, tokens, { prefix: options.prefix });
  } else if (target === "css") {
    const existingCss = fs.existsSync(outCssPath) ? fs.readFileSync(outCssPath, "utf8") : "";
    cssContent = emitStandardCss(existingCss, tokens, { prefix: options.prefix });
  }

  const drift = [];
  const written = [];

  if (check) {
    const currentJson = fs.existsSync(outJsonPath)
      ? normalizeText(fs.readFileSync(outJsonPath, "utf8"))
      : null;
    if (currentJson !== jsonContent) {
      drift.push(outJsonPath);
    }
    if (cssContent !== null) {
      const currentCss = fs.existsSync(outCssPath)
        ? normalizeText(fs.readFileSync(outCssPath, "utf8"))
        : null;
      if (currentCss !== cssContent) {
        drift.push(outCssPath);
      }
    }
  } else if (contrast.ok) {
    writeFileEnsuringDir(outJsonPath, jsonContent);
    written.push(outJsonPath);
    if (cssContent !== null) {
      writeFileEnsuringDir(outCssPath, cssContent);
      written.push(outCssPath);
    }
  }

  const warnings = checkFontWiring(cwd, tokens);
  const ok = contrast.ok && drift.length === 0;
  return {
    ok,
    target,
    prefix,
    designPath,
    outJsonPath,
    outCssPath: target === "json" ? null : outCssPath,
    contrast,
    drift,
    written,
    warnings,
    tokens,
  };
}

function parseCliArgs(argv) {
  const opts = {
    designPath: DEFAULT_DESIGN_PATH,
    target: undefined,
    outJsonPath: DEFAULT_OUT_JSON,
    outCssPath: DEFAULT_OUT_CSS,
    prefix: undefined,
    check: false,
    contrast: true,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--check") {
      opts.check = true;
      continue;
    }
    if (arg === "--no-contrast") {
      opts.contrast = false;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }

    const eqIdx = arg.indexOf("=");
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    const nextValue = () => {
      if (eqIdx !== -1) return arg.slice(eqIdx + 1);
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      i += 1;
      return argv[i];
    };

    if (flag === "--design") opts.designPath = nextValue();
    else if (flag === "--target") opts.target = nextValue();
    else if (flag === "--out-json") opts.outJsonPath = nextValue();
    else if (flag === "--out-css") opts.outCssPath = nextValue();
    else if (flag === "--prefix") opts.prefix = nextValue();
    else throw new Error(`Unknown flag: ${arg}`);
  }

  return opts;
}

function printUsage() {
  console.log(
    [
      "Usage: node design-tokens/index.cjs [options]",
      "",
      "Options:",
      "  --design <path>              Path to DESIGN.md (default: DESIGN.md)",
      "  --target <uniwind|css|json>  Output emitter target (default: uniwind)",
      "  --out-json <path>            Output JSON path (default: src/lib/design-tokens.json)",
      "  --out-css <path>             Output CSS path (default: src/global.css)",
      "  --prefix <name>              CSS variable prefix (default: front-matter prefix or theme)",
      "  --check                      Fail non-zero on contrast failures or generated file drift",
      "  --no-contrast                Skip WCAG 2.1 contrast gate",
      "  --json                       Print JSON summary",
      "  --help, -h                   Show this help",
    ].join("\n")
  );
}

function runDesignTokensCli(argv = process.argv.slice(2), cwd = process.cwd()) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  }

  if (opts.help) {
    printUsage();
    return 0;
  }

  try {
    const result = syncDesignTokens({ ...opts, cwd });

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            ok: result.ok,
            target: result.target,
            prefix: result.prefix,
            designPath: result.designPath,
            outJsonPath: result.outJsonPath,
            outCssPath: result.outCssPath,
            written: result.written,
            drift: result.drift,
            warnings: result.warnings,
            contrast: {
              ok: result.contrast.ok,
              checked: result.contrast.checks.length,
              failures: result.contrast.failures,
            },
          },
          null,
          2
        )
      );
      return result.ok ? 0 : 1;
    }

    if (!result.contrast.ok) {
      console.error("WCAG 2.1 contrast gate failed:");
      for (const failure of result.contrast.failures) {
        console.error(`  - ${failure.message}`);
      }
    }

    if (result.drift.length > 0) {
      console.error("Design token output drift detected (re-run without --check):");
      for (const file of result.drift) {
        console.error(`  - ${file}`);
      }
    }

    if (result.warnings && result.warnings.length > 0) {
      for (const warning of result.warnings) {
        console.warn(`Warning: ${warning}`);
      }
    }

    if (result.ok) {
      const action = opts.check ? "Design tokens verified" : "Design tokens synced";
      const suffix = result.contrast.skipped
        ? "contrast skipped"
        : `${result.contrast.checks.length} contrast checks passed`;
      console.log(`${action} (${result.target}, ${suffix}).`);
      return 0;
    }

    return 1;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = runDesignTokensCli(process.argv.slice(2));
}

module.exports = {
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
  runDesignTokensCli,
};
