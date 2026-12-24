# Machine Setup & Cross-Platform Portability

`kerf` (`v0.3.0`, formerly `expo-android-kit`) is intentionally **machine-agnostic** — no drive letters or user paths are hardcoded in the templates or scaffolder. However, on Windows in particular, OS-level storage and antivirus configuration has a large impact on Gradle/CMake/Metro speed.

This guide documents both:
1. **Optimal Windows 11 Dev Drive (ReFS) setup**.
2. **Cross-platform defaults and CI/CD caching** across Windows, macOS, and Linux.

---

## 1. Windows 11 Dev Drive (ReFS) Setup (Recommended on Windows)

Windows Defender's real-time NTFS filter scans tens of thousands of tiny files during installs, `expo prebuild`, `gradlew`, and CMake/Ninja builds. A **Windows 11 Dev Drive** uses **ReFS** with **async Defender performance mode** and copy-on-write cloning, cutting cold build and install times dramatically.

### Recommended Environment Variables (User Scope)

Point all build caches and toolchains to your Dev Drive (replace `D:` with your actual Dev Drive letter):

```powershell
# Example: Dev Drive mounted at D:\
[Environment]::SetEnvironmentVariable("GRADLE_USER_HOME", "D:\DevCache\gradle", "User")
[Environment]::SetEnvironmentVariable("EAK_CACHE_DIR",    "D:\DevCache\kerf", "User")
[Environment]::SetEnvironmentVariable("CCACHE_DIR",       "D:\DevCache\ccache", "User")
[Environment]::SetEnvironmentVariable("ANDROID_HOME",     "D:\Android\Sdk", "User")
```

After restarting your terminal, run:

```bash
node ./tools/kerf/cli.cjs doctor
```

`doctor` checks each volume's filesystem (`Get-Volume` on Windows, no admin required) and tags paths `[ReFS Dev Drive]` vs `[NTFS]`:
- If **all** build & cache paths live on a ReFS Dev Drive, `doctor` confirms async AV mode is active and omits Defender exclusion boilerplate.
- If any path still lives on NTFS (e.g. under `%USERPROFILE%`), `doctor` prints the exact `Add-MpPreference -ExclusionPath ...` command for **only** those non-Dev-Drive paths.

### Other Windows-Specific Optimizations Handled Automatically

