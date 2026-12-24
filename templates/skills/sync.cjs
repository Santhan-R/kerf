/**
 * skills/sync.cjs
 *
 * Zero-dependency local skill integrity checker for target repositories.
 * Verifies installed agent skills under `.agents/skills` (or configured skillsDir)
 * against `skills-lock.json` without requiring the outer scaffolder.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_SKILLS_DIR = ".agents/skills";
const DEFAULT_LOCKFILE_NAME = "skills-lock.json";
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function normalizePosixPath(rawPath) {
  if (typeof rawPath !== "string" || rawPath.includes("\0")) {
    throw new Error(`Invalid path: ${JSON.stringify(rawPath)}`);
  }
  let normalized = rawPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe absolute path rejected: ${rawPath}`);
  }
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  normalized = normalized.replace(/\/+/g, "/");
  if (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  const parts = [];
  for (const segment of normalized.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      throw new Error(`Unsafe path traversal rejected: ${rawPath}`);
    }
    parts.push(segment);
  }
  if (parts.length === 0) {
    throw new Error(`Invalid empty path: ${JSON.stringify(rawPath)}`);
  }
  return parts.join("/");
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

function isTextBuffer(buf) {
  if (buf.includes(0)) return false;
  try {
    UTF8_DECODER.decode(buf);
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes a deterministic SHA-256 hash over every regular file inside dirPath.
 * Text files are LF-normalized; binary files are hashed raw.
 */
function computeDirHash(dirPath) {
  const rootResolved = path.resolve(dirPath);
  const files = [];

  function walk(currentDir, prefix) {
    const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, dirent.name);
      const resolved = path.resolve(fullPath);
      if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
        throw new Error(`Unsafe path escaped skill directory: ${fullPath}`);
      }
      const relPosix = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        walk(fullPath, relPosix);
      } else if (dirent.isFile()) {
        files.push([normalizePosixPath(relPosix), fs.readFileSync(fullPath)]);
      }
    }
  }

  walk(rootResolved, "");
  files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const hash = crypto.createHash("sha256");
  for (const [relPosix, buf] of files) {
    hash.update(relPosix, "utf8");
    hash.update("\0", "utf8");
    if (isTextBuffer(buf)) {
      hash.update(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    } else {
      hash.update(buf);
    }
    hash.update("\0", "utf8");
  }
  return hash.digest("hex");
}

function readLockfile(projectRoot, lockfileName = DEFAULT_LOCKFILE_NAME) {
  const lockPath = path.join(path.resolve(projectRoot), lockfileName);
  if (!fs.existsSync(lockPath)) {
    return {
      exists: false,
      lockPath,
      skillsDir: DEFAULT_SKILLS_DIR,
      skills: {},
    };
  }
  const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const skillsDir = parsed.skillsDir ? normalizePosixPath(parsed.skillsDir) : DEFAULT_SKILLS_DIR;
  const skills = parsed.skills && typeof parsed.skills === "object" ? parsed.skills : {};
  return {
    exists: true,
    lockPath,
    skillsDir,
    skills,
  };
}

function verifySkills(projectRoot, options = {}) {
  const rootResolved = path.resolve(projectRoot);
  const lockfileName = options.lockfileName || DEFAULT_LOCKFILE_NAME;
  const lock = readLockfile(rootResolved, lockfileName);
  const skillsDir = normalizePosixPath(options.skillsDir || lock.skillsDir || DEFAULT_SKILLS_DIR);
  const skillsRootResolved = path.resolve(rootResolved, skillsDir);

  if (skillsRootResolved !== rootResolved && !skillsRootResolved.startsWith(rootResolved + path.sep)) {
    throw new Error(`Unsafe skillsDir escaped project root: ${skillsDir}`);
  }

  const results = [];
  const folders = Object.keys(lock.skills).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const folder of folders) {
    const safeFolder = assertSafeFolderName(folder);
    const entry = lock.skills[folder] && typeof lock.skills[folder] === "object" ? lock.skills[folder] : {};
    const skillDir = path.resolve(skillsRootResolved, safeFolder);
    if (!skillDir.startsWith(skillsRootResolved + path.sep)) {
      throw new Error(`Unsafe skill directory escaped skills root: ${folder}`);
    }

    if (!fs.existsSync(skillDir)) {
      results.push({
        folder: safeFolder,
        id: entry.id || safeFolder,
        status: "missing",
        repo: entry.repo || "",
        ref: entry.ref || "",
        commit: entry.commit || "",
        skillPath: entry.skillPath || "",
        expectedHash: entry.computedHash || "",
        actualHash: null,
        dir: skillDir,
      });
      continue;
    }

    const actualHash = computeDirHash(skillDir);
    const status = entry.computedHash && actualHash === entry.computedHash ? "ok" : "modified";
    results.push({
      folder: safeFolder,
      id: entry.id || safeFolder,
      status,
      repo: entry.repo || "",
      ref: entry.ref || "",
      commit: entry.commit || "",
      skillPath: entry.skillPath || "",
      expectedHash: entry.computedHash || "",
      actualHash,
      dir: skillDir,
    });
  }

  return {
    ok: lock.exists && results.every((r) => r.status === "ok"),
    lockExists: lock.exists,
    lockPath: lock.lockPath,
    skillsDir,
    results,
  };
}

