# Aiming Cookie Development Guide

This file only maintains local development, running, testing, and code entry points. For product scope see [`PRD.md`](PRD.md), for architecture boundaries see [`ARCHITECTURE.md`](ARCHITECTURE.md), for current status see [`PROGRESS.md`](PROGRESS.md). For the process of building the full installer and releasing it (packaging/installation/release/update channel), see [`RELEASE.md`](RELEASE.md).

## 1. Environment and Dependencies

The repository currently supports CPython 3.11.x; pytest rejects other Python implementations or minor versions before collection. Specific version constraints for Node.js/Next.js, the Pi runtime, and Rust/Tauri are governed by their respective dependency files and lockfiles; this document does not duplicate easily outdated version numbers.

macOS / Linux:

```bash
python3.11 -m venv .venv
source .venv/bin/activate
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip install -r webapp/requirements.txt

npm --prefix third_party/pi install
npm --prefix webapp/frontend install
```

Windows PowerShell:

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip install -r webapp\requirements.txt

npm.cmd --prefix third_party\pi install
npm.cmd --prefix webapp\frontend install
```

PowerShell may reject the `npm.ps1` provided by the Node installer due to execution policy; repository commands uniformly use `npm.cmd`, so there is no need to modify the system execution policy. Pi's Node version requirement is governed by `engines` in `third_party/pi/package.json`.

### Pinned Pi Installation Recovery

The Coach runtime directly loads the compiled output of the `third_party/pi` workspace. If `packages/ai/dist/compat.js` is missing or streaming tests time out, first check `third_party/pi/package-lock.json`, the workspace links, and `packages/ai/dist/`; one confirmed class of failure is that the lockfile, cache, and links are intact, but the package `dist` (not tracked in Git) was not generated — this is not dependency version drift.

Windows PowerShell recovers using the existing lockfile, without upgrading or adding dependencies:

```powershell
npm.cmd --prefix third_party\pi ci --ignore-scripts --no-audit --no-fund

Push-Location third_party\pi
npm.cmd exec --workspace @earendil-works/pi-ai -- tsgo -p tsconfig.build.json --noCheck
npm.cmd exec --workspace @earendil-works/pi-agent-core -- tsgo -p tsconfig.build.json --noCheck
Pop-Location

# Required for 0.81+: the src/providers/data/*.json imported by providers/*.models.ts are not in
# git and must be generated (only writes to the ignored data directory)
Push-Location third_party\pi\packages\ai
npm.cmd run hydrate-model-data
Pop-Location
```

The targeted emit here only compiles the generated TypeScript already committed to the repository; `hydrate-model-data` (i.e. `generate-models.ts --data-only`) only writes the gitignored `src/providers/data/` JSON; neither rewrites the pinned source. **Do not** invoke the full `generate-models` or the root-level `npm run build`; they rewrite the committed `.models.ts` shards and `src/models.generated.ts`. Symptom of missing data files: coach tests erupt with numerous `ERR_MODULE_NOT_FOUND ... providers/data/xxx.json` import failures. After recovery you must run the Coach runtime focused tests below to confirm that `compat.js` loads and the fake stream ends normally.

Desktop shell development also requires a local Rust toolchain and the platform dependencies for Tauri 2.

The Windows release build (Cargo `release` profile) embeds `windows-app-manifest.xml` via `src-tauri/build.rs` and normally requests administrator privileges at startup; development builds do not force elevation, so when debugging a KovaaK running as administrator you need to start the development terminal as administrator yourself. UAC consent does not replace the in-app capture opt-in. After the same Windows user confirms UAC, the original data directory stays unchanged; when running with the credentials of a different administrator account, the data root belongs to that administrator account. The installer keeps the current-user install location and only requests elevation on demand when closing an elevated AC is denied; cancellation or failure to close stops the install/uninstall.

### Coach Chart Component Reference

Coach's `data-visuals` skill generates component signatures from the frontend's restricted OpenUI library. After modifying `webapp/frontend/lib/openui/library.tsx`, run `npm run sync:openui-skill` in the frontend directory; `npm run check:openui-skill` and `tests/openui-skill-reference.test.ts` check whether the reference matches the actual components. Component lifecycle and real-click regressions live in `tests/openui-lifecycle.test.tsx`, using mount tests with the same React version; final desktop acceptance still goes through CUA.

Chart parsing, rendering, version, and budget failures are written to `logs/frontend.log` (`openui.presentation`) under the current data root, and the diagnostics bundle reuses the existing frontend log collection. Records include session, message, run, segment, revision, library version, and error code, without copying chart source or user body text.

## 2. Local Web Development

It is recommended to start in three terminals:

Terminal 1 on macOS / Linux:

```bash
source .venv/bin/activate
./scripts/dev-up.sh
```

Terminal 1 on Windows uses Git Bash; the combined script starts the Coach sidecar and runs FastAPI as a foreground process:

```bash
source .venv/Scripts/activate
./scripts/dev-up.sh
```

Terminal 2 starts the analysis worker. macOS / Linux:

```bash
.venv/bin/python -m webapp.backend.worker
```

Windows PowerShell:

```powershell
.\.venv\Scripts\python.exe -m webapp.backend.worker
```

Terminal 3 starts the Next.js frontend. macOS / Linux:

```bash
cd webapp/frontend
npm run dev
```

Windows PowerShell:

```powershell
npm.cmd --prefix webapp\frontend run dev
```

`./scripts/dev-up.sh --help` lists configurable ports and Coach sidecar environment variables.

## 3. Desktop Development

The Tauri shell lives in `webapp/frontend/src-tauri/`. It is responsible for starting the local Python runtime and providing the WebView with the loopback connection info for the current launch.

```bash
cd webapp/frontend
npm run tauri dev
```

Windows PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\start-tauri-dev.ps1
```

