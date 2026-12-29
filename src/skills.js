/**
 * src/skills.js
 *
 * Zero-dependency upstream GitHub agent-skills installer & lockfile v2 manager.
 * Works identically on Node 18+ and Bun across Windows, macOS, and Linux.
 *
 * Uses built-in node:* modules + Web fetch() only; no external `tar` CLI required.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const DEFAULT_SKILLS_DIR = ".agents/skills";
const LOCKFILE_NAME = "skills-lock.json";
const LOCKFILE_SCHEMA_VERSION = 2;

const SKILL_CATALOG = {
  // Core mobile-default pack
  taste: {
    id: "taste",
    folder: "design-taste-frontend",
    repo: "Leonxlnx/taste-skill",
    ref: "main",
    skillPath: "skills/taste-skill",
    autoDiscoverSkill: "design-taste-frontend",
    description: "High-taste design direction, subskills, anti-slop rules, and reference scripts",
  },
  "imagegen-mobile": {
    id: "imagegen-mobile",
    folder: "imagegen-frontend-mobile",
    repo: "Leonxlnx/imagegen-skills",
    ref: "main",
    skillPath: "skills/imagegen-frontend-mobile",
    autoDiscoverSkill: "imagegen-frontend-mobile",
    description: "Mobile UI concept and flow art-direction prompts",
  },
  "expo-animation": {
    id: "expo-animation",
    folder: "expo-animation",
    repo: "expo/skills",
    ref: "main",
    skillPath: "plugins/expo/skills/expo-animation",
    autoDiscoverSkill: "expo-animation",
    description: "Reanimated 4, gestures, haptics, springs, and motion frequency gate",
  },
  "expo-design-system": {
    id: "expo-design-system",
    folder: "expo-design-system",
    repo: "expo/skills",
    ref: "main",
    skillPath: "plugins/expo/skills/expo-design-system",
    autoDiscoverSkill: "expo-design-system",
    description: "Token systems, audit workflows, and native-slop anti-patterns",
  },
  "expo-native-ui": {
    id: "expo-native-ui",
    folder: "expo-native-ui",
    repo: "expo/skills",
    ref: "main",
    skillPath: "plugins/expo/skills/expo-native-ui",
    autoDiscoverSkill: "expo-native-ui",
    description: "iOS HIG + Material 3, @expo/ui, semantic colors, and safe areas",
  },

  // Optional pack: design-craft
  impeccable: {
    id: "impeccable",
    folder: "impeccable",
    repo: "pbakaus/impeccable",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "impeccable",
    description: "Design critique, refinement, and visual quality",
  },
  "make-interfaces-feel-better": {
    id: "make-interfaces-feel-better",
    folder: "make-interfaces-feel-better",
    repo: "jakubkrehel/make-interfaces-feel-better",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "make-interfaces-feel-better",
    description: "Subtle interaction and component craft",
  },
  "ui-skills": {
    id: "ui-skills",
    folder: "ui-skills",
    repo: "ibelick/ui-skills",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "ui-skills",
    description: "Design engineering decisions for modern UIs",
  },
  "vercel-web-guidelines": {
    id: "vercel-web-guidelines",
    folder: "vercel-web-guidelines",
    repo: "vercel-labs/agent-skills",
    ref: "main",
    skillPath: "skills/web-design-guidelines",
    autoDiscoverSkill: "web-design-guidelines",
    description: "Vercel Web Interface Guidelines",
  },

  // Optional pack: motion-video
  "remotion-skills": {
    id: "remotion-skills",
    folder: "remotion-skills",
    repo: "remotion-dev/skills",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "remotion",
    description: "Programmatic video agent skills for Remotion",
  },
  "emil-skills": {
    id: "emil-skills",
    folder: "emil-skills",
    repo: "emilkowalski/skills",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "emil",
    description: "Web and mobile motion design principles",
  },
  "video-shotcraft": {
    id: "video-shotcraft",
    folder: "video-shotcraft",
    repo: "Vincentwei1021/video-shotcraft",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "video-shotcraft",
    description: "Automated shot composition and product demo video production",
  },
  hyperframes: {
    id: "hyperframes",
    folder: "hyperframes",
    repo: "heygen-com/hyperframes",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "hyperframes",
    description: "Programmatic frame and video generation workflows",
  },
  "iart-repo-launch": {
    id: "iart-repo-launch",
    folder: "iart-repo-launch",
    repo: "iart-ai/motion-skills",
    ref: "main",
    skillPath: "skills/repo-launch-video",
    autoDiscoverSkill: "repo-launch-video",
    description: "Repo and product launch video motion skill",
  },
  "iart-motion-direction": {
    id: "iart-motion-direction",
    folder: "iart-motion-direction",
    repo: "iart-ai/motion-skills",
    ref: "main",
    skillPath: "skills/motion-art-direction",
    autoDiscoverSkill: "motion-art-direction",
    description: "Motion art direction, pacing, and visual choreography",
  },
  "iart-chart-animation": {
    id: "iart-chart-animation",
    folder: "iart-chart-animation",
    repo: "iart-ai/motion-skills",
    ref: "main",
    skillPath: "skills/chart-animation",
    autoDiscoverSkill: "chart-animation",
    description: "Animated chart and data storytelling motion skill",
  },

  // Optional pack: editorial-visuals
  "research-visuals": {
    id: "research-visuals",
    folder: "research-visuals",
    repo: "google-gemini/demolab",
    ref: "main",
    skillPath: "skills/research-visuals",
    autoDiscoverSkill: "research-visuals",
    description: "Editorial research visuals, subtractive charts, and cutaway diagrams",
  },
  "deep-research": {
    id: "deep-research",
    folder: "deep-research",
    repo: "google-gemini/demolab",
    ref: "main",
    skillPath: "skills/deep-research",
    autoDiscoverSkill: "deep-research",
    description: "Structured deep research synthesis and report generation workflow",
  },
  "nano-banana-parallax": {
    id: "nano-banana-parallax",
    folder: "nano-banana-parallax",
    repo: "google-gemini/demolab",
    ref: "main",
    skillPath: "skills/nano-banana-parallax",
    autoDiscoverSkill: "nano-banana-parallax",
    description: "Layered editorial parallax storytelling visuals",
  },
  "gemini-frontend-design": {
    id: "gemini-frontend-design",
    folder: "gemini-frontend-design",
    repo: "google-gemini/demolab",
    ref: "main",
    skillPath: "skills/gemini-frontend-design",
    autoDiscoverSkill: "gemini-frontend-design",
    description: "Standalone opt-in frontend design direction from Google Gemini DemoLab",
  },

  // Optional pack: 3d-production
  img2threejs: {
    id: "img2threejs",
    folder: "img2threejs",
    repo: "img2threejs/img2threejs",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "img2threejs",
    description: "Convert reference images into procedural Three.js THREE.Group scenes",
  },
  "blender-director": {
    id: "blender-director",
    folder: "blender-director",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/blender-director",
    autoDiscoverSkill: "blender-director",
    description: "High-level Blender scene direction and shot planning",
  },
  "blender-modeler": {
    id: "blender-modeler",
    folder: "blender-modeler",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/blender-modeler",
    autoDiscoverSkill: "blender-modeler",
    description: "Procedural and hard-surface Blender modeling workflows",
  },
  "blender-materials": {
    id: "blender-materials",
    folder: "blender-materials",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/materials",
    autoDiscoverSkill: "materials",
    description: "Blender PBR shader and material node graph workflows",
  },
  "blender-lighting": {
    id: "blender-lighting",
    folder: "blender-lighting",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/lighting",
    autoDiscoverSkill: "lighting",
    description: "Blender studio, key/fill/rim, and look-dev lighting rigs",
  },
  "blender-rendering": {
    id: "blender-rendering",
    folder: "blender-rendering",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/rendering",
    autoDiscoverSkill: "rendering",
    description: "Blender Cycles/EEVEE render settings, passes, and color management",
  },
  "blender-asset-opt": {
    id: "blender-asset-opt",
    folder: "blender-asset-opt",
    repo: "arjun988/blender-skills",
    ref: "main",
    skillPath: ".claude/skills/asset-optimization",
    autoDiscoverSkill: "asset-optimization",
    description: "Polygon reduction, texture baking, and glTF/WebP export optimization",
  },

  // Optional pack: expo-ui
  uniwind: {
    id: "uniwind",
    folder: "uniwind",
    repo: "uni-stack/uniwind",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "uniwind",
    description: "Uniwind Tailwind styling for React Native",
  },
  "truesheet-usage": {
    id: "truesheet-usage",
    folder: "truesheet-usage",
    repo: "lodev09/react-native-true-sheet",
    ref: "main",
    skillPath: "",
    autoDiscoverSkill: "truesheet",
    description: "Native TrueSheet usage patterns",
  },
};

const SKILL_PACKS = {
  "mobile-default": [
    "taste",
    "imagegen-mobile",
    "expo-animation",
    "expo-design-system",
    "expo-native-ui",
    "emil-skills",
    "make-interfaces-feel-better",
  ],
  default: [
    "taste",
    "imagegen-mobile",
    "expo-animation",
    "expo-design-system",
    "expo-native-ui",
    "emil-skills",
    "make-interfaces-feel-better",
  ],
  "mobile-motion": [
    "expo-animation",
    "emil-skills",
    "make-interfaces-feel-better",
    "iart-motion-direction",
    "truesheet-usage",
  ],
  "design-craft": [
    "impeccable",
    "make-interfaces-feel-better",
    "ui-skills",
    "vercel-web-guidelines",
  ],
  "editorial-visuals": [
    "research-visuals",
    "deep-research",
    "nano-banana-parallax",
  ],
  "3d-production": [
    "img2threejs",
    "blender-director",
    "blender-modeler",
    "blender-materials",
    "blender-lighting",
    "blender-rendering",
    "blender-asset-opt",
  ],
  "motion-video": [
    "remotion-skills",
    "emil-skills",
    "video-shotcraft",
    "hyperframes",
    "iart-repo-launch",
    "iart-motion-direction",
    "iart-chart-animation",
  ],
  "expo-ui": ["uniwind", "truesheet-usage"],
  "web-default": [
    "taste",
    "impeccable",
    "make-interfaces-feel-better",
    "vercel-web-guidelines",
  ],
};

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const TAR_BLOCK_SIZE = 512;
const MAX_TAR_DECOMPRESSED_BYTES = 128 * 1024 * 1024;
const FULL_SHA_RE = /^[0-9a-f]{40}$/i;
const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

function normalizePosixPath(rawPath, { allowEmpty = false } = {}) {
  if (typeof rawPath !== "string") {
    throw new Error("Invalid path: expected string");
  }
  if (rawPath.includes("\0")) {
    throw new Error(`Unsafe path containing NUL byte: ${JSON.stringify(rawPath)}`);
  }

  let normalized = rawPath.replace(/\\/g, "/");

  if (normalized.startsWith("/")) {
    throw new Error(`Unsafe absolute path rejected: ${rawPath}`);
  }
  if (/^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe Windows drive-letter path rejected: ${rawPath}`);
  }

  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  normalized = normalized.replace(/\/+/g, "/");
  if (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }

  if (normalized === "" || normalized === ".") {
    if (allowEmpty) return "";
    throw new Error(`Invalid empty path: ${JSON.stringify(rawPath)}`);
  }

  const segments = normalized.split("/");
  const cleanSegments = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      throw new Error(`Unsafe path traversal rejected: ${rawPath}`);
    }
    cleanSegments.push(segment);
  }

  if (cleanSegments.length === 0) {
    if (allowEmpty) return "";
    throw new Error(`Invalid empty path: ${JSON.stringify(rawPath)}`);
  }

  return cleanSegments.join("/");
}

function assertSafeFolderName(folder) {
  if (
    typeof folder !== "string" ||
    folder.length === 0 ||
    folder === "." ||
    folder === ".." ||
    folder.includes("/") ||
    folder.includes("\\") ||
    folder.includes("\0") ||
    /^[A-Za-z]:/.test(folder)
  ) {
    throw new Error(`Unsafe skill folder name rejected: ${JSON.stringify(folder)}`);
  }
  return folder;
}

function readTarString(header, start, length) {
  const slice = header.subarray(start, start + length);
  const nullIdx = slice.indexOf(0);
  const trimmed = nullIdx === -1 ? slice : slice.subarray(0, nullIdx);
  return trimmed.toString("utf8");
}

function readTarNumber(header, start, length) {
  const slice = header.subarray(start, start + length);
  if (slice.length === 0) return 0;

  // GNU base-256 encoding when the high bit of the first byte is set.
  if ((slice[0] & 0x80) !== 0) {
    let value = 0;
    for (let i = 1; i < slice.length; i += 1) {
      value = value * 256 + slice[i];
    }
    if ((slice[0] & 0x40) !== 0) {
      throw new Error("Unsupported negative tar numeric field");
    }
    return value;
  }

  const raw = readTarString(header, start, length).trim();
  if (!raw) return 0;
  const parsed = parseInt(raw, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid tar octal number: ${JSON.stringify(raw)}`);
  }
  return parsed;
}

function isZeroBlock(buffer, offset) {
  const end = Math.min(offset + TAR_BLOCK_SIZE, buffer.length);
  for (let i = offset; i < end; i += 1) {
    if (buffer[i] !== 0) return false;
  }
  return true;
}

function parsePaxExtendedHeader(buffer) {
  const records = Object.create(null);
  let pos = 0;

  while (pos < buffer.length) {
    const spaceIdx = buffer.indexOf(0x20, pos); // ' '
    if (spaceIdx === -1) break;

    const lenStr = buffer.subarray(pos, spaceIdx).toString("ascii");
    const recLen = parseInt(lenStr, 10);
    if (!Number.isFinite(recLen) || recLen <= 0 || pos + recLen > buffer.length) {
      throw new Error(`Invalid PAX header record length: ${JSON.stringify(lenStr)}`);
    }

    const recordEnd = pos + recLen;
    let bodyEnd = recordEnd;
    if (bodyEnd > spaceIdx + 1 && buffer[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 1;
    }

    const kv = buffer.subarray(spaceIdx + 1, bodyEnd).toString("utf8");
    const eqIdx = kv.indexOf("=");
    if (eqIdx !== -1) {
      const key = kv.slice(0, eqIdx);
      const value = kv.slice(eqIdx + 1);
      records[key] = value;
    }

    pos = recordEnd;
  }

  return records;
}

function isGzipBuffer(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

/**
 * Pure-JS parser for gzipped (or uncompressed) POSIX USTAR + PAX + GNU LongName tar archives.
 * Rejects path traversal, absolute paths, and Windows drive letters.
 * Safely skips symlinks, hardlinks, and metadata entries.
 */