function parseCliArgs(argv) {
  let command = "status";
  let root = process.cwd();
  let skillsDir = "";
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--root" && argv[i + 1]) {
      root = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--root=")) {
      root = arg.slice("--root=".length);
    } else if (arg === "--skills-dir" && argv[i + 1]) {
      skillsDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--skills-dir=")) {
      skillsDir = arg.slice("--skills-dir=".length);
    } else if (!arg.startsWith("-")) {
      command = arg;
    }
  }

  return { command, root, skillsDir: skillsDir || undefined, json, help };
}

function formatHelp() {
  return [
    "Usage: node sync.cjs [status|list|verify] [--root <dir>] [--skills-dir <dir>] [--json]",
    "",
    "Commands:",
    "  status   Show ok / modified / missing status for locked skills (default)",
    "  list     List locked skills with repo, ref, commit, and hash prefix",
    "  verify   Exit 0 when all locked skills match skills-lock.json, else exit 1",
    "",
  ].join("\n");
}

function runSkillsSyncCli(argv = process.argv.slice(2), options = {}) {
  const stdout = options.stdout || ((msg) => process.stdout.write(msg));
  const stderr = options.stderr || ((msg) => process.stderr.write(msg));
  const parsed = parseCliArgs(argv);

  if (parsed.help) {
    stdout(formatHelp());
    return 0;
  }

  const report = verifySkills(parsed.root, { skillsDir: parsed.skillsDir });

  if (parsed.json) {
    stdout(`${JSON.stringify(report, null, 2)}\n`);
    return parsed.command === "verify" ? (report.ok ? 0 : 1) : 0;
  }

  if (!report.lockExists) {
    stderr(`No ${DEFAULT_LOCKFILE_NAME} found at ${report.lockPath}\n`);
    return parsed.command === "verify" ? 1 : 0;
  }

  if (report.results.length === 0) {
    stdout(`No skills locked in ${DEFAULT_LOCKFILE_NAME} (${report.skillsDir})\n`);
    return 0;
  }

  if (parsed.command === "list") {
    for (const item of report.results) {
      const shortCommit = item.commit ? item.commit.slice(0, 8) : "-";
      const shortHash = item.expectedHash ? item.expectedHash.slice(0, 10) : "-";
      const source = item.repo ? `${item.repo}@${item.ref || "main"}` : "unknown";
      stdout(`${item.folder}  ${source}  (${shortCommit})  #${shortHash}\n`);
    }
    return 0;
  }

  for (const item of report.results) {
    const label = item.status.toUpperCase().padEnd(8);
    stdout(`[${label}] ${item.folder} (${report.skillsDir}/${item.folder})\n`);
  }

  if (parsed.command === "verify") {
    if (!report.ok) {
      const badCount = report.results.filter((r) => r.status !== "ok").length;
      stderr(`Skill verification failed: ${badCount} skill(s) missing or modified.\n`);
      return 1;
    }
    stdout(`All ${report.results.length} skill(s) verified.\n`);
    return 0;
  }

  return 0;
}

if (require.main === module) {
  process.exitCode = runSkillsSyncCli();
}

module.exports = {
  DEFAULT_SKILLS_DIR,
  DEFAULT_LOCKFILE_NAME,
  computeDirHash,
  verifySkills,
  runSkillsSyncCli,
};