This script pins the MSVC Rust toolchain and the repository `.venv`, avoiding accidental use of the default GNU toolchain or global Python. `.venv` must already have `webapp/requirements.txt` installed. On Windows, overriding `APPDATA` / `LOCALAPPDATA` does not change the Known Folder used by Tauri `app.path().app_data_dir()`. When you need an isolated Desktop smoke test, use a separate identifier:

```powershell
$env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-msvc"
$env:AIMING_COOKIE_PYTHON = (Resolve-Path .venv\Scripts\python.exe).Path
$env:AIMING_COOKIE_PROJECT_ROOT = (Resolve-Path .).Path
$env:KOVAAK_INSTALL_DIR = "C:\__aiming_cookie_test_no_kovaak__"
$smokeId = "com.aimingcookie.smoke$((Get-Date).ToString('yyyyMMddHHmmss'))"
$smokeConfig = '{\"identifier\":\"' + $smokeId + '\"}'
npm.cmd --prefix webapp\frontend run tauri -- dev --no-watch --config $smokeConfig
```

This command isolates the Tauri app data, Raw Input, and managed media root directories under the smoke identifier; when finished, first close the desktop window normally and confirm that the Python sidecar and the random loopback port both exit.

The Desktop packaging and auto-update pipeline has been verified end-to-end across seven versions, v0.1.10–v1.0.1 (installer + the three updater artifacts + landing page switchover); code signing (Authenticode) is not yet enabled, which is acceptable during the internal beta; process details and current status are governed by `PROGRESS.md`.

#### Three Iron Rules on Packaging Environment Divergence (lessons from practice, 2026-09-13)

All green in development mode ≠ the packaged build works. Differences between the packaged runtime environment of the sidecar/frontend and the repository have caused three confirmed classes of failure; self-check against these when making changes:

1. **`import.meta` relative paths break after bun packaging**: once the sidecar is compiled into a single exe, the code lives in a virtual file system, and the "repository root" derived from `import.meta.url` does not exist. Any native command that reads data files from disk (`knowledge/`, `artifacts/`, etc.) must resolve them via the `AIMING_COOKIE_RESOURCE_ROOT` environment variable (injected at spawn time by `lib.rs`; for conventions see `knowledge-registry.ts`, `kovaak-scores-native.ts`, `eloshapes-native.ts`); repository-relative paths are only a development fallback. When adding a new data file you must also add it to the copy list in `scripts/build-windows-runtime.ps1`, otherwise the packaged build cannot read it.
2. **Incremental Tauri packaging may not re-embed frontend assets**: when only the frontend changes, the build fingerprint may not trigger, and the exe ships the previous round's `out/`. Before repackaging, first delete `webapp/frontend/src-tauri/target/release/build/aiming-cookie-desktop-*` to force re-embedding. If you change the Python backend (`webapp/backend/**`), you must first run `scripts/build-windows-runtime.ps1` to rebuild the runtime and mirror it into `src-tauri/target/release/runtime/`, then build the exe.
3. **When troubleshooting "code didn't take effect", verify the package before suspecting the code**: Turbopack chunk names are not content hashes (same name, different content), and WebView2 also shares the data directory cache with the installed version. In the live page, `fetch` the chunk it loaded itself and check the byte count / search for a marker string to decisively determine whether it is an old package, a stale cache, or a real bug.