- **ReFS Dev Drive Gradle File-Watching Guard (`--no-watch-fs`):** Gradle's native VFS watcher (`org.gradle.vfs.watch=true`) throws `NativeException: Couldn't add watch, error = 1` on Windows ReFS volumes. `cli.cjs` automatically detects ReFS via `isDevDrivePath()` and passes `--no-watch-fs` at runtime on ReFS drives while keeping `org.gradle.vfs.watch=true` enabled for NTFS, macOS, and Linux.
- **Windows Long Paths:** Enable system long paths once (`LongPathsEnabled = 1` in `HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem` + `git config --global core.longpaths true`). `kerf` also injects `-DCMAKE_OBJECT_PATH_MAX=1024` and auto-upgrades Android SDK's CMake `3.22.1` `ninja.exe` to `>= 1.12.1`.
- **Spaces in usernames:** If `ccache.exe` lives under a path with spaces, `kerf` omits `-PandroidCompilerLauncher=...` from the `cmd.exe` command line and passes it safely via the `ANDROID_COMPILER_LAUNCHER` environment variable instead.
- **Portable `ccache` without Scoop/Winget:** Auto-downloaded from official GitHub Releases via built-in `fetch()` and extracted using Windows's built-in `tar.exe` (bsdtar).

---

## 2. Expanding to Wider Devices & Team Members

When another developer clones your repo (Windows without a Dev Drive, macOS Apple Silicon, or Linux):

| Platform | Cache Root Default | `ccache` Resolution | Notes |
| --- | --- | --- | --- |
| **Windows (no Dev Drive)** | `%USERPROFILE%\.cache\expo-android-kit` | System `ccache` on `PATH` -> auto-downloaded portable `ccache.exe` -> `sccache` | Run the Defender exclusion snippet printed by `doctor` in Admin PowerShell for NTFS paths |
| **macOS (Apple Silicon / Intel)** | `~/.cache/expo-android-kit` | `brew install ccache` (on `PATH`) -> auto-downloaded portable `ccache` tarball | `doctor` detects `~/Library/Android/sdk`; `cli.cjs ios` reports Xcode, simulators & DerivedData size |
| **Linux (x64 / arm64)** | `$XDG_CACHE_HOME/expo-android-kit` or `~/.cache/expo-android-kit` | System `ccache` (`apt`/`dnf`/`pacman`) -> auto-downloaded static musl `ccache` | `doctor` detects `~/Android/Sdk`; supports `adb` over USB & Wi-Fi mDNS |

> The default OS cache path keeps `expo-android-kit` for backward compatibility with existing machines and warm caches. Override it anytime via `EAK_CACHE_DIR` (or legacy `EXPO_ANDROID_KIT_CACHE_DIR`).

### Environment Variable Reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `EAK_CACHE_DIR` | `~/.cache/expo-android-kit` | Root for portable `ccache`, `apk-cache/`, and `device-state.json` |
| `EAK_PM` | auto-detected | Force package manager (`bun`, `pnpm`, `yarn`, `npm`) |
| `EAK_NO_AUTO_CCACHE` | unset (`0`) | Set to `1` to disable automatic portable `ccache` download (also auto-disabled when `CI=true`) |
| `EAK_NO_OPEN` | unset (`0`) | Set to `1` to suppress auto-opening OS file explorer after builds (also disabled when `CI=true`) |
| `EAK_APK_CACHE_MAX_MB` | `2048` | Max total size of local APK disk cache before LRU eviction |
| `EAK_APK_CACHE_MAX_PER_KEY` | `2` | Max cached APKs kept per `<slug>-<flavor>-<buildType>-<abi>` |
| `CCACHE_DIR` | `<EAK_CACHE_DIR>/ccache` | Shared `ccache` directory across all repos |
| `CCACHE_MAXSIZE` | `5G` | Max `ccache` disk budget |
| `CCACHE_NOHASHDIR` | `true` | Enables cross-repo `ccache` hits |
| `CCACHE_VERSION` | `4.14.4` | Target version for portable `ccache` installer |
| `ANDROID_CMAKE_CACHE` | auto (`ccache` > `sccache`) | Set to `ccache`, `sccache`, or `none`/`off` |
| `CMAKE_VERSION` | newest installed in SDK | Pin Android SDK CMake version |
| `NINJA_VERSION` | `1.13.2` | Target Ninja version for Windows CMake 3.22.1 upgrade |
| `GITHUB_TOKEN` / `GH_TOKEN` | unset | Optional token to raise GitHub API rate limits during `kerf skills add/update` |

---

## 3. CI / CD & Self-Hosted Runners

On CI (`CI=true`):
- Portable `ccache` auto-download and OS file-explorer reveal are skipped by default so builds stay deterministic and headless. Run `cli.cjs doctor --install-ccache` or install `ccache` in your runner image to enable compiler caching.
- Persist `$GRADLE_USER_HOME/caches` and `$CCACHE_DIR` between CI jobs (e.g. `actions/cache@v4` keyed by `android/gradle.lockfile` / `package.json`).
- Because `CCACHE_NOHASHDIR=true` and `CCACHE_BASEDIR=<projectRoot>` are set automatically, different CI workspace paths can share the same `ccache` cleanly.
- Gate pull requests with zero-dependency checks:
  - `node ./tools/kerf/cli.cjs design --check` (WCAG 2.1 contrast + drift detection)
  - `node ./tools/kerf/cli.cjs check --strict` (static hygiene invariants)
  - `node ./tools/kerf/cli.cjs skills verify` (lockfile v2 integrity)
  - `node ./tools/kerf/cli.cjs audit --apk <path> --budget android-size-budget.json` (binary size budget)
  - `node --test ./tools/kerf/design-kit/check.test.cjs` (perf gate unit tests)
- For legacy repos still mounted at `tools/android-kit/`, replace `./tools/kerf/cli.cjs` with `./tools/android-kit/cli.cjs` — every command works identically.

---

## 4. Future Expansion Ideas

Tracked in [`docs/TBD/ENTERPRISE-ROADMAP.md`](TBD/ENTERPRISE-ROADMAP.md):
- **Remote Gradle Build Cache (HTTP / S3 / Cloudflare R2)** to share compiled Kotlin/Java artifacts across a team.
- **SHA-256 Checksum Pinning for Portable Binaries** per `(version, platform, arch)` for strict air-gapped environments.
- **Expanded iOS build/cache automation** building on `lib/ios.cjs`.
