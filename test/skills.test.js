const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawnSync } = require("node:child_process");

const {
  DEFAULT_SKILLS_DIR,
  LOCKFILE_NAME,
  SKILL_PACKS,
  parseTar,
  computeFilesHash,
  resolveSkillSelection,
  readSkillsLock,
  installSkills,
  updateSkills,
  checkSkillsStatus,
} = require("../src/skills");
const { computeDirHash, verifySkills, runSkillsSyncCli } = require("../templates/skills/sync.cjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeOctal(buf, offset, length, value) {
  const str = value.toString(8).padStart(length - 1, "0");
  buf.write(str, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

function buildTarHeader(name, size, typeflag = "0", mode = 0o644) {
  const header = Buffer.alloc(512, 0);
  const nameBytes = Buffer.from(name, "utf8");
  nameBytes.copy(header, 0, 0, Math.min(nameBytes.length, 100));
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156); // checksum placeholder
  header.write(typeflag, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) {
    checksum += header[i];
  }
  const checksumStr = checksum.toString(8).padStart(6, "0");
  header.write(checksumStr, 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function padBlock(buf) {
  const rem = buf.length % 512;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(512 - rem, 0)]);
}

function encodePaxRecord(key, value) {
  const rest = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(rest, "utf8") + String(rest.length).length;
  while (Buffer.byteLength(`${len}${rest}`, "utf8") !== len) {
    len = Buffer.byteLength(`${len}${rest}`, "utf8");
  }
  return Buffer.from(`${len}${rest}`, "utf8");
}

function buildTarGz(entries) {
  const chunks = [];

  for (const entry of entries) {
    const type = entry.type || "0";
    if (type === "g") {
      const paxPayload = Buffer.concat(
        Object.entries(entry.pax).map(([k, v]) => encodePaxRecord(k, String(v))),
      );
      chunks.push(buildTarHeader("pax_global_header", paxPayload.length, "g"));
      chunks.push(padBlock(paxPayload));
      continue;
    }

    if (entry.gnuLongName) {
      const longBuf = Buffer.from(`${entry.path}\0`, "utf8");
      chunks.push(buildTarHeader("././@LongLink", longBuf.length, "L"));
      chunks.push(padBlock(longBuf));
    }

    const usePax =
      Boolean(entry.forcePax) ||
      Buffer.byteLength(entry.path, "utf8") > 95 ||
      entry.pax !== undefined;

    if (usePax && !entry.gnuLongName) {
      const paxObj = Object.assign({ path: entry.path }, entry.pax || {});
      const paxPayload = Buffer.concat(
        Object.entries(paxObj).map(([k, v]) => encodePaxRecord(k, String(v))),
      );
      chunks.push(buildTarHeader("PaxHeader/entry", paxPayload.length, "x"));
      chunks.push(padBlock(paxPayload));
    }

    const data =
      type === "5" || type === "2"
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.content)
          ? entry.content
          : Buffer.from(entry.content || "", "utf8");

    const shortName =
      usePax || entry.gnuLongName
        ? Buffer.from(entry.path, "utf8").subarray(0, 90).toString("utf8")
        : entry.path;

    chunks.push(buildTarHeader(shortName, data.length, type, type === "5" ? 0o755 : 0o644));
    if (data.length > 0) {
      chunks.push(padBlock(data));
    }
  }

  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks));
}

function createMockFetch(repos) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);

    const apiMatch = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/commits\/(.+)$/);
    if (apiMatch) {
      const repo = apiMatch[1];
      const ref = decodeURIComponent(apiMatch[2]);
      const def = repos[repo];
      if (!def) {
        return { ok: false, status: 404, statusText: "Not Found" };
      }
      if (def.apiStatus && def.apiStatus !== 200) {
        return { ok: false, status: def.apiStatus, statusText: "Rate Limited" };
      }
      const commit = (def.commits && def.commits[ref]) || def.commit || `${ref}-sha`;
      return {
        ok: true,
        status: 200,
        json: async () => ({ sha: commit }),
      };
    }

    const tarMatch = url.match(/^https:\/\/codeload\.github\.com\/([^/]+\/[^/]+)\/tar\.gz\/(.+)$/);
    if (tarMatch) {
      const repo = tarMatch[1];
      const commitOrRef = decodeURIComponent(tarMatch[2]);
      const def = repos[repo];
      if (!def) {
        return { ok: false, status: 404, statusText: "Not Found" };
      }
      const tarBuf =
        typeof def.tarball === "function" ? def.tarball(commitOrRef) : def.tarball;
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          tarBuf.buffer.slice(tarBuf.byteOffset, tarBuf.byteOffset + tarBuf.byteLength),
      };
    }

    throw new Error(`Unexpected URL in mock fetch: ${url}`);
  };
  return { fetchImpl, calls };
}

