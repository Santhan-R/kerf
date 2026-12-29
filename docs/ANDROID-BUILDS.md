# Investigating slow Android builds

Every Kerf `run`, `dev-apk`, `apk` and `apk --aab` invocation starts a local JSONL file. Kerf prints its location when the command starts. The same history covers a build, a cached install and a launch that reuses the installed client. Direct Android Studio, Gradle, Expo CLI and EAS builds bypass Kerf.

## Everyday commands

Run these at the root of an app with an updated Kerf install. Substitute your installed directory for `tools/kerf` if necessary.

```sh
node tools/kerf/cli.cjs run --explain
node tools/kerf/cli.cjs run
node tools/kerf/cli.cjs metro
node tools/kerf/cli.cjs history
node tools/kerf/cli.cjs history --last
node tools/kerf/cli.cjs history --json
```

- `--explain` inspects inputs and reports the expected action without generating a project, building, installing, starting Metro or recording a build. Without a device it may assume an ABI.
- `run` selects a device, checks the installed client and APK cache, and starts the app and Metro. Use `run --usb` for port forwarding.
- `metro` starts only the development server. Use this with a compatible installed development client. It loads the same `.env` and `.env.<APP_ENV>` files as `run` and accepts `--port`. It skips all native checks and device setup.
- `history` shows recent runs with short IDs. To retrieve an older run, pass its ID, for example `node tools/kerf/cli.cjs history 3e21d470`. Add `--json` for machine-readable output. The file name without the extension also works as a full ID.

New Android installs include `android:explain` and `android:history`. The Expo preset also includes `android:metro`. Existing copies can use the direct commands after updating. Updates leave existing package scripts alone.

## Hand a slow run to an agent

1. Run `history --last` or select an older ID. Copy its text summary and one comparable fast run. Include what changed just before the slowdown, such as a package installation, branch switch, clean prebuild or first build after a restart.
2. For a deeper investigation, give a trusted local agent the JSONL path from the terminal. A useful request is “Compare these two builds of the same flavor and ABI. Explain which step took longer, what invalidated reuse, and what to measure next.”
3. To reproduce with task timings, add `--profile` to the original build command. A cache hit still skips Gradle. Use `run --force-build --profile` to deliberately compile without clearing incremental outputs. `--force-prebuild` separately requests native regeneration.

Gradle's local report normally appears under `android/build/reports/profile/`. Kerf reads recognizable phase durations and the longest tasks from a fresh report when available. Parallel tasks overlap and Gradle phases are included in total Gradle time. Do not add them together. Ordinary progress records reflect console arrival times, which cannot establish individual task durations.

## Where history lives

The default location is `~/.cache/expo-android-kit/build-logs/<app>-<path-hash>/` unless the tools cache is overridden. Set `EAK_CACHE_DIR` consistently in terminals and IDEs. Separate checkouts of the same app have separate histories. The newest 100 files per project are retained by default. Set `EAK_BUILD_LOG_RETENTION` to a positive count to change that limit. Archive a useful trace elsewhere before it ages out.

Kerf records stage changes, outcomes, version information, fingerprint differences, reuse decisions, available Gradle counts and compiler cache statistics. Active or abruptly killed runs without a closing record appear as incomplete. A logging failure does not stop a build. Raw terminal output, environment values and device serials are excluded from this history. Project names, dependency names and task identifiers may still be sensitive. JSON history also contains local file paths. Review before sharing. Gradle's own HTML report is separate.

## Evaluating a change

Compare like-for-like runs. Record an installed-client launch, a cached APK install and a forced incremental compile separately. Repeat each case, then change one input. Kerf automatically sizes Gradle workers, concurrent `buildCMake*` subprojects (`KerfNativeBuildService`), and CMake/Ninja `CMAKE_JOB_POOLS` (`compile` / `link`) to the host CPU count, RAM, and architecture so parallel C++ subprojects do not oversubscribe the machine. To override or disable a knob for a run, set `EAK_GRADLE_WORKERS`, `EAK_NATIVE_CONCURRENCY`, `EAK_NINJA_JOBS`, or `EAK_NINJA_LINK_JOBS` to a positive integer (or `0`/`off`), or set `EAK_CONCURRENCY=off` to disable all three. Unset them to resume automatic host tuning. Keep the same checkout, flavor, device ABI and toolchain. Avoid clearing caches between warm runs.

The first build after upgrading may need to establish a new fingerprint, APK metadata and signing record. Only changes after a source snapshot exists can be explained individually. If native code or a custom build plugin uses inputs Kerf cannot see, request a forced build and check that the intended native changes reached the device.
