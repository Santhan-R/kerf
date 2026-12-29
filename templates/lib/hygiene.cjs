/**
 * lib/hygiene.cjs
 *
 * Zero-dependency Layer 2 static invariant checker for expo-android-kit.
 *
 * Severity levels:
 *   - "error"         Hard fail immediately (even during local dev checks)
 *   - "critical-warn" Warning during dev; promoted to hard fail under `--strict`
 *                     (intended for precommit / pre-push / CI gates)
 *
 * Per-line or per-file waivers:
 *   Add `// eak-ignore <rule-id>` on the offending line (or top of file).
 */

const fs = require("node:fs");
const path = require("node:path");
const { readKitManifest } = require("./config.cjs");

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const RASTER_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"]);
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".expo",
  ".fallow",
  "android",
  "ios",
  "dist",
  "build",
  "coverage",
]);

const DEFAULT_HYGIENE = {
  validator: "any", // "any" | "zod/mini" | "valibot"
  enforceExpoImage: null, // auto-detected from package.json if null
  maxImageWidth: 1600,
  maxImageBytes: 150 * 1024, // 150 KiB
  maxInlineSvgPaths: 25,
  srcDir: "src",
  assetsDir: "assets",
};

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function resolveHygieneConfig(projectRoot, overrides = {}) {
  const manifest = readKitManifest(path.resolve(__dirname, ".."));
  const pkg = readJsonSafe(path.join(projectRoot, "package.json")) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const fromManifest = manifest?.preferences?.hygiene || {};

  const merged = {
    ...DEFAULT_HYGIENE,
    ...fromManifest,
    ...overrides,
  };

  if (merged.enforceExpoImage === null || merged.enforceExpoImage === undefined) {
    merged.enforceExpoImage = Boolean(deps["expo-image"]);
  }

  return merged;
}