function parseTar(input) {
  const raw = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const tar = isGzipBuffer(raw)
    ? zlib.gunzipSync(raw, { maxOutputLength: MAX_TAR_DECOMPRESSED_BYTES })
    : raw;

  const entries = [];
  let offset = 0;
  let globalPax = Object.create(null);
  let nextPax = null;
  let nextGnuLongName = null;

  while (offset + TAR_BLOCK_SIZE <= tar.length) {
    if (isZeroBlock(tar, offset)) {
      break;
    }

    const header = tar.subarray(offset, offset + TAR_BLOCK_SIZE);
    offset += TAR_BLOCK_SIZE;

    const rawName = readTarString(header, 0, 100);
    const mode = readTarNumber(header, 100, 8);
    const headerSize = readTarNumber(header, 124, 12);
    const typeChar = header[156] === 0 ? "" : String.fromCharCode(header[156]);
    const magic = readTarString(header, 257, 6);
    const prefix = magic === "ustar" || magic === "ustar " ? readTarString(header, 345, 155) : "";

    let effectiveSize = headerSize;
    if (typeChar !== "x" && typeChar !== "g" && typeChar !== "L" && typeChar !== "K") {
      const paxSizeStr = (nextPax && nextPax.size) || globalPax.size;
      if (paxSizeStr !== undefined) {
        const parsedPaxSize = Number(paxSizeStr);
        if (!Number.isSafeInteger(parsedPaxSize) || parsedPaxSize < 0) {
          throw new Error(`Invalid PAX size value: ${JSON.stringify(paxSizeStr)}`);
        }
        effectiveSize = parsedPaxSize;
      }
    }

    const payloadEnd = offset + effectiveSize;
    if (payloadEnd > tar.length) {
      throw new Error(`Truncated tar entry payload for ${JSON.stringify(rawName)}`);
    }

    const payload = tar.subarray(offset, payloadEnd);
    const paddedSize = Math.ceil(effectiveSize / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    offset += paddedSize;

    // PAX extended header for next entry
    if (typeChar === "x") {
      nextPax = Object.assign(Object.create(null), nextPax || {}, parsePaxExtendedHeader(payload));
      continue;
    }

    // PAX global extended header
    if (typeChar === "g") {
      globalPax = Object.assign(Object.create(null), globalPax, parsePaxExtendedHeader(payload));
      continue;
    }

    // GNU LongName for next entry
    if (typeChar === "L") {
      const nullIdx = payload.indexOf(0);
      nextGnuLongName = (nullIdx === -1 ? payload : payload.subarray(0, nullIdx)).toString("utf8");
      continue;
    }

    // GNU LongLink metadata — skip safely
    if (typeChar === "K") {
      continue;
    }

    const mergedPax = nextPax ? Object.assign(Object.create(null), globalPax, nextPax) : globalPax;
    const gnuLongName = nextGnuLongName;
    nextPax = null;
    nextGnuLongName = null;

    // Skip symlinks ("2"), hardlinks ("1"), and non-regular/non-directory special entries.
    const isFile = typeChar === "0" || typeChar === "";
    const isDir = typeChar === "5";
    if (!isFile && !isDir) {
      continue;
    }

    let entryPath;
    if (mergedPax.path !== undefined) {
      entryPath = mergedPax.path;
    } else if (gnuLongName !== null) {
      entryPath = gnuLongName;
    } else if (prefix) {
      entryPath = `${prefix}/${rawName}`;
    } else {
      entryPath = rawName;
    }

    const normalizedPath = normalizePosixPath(entryPath, { allowEmpty: isDir });
    if (!normalizedPath) {
      continue;
    }

    entries.push({
      path: normalizedPath,
      type: isDir ? "dir" : "file",
      size: isDir ? 0 : effectiveSize,
      mode,
      data: isDir ? null : Buffer.from(payload),
    });
  }

  return entries;
}

function isTextBuffer(buf) {
  if (buf.includes(0)) return false;
  try {
    UTF8_DECODER.decode(buf);
    return true;
  } catch {
    return false;
  }
}

function updateHashWithContent(hash, value) {
  if (typeof value === "string") {
    hash.update(value.replace(/\r\n/g, "\n"), "utf8");
    return;
  }
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (isTextBuffer(buf)) {
    const text = buf.toString("utf8").replace(/\r\n/g, "\n");
    hash.update(text, "utf8");
  } else {
    hash.update(buf);
  }
}

/**
 * Deterministic SHA-256 over a file map (plain object or Map) of relative POSIX paths
 * to string or Buffer contents. Text files are LF-normalized; binary files are hashed raw.
 */
function computeFilesHash(fileMap) {
  const entries = fileMap instanceof Map ? Array.from(fileMap.entries()) : Object.entries(fileMap || {});
  const normalized = entries
    .map(([relPath, content]) => [normalizePosixPath(relPath), content])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const hash = crypto.createHash("sha256");
  for (const [relPath, content] of normalized) {
    hash.update(relPath, "utf8");
    hash.update("\0", "utf8");
    updateHashWithContent(hash, content);
    hash.update("\0", "utf8");
  }
  return hash.digest("hex");
}

function computeDirectoryHash(dirPath) {
  const files = {};
  const rootResolved = path.resolve(dirPath);

  function walk(currentDir, prefix) {
    const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const dirent of dirents) {
      const fullPath = path.join(currentDir, dirent.name);
      const relPosix = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isSymbolicLink()) {
        continue;
      }
      const resolved = path.resolve(fullPath);
      if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
        throw new Error(`Unsafe path escaped skill directory: ${fullPath}`);
      }
      if (dirent.isDirectory()) {
        walk(fullPath, relPosix);
      } else if (dirent.isFile()) {
        files[relPosix] = fs.readFileSync(fullPath);
      }
    }
  }

  walk(rootResolved, "");
  return { hash: computeFilesHash(files), fileCount: Object.keys(files).length };
}

