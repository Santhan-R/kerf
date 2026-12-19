/**
 * lib/env.js
 *
 * Authoritative `.env` + `.env.<APP_ENV>` loader.
 * Always sets `EXPO_NO_DOTENV=1` on the returned environment so Expo CLI
 * child processes do not re-apply standard dotenv precedence.
 */

const fs = require("node:fs");
const path = require("node:path");

function parseEnvFile(filePath) {
  const result = {};
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const stripped = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = stripped.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = stripped.slice(0, eqIndex).trim();
    let value = stripped.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(" #");
      if (commentIdx >= 0) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    result[key] = value;
  }
  return result;
}

function tryResolveDotenv(projectRoot) {
  try {
    const dotenvPath = require.resolve("dotenv", { paths: [projectRoot] });
    return require(dotenvPath);
  } catch {
    return null;
  }
}

function loadFileInto(filePath, targetEnv, { override, dotenv }) {
  if (!fs.existsSync(filePath)) {
    return false;
  }
  if (dotenv) {
    const parsed = dotenv.parse(fs.readFileSync(filePath, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (override || targetEnv[k] === undefined) {
        targetEnv[k] = v;
      }
    }
    return true;
  }
  const parsed = parseEnvFile(filePath);
  for (const [k, v] of Object.entries(parsed)) {
    if (override || targetEnv[k] === undefined) {
      targetEnv[k] = v;
    }
  }
  return true;
}

function loadAppEnv(projectRoot, appEnv = process.env.APP_ENV || "dev", { requireEnvFile = false } = {}) {
  const normalizedEnv = (appEnv || "dev").trim().toLowerCase() || "dev";
  const baseEnvPath = path.join(projectRoot, ".env");
  const envFilePath = path.join(projectRoot, `.env.${normalizedEnv}`);

  if (requireEnvFile && !fs.existsSync(envFilePath)) {
    const examplePath = path.join(projectRoot, ".env.example");
    const hint = fs.existsSync(examplePath)
      ? ` (copy .env.example -> .env.${normalizedEnv} and set EXPO_PUBLIC_API_ORIGIN)`
      : "";
    throw new Error(`Missing environment file: ${envFilePath}${hint}`);
  }

  const dotenv = tryResolveDotenv(projectRoot);
  const env = { ...process.env };

  const loadedBase = loadFileInto(baseEnvPath, env, { override: false, dotenv });
  const loadedSpecific = loadFileInto(envFilePath, env, { override: true, dotenv });

  env.APP_ENV = normalizedEnv;
  env.EXPO_NO_DOTENV = "1";

  return {
    appEnv: normalizedEnv,
    env,
    baseEnvPath,
    envFilePath,
    loadedBase,
    loadedSpecific,
  };
}

function getApiOrigin(env) {
  return env?.EXPO_PUBLIC_API_ORIGIN?.trim() || env?.EXPO_PUBLIC_API_BASE_URL?.trim() || "";
}

function requireApiOrigin(env, envFilePath) {
  const apiOrigin = getApiOrigin(env);
  if (!apiOrigin) {
    throw new Error(`EXPO_PUBLIC_API_ORIGIN is missing from ${envFilePath}`);
  }
  return apiOrigin;
}

function extractLocalApiPort(env) {
  const origin = getApiOrigin(env);
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      if (parsed.port) {
        return Number.parseInt(parsed.port, 10);
      }
      return parsed.protocol === "https:" ? 443 : 80;
    }
  } catch {
    return null;
  }
  return null;
}

module.exports = {
  loadAppEnv,
  getApiOrigin,
  requireApiOrigin,
  extractLocalApiPort,
  parseEnvFile,
};
