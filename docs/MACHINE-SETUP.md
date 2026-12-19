# Machine Setup & Cross-Platform Portability

`expo-android-kit` is intentionally **machine-agnostic** — no drive letters (`E:\DevCache`, `D:\Android`) or user paths are hardcoded in the templates. However, on Windows in particular, OS-level storage and antivirus configuration has a massive impact on Gradle/CMake/Metro speed.

This guide documents both:
1. **Optimal Windows 11 Dev Drive (ReFS) setup** (the author's machine configuration).
2. **How to expand & generalize** this setup cleanly to other Windows machines, macOS, Linux, and CI/CD runners.

---

## 1. Windows 11 Dev Drive (ReFS) Setup (Recommended on Windows)

Windows Defender's real-time NTFS filter scans tens of thousands of tiny files during `bun install`, `expo prebuild`, `gradlew`, and CMake/Ninja builds. A **Windows 11 Dev Drive** uses **ReFS** with **async Defender performance mode** and copy-on-write cloning, cutting cold build and install times dramatically.

### Recommended Environment Variables (User Scope)

Point all build caches and toolchains to your Dev Drive (replace `D:` / `E:` with your actual Dev Drive letter):

```powershell
# Example: Dev Drive mounted at D:\ (or E:\DevCache on a ReFS volume)
[Environment]::SetEnvironmentVariable("GRADLE_USER_HOME", "D:\DevCache\gradle", "User")
[Environment]::SetEnvironmentVariable("EAK_CACHE_DIR",    "D:\DevCache\expo-android-kit", "User")
[Environment]::SetEnvironmentVariable("CCACHE_DIR",       "D:\DevCache\ccache", "User")
[Environment]::SetEnvironmentVariable("ANDROID_HOME",     "D:\Android\Sdk", "User")
```

After restarting your terminal, run:

```bash
node ./tools/android-kit/cli.cjs doctor
```

`doctor` checks each volume's filesystem (`Get-Volume` on Windows, no admin required) and tags paths `[ReFS Dev Drive]` vs `[NTFS]`:
- If **all** build & cache paths live on a ReFS Dev Drive, `doctor` confirms async AV mode is active and omits Defender exclusion boilerplate.
- If any path still lives on NTFS (e.g. `C:\Users\...`), `doctor` prints the exact `Add-MpPreference -ExclusionPath ...` command for **only** those non-Dev-Drive paths.

### Other Windows-Specific Optimizations Handled Automatically

- **ReFS Dev Drive Gradle File-Watching Guard (`--no-watch-fs`):** Gradle's native VFS watcher (`org.gradle.vfs.watch=true`) throws `NativeException: Couldn't add watch, error = 1` on Windows ReFS volumes. `cli.cjs` automatically detects ReFS via `isDevDrivePath()` and passes `--no-watch-fs` at runtime on ReFS drives while keeping `org.gradle.vfs.watch=true` enabled for NTFS, macOS, and Linux.
- **Windows Long Paths:** Enable system long paths once (`LongPathsEnabled = 1` in `HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem` + `git config --global core.longpaths true`). The kit also injects `-DCMAKE_OBJECT_PATH_MAX=1024` and auto-upgrades Android SDK's CMake `3.22.1` `ninja.exe` to `>= 1.12.1`.
- **Spaces in usernames:** If `ccache.exe` lives under a path with spaces (e.g. `C:\Users\First Last\.cache\...`), the kit omits `-PandroidCompilerLauncher=...` from the `cmd.exe` command line and passes it safely via the `ANDROID_COMPILER_LAUNCHER` environment variable instead.
- **Portable `ccache` without Scoop/Winget:** Auto-downloaded from official GitHub Releases via built-in `fetch()` and extracted with Windows's built-in `tar.exe` (bsdtar).

---

## 2. Expanding to Wider Devices & Team Members

When another developer clones your repo (Windows without a Dev Drive, macOS Apple Silicon, or Linux):

| Platform | Cache Root Default | `ccache` Resolution | Notes |
| --- | --- | --- | --- |
| **Windows (no Dev Drive)** | `%USERPROFILE%\.cache\expo-android-kit` | System `ccache` on `PATH` -> auto-downloaded portable `ccache.exe` -> `sccache` | Run the Defender exclusion snippet printed by `doctor` in Admin PowerShell for NTFS paths |
| **macOS (Apple Silicon / Intel)** | `~/.cache/expo-android-kit` | `brew install ccache` (on `PATH`) -> auto-downloaded portable `ccache` tarball | `doctor` detects `~/Library/Android/sdk` automatically; no Ninja patch needed |
| **Linux (x64 / arm64)** | `$XDG_CACHE_HOME/expo-android-kit` or `~/.cache/expo-android-kit` | System `ccache` (`apt`/`dnf`/`pacman`) -> auto-downloaded static musl `ccache` | `doctor` detects `~/Android/Sdk`; supports `adb` over USB & Wi-Fi mDNS |

### Environment Variable Reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `EAK_CACHE_DIR` | `~/.cache/expo-android-kit` | Root for portable `ccache`, `apk-cache/`, and `device-state.json` |
| `EAK_PM` | auto-detected | Force package manager (`bun`, `pnpm`, `yarn`, `npm`) |
| `EAK_NO_AUTO_CCACHE` | unset (`0`) | Set to `1` to disable automatic portable `ccache` download (also auto-disabled when `CI=true`) |
| `EAK_APK_CACHE_MAX_MB` | `2048` | Max total size of local APK disk cache before LRU eviction |
| `EAK_APK_CACHE_MAX_PER_KEY` | `2` | Max cached APKs kept per `<slug>-<flavor>-<buildType>-<abi>` |
| `CCACHE_DIR` | `<EAK_CACHE_DIR>/ccache` | Shared `ccache` directory across all repos |
| `CCACHE_MAXSIZE` | `5G` | Max `ccache` disk budget |
| `CCACHE_NOHASHDIR` | `true` | Enables cross-repo `ccache` hits |
| `CCACHE_VERSION` | `4.14.4` | Target version for portable `ccache` installer |
| `ANDROID_CMAKE_CACHE` | auto (`ccache` > `sccache`) | Set to `ccache`, `sccache`, or `none`/`off` |
| `CMAKE_VERSION` | newest installed in SDK | Pin Android SDK CMake version |
| `NINJA_VERSION` | `1.13.2` | Target Ninja version for Windows CMake 3.22.1 upgrade |

---

## 3. CI / CD & Self-Hosted Runners

On CI (`CI=true`):
- Portable `ccache` auto-download is skipped by default so builds never surprise-fetch binaries from GitHub unless you explicitly install `ccache` in your runner image or run `cli.cjs doctor --install-ccache`.
- Persist `$GRADLE_USER_HOME/caches` and `$CCACHE_DIR` between CI jobs (e.g. `actions/cache@v4` keyed by `android/gradle.lockfile` / `package.json`).
- Because `CCACHE_NOHASHDIR=true` and `CCACHE_BASEDIR=<projectRoot>` are set automatically, different CI workspace paths (`/home/runner/work/repo-a/...` vs `/home/runner/work/repo-b/...`) can share the same `ccache` cleanly.

---

## 4. Future Expansion Ideas (If Needed Later)

- **Remote Gradle Build Cache (HTTP / S3 / Cloudflare R2):** Add a `buildCache { remote(HttpBuildCache) { ... } }` block in a new `plugin/remote-cache.cjs` module to share compiled Kotlin/Java artifacts across a whole team.
- **Native Kotlin / Nitro-UI Gradle Preset:** Add a standalone `gradle-native` module that patches `gradle.properties` and `build.gradle.kts` directly without `expo/config-plugins`.
- **SHA-256 Checksum Pinning for Portable Binaries:** Pin official release checksums per `(version, platform, arch)` inside `lib/tools.cjs` for strict air-gapped / enterprise environments.