function parseGitHubSkillSpec(rawSpec) {
  if (typeof rawSpec !== "string") {
    throw new Error(`Invalid skill spec: ${JSON.stringify(rawSpec)}`);
  }
  const spec = rawSpec.trim();
  if (!spec) {
    throw new Error("Empty skill spec");
  }

  // Supported formats:
  //   owner/repo
  //   owner/repo@ref
  //   owner/repo:path/to/skill
  //   owner/repo@ref:path/to/skill
  const match = spec.match(/^([^/@:\s]+)\/([^/@:\s]+)(?:@([^:\s]+))?(?::(.+))?$/);
  if (!match) {
    return null;
  }

  const [, owner, repo, rawRef, rawSkillPath] = match;
  if (
    !REPO_SEGMENT_RE.test(owner) ||
    !REPO_SEGMENT_RE.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".."
  ) {
    throw new Error(`Invalid GitHub repository spec: ${spec}`);
  }

  const ref = (rawRef || "main").trim();
  if (!ref || ref.includes("..") || ref.includes("?") || ref.includes("#") || /\s/.test(ref)) {
    throw new Error(`Invalid Git ref in skill spec: ${spec}`);
  }

  const skillPath = rawSkillPath ? normalizePosixPath(rawSkillPath, { allowEmpty: true }) : "";
  const folderBase = skillPath ? path.posix.basename(skillPath) : repo;
  const folder = assertSafeFolderName(folderBase);

  return {
    id: `${owner}/${repo}${skillPath ? `:${skillPath}` : ""}`,
    folder,
    repo: `${owner}/${repo}`,
    ref,
    skillPath,
    autoDiscoverSkill: folder,
    description: `Custom GitHub skill from ${owner}/${repo}`,
    adHoc: true,
  };
}