function walkFiles(rootDir, filterFn, results = []) {
  if (!fs.existsSync(rootDir)) return results;
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkFiles(path.join(rootDir, entry.name), filterFn, results);
    } else if (entry.isFile()) {
      const fullPath = path.join(rootDir, entry.name);
      if (!filterFn || filterFn(fullPath, entry.name)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function toRel(projectRoot, filePath) {
  return path.relative(projectRoot, filePath).replace(/\\/g, "/");
}

function lineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isWaived(content, lineNumber, ruleId) {
  const lines = content.split(/\r?\n/);
  const targetLine = lines[lineNumber - 1] || "";
  const prevLine = lineNumber > 1 ? lines[lineNumber - 2] || "" : "";
  const header = lines.slice(0, 5).join("\n");
  const pattern = new RegExp(`eak-ignore(?:\\s+[^\\r\\n]*\\b${ruleId}\\b|\\s*$)`);
  return pattern.test(targetLine) || pattern.test(prevLine) || pattern.test(header);
}

function isPngMagic(buf) {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function readImageDimensions(filePath) {
  let buf;
  try {
    const fd = fs.openSync(filePath, "r");
    const size = Math.min(fs.fstatSync(fd).size, 65536);
    buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, 0);
    fs.closeSync(fd);
  } catch {
    return null;
  }

  // PNG
  if (isPngMagic(buf) && buf.length >= 24) {
    return {
      format: "png",
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }

  // GIF
  if (
    buf.length >= 10 &&
    (buf.toString("ascii", 0, 6) === "GIF89a" || buf.toString("ascii", 0, 6) === "GIF87a")
  ) {
    return {
      format: "gif",
      width: buf.readUInt16LE(6),
      height: buf.readUInt16LE(8),
    };
  }

  // WebP (RIFF....WEBP)
  if (
    buf.length >= 30 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { format: "webp", width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { format: "webp", width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { format: "webp", width, height };
    }
  }

  // JPEG (SOF0..SOF2 markers)
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return {
          format: "jpeg",
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  // AVIF / HEIF (ISOBMFF `ispe` box: 4-byte size + "ispe" + 4-byte version/flags + u32 width + u32 height)
  if (buf.length >= 16 && buf.toString("ascii", 4, 8) === "ftyp") {
    const ispeIdx = buf.indexOf(Buffer.from("ispe", "ascii"));
    if (ispeIdx !== -1 && ispeIdx + 16 <= buf.length) {
      const width = buf.readUInt32BE(ispeIdx + 8);
      const height = buf.readUInt32BE(ispeIdx + 12);
      if (width > 0 && height > 0 && width < 65536 && height < 65536) {
        return { format: "avif", width, height };
      }
    }
  }

  return null;
}

function collectAppJsonAssetPaths(projectRoot) {
  const refs = new Set();
  const appJson = readJsonSafe(path.join(projectRoot, "app.json"));
  if (!appJson) return refs;

  function scan(value) {
    if (typeof value === "string") {
      const normalized = value.replace(/\\/g, "/").replace(/^\.\//, "");
      if (normalized.startsWith("assets/")) {
        refs.add(normalized);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) scan(item);
      return;
    }
    if (value && typeof value === "object") {
      for (const val of Object.values(value)) scan(val);
    }
  }
  scan(appJson);
  return refs;
}

function extractBalancedDelimited(content, openIdx, openChar, closeChar) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = openIdx; i < content.length; i += 1) {
    const ch = content[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && (inSingle || inDouble || inTemplate)) {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "`") {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;

    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return content.slice(openIdx, i + 1);
      }
    }
  }
  return "";
}

function extractBalancedBody(content, openBraceIdx) {
  return extractBalancedDelimited(content, openBraceIdx, "{", "}");
}

function hasRootStatusBar(projectRoot, srcDir) {
  for (const name of ["_layout.tsx", "_layout.jsx", "_layout.ts", "_layout.js"]) {
    const p = path.join(projectRoot, srcDir || "src", "app", name);
    if (fs.existsSync(p)) {
      const text = fs.readFileSync(p, "utf8");
      if (/<StatusBar\b/.test(text)) return true;
    }
  }
  return false;
}

function checkZustandSelectors(relFile, content, findings) {
  const storeCallRegex = /\buse[A-Z][A-Za-z0-9_]*Store\s*\(/g;
  let match;
  while ((match = storeCallRegex.exec(content)) !== null) {
    // Skip React.useSyncExternalStore
    if (/useSyncExternalStore\s*\($/.test(match[0])) continue;
    const openParenIdx = match.index + match[0].length - 1;
    const argExpr = extractBalancedDelimited(content, openParenIdx, "(", ")");
    if (!argExpr || !/=>/.test(argExpr) || /\buseShallow\s*\(/.test(argExpr)) continue;

    const unstableMatch = argExpr.match(/(?:\?\?|\|\|)\s*(?:\[\s*\]|\{\s*\})|\.(?:filter|map)\s*\(/);
    if (!unstableMatch) continue;

    const line = lineNumberAt(content, match.index);
    if (isWaived(content, line, "zustand-unstable-selector")) continue;
    findings.push({
      rule: "zustand-unstable-selector",
      severity: "critical-warn",
      file: relFile,
      line,
      message: `Zustand selector allocates a new reference (${unstableMatch[0].trim()}), risking infinite re-renders or per-update GC churn.`,
      fix: "Hoist a module-level EMPTY_* constant for fallbacks, precompute scalar counts in store actions, or wrap with `useShallow`.",
    });
  }
}

function checkRedundantStatusBar(relFile, content, rootHasStatusBar, findings) {
  if (!rootHasStatusBar) return;
  if (/(?:^|\/)app\/_layout\.(?:tsx|jsx|ts|js)$/.test(relFile)) return;
  if (!(relFile.endsWith(".tsx") || relFile.endsWith(".jsx"))) return;

  const statusBarRegex =
    /<StatusBar\b[^>]*\bstyle\s*=\s*(?:\{[^}]*\?[^}]*(?:["']light["'][^}]*["']dark["']|["']dark["'][^}]*["']light["'])[^}]*\}|["']auto["'])/g;
  let match;
  while ((match = statusBarRegex.exec(content)) !== null) {
    const line = lineNumberAt(content, match.index);
    if (isWaived(content, line, "redundant-theme-status-bar")) continue;
    findings.push({
      rule: "redundant-theme-status-bar",
      severity: "critical-warn",
      file: relFile,
      line,
      message:
        "Redundant theme-following <StatusBar> outside root _layout.tsx adds duplicate focus/theme listeners.",
      fix: "Remove this <StatusBar> and rely on the root _layout.tsx <StatusBar> (hardcoded overrides like `style=\"light\"` over dark hero images remain allowed).",
    });
  }
}

function checkLayoutRootHooks(relFile, content, findings) {
  const fnRegex = /(?:export\s+default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*\{/g;
  let match;
  while ((match = fnRegex.exec(content)) !== null) {
    const fnName = match[1];
    const openBraceIdx = match.index + match[0].length - 1;
    const body = extractBalancedBody(content, openBraceIdx);
    if (!body) continue;

    // Only flag layout components that directly render <Stack or <Tabs
    if (!/<(?:Stack|Tabs)\b/.test(body)) continue;

    const hookRegex = /\b(usePathname|useSegments|useSafeAreaInsets)\s*\(/g;
    let hookMatch;
    while ((hookMatch = hookRegex.exec(body)) !== null) {
      const absIdx = openBraceIdx + hookMatch.index;
      const line = lineNumberAt(content, absIdx);
      if (isWaived(content, line, "layout-root-hook")) continue;
      findings.push({
        rule: "layout-root-hook",
        severity: "critical-warn",
        file: relFile,
        line,
        message: `${fnName}() calls ${hookMatch[1]}() in the same component that renders <Stack>/<Tabs>.`,
        fix: `Extract ${hookMatch[1]}() into an isolated child component so the navigator does not re-render on every route/inset change.`,
      });
    }
  }
}

function checkSourceFile(projectRoot, filePath, config, findings, context = {}) {
  const relFile = toRel(projectRoot, filePath);
  const content = fs.readFileSync(filePath, "utf8");

  // 1. no-rn-image (Hard Error)
  if (config.enforceExpoImage) {
    const rnImportRegex = /import\s+(?!type\s)\{([^}]+)\}\s+from\s+["']react-native["']/g;
    let match;
    while ((match = rnImportRegex.exec(content)) !== null) {
      const specifiers = match[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const hasValueImage = specifiers.some((spec) => {
        if (/^type\s+/.test(spec)) return false;
        const imported = spec.split(/\s+as\s+/)[0].trim();
        return imported === "Image";
      });
      if (hasValueImage) {
        const line = lineNumberAt(content, match.index);
        if (!isWaived(content, line, "no-rn-image")) {
          findings.push({
            rule: "no-rn-image",
            severity: "error",
            file: relFile,
            line,
            message:
              'Importing `Image` from "react-native" is disallowed when `expo-image` is active.',
            fix: 'Use `import { Image } from "expo-image"` instead (Fresco GIF/WebP decoders are disabled).',
          });
        }
      }
    }
  }

  // 2. no-barrel-google-fonts (Hard Error)
  const fontImportRegex =
    /import\s+(?!type\s)\{([^}]+)\}\s+from\s+["'](@expo-google-fonts\/[^/"']+)["']/g;
  let fontMatch;
  while ((fontMatch = fontImportRegex.exec(content)) !== null) {
    const specifiers = fontMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const weightSpec = specifiers.find((s) => /_\d{3}[A-Za-z]+/.test(s));
    if (weightSpec) {
      const line = lineNumberAt(content, fontMatch.index);
      if (!isWaived(content, line, "no-barrel-google-fonts")) {
        const weightPart = weightSpec.match(/_(\d{3}[A-Za-z]+)/)?.[1] || "400Regular";
        findings.push({
          rule: "no-barrel-google-fonts",
          severity: "error",
          file: relFile,
          line,
          message: `Root barrel import from "${fontMatch[2]}" bundles all font weights.`,
          fix: `Import the exact weight subpath instead: \`${fontMatch[2]}/${weightPart}\`.`,
        });
      }
    }
  }

  // 3. enforce-validator (Hard Error when opted into zod/mini or valibot)
  if (config.validator === "zod/mini" || config.validator === "valibot") {
    const disallowed =
      config.validator === "zod/mini"
        ? /import\s+(?!type\s)[^;\n]+from\s+["']zod["']/g
        : /import\s+(?!type\s)[^;\n]+from\s+["'](zod|zod\/mini)["']/g;
    let valMatch;
    while ((valMatch = disallowed.exec(content)) !== null) {
      const line = lineNumberAt(content, valMatch.index);
      if (!isWaived(content, line, "enforce-validator")) {
        findings.push({
          rule: "enforce-validator",
          severity: "error",
          file: relFile,
          line,
          message: `Disallowed validator import (project policy: "${config.validator}").`,
          fix:
            config.validator === "zod/mini"
              ? 'Use `import * as z from "zod/mini"` instead of `"zod"`.'
              : 'Use `import * as v from "valibot"` instead of `"zod"`.',
        });
      }
    }
  }

  // 4. layout-root-hook (Critical Warning)
  if (/(?:^|\/)_layout\.(?:tsx|jsx|ts|js)$/.test(relFile)) {
    checkLayoutRootHooks(relFile, content, findings);
  }

  // 5. svg-heavy-inline (Critical Warning)
  if ((relFile.endsWith(".tsx") || relFile.endsWith(".jsx")) && /<Svg\b/.test(content)) {
    const pathMatches = content.match(/<Path\b/g);
    const pathCount = pathMatches ? pathMatches.length : 0;
    if (pathCount > config.maxInlineSvgPaths && !isWaived(content, 1, "svg-heavy-inline")) {
      findings.push({
        rule: "svg-heavy-inline",
        severity: "critical-warn",
        file: relFile,
        line: 1,
        message: `Inline <Svg> has ${pathCount} <Path> nodes (threshold: ${config.maxInlineSvgPaths}).`,
        fix: "Export complex multi-path illustrations as WebP/AVIF and render with `expo-image`.",
      });
    }
  }

  // 6. zustand-unstable-selector (Critical Warning)
  checkZustandSelectors(relFile, content, findings);

  // 7. redundant-theme-status-bar (Critical Warning)
  checkRedundantStatusBar(relFile, content, Boolean(context.rootHasStatusBar), findings);
}

function checkAssets(projectRoot, config, findings) {
  const assetsRoot = path.join(projectRoot, config.assetsDir || "assets");
  const appJsonRefs = collectAppJsonAssetPaths(projectRoot);

  // Build reference corpus once (src + app.json + app.config.* + plugins)
  const corpusChunks = [];
  for (const cfgFile of ["app.json", "app.config.js", "app.config.ts", "app.config.cjs"]) {
    const p = path.join(projectRoot, cfgFile);
    if (fs.existsSync(p)) {
      corpusChunks.push(fs.readFileSync(p, "utf8"));
    }
  }
  for (const dirName of [config.srcDir || "src", "plugins"]) {
    const files = walkFiles(path.join(projectRoot, dirName), (fp) =>
      CODE_EXTENSIONS.has(path.extname(fp).toLowerCase()),
    );
    for (const fp of files) {
      corpusChunks.push(fs.readFileSync(fp, "utf8"));
    }
  }
  const corpus = corpusChunks.join("\n").replace(/\\/g, "/");

  if (fs.existsSync(assetsRoot)) {
    const assetFiles = walkFiles(assetsRoot);
    for (const assetPath of assetFiles) {
      const rel = toRel(projectRoot, assetPath);
      const ext = path.extname(assetPath).toLowerCase();
      const base = path.basename(assetPath);
      const stat = fs.statSync(assetPath);

      // Misnamed WebP check (PNG magic bytes inside .webp)
      if (ext === ".webp") {
        const fd = fs.openSync(assetPath, "r");
        const header = Buffer.alloc(12);
        fs.readSync(fd, header, 0, 12, 0);
        fs.closeSync(fd);
        if (isPngMagic(header)) {
          findings.push({
            rule: "asset-misnamed-webp",
            severity: "critical-warn",
            file: rel,
            line: 1,
            message: "File has .webp extension but contains PNG magic bytes (89 50 4E 47).",
            fix: "Re-encode as true WebP (e.g. `magick input -define webp:lossless=true webp:output`).",
          });
        }
      }

      // Unused asset check (including directory bundles referenced in app.json, e.g. assets/expo.icon)
      let referencedByAppJson = appJsonRefs.has(rel);
      if (!referencedByAppJson) {
        for (const ref of appJsonRefs) {
          if (rel.startsWith(`${ref}/`)) {
            referencedByAppJson = true;
            break;
          }
        }
      }
      const isReferenced =
        referencedByAppJson ||
        corpus.includes(rel) ||
        corpus.includes(`/${base}`) ||
        corpus.includes(`"${base}"`) ||
        corpus.includes(`'${base}'`);

      if (!isReferenced) {
        findings.push({
          rule: "asset-unused",
          severity: "critical-warn",
          file: rel,
          line: 1,
          message: `Asset (${(stat.size / 1024).toFixed(1)} KiB) has no references in src/, app.json, or plugins/.`,
          fix: "Remove unused template/dead assets to keep the repo clean.",
        });
      }

      // Oversized runtime raster asset check (exempt app.json prebuild icon/splash sources)
      if (RASTER_EXTENSIONS.has(ext) && !appJsonRefs.has(rel)) {
        const dims = readImageDimensions(assetPath);
        const maxDim = dims ? Math.max(dims.width, dims.height) : 0;
        if (maxDim > config.maxImageWidth) {
          findings.push({
            rule: "asset-oversized",
            severity: "critical-warn",
            file: rel,
            line: 1,
            message: `Image dimensions ${dims.width}x${dims.height} exceed ${config.maxImageWidth}px limit (~${((dims.width * dims.height * 4) / (1024 * 1024)).toFixed(1)} MB decoded RGBA RAM).`,
            fix: `Resize to <= ${config.maxImageWidth}px wide (3x mobile display width) and encode as WebP/AVIF.`,
          });
        } else if (stat.size > config.maxImageBytes) {
          findings.push({
            rule: "asset-oversized",
            severity: "critical-warn",
            file: rel,
            line: 1,
            message: `Image size ${(stat.size / 1024).toFixed(1)} KiB exceeds ${(config.maxImageBytes / 1024).toFixed(0)} KiB threshold.`,
            fix: "Compress as WebP/AVIF or resize to target display resolution.",
          });
        }
      }
    }
  }

  // Also check generated android res/*.webp for PNG magic bytes
  const androidResDir = path.join(projectRoot, "android", "app", "src", "main", "res");
  if (fs.existsSync(androidResDir)) {
    const webps = walkFiles(androidResDir, (fp) => fp.toLowerCase().endsWith(".webp"));
    for (const wp of webps) {
      const fd = fs.openSync(wp, "r");
      const header = Buffer.alloc(12);
      fs.readSync(fd, header, 0, 12, 0);
      fs.closeSync(fd);
      if (isPngMagic(header)) {
        findings.push({
          rule: "asset-misnamed-webp",
          severity: "critical-warn",
          file: toRel(projectRoot, wp),
          line: 1,
          message: "Android res .webp file contains PNG magic bytes instead of WebP.",
          fix: "Run `expo prebuild` with `size-opt` enabled (with ImageMagick installed) to re-encode as lossless WebP.",
        });
      }
    }
  }
}

function checkRngGestureHandlerInit(projectRoot, config, hasInlineRequires, findings) {
  if (!hasInlineRequires) return;
  const pkg = readJsonSafe(path.join(projectRoot, "package.json"));
  const rnghVersion =
    pkg?.dependencies?.["react-native-gesture-handler"] ||
    pkg?.devDependencies?.["react-native-gesture-handler"] ||
    "";
  // RNGH v3+ reads globalThis._RNGH_MODULE_ID when GestureHandlerRootView attaches on Android Fabric.
  if (!/^[~^]?[3-9]\./.test(String(rnghVersion).trim())) return;

  const srcDir = config.srcDir || "src";
  for (const name of ["_layout.tsx", "_layout.jsx", "_layout.ts", "_layout.js"]) {
    const layoutPath = path.join(projectRoot, srcDir, "app", name);
    if (!fs.existsSync(layoutPath)) continue;
    const content = fs.readFileSync(layoutPath, "utf8");
    if (!/<GestureHandlerRootView\b/.test(content)) return;
    if (/RNGestureHandlerModule/.test(content)) return;
    if (isWaived(content, 1, "rngh-inline-requires-init")) return;
    findings.push({
      rule: "rngh-inline-requires-init",
      severity: "critical-warn",
      file: toRel(projectRoot, layoutPath),
      line: 1,
      message:
        "Metro `inlineRequires: true` + `react-native-gesture-handler` v3+ can crash Android startup (`Tried to access a non-existent registry`) unless `RNGestureHandlerModule` is initialized before `<GestureHandlerRootView>` attaches.",
      fix: 'Add `if (Platform.OS !== "web") { TurboModuleRegistry.get("RNGestureHandlerModule"); }` at module scope in root `_layout.tsx`.',
    });
    return;
  }
}

function checkMetroConfig(projectRoot, config, findings) {
  const metroPath = path.join(projectRoot, "metro.config.js");
  if (!fs.existsSync(metroPath)) return;
  const content = fs.readFileSync(metroPath, "utf8");
  const hasInlineRequires =
    /inlineRequires\s*:\s*true/.test(content) || /withExpoAndroidKitMetro/.test(content);
  if (!hasInlineRequires && !isWaived(content, 1, "metro-inline-requires")) {
    findings.push({
      rule: "metro-inline-requires",
      severity: "critical-warn",
      file: "metro.config.js",
      line: 1,
      message: "Metro `inlineRequires: true` is not enabled.",
      fix: "Wrap config with `withExpoAndroidKitMetro` from `./tools/kerf/metro.cjs` or enable `inlineRequires: true`.",
    });
  }
  checkRngGestureHandlerInit(projectRoot, config, hasInlineRequires, findings);
}

function runHygieneCheck(
  projectRoot = process.cwd(),
  { strict = false, config: overrides = {} } = {},
) {
  const config = resolveHygieneConfig(projectRoot, overrides);
  const findings = [];

  const srcRoot = path.join(projectRoot, config.srcDir || "src");
  const rootHasStatusBar = hasRootStatusBar(projectRoot, config.srcDir);
  const sourceFiles = walkFiles(srcRoot, (fp) =>
    CODE_EXTENSIONS.has(path.extname(fp).toLowerCase()),
  );
  for (const fp of sourceFiles) {
    checkSourceFile(projectRoot, fp, config, findings, { rootHasStatusBar });
  }

  checkAssets(projectRoot, config, findings);
  checkMetroConfig(projectRoot, config, findings);

  const errors = findings.filter((f) => f.severity === "error");
  const criticalWarnings = findings.filter((f) => f.severity === "critical-warn");
  const passed = errors.length === 0 && (!strict || criticalWarnings.length === 0);

  return {
    passed,
    strict,
    config,
    errors,
    criticalWarnings,
    findings,
  };
}

function printHygieneReport(report) {
  const modeLabel = report.strict ? "STRICT (precommit/CI)" : "DEV";
  console.log(`\n=== expo-android-kit check [${modeLabel}] ===`);
  console.log(
    `  Policy: validator=${report.config.validator} | enforceExpoImage=${report.config.enforceExpoImage} | maxImage=${report.config.maxImageWidth}px/${Math.round(report.config.maxImageBytes / 1024)}KiB`,
  );

  if (report.errors.length > 0) {
    console.log(`\n  HARD ERRORS (${report.errors.length}) — must fix immediately:`);
    for (const f of report.errors) {
      console.log(`    [ERROR] ${f.file}:${f.line} (${f.rule})`);
      console.log(`            ${f.message}`);
      console.log(`            Fix: ${f.fix}`);
    }
  }

  if (report.criticalWarnings.length > 0) {
    const tag = report.strict ? "BLOCKED" : "CRIT-WARN";
    const headerNote = report.strict
      ? "promoted to failure by --strict"
      : "allowed in dev, blocked in precommit (--strict)";
    console.log(`\n  CRITICAL WARNINGS (${report.criticalWarnings.length}) — ${headerNote}:`);
    for (const f of report.criticalWarnings) {
      console.log(`    [${tag}] ${f.file}:${f.line} (${f.rule})`);
      console.log(`            ${f.message}`);
      console.log(`            Fix: ${f.fix}`);
    }
  }

  if (report.errors.length === 0 && report.criticalWarnings.length === 0) {
    console.log("\n  All hygiene invariants passed (0 errors, 0 critical warnings).\n");
  } else {
    console.log(
      `\n  Summary: ${report.errors.length} error(s), ${report.criticalWarnings.length} critical warning(s) -> ${report.passed ? "PASS" : "FAIL"}\n`,
    );
  }
}

module.exports = {
  DEFAULT_HYGIENE,
  readImageDimensions,
  resolveHygieneConfig,
  runHygieneCheck,
  printHygieneReport,
};
