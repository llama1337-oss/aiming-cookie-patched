# Windows Desktop Pre-Frontend Gates Implementation Plan

> **Status: completed.** Tasks 1–2 are complete; after archiving, this document retains only implementation and verification evidence and no longer serves as an executor entry point.
> **Executor:** Historical execution followed each Task's Allowed files, Tests first, frozen decisions and Stop rule; nothing was committed, pushed, or carried into the formal frontend within this plan.

**Goal:** Close the bounded KovaaK auto-discovery and launch-token subprocess isolation Gates that can be automatically verified on the current Windows machine.

**Architecture:** Continue using the existing Desktop local-first boundary: Tauri only launches the loopback Python runtime, and the Python runtime is responsible for the KovaaK watcher and the Coach fallback subprocess. Steam discovery only reads the Windows Steam registry, `libraryfolders.vdf` and the app `824270` manifest, without scanning the disk; for each source directory the watcher only observes the latest 50 supported files frozen by the lifecycle spec; the security boundary only tightens existing launch token propagation and adds no accounts, authentication, background services or restart policy.

**Tech Stack:** Python 3.11, Windows `winreg`, Steam VDF/ACF text, asyncio/uvicorn, pytest/pytest-asyncio.

**Contracts:** [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md), [`../../../superpowers/specs/2026-07-13-kovaak-run-trace-lifecycle-design.md`](../../../superpowers/specs/2026-07-13-kovaak-run-trace-lifecycle-design.md), [`../../../ROADMAP.md`](../../../ROADMAP.md).

---

## Task 1 — Steam multi-library KovaaK discovery

**Status: completed.**

### Allowed files

- `webapp/backend/config.py`
- `webapp/backend/kovaak_ingest.py`
- `webapp/backend/desktop_runtime.py` only for passing the frozen candidate limit
- `webapp/tests/test_config.py` (new)
- `webapp/tests/test_kovaak_ingest.py`

### Tests first

1. The explicit `KOVAAK_INSTALL_DIR` override keeps the highest priority, does not read the registry/VDF, and does not require the path to already exist;
2. Both the main library of the Windows Steam root and the additional libraries in `libraryfolders.vdf` can participate in discovery, with duplicate paths deduplicated;
3. A result is returned only when `steamapps/appmanifest_824270.acf` exists, the manifest has `appid=824270`, a safe single-directory `installdir`, and the final install dir exists;
4. Malformed/missing registry, VDF, manifest, wrong appid, and absolute/parent/multi-segment `installdir` all fail closed, without scanning drives and without returning a nonexistent default C drive path; multiple distinct valid installs fail closed and must be disambiguated by an explicit override;
5. `KOVAAK_STATS_DIR` / `KOVAAK_PERFORMANCE_DIR` continue to override the auto-derived values respectively; on non-Windows with no override, `None` continues to be returned;
6. For each source directory, the watcher only includes the latest 50 supported files sorted by `(mtime_ns DESC, filename casefold ASC)` in state/group/emission; files outside the window get no callback and are not deleted, and may enter the window after modification due to a new revision;
7. Late Stats/Performance completion, async callback retry and revision re-emit keep existing behavior within the bounded window;
8. The local read-only live Gate, with no override, resolves to the actual Steam library, and both the derived `FPSAimTrainer/stats` and `performances` exist; the callback count of the first watcher scan does not exceed the frozen window.

### Implementation

- Add a small Windows Steam root/library/appmanifest helper; use only the stdlib, without introducing a general-purpose VDF dependency;
- Steam root sources are read in a stable order: `SteamPath` from HKCU `Software\\Valve\\Steam`, `InstallPath` from HKLM `SOFTWARE\\WOW6432Node\\Valve\\Steam`, then the default Program Files Steam root if it exists;
- For each root, read only its `steamapps/libraryfolders.vdf`, and treat the root itself as a library candidate;
- For each library, read `steamapps/appmanifest_824270.acf`, validate the exact app id and a safe `installdir`, then return the existing `steamapps/common/{installdir}`;
- If multiple distinct valid app install dirs are found, return `None`, requiring explicit disambiguation via `KOVAAK_INSTALL_DIR`;
- After stat, `KovaaKDirectoryWatcher` takes the latest 50 supported files in the frozen order, then enters the existing stable/retry/pairing state machine; the Desktop service explicitly passes in this frozen limit;
- Do not create, modify or move Steam/KovaaK files; do not recursively scan drive letters; do not cache absolute paths to a new persisted location.

