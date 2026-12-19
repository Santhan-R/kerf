# Enterprise Roadmap (TBD)

Future hardening, team-scale, and observability enhancements for `expo-android-kit` once the core shadcn-style kit is rolled out across internal projects.

---

## Tier 1 — Reliability & Supply-Chain Safety

### 1. Pre-flight Validation (`doctor --strict` / `apk`)
Catch common build-breakers in <200ms before invoking Gradle:
- **`JAVA_HOME` & JDK version check**: verify `JAVA_HOME` exists and resolves to JDK 17 or 21 (compatible with AGP 8/9).
- **`google-services.json` package match**: verify `client_info.android_client_info.package_name` matches the resolved `appId` (including `.dev`/`.uat` flavor suffixes) before `process*GoogleServices` fails.
- **Production URL guardrail**: refuse (unless `--allow-localhost`) to build `uat`/`prod` release APKs/AABs when `EXPO_PUBLIC_API_ORIGIN` points to `localhost` or `127.0.0.1`.
- **`.env.<APP_ENV>` completeness**: optionally diff against `.env.example` and warn on missing required keys.

### 2. SHA-256 Checksum Verification for Portable Binaries
- Pin official release SHA-256 checksums per `(version, platform, arch)` for portable `ccache` and `ninja` downloads in `templates/lib/tools.cjs`.
- Verify downloaded archives before extraction; refuse execution on mismatch (with an explicit opt-in escape hatch for `--upgrade-ccache` pulling unpinned latest releases).

### 3. Cross-SDK Compatibility Tests & GitHub Actions CI
- Add `.github/workflows/ci.yml` running `node --test test/*.test.js` across `windows-latest`, `macos-latest`, and `ubuntu-latest` on Node 18, 20, 22, and Bun.
- Add golden fixture tests against real `android/app/build.gradle`, `android/build.gradle`, and `AndroidManifest.xml` snapshots from Expo SDK 54, 56, 57, and 58 so regex/block patches never regress across SDK versions.

### 4. Machine-Readable `--json` Output
- Add `--json` to `cli.cjs doctor` and `expo-android-kit diff` so CI pipelines, IDEs, and coding agents can parse environment health and kit drift cleanly without scraping terminal text.

### 5. Smart Dev Drive Sibling Fallback for `getToolsCacheRoot()`
- If `EAK_CACHE_DIR` and `XDG_CACHE_HOME` are unset, but `GRADLE_USER_HOME` is explicitly configured outside `os.homedir()` (e.g. `E:\DevCache\gradle`), consider falling back to `<dirname(GRADLE_USER_HOME)>/expo-android-kit` so Dev Drive users who followed Microsoft's Dev Drive guide get automatic Dev Drive cache placement without manually setting `EAK_CACHE_DIR`.

---

## Tier 2 — Multi-Repo & Team Scale

### 6. Fleet Drift Scanner (`expo-android-kit fleet <rootDir>`)
- Walk a parent directory (e.g. `E:\`) for all `kit.json` manifests and print a single summary table:
  - Repo path, installed `kitVersion`, installed modules, count of customized files, count of pending upstream updates.
- Supports `--json` for automated reporting across 10+ repos.

### 7. Local Build Telemetry (`<EAK_CACHE_DIR>/metrics.jsonl`)
- Append one local JSONL record per `run` / `apk` / `dev-apk` invocation: `{ ts, slug, cmd, flavor, durationMs, fastPath, ccacheHitRate, apkBytes }`.
- Zero cloud tracking; add `doctor --stats` to display p50/p90 timings and cache hit rates so regressions after Expo/RN upgrades are immediately visible.

### 8. Optional Modules (`add release-signing`, `add remote-cache`, `add gradle-native`)
- **`release-signing`**: env-driven Play Store signing config (`KEYSTORE_FILE`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) keeping secrets strictly out of git.
- **`remote-cache`**: Gradle HTTP/S3/Cloudflare R2 remote build cache config (read-only for devs, read-write for CI) to share compiled Kotlin/Java artifacts across teammates.
- **`gradle-native`**: standalone Gradle/CMake patcher for non-Expo native Kotlin / Nitro-UI apps (no `expo/config-plugins` dependency).

---

## Tier 3 — Release Hygiene
- Maintain `CHANGELOG.md` and SemVer Git tags (`v0.3.0`, `v1.0.0`) so target repos can pin `npx github:<user>/expo-android-kit#v0.3.0 update` deterministically.
