/**
 * src/hash.js
 *
 * Line-ending-normalized SHA-256 hashing and concise line-diff summaries.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");

function normalizeLineEndings(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function hashText(text) {
  return crypto.createHash("sha256").update(normalizeLineEndings(text), "utf8").digest("hex");
}

function hashFile(filePath) {
  return hashText(fs.readFileSync(filePath, "utf8"));
}

function summarizeLineDiff(localText, upstreamText) {
  const localLines = normalizeLineEndings(localText).split("\n");
  const upstreamLines = normalizeLineEndings(upstreamText).split("\n");
  const localSet = new Set(localLines);
  const upstreamSet = new Set(upstreamLines);

  let added = 0;
  let removed = 0;
  for (const line of upstreamLines) {
    if (!localSet.has(line)) added += 1;
  }
  for (const line of localLines) {
    if (!upstreamSet.has(line)) removed += 1;
  }
  return { added, removed, localCount: localLines.length, upstreamCount: upstreamLines.length };
}

module.exports = {
  normalizeLineEndings,
  hashText,
  hashFile,
  summarizeLineDiff,
};