### Verify

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_config.py webapp\tests\test_kovaak_ingest.py webapp\tests\test_desktop_runtime.py -q
.\.venv\Scripts\python.exe -c "from webapp.backend.config import resolve_kovaak_install_dir, resolve_kovaak_data_dirs; print(resolve_kovaak_install_dir()); print(resolve_kovaak_data_dirs())"
.\.venv\Scripts\python.exe -m compileall -q webapp\backend\config.py webapp\backend\kovaak_ingest.py webapp\backend\desktop_runtime.py webapp\tests\test_config.py webapp\tests\test_kovaak_ingest.py
git diff --check -- webapp/backend/config.py webapp/backend/kovaak_ingest.py webapp/backend/desktop_runtime.py webapp/tests/test_config.py webapp/tests/test_kovaak_ingest.py
```

Expected: unit/focused tests pass; the local machine outputs the actual install directory and the existing Stats/Performance directories; no Steam/KovaaK writes.

### Stop rule

- Requires scanning the entire disk, invoking the Steam CLI, modifying Steam registry/VDF/manifest, or automatically moving user files;
- Requires changing the explicit override precedence;
- Requires introducing a third-party VDF parser, a background indexer or a new persistence schema;
- Requires changing the 50-file bound to time-based retention, user configuration or background history backfill;
- The local manifest is inconsistent with the actual install directory, or multiple valid installs appear with no explicit override.

## Task 2 — Launch-token descendant isolation

**Status: completed.**

### Allowed files

- `webapp/backend/coach_runtime.py`
- `webapp/tests/test_coach_runtime.py`

### Tests first

1. The Coach fallback subprocess continues to retain the normal caller env and the pinned `PI_SOURCE_DIR` / `TSX_TSCONFIG_PATH`;
2. `AIMING_COOKIE_DESKTOP_TOKEN` never appears in the Node child env;
3. The turn-scoped product bridge still carries the necessary desktop token only via the versioned request payload, and continues to pass the existing secret redaction/fail-closed tests;
4. The sidecar HTTP success path does not launch the fallback subprocess.

### Implementation

- Explicitly remove the Desktop launch token from a copy of the fallback subprocess env;
- Do not change the Provider credential, tool bridge schema, sidecar URL, fallback policy or the general environment allow-list.

### Verify

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_coach_runtime.py webapp\tests\test_coach_tool_runtime.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp\backend\coach_runtime.py webapp\tests\test_coach_runtime.py
git diff --check -- webapp/backend/coach_runtime.py webapp/tests/test_coach_runtime.py
```

### Stop rule

- Requires persisting the Desktop launch token, writing it to logs, or turning it into a product account/JWT;
- Requires redesigning the Provider credential/env contract or removing the existing subprocess fallback;
- Requires exposing arbitrary shell/filesystem authority to the Coach runtime.

## Global verification and remaining manual Gates

- Run Windows pytest in a single process serially to avoid SQLite `WinError 32`;
- `AGENTS.md` / `CLAUDE.md` byte parity;
- Report actual changed files, focused/full tests, checks not run, deviations, remaining risks and `git status --short`;
- This plan does not define automatic restart/fatal-state after READY, Rust cached connection invalidation or token rotation; these require a separate spec/plan;
- This plan does not claim that the Windows Raw Input foreground KovaaK gate, real-machine registration/continuous capture, high polling-rate performance, real input-native/multimodal/video-fallback material, GUI, installer, signing or updater have passed.
