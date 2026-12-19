/**
 * plugin/shared-keystore.js
 *
 * Byte-compared copy of the shared debug keystore into android/app/debug.keystore
 * so mtime is never bumped when files are already identical.
 */

const fs = require("node:fs");
const path = require("node:path");

function syncSharedKeystoreFile(projectRoot, platformProjectRoot, relativeSource) {
  if (!relativeSource) {
    return { copied: false, reason: "not-configured" };
  }
  const sourceKeystore = path.resolve(projectRoot, relativeSource);
  const targetAppDir = path.join(platformProjectRoot, "app");
  const targetKeystore = path.join(targetAppDir, "debug.keystore");

  if (!fs.existsSync(sourceKeystore)) {
    return { copied: false, reason: "source-missing", sourceKeystore };
  }
  if (!fs.existsSync(targetAppDir)) {
    return { copied: false, reason: "android-app-missing", targetAppDir };
  }

  const srcBytes = fs.readFileSync(sourceKeystore);
  if (fs.existsSync(targetKeystore) && srcBytes.equals(fs.readFileSync(targetKeystore))) {
    return { copied: false, reason: "unchanged", targetKeystore };
  }

  fs.writeFileSync(targetKeystore, srcBytes);
  return { copied: true, reason: "updated", sourceKeystore, targetKeystore };
}

function withSharedKeystore(config, options = {}) {
  const { withDangerousMod } = require("expo/config-plugins");
  const relativeSource = options.sharedDebugKeystore;
  if (!relativeSource) {
    return config;
  }

  return withDangerousMod(config, [
    "android",
    async (configWithMod) => {
      syncSharedKeystoreFile(
        configWithMod.modRequest.projectRoot,
        configWithMod.modRequest.platformProjectRoot,
        relativeSource,
      );
      return configWithMod;
    },
  ]);
}

module.exports = {
  withSharedKeystore,
  syncSharedKeystoreFile,
};
