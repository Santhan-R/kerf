/**
 * babel.cjs
 *
 * Zero-dependency Metro/Babel barrel-import un-barreler (owned by your repo).
 * Rewrites barrel imports into direct per-module imports so Metro skips crawling
 * thousands of unused files on cold bundles.
 *
 * Built-in support:
 *   - `lucide-react-native` (auto-detects v1 `./icons/*` vs v0 `dist/esm/icons/*`, preserves non-icon exports)
 *   - `lodash` -> `lodash/<member>` (only when `lodash` is installed)
 *   - `date-fns` -> `date-fns/<member>` (only when `date-fns` is installed)
 *
 * Customize `SIMPLE_BARRELS` below to add your own barrel-heavy libraries.
 */

const fs = require("node:fs");
const path = require("node:path");

const SIMPLE_BARRELS = {
  lodash: {
    resolveTarget: (member) => `lodash/${member}`,
    skip: new Set(["default", "VERSION"]),
  },
  "date-fns": {
    resolveTarget: (member) => `date-fns/${member}`,
    skip: new Set(["default"]),
  },
};

const iconMapByPkgRoot = new Map();
const installedPkgCache = new Map();

function isPackageInstalled(pkgName, searchRoot) {
  const key = `${searchRoot}::${pkgName}`;
  if (installedPkgCache.has(key)) return installedPkgCache.get(key);
  let installed = false;
  try {
    require.resolve(`${pkgName}/package.json`, { paths: [searchRoot] });
    installed = true;
  } catch {
    installed = fs.existsSync(path.join(searchRoot, "node_modules", pkgName, "package.json"));
  }
  installedPkgCache.set(key, installed);
  return installed;
}

function findPkgRootFromEntry(entryPath, expectedName) {
  let dir = path.dirname(entryPath);
  for (let i = 0; i < 6; i += 1) {
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        if (pkg.name === expectedName) {
          return { pkgRoot: dir, pkg };
        }
      } catch {
        // Keep walking up
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function resolveLucidePkg(searchRoot) {
  const searchPaths = searchRoot ? [searchRoot] : [process.cwd()];
  try {
    const entryPath = require.resolve("lucide-react-native", { paths: searchPaths });
    return findPkgRootFromEntry(entryPath, "lucide-react-native");
  } catch {
    for (const root of searchPaths) {
      const candidate = path.join(root, "node_modules", "lucide-react-native", "package.json");
      if (fs.existsSync(candidate)) {
        try {
          return {
            pkgRoot: path.dirname(candidate),
            pkg: JSON.parse(fs.readFileSync(candidate, "utf8")),
          };
        } catch {
          // Ignore malformed package.json
        }
      }
    }
    return null;
  }
}

function buildLucideIconMap(pkgRoot, pkg) {
  if (iconMapByPkgRoot.has(pkgRoot)) {
    return iconMapByPkgRoot.get(pkgRoot);
  }

  const map = new Map();
  try {
    const hasIconsSubpathExport = Boolean(pkg.exports && pkg.exports["./icons/*"]);
    const targetPrefix = hasIconsSubpathExport
      ? "lucide-react-native/icons/"
      : "lucide-react-native/dist/esm/icons/";

    const candidates = [
      path.join(pkgRoot, "dist", "esm", "lucide-react-native.mjs"),
      path.join(pkgRoot, "dist", "esm", "lucide-react-native.js"),
      path.join(pkgRoot, "dist", "esm", "icons", "index.mjs"),
      path.join(pkgRoot, "dist", "esm", "icons", "index.js"),
    ];
    const entry = candidates.find((candidate) => fs.existsSync(candidate));
    if (entry) {
      const src = fs.readFileSync(entry, "utf8");
      const isIconsIndex = path.basename(path.dirname(entry)) === "icons";
      const lineRegex = isIconsIndex
        ? /export\s*\{([^}]+)\}\s*from\s*['"]\.\/([^/'"]+)\.(?:m?js)['"]/g
        : /export\s*\{([^}]+)\}\s*from\s*['"]\.\/icons\/([^/'"]+)\.(?:m?js)['"]/g;
      let match;
      while ((match = lineRegex.exec(src)) !== null) {
        const slug = match[2];
        for (const part of match[1].split(",")) {
          const asMatch = part.trim().match(/^default\s+as\s+([A-Za-z0-9_$]+)$/);
          if (asMatch) {
            map.set(asMatch[1], `${targetPrefix}${slug}`);
          }
        }
      }
    }
  } catch {
    // Fallback cleanly to barrel imports if package layout changes.
  }

  iconMapByPkgRoot.set(pkgRoot, map);
  return map;
}

function getIconMapForRoot(searchRoot) {
  const resolved = resolveLucidePkg(searchRoot);
  if (!resolved) return null;
  return buildLucideIconMap(resolved.pkgRoot, resolved.pkg);
}

function expoAndroidKitBabelPlugin({ types: t }, pluginOpts = {}) {
  const customBarrels = { ...SIMPLE_BARRELS, ...(pluginOpts.barrels || {}) };

  return {
    name: "expo-android-kit-babel",
    visitor: {
      ImportDeclaration(nodePath, state) {
        if (nodePath.node.importKind === "type") return;
        const sourceName = nodePath.node.source.value;
        const searchRoot = state?.file?.opts?.root || state?.cwd || process.cwd();

        if (sourceName === "lucide-react-native") {
          const iconMap = getIconMapForRoot(searchRoot);
          if (!iconMap || iconMap.size === 0) return;

          const replacements = [];
          const remaining = [];
          for (const spec of nodePath.node.specifiers) {
            if (t.isImportSpecifier(spec) && spec.importKind !== "type") {
              const importedName = t.isIdentifier(spec.imported)
                ? spec.imported.name
                : spec.imported.value;
              const target = iconMap.get(importedName);
              if (target) {
                replacements.push(
                  t.importDeclaration(
                    [t.importDefaultSpecifier(spec.local)],
                    t.stringLiteral(target),
                  ),
                );
                continue;
              }
            }
            remaining.push(spec);
          }

          if (replacements.length === 0) return;
          if (remaining.length > 0) {
            replacements.push(t.importDeclaration(remaining, nodePath.node.source));
          }
          nodePath.replaceWithMultiple(replacements);
          return;
        }

        const barrelRule = customBarrels[sourceName];
        if (!barrelRule || !isPackageInstalled(sourceName, searchRoot)) return;

        const replacements = [];
        const remaining = [];
        for (const spec of nodePath.node.specifiers) {
          if (t.isImportSpecifier(spec) && spec.importKind !== "type") {
            const importedName = t.isIdentifier(spec.imported)
              ? spec.imported.name
              : spec.imported.value;
            if (!barrelRule.skip?.has(importedName)) {
              const target = barrelRule.resolveTarget(importedName);
              if (target) {
                replacements.push(
                  t.importDeclaration(
                    [t.importDefaultSpecifier(spec.local)],
                    t.stringLiteral(target),
                  ),
                );
                continue;
              }
            }
          }
          remaining.push(spec);
        }

        if (replacements.length === 0) return;
        if (remaining.length > 0) {
          replacements.push(t.importDeclaration(remaining, nodePath.node.source));
        }
        nodePath.replaceWithMultiple(replacements);
      },
    },
  };
}

module.exports = expoAndroidKitBabelPlugin;
