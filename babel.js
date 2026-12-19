/**
 * babel.js
 *
 * Reusable Babel plugin exported as `expo-android-kit/babel`.
 * Rewrites barrel imports from `lucide-react-native` into direct per-icon imports
 * so Metro skips crawling ~5,000 icon files on cold bundles.
 *
 * Gracefully no-ops in repos that do not install `lucide-react-native`.
 */

const fs = require("node:fs");
const path = require("node:path");

const iconMapByPkgRoot = new Map();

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

function expoAndroidKitBabelPlugin({ types: t }) {
  return {
    name: "expo-android-kit-babel",
    visitor: {
      ImportDeclaration(nodePath, state) {
        if (nodePath.node.source.value !== "lucide-react-native") return;
        if (nodePath.node.importKind === "type") return;

        const searchRoot = state?.file?.opts?.root || state?.cwd || process.cwd();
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
      },
    },
  };
}

module.exports = expoAndroidKitBabelPlugin;