function buildMobileDefaultMockRepos(commitSuffix = "v1") {
  const tasteCommit = `11111111111111111111111111111111111111${commitSuffix === "v1" ? "01" : "02"}`;
  const imgCommit = `22222222222222222222222222222222222222${commitSuffix === "v1" ? "01" : "02"}`;
  const expoCommit = `33333333333333333333333333333333333333${commitSuffix === "v1" ? "01" : "02"}`;
  const emilCommit = `44444444444444444444444444444444444444${commitSuffix === "v1" ? "01" : "02"}`;
  const feelCommit = `55555555555555555555555555555555555555${commitSuffix === "v1" ? "01" : "02"}`;

  const tasteTar = buildTarGz([
    { path: `taste-skill-${tasteCommit}/README.md`, content: "# taste\n" },
    {
      path: `taste-skill-${tasteCommit}/skills/taste-skill/SKILL.md`,
      content: `# design-taste-frontend ${commitSuffix}\n`,
    },
    {
      path: `taste-skill-${tasteCommit}/skills/taste-skill/subskills/operations.md`,
      content: "# operations subskill\n",
    },
    {
      path: `taste-skill-${tasteCommit}/skills/taste-skill/references/anti-slop.md`,
      content: "# anti-slop\n",
    },
    {
      path: `taste-skill-${tasteCommit}/skills/taste-skill/scripts/check.mjs`,
      content: "console.log('ok');\n",
    },
  ]);

  const imgTar = buildTarGz([
    {
      path: `imagegen-skills-${imgCommit}/skills/imagegen-frontend-mobile/SKILL.md`,
      content: `# imagegen-frontend-mobile ${commitSuffix}\n`,
    },
    {
      path: `imagegen-skills-${imgCommit}/skills/imagegen-frontend-mobile/references/flows.md`,
      content: "# flows\n",
    },
  ]);

  const expoTar = buildTarGz([
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-animation/SKILL.md`,
      content: `# expo-animation ${commitSuffix}\n`,
    },
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-animation/references/springs.md`,
      content: "# springs\n",
    },
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-design-system/SKILL.md`,
      content: `# expo-design-system ${commitSuffix}\n`,
    },
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-design-system/references/native-slop.md`,
      content: "# native-slop\n",
    },
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-native-ui/SKILL.md`,
      content: `# expo-native-ui ${commitSuffix}\n`,
    },
    {
      path: `skills-${expoCommit}/plugins/expo/skills/expo-native-ui/assets/icon.bin`,
      content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0xff]),
    },
  ]);

  const emilTar = buildTarGz([
    {
      path: `skills-${emilCommit}/SKILL.md`,
      content: `# emil-skills ${commitSuffix}\n`,
    },
  ]);

  const feelTar = buildTarGz([
    {
      path: `make-interfaces-feel-better-${feelCommit}/SKILL.md`,
      content: `# make-interfaces-feel-better ${commitSuffix}\n`,
    },
  ]);

  return {
    commits: { tasteCommit, imgCommit, expoCommit, emilCommit, feelCommit },
    repos: {
      "Leonxlnx/taste-skill": { commit: tasteCommit, tarball: tasteTar },
      "Leonxlnx/imagegen-skills": { commit: imgCommit, tarball: imgTar },
      "expo/skills": { commit: expoCommit, tarball: expoTar },
      "emilkowalski/skills": { commit: emilCommit, tarball: emilTar },
      "jakubkrehel/make-interfaces-feel-better": { commit: feelCommit, tarball: feelTar },
    },
  };
}