#### Infrastructure Domain Injection (Build Time)

The real domains used by packaged artifacts (the accounts membership site, the member gateway) are not committed to the repository: create `infra-urls.local.txt` in the repository root (already in .gitignore), one `KEY=VALUE` per line:

```text
ACCOUNTS_BASE_URL=https://accounts.example.invalid
MEMBER_GATEWAY_BASE_URL=https://member-gateway.example.invalid:8443/member/v1
AFFILIATE_BASE_URL=https://affiliate.example.invalid
```

- `scripts/build-windows-runtime.ps1` reads it and injects `AC_ACCOUNTS_BASE_URL` / `AC_MEMBER_GATEWAY_BASE_URL` via bun `--define` (coach-runtime falls back to the respective placeholder constants); affiliate does not use build-time injection and instead reads `affiliate-service.json` from the config directory at runtime (see `affiliate-native.ts`).
- `webapp/frontend/next.config.ts` reads it and inlines the three values such as `NEXT_PUBLIC_ACCOUNTS_BASE_URL` via the `env` key (frontend constants are centralized in `lib/infra-urls.ts` with placeholder fallbacks).
- Missing file or missing keys: the build still succeeds, and the artifacts use `example.invalid` placeholders (this is how public source builds look: membership external links won't open, other features are unaffected).

### Real Tauri E2E

Real Tauri E2E is launched uniformly by `scripts\run-tauri-e2e.ps1`. The script will:

- Start `tauri dev` with a temporary Tauri identifier, isolating AppData, Raw Input, and managed media;
- Pin the repository `.venv\Scripts\python.exe`, the MSVC Rust toolchain, and the current checkout's Python backend;
- Start the current checkout's Coach Node sidecar through the Tauri runtime and inject `COACH_SIDECAR_URL` into the Python backend;
- Enable WebView2 CDP and pass the connection info to Playwright;
- After tests finish, clean up only the isolated AppData, temporary KovaaK directory, and runner temporary config/logs created by this run.

Common commands:

```powershell
# Desktop baseline capability matrix: runtime connection, sidecar health, fixture-backed UI/API, media, etc.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\run-tauri-e2e.ps1 -Spec desktop-matrix.spec.ts

# Default desktop E2E suite
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\run-tauri-e2e.ps1
```

`desktop-coach-provider.spec.ts` is a real Provider field test. It only runs in a Tauri session where the Provider has already been configured through the product UI, and requires explicitly setting `AIMING_COOKIE_TAURI_PROVIDER_READY=1`; the standard isolated runner creates and cleans up a new profile each time, does not read or copy Provider credentials from the developer DB, and does not count this field test toward the pass results of the default suite or `-Spec desktop-coach-provider.spec.ts`.

Notes:

- These commands verify the `tauri dev` product path; they do not amount to verifying the installer, signing, updater, or a clean-machine release.
- `desktop-coach-provider.spec.ts` makes real Provider requests; it requires that the current isolated Tauri profile has configured and tested the Provider through the product UI, and that the external Provider is currently reachable.
- The script depends on `webapp\frontend\fixtures\task7-video.mp4`; if it is missing, it fails before launch.
- Tauri `beforeDevCommand` uses `localhost:3000`. If an unrelated service already occupies 3000, confirm and free the port first; do not let the runner connect to a stale frontend.
- Do not count a skip of `desktop-coach-provider.spec.ts` as a Provider pass; when `AIMING_COOKIE_TAURI_CDP_URL` or the explicit readiness gate is missing, it only indicates that the field test did not run.
- If the WebView can reach `/healthz` but the Coach run fails, first check Provider status, credentials, upstream network, and the sidecar `/v1/agent-runs` error; this is usually not a Python analysis pipeline issue.
- If Node `--import` reports `ERR_UNSUPPORTED_ESM_URL_SCHEME` on Windows, use the `pathToFileURL()` form from the Coach runtime focused tests below.

Local KovaaK ingestion is managed by the Desktop runtime at startup:

- On Windows, the install directory is auto-discovered by default via the Steam registry, `libraryfolders.vdf`, and the KovaaK app manifest, then `FPSAimTrainer/stats` and `FPSAimTrainer/performances` are derived; regular users do not need to configure paths;
- The Node-native `analysis.create_from_run` reuses the absolute `stats_path` / `performance_path` of the already-persisted Run and locates local scenario definitions from the directory containing `stats_path`, without reimplementing the Steam scan;
- `KOVAAK_INSTALL_DIR`, `KOVAAK_STATS_DIR`, and `KOVAAK_PERFORMANCE_DIR` serve only as explicit overrides and test isolation settings;
- `KOVAAK_WATCH_POLL_SECONDS` controls the watcher polling interval;
- Windows Raw Input is off by default; `AIMING_COOKIE_RAW_INPUT_ENABLED=1` can be used as a development launch opt-in, while the production product must obtain authorization through a UI with an explanation;
- `KovaaKRun` is read via `GET /api/kovaak-runs` and `GET /api/kovaak-runs/{id}`, and these endpoints are protected by the Desktop launch token;
- After Analysis completes, the frontend reads the safe result via `GET /api/sessions/{id}`, reads `frontend_evidence_segments.v1` and relative seek anchors via `GET /api/sessions/{id}/evidence-segments`, then plays the managed MP4 via `GET /api/sessions/{id}/video`; these endpoints do not return raw CSV, `.perf`, Raw trace, frames, or absolute paths;
- Training fact writes are not HTTP endpoints but typed native commands registered by coach-runtime: `training_plan.item.add` (writes the items registry in `DATA_ROOT/training/plan.json`), `training_plan.execution.record` and `training_plan.retest.record` (append to `DATA_ROOT/training/history.jsonl`); the backend only exposes a read-only projection via `GET /api/current-training`. These training fact writes have no separate confirmation/grant gate; using the restricted `write` tool to modify these files directly is forbidden (fs-tools will reject it and point to the corresponding command);
- Raw Input is supported only on Windows; macOS/Linux development environments must verify the video fallback and must not treat unsupported as a successful capture.

### Transparent Affiliate Link Conversion Worker (affiliate-worker)

`affiliate-worker/` is a Cloudflare Worker deployed at `affiliate.example.invalid` (Taobao Affiliate/Pinduoduo link conversion), called by coach-runtime's `purchase_links.lookup` via `webapp/coach-runtime/src/affiliate-native.ts` (the service address and token are read from `config/affiliate-service.json`). Its deployment, Secrets and smoke test commands are governed by [`../affiliate-worker/README.md`](../affiliate-worker/README.md); long-lived content is not duplicated here.

## 4. Common Verification

Run the minimal relevant checks for the scope of the change; the following commands are the main entry points currently available in the repository:

Before running Web pytest, the test entry point isolates `DATA_ROOT` to a unique temporary directory before importing backend (backend reads and writes JSON files directly, with no database). When running manually in PowerShell, you should still explicitly use a temporary root and a nonexistent KovaaK path:

```powershell
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ("aiming_cookie_pytest_" + [guid]::NewGuid().ToString("N"))
$env:DATA_ROOT = $testRoot
$env:KOVAAK_INSTALL_DIR = Join-Path $testRoot "missing-kovaak"
```

```bash
# Python full or relevant tests
.venv/bin/python -m pytest
.venv/bin/python -m pytest webapp/tests

# Frontend
cd webapp/frontend
npm run type-check
npm test

# Tauri / Rust
cd webapp/frontend/src-tauri
cargo fmt --check
cargo check --locked --all-targets
cargo test --locked --all-targets
cargo clippy --locked --all-targets -- -D warnings

# Windows-only Raw Input module condition check (host can be non-Windows;
# full Tauri packaging additionally requires Windows resource tooling/icons)
cargo check --tests --target x86_64-pc-windows-gnu
```

Windows PowerShell product automation Gate:

```powershell
# Python
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m compileall -q kovaak_tracker webapp\backend webapp\tests tests

# Pi packages/ai (only verifies the provider/model/auth boundaries used by the product)
Push-Location third_party\pi
npm.cmd test --workspace @earendil-works/pi-ai
Pop-Location

# Frontend unit/contracts; official route status is governed by PROGRESS.md
npm.cmd --prefix webapp\frontend run type-check
npm.cmd --prefix webapp\frontend test

# Tauri / Rust MSVC
$env:PATH = "$HOME\.cargo\bin;$env:PATH"
Push-Location webapp\frontend\src-tauri
cargo +stable-x86_64-pc-windows-msvc fmt --check
cargo +stable-x86_64-pc-windows-msvc check --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc test --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc clippy --locked --all-targets -- -D warnings
Pop-Location
```

Coach runtime must load the pinned Pi source directly and explicitly pass in the Windows Python and tsconfig:

```powershell
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$tests = (Get-ChildItem webapp\coach-runtime\test -Filter *.test.ts | Sort-Object Name).FullName
node "--import=$loaderUrl" --test @tests
```

Test environment notes:

- `artifacts/eloshapes/` is not in git (it is gitignored); before running coach-runtime tests in a new worktree or clean checkout, you must first copy this directory from the main repo, otherwise eloshapes-related tests will fail due to the missing catalog.
- Bun-specific e2e tests (e.g. `webapp/coach-runtime/test/proxy-fetch.bun.e2e.ts`) are not part of the node suite above (the glob is `*.test.ts`) and must be run separately with `bun run <file>`; they must be rerun after upgrading the Bun version (they cover `init.proxy` injection and loopback direct-connection behavior, issue#8).
- Standalone three-process testing (FastAPI + Coach sidecar + worker, without Tauri) has two known pitfalls: `desktop-runtime.json` may contain a leftover dead port from a previous Tauri session and must be refreshed to the current port before testing; uvicorn must be started directly (do not use `--reload`, which drops `AIMING_COOKIE_DESKTOP_TOKEN` and invalidates the desktop runtime token).

For documentation changes, run at least:

```bash
cmp -s AGENTS.md CLAUDE.md
git diff --check
git status --short
```

Do not write historical test numbers into this document; write the actual results of a verification run into `PROGRESS.md` or the current task report.

## 5. Code Entry Points

| Path | Entry point or responsibility |
|---|---|
| `kovaak_tracker/` | Domain Core: four-family analysis, visual evidence, deterministic diagnosis and reports |
| `knowledge/` | Coach Knowledge Registry source files; materialized into app-data `knowledge/` when the sidecar starts |
| `webapp/backend/app.py` | FastAPI application entry point |
| `webapp/backend/routes.py` | HTTP routes and product API |
| `webapp/backend/worker.py` | Asynchronous analysis worker |
| `webapp/backend/desktop_runtime.py` | Tauri-managed local API/worker lifecycle |
| `webapp/backend/kovaak_ingest.py` | KovaaK Stats / Performance watcher and stable file discovery |
| `webapp/backend/kovaak_run_store.py` | `KovaaKRun` local JSON (`runs/{id}/meta.json`), snapshot decoding and trace pairing |
| `webapp/backend/analysis_output.py` | Progressive disclosure `analyses/{session_id}/` |
| `webapp/backend/contracts.py` | Analysis contract shared by Web/Desktop |
| `webapp/backend/analysis_service.py` | Analysis service and orchestration (including Coach-triggered create_from_run) |
| `webapp/coach-runtime/` | Node Coach sidecar: Pi harness, restricted fs tools, product commands, JSONL sessions, knowledge base materialization, `config/provider.json` |
| `webapp/frontend/` | Next.js frontend, API client and desktop adapter layer |
| `webapp/frontend/src-tauri/` | Tauri shell, process lifecycle and native commands |
| `webapp/frontend/src-tauri/src/raw_input.rs` | Windows Raw Input, process gate, ring buffer and local snapshot |
| `webapp/frontend/src-tauri/src/capture_coordinator.rs` | Capture Coordinator, Run evidence export |
| `third_party/pi/` | Pi source baseline used by the Coach runtime |
| `scripts/` | Development startup and runtime helper scripts |

## 6. Data and Local Files

- The development/test data directory is resolved by backend configuration; the Desktop production form uses the platform App Data by default.
- Ownership, deletion and lifecycle of analysis inputs and artifacts are defined by `ARCHITECTURE.md`; product rules must not be inferred solely from this document or script behavior.
- `output/` often contains local runtime artifacts and should not be rewritten or cleaned up because of documentation or unrelated tasks.