function findCatalogByFolder(folder) {
  for (const entry of Object.values(SKILL_CATALOG)) {
    if (entry.folder === folder) return entry;
  }
  return null;
}

function resolveSkillSelection(namesOrPacks) {
  let rawItems;
  if (namesOrPacks == null) {
    rawItems = [...SKILL_PACKS["mobile-default"]];
  } else if (typeof namesOrPacks === "string") {
    rawItems = namesOrPacks
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (Array.isArray(namesOrPacks)) {
    rawItems = namesOrPacks
      .flatMap((item) => (typeof item === "string" ? item.split(",") : []))
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    throw new Error("Skill selection must be a string, array of strings, or undefined");
  }

  const resolved = [];
  const seenFolders = new Set();

  function addSpec(spec) {
    if (seenFolders.has(spec.folder)) return;
    seenFolders.add(spec.folder);
    resolved.push({ ...spec });
  }

  for (const token of rawItems) {
    if (SKILL_PACKS[token]) {
      for (const skillId of SKILL_PACKS[token]) {
        const entry = SKILL_CATALOG[skillId];
        if (!entry) {
          throw new Error(`Pack "${token}" references unknown skill "${skillId}"`);
        }
        addSpec(entry);
      }
      continue;
    }

    if (SKILL_CATALOG[token]) {
      addSpec(SKILL_CATALOG[token]);
      continue;
    }

    const byFolder = findCatalogByFolder(token);
    if (byFolder) {
      addSpec(byFolder);
      continue;
    }

    const adHoc = parseGitHubSkillSpec(token);
    if (adHoc) {
      addSpec(adHoc);
      continue;
    }

    const validPacks = Object.keys(SKILL_PACKS).join(", ");
    const validSkills = Object.keys(SKILL_CATALOG).join(", ");
    throw new Error(
      `Unknown skill or pack "${token}". Packs: ${validPacks}. Skills: ${validSkills}. Or pass owner/repo[:path].`,
    );
  }

  return resolved;
}

function getAuthHeaders(env = process.env, { githubApi = false } = {}) {
  const headers = {
    "User-Agent": "kerf-skills-installer",
  };
  if (githubApi) {
    headers.Accept = "application/vnd.github+json";
  }
  const token = (env && (env.GITHUB_TOKEN || env.GH_TOKEN)) || "";
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function resolveCommitSha(repo, ref, { fetchImpl = globalThis.fetch, env = process.env, commitCache } = {}) {
  if (FULL_SHA_RE.test(ref)) {
    return ref.toLowerCase();
  }

  const cacheKey = `${repo}@${ref}`;
  if (commitCache && commitCache.has(cacheKey)) {
    return commitCache.get(cacheKey);
  }

  let resolved = ref;
  const url = `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`;
  try {
    const res = await fetchImpl(url, {
      headers: getAuthHeaders(env, { githubApi: true }),
    });
    if (res && res.ok) {
      const json = await res.json();
      if (json && typeof json.sha === "string" && json.sha.trim()) {
        resolved = json.sha.trim();
      }
    }
  } catch {
    // Gracefully fall back to ref when offline/rate-limited/API error.
    resolved = ref;
  }

  if (commitCache) {
    commitCache.set(cacheKey, resolved);
  }
  return resolved;
}

function stripArchiveRoot(entries) {
  if (entries.length === 0) return entries;

  const firstSegments = new Set();
  let allHaveSlash = true;

  for (const entry of entries) {
    const slashIdx = entry.path.indexOf("/");
    if (slashIdx === -1) {
      allHaveSlash = false;
      firstSegments.add(entry.path);
    } else {
      firstSegments.add(entry.path.slice(0, slashIdx));
    }
  }

  if (!allHaveSlash || firstSegments.size !== 1) {
    return entries;
  }

  const rootPrefix = `${Array.from(firstSegments)[0]}/`;
  const stripped = [];
  for (const entry of entries) {
    if (!entry.path.startsWith(rootPrefix)) continue;
    const rel = entry.path.slice(rootPrefix.length);
    if (!rel) continue;
    stripped.push({ ...entry, path: rel });
  }
  return stripped;
}

async function fetchRepoEntries(
  repo,
  commitOrRef,
  { fetchImpl = globalThis.fetch, env = process.env, tarballCache, stats } = {},
) {
  const cacheKey = `${repo}@${commitOrRef}`;
  if (tarballCache && tarballCache.has(cacheKey)) {
    return tarballCache.get(cacheKey);
  }

  const url = `https://codeload.github.com/${repo}/tar.gz/${encodeURIComponent(commitOrRef)}`;
  if (!url.startsWith("https://")) {
    throw new Error(`Refusing non-HTTPS download URL: ${url}`);
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch() is unavailable; Node 18+ or Bun is required");
  }

  const res = await fetchImpl(url, {
    headers: getAuthHeaders(env, { githubApi: false }),
  });
  if (!res || !res.ok) {
    const status = res ? `${res.status} ${res.statusText || ""}`.trim() : "no response";
    throw new Error(`Failed to download tarball for ${repo}@${commitOrRef}: ${status}`);
  }

  if (stats) stats.downloads += 1;

  const arrayBuffer = await res.arrayBuffer();
  const parsed = stripArchiveRoot(parseTar(Buffer.from(arrayBuffer)));
  if (tarballCache) {
    tarballCache.set(cacheKey, parsed);
  }
  return parsed;
}

function collectSubtree(entries, prefix) {
  const files = {};
  const normalizedPrefix = prefix ? normalizePosixPath(prefix, { allowEmpty: true }) : "";
  for (const entry of entries) {
    if (entry.type !== "file") continue;
    if (!normalizedPrefix) {
      files[entry.path] = entry.data;
    } else if (entry.path.startsWith(`${normalizedPrefix}/`)) {
      files[entry.path.slice(normalizedPrefix.length + 1)] = entry.data;
    }
  }
  return files;
}

function discoverSkillDirs(entries) {
  const dirs = new Set();
  for (const entry of entries) {
    if (entry.type !== "file") continue;
    if (path.posix.basename(entry.path) === "SKILL.md") {
      const dir = path.posix.dirname(entry.path);
      dirs.add(dir === "." ? "" : dir);
    }
  }
  return Array.from(dirs).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function pickDiscoveredSkillDir(candidates, spec) {
  if (candidates.length === 0) return null;

  const hints = [];
  if (spec.skillPath) {
    hints.push(path.posix.basename(spec.skillPath).toLowerCase());
  }
  if (spec.autoDiscoverSkill) hints.push(spec.autoDiscoverSkill.toLowerCase());
  if (spec.folder) hints.push(spec.folder.toLowerCase());
  if (spec.id) hints.push(spec.id.toLowerCase());
  const uniqueHints = Array.from(new Set(hints.filter(Boolean)));

  // 1. Exact directory basename match
  for (const hint of uniqueHints) {
    const exact = candidates.find((dir) => dir !== "" && path.posix.basename(dir).toLowerCase() === hint);
    if (exact !== undefined) return exact;
  }

  // 2. Partial match on directory basename or path
  for (const hint of uniqueHints) {
    const partial = candidates.find((dir) => dir !== "" && dir.toLowerCase().includes(hint));
    if (partial !== undefined) return partial;
  }

  // 3. Root SKILL.md
  if (candidates.includes("")) {
    return "";
  }

  // 4. Single SKILL.md anywhere in repo
  if (candidates.length === 1) {
    return candidates[0];
  }

  return null;
}

function extractSkillFiles(entries, spec) {
  const wantedPath = spec.skillPath ? normalizePosixPath(spec.skillPath, { allowEmpty: true }) : "";

  if (wantedPath) {
    const directFiles = collectSubtree(entries, wantedPath);
    if (Object.keys(directFiles).length > 0) {
      return { files: directFiles, matchedPath: wantedPath };
    }
  }

  const discovered = discoverSkillDirs(entries);
  const chosen = pickDiscoveredSkillDir(discovered, spec);
  if (chosen !== null) {
    const files = collectSubtree(entries, chosen);
    if (Object.keys(files).length > 0) {
      return { files, matchedPath: chosen };
    }
  }

  const locationList =
    discovered.length > 0
      ? discovered.map((d) => (d === "" ? "<root>" : d)).join(", ")
      : "none";
  throw new Error(
    `Could not find skill "${spec.folder}" (skillPath: ${JSON.stringify(wantedPath)}) in ${spec.repo}. Discovered SKILL.md locations: ${locationList}`,
  );
}

function resolveSafeSkillsRoot(projectRoot, skillsDir) {
  const normalizedSkillsDir = normalizePosixPath(skillsDir || DEFAULT_SKILLS_DIR);
  const rootResolved = path.resolve(projectRoot);
  const skillsRootResolved = path.resolve(rootResolved, normalizedSkillsDir);

  if (
    skillsRootResolved !== rootResolved &&
    !skillsRootResolved.startsWith(rootResolved + path.sep)
  ) {
    throw new Error(`Unsafe skillsDir escaped project root: ${skillsDir}`);
  }

  return { normalizedSkillsDir, skillsRootResolved };
}

function resolveSafeSkillDir(skillsRootResolved, folder) {
  const safeFolder = assertSafeFolderName(folder);
  const targetDir = path.resolve(skillsRootResolved, safeFolder);
  if (!targetDir.startsWith(skillsRootResolved + path.sep)) {
    throw new Error(`Unsafe skill directory escaped skills root: ${folder}`);
  }
  return targetDir;
}

function ensureRealPathWithin(rootResolved, candidatePath) {
  if (!fs.existsSync(candidatePath)) return;
  const realRoot = fs.realpathSync(rootResolved);
  const realCandidate = fs.realpathSync(candidatePath);
  if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + path.sep)) {
    throw new Error(`Refusing to operate through symlink escaping root: ${candidatePath}`);
  }
}

function writeSkillAtomically(skillsRootResolved, folder, files) {
  fs.mkdirSync(skillsRootResolved, { recursive: true });
  const targetDir = resolveSafeSkillDir(skillsRootResolved, folder);
  if (fs.existsSync(targetDir)) {
    const stat = fs.lstatSync(targetDir);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to replace symlink at skill path: ${targetDir}`);
    }
    ensureRealPathWithin(skillsRootResolved, targetDir);
  }

  const nonce = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const stageDir = path.join(skillsRootResolved, `.tmp-skill-${folder}-${nonce}`);
  const backupDir = path.join(skillsRootResolved, `.bak-skill-${folder}-${nonce}`);

  fs.mkdirSync(stageDir, { recursive: true });
  try {
    const sortedEntries = Object.entries(files).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [relPosix, content] of sortedEntries) {
      const safeRel = normalizePosixPath(relPosix);
      const destPath = path.resolve(stageDir, safeRel);
      if (!destPath.startsWith(stageDir + path.sep)) {
        throw new Error(`Refusing to write file outside staging directory: ${safeRel}`);
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, content);
    }

    const hadExisting = fs.existsSync(targetDir);
    if (hadExisting) {
      fs.renameSync(targetDir, backupDir);
    }
    try {
      fs.renameSync(stageDir, targetDir);
    } catch (renameErr) {
      if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
        fs.renameSync(backupDir, targetDir);
      }
      throw renameErr;
    }
    if (hadExisting && fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  } finally {
    if (fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  }

  return targetDir;
}

function getLockfilePath(projectRoot) {
  return path.join(path.resolve(projectRoot), LOCKFILE_NAME);
}

function normalizeLockSkillEntry(folder, raw) {
  const entry = raw && typeof raw === "object" ? raw : {};
  const catalogMatch = (entry.id && SKILL_CATALOG[entry.id]) || findCatalogByFolder(folder);
  const sourceLooksLikeRepo =
    typeof entry.source === "string" && /^[^/@:\s]+\/[^/@:\s]+$/.test(entry.source);

  return {
    id: entry.id || (catalogMatch ? catalogMatch.id : folder),
    source: sourceLooksLikeRepo ? entry.sourceType || "github" : entry.source || "github",
    repo:
      entry.repo ||
      (sourceLooksLikeRepo ? entry.source : catalogMatch ? catalogMatch.repo : ""),
    ref: entry.ref || (catalogMatch ? catalogMatch.ref : "main"),
    skillPath:
      entry.skillPath !== undefined
        ? entry.skillPath
        : catalogMatch
          ? catalogMatch.skillPath
          : "",
    commit: entry.commit || entry.ref || (catalogMatch ? catalogMatch.ref : "main"),
    computedHash: entry.computedHash || "",
    fileCount: Number.isFinite(entry.fileCount) ? entry.fileCount : 0,
    installedAt: entry.installedAt || "",
  };
}

function readSkillsLock(projectRoot) {
  const lockPath = getLockfilePath(projectRoot);
  if (!fs.existsSync(lockPath)) {
    return {
      schemaVersion: LOCKFILE_SCHEMA_VERSION,
      skillsDir: DEFAULT_SKILLS_DIR,
      skills: {},
      exists: false,
    };
  }

  const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const skillsDir = parsed.skillsDir ? normalizePosixPath(parsed.skillsDir) : DEFAULT_SKILLS_DIR;
  const rawSkills = parsed.skills && typeof parsed.skills === "object" ? parsed.skills : {};
  const skills = {};

  for (const [folder, entry] of Object.entries(rawSkills)) {
    const safeFolder = assertSafeFolderName(folder);
    skills[safeFolder] = normalizeLockSkillEntry(safeFolder, entry);
  }

  return {
    schemaVersion: LOCKFILE_SCHEMA_VERSION,
    skillsDir,
    skills,
    exists: true,
  };
}

function writeSkillsLock(projectRoot, lock) {
  const rootResolved = path.resolve(projectRoot);
  fs.mkdirSync(rootResolved, { recursive: true });
  const lockPath = getLockfilePath(rootResolved);

  const sortedSkills = {};
  for (const key of Object.keys(lock.skills || {}).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    sortedSkills[key] = lock.skills[key];
  }

  const payload = {
    schemaVersion: LOCKFILE_SCHEMA_VERSION,
    skillsDir: normalizePosixPath(lock.skillsDir || DEFAULT_SKILLS_DIR),
    skills: sortedSkills,
  };

  const tempPath = path.join(
    rootResolved,
    `.tmp-${LOCKFILE_NAME}-${crypto.randomBytes(6).toString("hex")}`,
  );
  fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  fs.renameSync(tempPath, lockPath);
  return lockPath;
}

function checkOnDiskMatchesHash(targetDir, expectedHash) {
  if (!expectedHash || !fs.existsSync(targetDir)) return false;
  try {
    return computeDirectoryHash(targetDir).hash === expectedHash;
  } catch {
    return false;
  }
}

async function installSkills(projectRoot, selection, options = {}) {
  const {
    skillsDir,
    force = false,
    fetchImpl = globalThis.fetch,
    env = process.env,
    dryRun = false,
    now = () => new Date().toISOString(),
  } = options;

  const rootResolved = path.resolve(projectRoot);
  const lock = readSkillsLock(rootResolved);
  const { normalizedSkillsDir, skillsRootResolved } = resolveSafeSkillsRoot(
    rootResolved,
    skillsDir || lock.skillsDir || DEFAULT_SKILLS_DIR,
  );

  const specs = Array.isArray(selection) && selection.length > 0 && typeof selection[0] === "object"
    ? selection
    : resolveSkillSelection(selection);

  const commitCache = new Map();
  const tarballCache = new Map();
  const stats = { downloads: 0 };
  const results = [];
  let lockChanged = Boolean(skillsDir && normalizedSkillsDir !== lock.skillsDir);

  if (skillsDir) {
    lock.skillsDir = normalizedSkillsDir;
  } else if (!lock.skillsDir) {
    lock.skillsDir = normalizedSkillsDir;
  }

  for (const spec of specs) {
    const targetDir = resolveSafeSkillDir(skillsRootResolved, spec.folder);
    const commit = await resolveCommitSha(spec.repo, spec.ref || "main", {
      fetchImpl,
      env,
      commitCache,
    });
    const repoEntries = await fetchRepoEntries(spec.repo, commit, {
      fetchImpl,
      env,
      tarballCache,
      stats,
    });
    const { files, matchedPath } = extractSkillFiles(repoEntries, spec);
    const computedHash = computeFilesHash(files);
    const fileCount = Object.keys(files).length;

    const existing = lock.skills[spec.folder];
    let onDiskHash = null;
    if (!force && fs.existsSync(targetDir)) {
      if (existing && existing.computedHash) {
        onDiskHash = computeDirectoryHash(targetDir).hash;
        if (onDiskHash !== existing.computedHash) {
          results.push({
            folder: spec.folder,
            id: spec.id,
            status: "skipped-customized",
            message: "Local modifications detected; re-run with --force to overwrite.",
            repo: spec.repo,
            ref: spec.ref || "main",
            skillPath: matchedPath,
            commit,
            computedHash,
            fileCount,
          });
          continue;
        }
      } else if (!existing) {
        results.push({
          folder: spec.folder,
          id: spec.id,
          status: "skipped-existing",
          message: "Existing untracked skill directory; re-run with --force to overwrite.",
          repo: spec.repo,
          ref: spec.ref || "main",
          skillPath: matchedPath,
          commit,
          computedHash,
          fileCount,
        });
        continue;
      }
    }

    const unchanged =
      !force &&
      existing &&
      existing.computedHash === computedHash &&
      existing.commit === commit &&
      (onDiskHash !== null
        ? onDiskHash === computedHash
        : checkOnDiskMatchesHash(targetDir, computedHash));

    if (unchanged) {
      results.push({
        folder: spec.folder,
        id: spec.id,
        status: "up-to-date",
        repo: spec.repo,
        ref: spec.ref || "main",
        skillPath: matchedPath,
        commit,
        computedHash,
        fileCount,
      });
      continue;
    }

    const nextStatus = dryRun
      ? existing
        ? "would-update"
        : "would-install"
      : existing
        ? "updated"
        : "installed";

    if (!dryRun) {
      writeSkillAtomically(skillsRootResolved, spec.folder, files);
      lock.skills[spec.folder] = {
        id: spec.id,
        source: "github",
        repo: spec.repo,
        ref: spec.ref || "main",
        skillPath: matchedPath,
        commit,
        computedHash,
        fileCount,
        installedAt: now(),
      };
      lockChanged = true;
    }

    results.push({
      folder: spec.folder,
      id: spec.id,
      status: nextStatus,
      repo: spec.repo,
      ref: spec.ref || "main",
      skillPath: matchedPath,
      commit,
      computedHash,
      fileCount,
    });
  }

  let lockPath = getLockfilePath(rootResolved);
  if (!dryRun && (lockChanged || (!lock.exists && Object.keys(lock.skills).length > 0))) {
    lockPath = writeSkillsLock(rootResolved, lock);
  }

  return {
    skillsDir: normalizedSkillsDir,
    lockPath,
    downloads: stats.downloads,
    results,
  };
}

async function updateSkills(projectRoot, names, options = {}) {
  const rootResolved = path.resolve(projectRoot);
  const lock = readSkillsLock(rootResolved);
  const installedFolders = Object.keys(lock.skills);

  if (installedFolders.length === 0) {
    return {
      skillsDir: normalizePosixPath(options.skillsDir || lock.skillsDir || DEFAULT_SKILLS_DIR),
      lockPath: getLockfilePath(rootResolved),
      downloads: 0,
      results: [],
    };
  }

  let targetFolders;
  if (!names || (Array.isArray(names) && names.length === 0)) {
    targetFolders = installedFolders;
  } else {
    const requested = Array.isArray(names)
      ? names.flatMap((n) => String(n).split(",")).map((s) => s.trim()).filter(Boolean)
      : String(names).split(",").map((s) => s.trim()).filter(Boolean);

    targetFolders = [];
    for (const token of requested) {
      if (lock.skills[token]) {
        if (!targetFolders.includes(token)) targetFolders.push(token);
        continue;
      }
      const matchById = installedFolders.find((folder) => lock.skills[folder].id === token);
      if (matchById) {
        if (!targetFolders.includes(matchById)) targetFolders.push(matchById);
        continue;
      }
      throw new Error(
        `Skill "${token}" is not installed in ${LOCKFILE_NAME}. Installed: ${installedFolders.join(", ")}`,
      );
    }
  }

  const specs = targetFolders.map((folder) => {
    const entry = lock.skills[folder];
    const catalog = SKILL_CATALOG[entry.id] || findCatalogByFolder(folder);
    const repo = entry.repo || (catalog && catalog.repo);
    if (!repo) {
      throw new Error(`Cannot update skill "${folder}": missing repository metadata in ${LOCKFILE_NAME}`);
    }
    return {
      id: entry.id || folder,
      folder,
      repo,
      ref: entry.ref || (catalog && catalog.ref) || "main",
      skillPath: entry.skillPath !== undefined ? entry.skillPath : (catalog && catalog.skillPath) || "",
      autoDiscoverSkill: (catalog && catalog.autoDiscoverSkill) || folder,
      description: (catalog && catalog.description) || "",
    };
  });

  return installSkills(rootResolved, specs, {
    ...options,
    skillsDir: options.skillsDir || lock.skillsDir || DEFAULT_SKILLS_DIR,
  });
}

function checkSkillsStatus(projectRoot, options = {}) {
  const rootResolved = path.resolve(projectRoot);
  const lock = readSkillsLock(rootResolved);
  const { normalizedSkillsDir, skillsRootResolved } = resolveSafeSkillsRoot(
    rootResolved,
    options.skillsDir || lock.skillsDir || DEFAULT_SKILLS_DIR,
  );
  const lockPath = getLockfilePath(rootResolved);

  const skills = [];
  const folders = Object.keys(lock.skills).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const folder of folders) {
    const entry = lock.skills[folder];
    const skillDir = resolveSafeSkillDir(skillsRootResolved, folder);
    if (!fs.existsSync(skillDir)) {
      skills.push({
        folder,
        id: entry.id,
        status: "missing",
        repo: entry.repo,
        ref: entry.ref,
        commit: entry.commit,
        expectedHash: entry.computedHash,
        actualHash: null,
        dir: skillDir,
      });
      continue;
    }

    const { hash: actualHash, fileCount } = computeDirectoryHash(skillDir);
    const status = entry.computedHash && actualHash === entry.computedHash ? "ok" : "modified";
    skills.push({
      folder,
      id: entry.id,
      status,
      repo: entry.repo,
      ref: entry.ref,
      commit: entry.commit,
      expectedHash: entry.computedHash,
      actualHash,
      fileCount,
      dir: skillDir,
    });
  }

  return {
    skillsDir: normalizedSkillsDir,
    lockPath,
    exists: lock.exists,
    ok: lock.exists && skills.every((s) => s.status === "ok"),
    skills,
  };
}

module.exports = {
  DEFAULT_SKILLS_DIR,
  LOCKFILE_NAME,
  LOCKFILE_SCHEMA_VERSION,
  SKILL_CATALOG,
  SKILL_PACKS,
  normalizePosixPath,
  parseTar,
  computeFilesHash,
  computeDirectoryHash,
  parseGitHubSkillSpec,
  resolveSkillSelection,
  readSkillsLock,
  writeSkillsLock,
  installSkills,
  updateSkills,
  checkSkillsStatus,
};