test("parseTar handles nested files, PAX long paths (>100 chars), global PAX, GNU LongName, and skips symlinks", () => {
  const longPath =
    "repo-abc123/plugins/expo/skills/expo-design-system/references/very/deeply/nested/directory/structure/with/a-very-long-filename-exceeding-one-hundred-characters.md";
  assert.ok(longPath.length > 100);

  const gnuPath =
    "repo-abc123/plugins/expo/skills/expo-animation/references/another/very/deeply/nested/folder/to-exceed-ustar-100-byte-header-limit-gnu.md";
  assert.ok(gnuPath.length > 100);

  const gz = buildTarGz([
    { type: "g", pax: { comment: "github-archive" } },
    { path: "./repo-abc123/", type: "5" },
    { path: "./repo-abc123/skills/a/SKILL.md", content: "# Hello\n" },
    { path: longPath, content: "PAX long path content\n", forcePax: true },
    { path: gnuPath, content: "GNU long path content\n", gnuLongName: true },
    { path: "repo-abc123/skills/a/link", type: "2" },
    {
      path: "repo-abc123/skills/a/utf8-éàü.md",
      content: "unicode ✓\n",
      pax: { size: Buffer.byteLength("unicode ✓\n", "utf8") },
      forcePax: true,
    },
  ]);

  const entries = parseTar(gz);
  const files = entries.filter((e) => e.type === "file");

  assert.equal(files.length, 4);
  assert.equal(files[0].path, "repo-abc123/skills/a/SKILL.md");
  assert.equal(files[0].data.toString("utf8"), "# Hello\n");
  assert.equal(files[1].path, longPath);
  assert.equal(files[1].data.toString("utf8"), "PAX long path content\n");
  assert.equal(files[2].path, gnuPath);
  assert.equal(files[2].data.toString("utf8"), "GNU long path content\n");
  assert.equal(files[3].path, "repo-abc123/skills/a/utf8-éàü.md");
  assert.equal(files[3].data.toString("utf8"), "unicode ✓\n");
  assert.equal(entries.some((e) => e.path.endsWith("/link")), false);
});

test("parseTar rejects path traversal, absolute paths, and Windows drive letters", () => {
  const badPaths = [
    "../evil.txt",
    "repo/../../evil.txt",
    "/etc/passwd",
    "C:/Windows/System32/evil.dll",
  ];
  for (const bad of badPaths) {
    const gz = buildTarGz([{ path: bad, content: "boom" }]);
    assert.throws(() => parseTar(gz), /Unsafe/);
  }

  // Also reject traversal hidden inside a PAX path header.
  const paxTraversal = buildTarGz([
    { path: "safe/name.txt", pax: { path: "repo/../../escaped.txt" }, forcePax: true, content: "boom" },
  ]);
  assert.throws(() => parseTar(paxTraversal), /Unsafe/);
});

test("computeFilesHash is order-independent, LF-normalized, and preserves binary bytes", () => {
  const h1 = computeFilesHash({
    "b.md": "line1\r\nline2\r\n",
    "a.md": "alpha\n",
    "bin.dat": Buffer.from([0x00, 0x01, 0x0d, 0x0a, 0xff]),
  });
  const h2 = computeFilesHash({
    "bin.dat": Buffer.from([0x00, 0x01, 0x0d, 0x0a, 0xff]),
    "a.md": "alpha\r\n",
    "b.md": "line1\nline2\n",
  });
  const h3 = computeFilesHash({
    "bin.dat": Buffer.from([0x00, 0x01, 0x0a, 0xff]), // CR stripped would differ
    "a.md": "alpha\n",
    "b.md": "line1\nline2\n",
  });

  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test("resolveSkillSelection resolves packs, deduplicates, parses ad-hoc specs, and rejects invalid inputs", () => {
  const mobile = resolveSkillSelection(["mobile-default"]);
  assert.equal(mobile.length, 7);
  assert.deepEqual(
    mobile.map((s) => s.folder),
    [
      "design-taste-frontend",
      "imagegen-frontend-mobile",
      "expo-animation",
      "expo-design-system",
      "expo-native-ui",
      "emil-skills",
      "make-interfaces-feel-better",
    ],
  );

  const mobileMotion = resolveSkillSelection(["mobile-motion"]);
  assert.deepEqual(
    mobileMotion.map((s) => s.folder),
    [
      "expo-animation",
      "emil-skills",
      "make-interfaces-feel-better",
      "iart-motion-direction",
      "truesheet-usage",
    ],
  );

  // Deduplication across default + explicit skill
  const dedup = resolveSkillSelection(["default", "taste", "expo-animation"]);
  assert.equal(dedup.length, SKILL_PACKS.default.length);

  // Ad-hoc GitHub specs
  const adhoc = resolveSkillSelection([
    "acme/cool-skill",
    "acme/monorepo@v2:packages/skills/my-skill",
  ]);
  assert.equal(adhoc.length, 2);
  assert.equal(adhoc[0].repo, "acme/cool-skill");
  assert.equal(adhoc[0].ref, "main");
  assert.equal(adhoc[0].folder, "cool-skill");
  assert.equal(adhoc[1].repo, "acme/monorepo");
  assert.equal(adhoc[1].ref, "v2");
  assert.equal(adhoc[1].skillPath, "packages/skills/my-skill");
  assert.equal(adhoc[1].folder, "my-skill");

  // Reject path traversal in ad-hoc spec
  assert.throws(() => resolveSkillSelection(["acme/repo:../escape"]), /Unsafe/);
  assert.throws(() => resolveSkillSelection(["nonexistent-skill-id"]), /Unknown skill/);
});

test("installSkills installs mobile-default, caches expo/skills tarball once, writes lockfile v2, and updates incrementally", async () => {
  const dir = makeTempDir("eak-skills-mobile-");
  try {
    const v1 = buildMobileDefaultMockRepos("v1");
    const mock1 = createMockFetch(v1.repos);

    const installRes = await installSkills(dir, ["mobile-default"], {
      fetchImpl: mock1.fetchImpl,
      now: () => "2026-12-24T12:00:00.000Z",
    });

    assert.equal(installRes.skillsDir, DEFAULT_SKILLS_DIR);
    assert.equal(installRes.results.length, 7);
    assert.ok(installRes.results.every((r) => r.status === "installed"));

    // Only 5 tarball downloads for 7 skills (expo/skills downloaded ONCE for 3 skills!).
    assert.equal(installRes.downloads, 5);
    const expoDownloads = mock1.calls.filter((u) =>
      u.startsWith("https://codeload.github.com/expo/skills/tar.gz/"),
    );
    assert.equal(expoDownloads.length, 1);

    // Nested subskills, references, scripts, and binary files preserved.
    assert.ok(
      fs.existsSync(
        path.join(dir, ".agents/skills/design-taste-frontend/subskills/operations.md"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(dir, ".agents/skills/design-taste-frontend/references/anti-slop.md"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(dir, ".agents/skills/design-taste-frontend/scripts/check.mjs"),
      ),
    );
    assert.ok(
      fs.existsSync(
        path.join(dir, ".agents/skills/expo-design-system/references/native-slop.md"),
      ),
    );

    // Validate skills-lock.json v2 schema
    const lockPath = path.join(dir, LOCKFILE_NAME);
    assert.ok(fs.existsSync(lockPath));
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    assert.equal(lock.schemaVersion, 2);
    assert.equal(lock.skillsDir, ".agents/skills");
    assert.equal(lock.skills["design-taste-frontend"].id, "taste");
    assert.equal(lock.skills["design-taste-frontend"].source, "github");
    assert.equal(lock.skills["design-taste-frontend"].repo, "Leonxlnx/taste-skill");
    assert.equal(lock.skills["design-taste-frontend"].commit, v1.commits.tasteCommit);
    assert.equal(lock.skills["design-taste-frontend"].fileCount, 4);
    assert.equal(lock.skills["design-taste-frontend"].installedAt, "2026-12-24T12:00:00.000Z");

    // Re-running updateSkills with same commit & content reports up-to-date without rewriting.
    const tasteSkillMd = path.join(dir, ".agents/skills/design-taste-frontend/SKILL.md");
    const mtimeBefore = fs.statSync(tasteSkillMd).mtimeMs;
    const updSame = await updateSkills(dir, undefined, { fetchImpl: mock1.fetchImpl });
    assert.ok(updSame.results.every((r) => r.status === "up-to-date"));
    assert.equal(fs.statSync(tasteSkillMd).mtimeMs, mtimeBefore);
    assert.equal(updSame.downloads, 5);

    // Re-running updateSkills with updated upstream commit updates files & lockfile.
    const v2 = buildMobileDefaultMockRepos("v2");
    const mock2 = createMockFetch(v2.repos);
    const updNew = await updateSkills(dir, undefined, {
      fetchImpl: mock2.fetchImpl,
      now: () => "2026-12-24T13:00:00.000Z",
    });
    assert.ok(updNew.results.every((r) => r.status === "updated"));
    assert.match(fs.readFileSync(tasteSkillMd, "utf8"), /design-taste-frontend v2/);
    const updatedLock = readSkillsLock(dir);
    assert.equal(updatedLock.skills["design-taste-frontend"].commit, v2.commits.tasteCommit);
    assert.equal(updatedLock.skills["expo-animation"].commit, v2.commits.expoCommit);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("installSkills supports custom --skills-dir, ad-hoc specs, dry-run, and rate-limit fallback", async () => {
  const dir = makeTempDir("eak-skills-custom-");
  try {
    const tar = buildTarGz([
      { path: "my-repo-main/custom/skill/SKILL.md", content: "# custom skill\n" },
      { path: "my-repo-main/custom/skill/references/guide.md", content: "# guide\n" },
    ]);
    const mock = createMockFetch({
      "octocat/my-repo": { apiStatus: 403, tarball: tar },
    });

    // dry-run writes nothing
    const dry = await installSkills(dir, ["octocat/my-repo:custom/skill"], {
      skillsDir: ".claude/skills",
      dryRun: true,
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(dry.results[0].status, "would-install");
    assert.equal(fs.existsSync(path.join(dir, LOCKFILE_NAME)), false);
    assert.equal(fs.existsSync(path.join(dir, ".claude/skills/skill")), false);

    // Real install falls back to ref "main" on 403 API rate limit
    const res = await installSkills(dir, ["octocat/my-repo:custom/skill"], {
      skillsDir: ".claude/skills",
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(res.skillsDir, ".claude/skills");
    assert.equal(res.results[0].status, "installed");
    assert.equal(res.results[0].commit, "main");
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/skill/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/skill/references/guide.md")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("installSkills auto-discovers SKILL.md when skillPath is empty and reports candidates on miss", async () => {
  const dir = makeTempDir("eak-skills-autodiscover-");
  try {
    const remotionTar = buildTarGz([
      { path: "skills-main/README.md", content: "# remotion\n" },
      { path: "skills-main/packages/remotion-best-practices/SKILL.md", content: "# remotion skill\n" },
      { path: "skills-main/packages/remotion-best-practices/references/fps.md", content: "# fps\n" },
    ]);
    const rootTar = buildTarGz([
      { path: "impeccable-main/SKILL.md", content: "# impeccable root\n" },
      { path: "impeccable-main/references/critique.md", content: "# critique\n" },
    ]);
    const ambiguousTar = buildTarGz([
      { path: "ambig-main/a/SKILL.md", content: "# a\n" },
      { path: "ambig-main/b/SKILL.md", content: "# b\n" },
    ]);

    const mock = createMockFetch({
      "remotion-dev/skills": { commit: "aaa", tarball: remotionTar },
      "pbakaus/impeccable": { commit: "bbb", tarball: rootTar },
      "acme/ambig": { commit: "ccc", tarball: ambiguousTar },
    });

    const res = await installSkills(dir, ["remotion-skills", "impeccable"], {
      fetchImpl: mock.fetchImpl,
    });
    assert.equal(res.results[0].status, "installed");
    assert.equal(res.results[0].skillPath, "packages/remotion-best-practices");
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/remotion-skills/references/fps.md")));

    assert.equal(res.results[1].status, "installed");
    assert.equal(res.results[1].skillPath, "");
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/impeccable/SKILL.md")));

    await assert.rejects(
      () => installSkills(dir, ["acme/ambig"], { fetchImpl: mock.fetchImpl }),
      /Discovered SKILL\.md locations: a, b/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("templates/skills/sync.cjs verifies ok, modified, and missing states and runs cleanly in ESM repos", async () => {
  const dir = makeTempDir("eak-skills-sync-");
  try {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "esm-app", type: "module" }));

    const v1 = buildMobileDefaultMockRepos("v1");
    const mock = createMockFetch(v1.repos);
    await installSkills(dir, ["mobile-default"], { fetchImpl: mock.fetchImpl });

    // Hash parity between src/skills.js checkSkillsStatus and templates/skills/sync.cjs verifySkills
    const srcStatus = checkSkillsStatus(dir);
    assert.equal(srcStatus.ok, true);

    const reportOk = verifySkills(dir);
    assert.equal(reportOk.ok, true);
    assert.equal(reportOk.results.length, 7);
    assert.ok(reportOk.results.every((r) => r.status === "ok"));

    // Verify CRLF line-ending invariance in computeDirHash
    const tasteFile = path.join(dir, ".agents/skills/design-taste-frontend/SKILL.md");
    const originalContent = fs.readFileSync(tasteFile, "utf8");
    const hashBefore = computeDirHash(path.join(dir, ".agents/skills/design-taste-frontend"));
    fs.writeFileSync(tasteFile, originalContent.replace(/\n/g, "\r\n"), "utf8");
    const hashAfterCrlf = computeDirHash(path.join(dir, ".agents/skills/design-taste-frontend"));
    assert.equal(hashAfterCrlf, hashBefore);

    // Copy sync.cjs into repo and execute via node inside "type": "module" repo
    const copiedSyncDir = path.join(dir, "tools/kerf/skills");
    fs.mkdirSync(copiedSyncDir, { recursive: true });
    const copiedSync = path.join(copiedSyncDir, "sync.cjs");
    fs.copyFileSync(path.join(__dirname, "../templates/skills/sync.cjs"), copiedSync);

    const cliOk = spawnSync(process.execPath, [copiedSync, "verify"], { cwd: dir, encoding: "utf8" });
    assert.equal(cliOk.status, 0, cliOk.stderr);
    assert.match(cliOk.stdout, /verified/);

    // Modify one skill & delete another
    fs.appendFileSync(tasteFile, "\n// local tweak\n", "utf8");
    fs.rmSync(path.join(dir, ".agents/skills/expo-animation"), { recursive: true, force: true });

    const reportBad = verifySkills(dir);
    assert.equal(reportBad.ok, false);
    const byFolder = Object.fromEntries(reportBad.results.map((r) => [r.folder, r.status]));
    assert.equal(byFolder["design-taste-frontend"], "modified");
    assert.equal(byFolder["expo-animation"], "missing");
    assert.equal(byFolder["expo-native-ui"], "ok");

    let out = "";
    let err = "";
    const exitCode = runSkillsSyncCli(["verify", "--root", dir], {
      stdout: (s) => { out += s; },
      stderr: (s) => { err += s; },
    });
    assert.equal(exitCode, 1);
    assert.match(out, /\[MODIFIED\] design-taste-frontend/);
    assert.match(out, /\[MISSING\s*\] expo-animation/);
    assert.match(err, /verification failed/i);

    const cliList = spawnSync(process.execPath, [copiedSync, "list"], { cwd: dir, encoding: "utf8" });
    assert.equal(cliList.status, 0, cliList.stderr);
    assert.match(cliList.stdout, /Leonxlnx\/taste-skill@main/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readSkillsLock gracefully reads v1 lockfile shape", () => {
  const dir = makeTempDir("eak-skills-v1-");
  try {
    fs.writeFileSync(
      path.join(dir, LOCKFILE_NAME),
      JSON.stringify({
        version: 1,
        skills: {
          "expo-animation": {
            source: "expo/skills",
            computedHash: "deadbeef",
          },
          "custom-v1-skill": {
            source: "acme/custom-v1",
            sourceType: "github",
            computedHash: "cafebabe",
          },
        },
      }),
      "utf8",
    );
    const lock = readSkillsLock(dir);
    assert.equal(lock.schemaVersion, 2);
    assert.equal(lock.skillsDir, DEFAULT_SKILLS_DIR);
    assert.equal(lock.skills["expo-animation"].computedHash, "deadbeef");
    assert.equal(lock.skills["expo-animation"].repo, "expo/skills");
    assert.equal(lock.skills["expo-animation"].source, "github");
    assert.equal(lock.skills["custom-v1-skill"].repo, "acme/custom-v1");
    assert.equal(lock.skills["custom-v1-skill"].source, "github");
    assert.equal(lock.skills["custom-v1-skill"].computedHash, "cafebabe");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("installSkills and updateSkills preserve customized and pre-existing untracked skills without --force", async () => {
  const dir = makeTempDir("eak-skills-preserve-");
  try {
    const v1 = buildMobileDefaultMockRepos("v1");
    const v2 = buildMobileDefaultMockRepos("v2");
    const mock1 = createMockFetch(v1.repos);
    const mock2 = createMockFetch(v2.repos);

    // 1. Pre-existing untracked directory at .agents/skills/design-taste-frontend
    const untrackedDir = path.join(dir, ".agents/skills/design-taste-frontend");
    fs.mkdirSync(untrackedDir, { recursive: true });
    const untrackedFile = path.join(untrackedDir, "SKILL.md");
    fs.writeFileSync(untrackedFile, "# user local untracked skill\n", "utf8");

    const resUntracked = await installSkills(dir, ["taste"], { fetchImpl: mock1.fetchImpl });
    assert.equal(resUntracked.results[0].status, "skipped-existing");
    assert.match(resUntracked.results[0].message, /--force/);
    assert.equal(fs.readFileSync(untrackedFile, "utf8"), "# user local untracked skill\n");
    assert.equal(fs.existsSync(path.join(dir, LOCKFILE_NAME)), false);

    // Force overwrites untracked folder and records lockfile entry
    const resForceUntracked = await installSkills(dir, ["taste"], {
      fetchImpl: mock1.fetchImpl,
      force: true,
      now: () => "2026-12-24T12:00:00.000Z",
    });
    assert.equal(resForceUntracked.results[0].status, "installed");
    assert.match(fs.readFileSync(untrackedFile, "utf8"), /design-taste-frontend v1/);
    const lockV1 = readSkillsLock(dir);
    const v1Commit = lockV1.skills["design-taste-frontend"].commit;
    const v1Hash = lockV1.skills["design-taste-frontend"].computedHash;

    // 2. Customize tracked skill on disk
    const customContent = "# user customized v1\n";
    fs.writeFileSync(untrackedFile, customContent, "utf8");

    // installSkills without --force preserves local edits even when upstream changed (v2)
    const resInstallCustom = await installSkills(dir, ["taste"], { fetchImpl: mock2.fetchImpl });
    assert.equal(resInstallCustom.results[0].status, "skipped-customized");
    assert.match(resInstallCustom.results[0].message, /--force/);
    assert.equal(fs.readFileSync(untrackedFile, "utf8"), customContent);
    const lockAfterInstallSkip = readSkillsLock(dir);
    assert.equal(lockAfterInstallSkip.skills["design-taste-frontend"].commit, v1Commit);
    assert.equal(lockAfterInstallSkip.skills["design-taste-frontend"].computedHash, v1Hash);

    // updateSkills without --force also preserves local edits even when upstream changed (v2)
    const resUpdateCustom = await updateSkills(dir, ["taste"], { fetchImpl: mock2.fetchImpl });
    assert.equal(resUpdateCustom.results[0].status, "skipped-customized");
    assert.match(resUpdateCustom.results[0].message, /--force/);
    assert.equal(fs.readFileSync(untrackedFile, "utf8"), customContent);
    const lockAfterUpdateSkip = readSkillsLock(dir);
    assert.equal(lockAfterUpdateSkip.skills["design-taste-frontend"].commit, v1Commit);
    assert.equal(lockAfterUpdateSkip.skills["design-taste-frontend"].computedHash, v1Hash);

    // 3. Passing force: true overwrites customized skill cleanly and updates lockfile to v2
    const resForceUpdate = await updateSkills(dir, ["taste"], {
      fetchImpl: mock2.fetchImpl,
      force: true,
      now: () => "2026-12-24T13:00:00.000Z",
    });
    assert.equal(resForceUpdate.results[0].status, "updated");
    assert.match(fs.readFileSync(untrackedFile, "utf8"), /design-taste-frontend v2/);
    const lockV2 = readSkillsLock(dir);
    assert.equal(lockV2.skills["design-taste-frontend"].commit, v2.commits.tasteCommit);
    assert.notEqual(lockV2.skills["design-taste-frontend"].computedHash, v1Hash);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("optional packs editorial-visuals, 3d-production, and upgraded motion-video install cleanly with mock fetch", async () => {
  // Keep mobile-default lean and exclude standalone gemini-frontend-design & paid/omitted tools
  assert.equal(SKILL_PACKS["mobile-default"].length, 7);
  assert.ok(SKILL_PACKS["mobile-default"].includes("emil-skills"));
  assert.ok(SKILL_PACKS["mobile-default"].includes("make-interfaces-feel-better"));
  assert.ok(!SKILL_PACKS["mobile-default"].includes("gemini-frontend-design"));
  assert.equal(SKILL_PACKS["mobile-motion"].length, 5);
  assert.equal(SKILL_PACKS["editorial-visuals"].length, 3);
  assert.equal(SKILL_PACKS["3d-production"].length, 7);
  assert.equal(SKILL_PACKS["motion-video"].length, 7);

  const demolabTar = buildTarGz([
    { path: "demolab-main/skills/research-visuals/SKILL.md", content: "# research-visuals\n" },
    { path: "demolab-main/skills/deep-research/SKILL.md", content: "# deep-research\n" },
    { path: "demolab-main/skills/nano-banana-parallax/SKILL.md", content: "# nano-banana-parallax\n" },
    { path: "demolab-main/skills/gemini-frontend-design/SKILL.md", content: "# gemini-frontend-design\n" },
  ]);
  const img2threejsTar = buildTarGz([
    { path: "img2threejs-main/SKILL.md", content: "# img2threejs\n" },
  ]);
  const blenderTar = buildTarGz([
    { path: "blender-skills-main/.claude/skills/blender-director/SKILL.md", content: "# blender-director\n" },
    { path: "blender-skills-main/.claude/skills/blender-modeler/SKILL.md", content: "# blender-modeler\n" },
    { path: "blender-skills-main/.claude/skills/materials/SKILL.md", content: "# materials\n" },
    { path: "blender-skills-main/.claude/skills/lighting/SKILL.md", content: "# lighting\n" },
    { path: "blender-skills-main/.claude/skills/rendering/SKILL.md", content: "# rendering\n" },
    { path: "blender-skills-main/.claude/skills/asset-optimization/SKILL.md", content: "# asset-optimization\n" },
  ]);
  const remotionTar = buildTarGz([
    { path: "remotion-skills-main/SKILL.md", content: "# remotion\n" },
  ]);
  const emilTar = buildTarGz([
    { path: "emil-skills-main/SKILL.md", content: "# emil\n" },
  ]);
  const shotcraftTar = buildTarGz([
    { path: "video-shotcraft-main/SKILL.md", content: "# video-shotcraft\n" },
  ]);
  const hyperframesTar = buildTarGz([
    { path: "hyperframes-main/SKILL.md", content: "# hyperframes\n" },
  ]);
  const iartTar = buildTarGz([
    { path: "motion-skills-main/skills/repo-launch-video/SKILL.md", content: "# repo-launch-video\n" },
    { path: "motion-skills-main/skills/motion-art-direction/SKILL.md", content: "# motion-art-direction\n" },
    { path: "motion-skills-main/skills/chart-animation/SKILL.md", content: "# chart-animation\n" },
  ]);

  const mock = createMockFetch({
    "google-gemini/demolab": { commit: "dddd0001", tarball: demolabTar },
    "img2threejs/img2threejs": { commit: "3d000001", tarball: img2threejsTar },
    "arjun988/blender-skills": { commit: "b1e00001", tarball: blenderTar },
    "remotion-dev/skills": { commit: "re000001", tarball: remotionTar },
    "emilkowalski/skills": { commit: "em000001", tarball: emilTar },
    "Vincentwei1021/video-shotcraft": { commit: "vs000001", tarball: shotcraftTar },
    "heygen-com/hyperframes": { commit: "hf000001", tarball: hyperframesTar },
    "iart-ai/motion-skills": { commit: "ia000001", tarball: iartTar },
  });

  const dir = makeTempDir("kerf-skills-packs-");
  try {
    const resEditorial = await installSkills(dir, ["editorial-visuals"], { fetchImpl: mock.fetchImpl });
    assert.equal(resEditorial.results.length, 3);
    assert.equal(resEditorial.downloads, 1); // shared google-gemini/demolab tarball cached once
    assert.ok(resEditorial.results.every((r) => r.status === "installed"));

    const res3d = await installSkills(dir, ["3d-production"], { fetchImpl: mock.fetchImpl });
    assert.equal(res3d.results.length, 7);
    assert.equal(res3d.downloads, 2); // img2threejs + shared blender-skills tarball
    assert.ok(res3d.results.every((r) => r.status === "installed"));
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/blender-materials/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/blender-asset-opt/SKILL.md")));

    const resMotion = await installSkills(dir, ["motion-video"], { fetchImpl: mock.fetchImpl });
    assert.equal(resMotion.results.length, 7);
    assert.equal(resMotion.downloads, 5); // remotion, emil, shotcraft, hyperframes, shared iart tarball
    assert.ok(resMotion.results.every((r) => r.status === "installed"));
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/video-shotcraft/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/hyperframes/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/iart-chart-animation/SKILL.md")));

    // Standalone gemini-frontend-design installs cleanly on demand
    const resStandalone = await installSkills(dir, ["gemini-frontend-design"], { fetchImpl: mock.fetchImpl });
    assert.equal(resStandalone.results.length, 1);
    assert.equal(resStandalone.results[0].status, "installed");
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/gemini-frontend-design/SKILL.md")));

    const status = checkSkillsStatus(dir);
    assert.equal(status.ok, true);
    assert.equal(status.skills.length, 18);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
