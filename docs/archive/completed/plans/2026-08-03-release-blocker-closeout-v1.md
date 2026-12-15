# Release Blocker Closeout v1 Implementation Plan

> **Status: completed (2026-08-03).** Tasks 1-4 have been completed as independent commits with isolated integration testing. Real KovaaK, high polling-rate, Tracking `<=130s`, and installer/signing/updater/download remain out of scope for this plan.

**Goal:** Restore the current commit to having a compilable Tauri shell, a concurrency-safe Coach startup path, traceable frontend closeout commits, and Web integration evidence that does not rely on Mock.

**Architecture:** Keep the existing single implementation of Tauri commands, SQLite store, production frontend and FastAPI/worker; add no parallel runtime or test backdoor. Each blocker is tested independently and committed independently; real integration testing uses a temporary local data root and a nonexistent KovaaK path, and does not touch the user's product database, Provider secrets or private training material.

**Tech Stack:** Rust/Tauri 2, Python 3.11/aiosqlite/FastAPI, Next.js 16/React 19, Playwright.

---

## Task 1 - Restore the Tauri compile gate

### Allowed files

- `webapp/frontend/src-tauri/src/scenario_launch.rs`

### Tests first

1. Reproduce the formatting diff from `cargo fmt --check`.
2. Reproduce the `cargo check --locked --all-targets` failure caused by `scenario_open` missing the Tauri command macro.

### Implementation

1. Declare the existing trusted `scenario_open` function as a Tauri command, without changing the allowlist, URI construction or Windows dispatch behavior.
2. Format only this Rust file.

### Verification

```powershell
Push-Location webapp\frontend\src-tauri
cargo +stable-x86_64-pc-windows-msvc fmt --check
cargo +stable-x86_64-pc-windows-msvc check --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc test --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc clippy --locked --all-targets -- -D warnings
Pop-Location
```

### Stop rule

If the fix requires loosening the ScenarioProfile allowlist, executing arbitrary Coach-generated URIs or modifying Tauri capability permissions, stop.

## Task 2 - Make primary Coach thread creation atomic

### Allowed files

- `webapp/backend/coach_store.py`
- `webapp/tests/test_coach_store.py`

### Tests first

1. Add a regression test that calls `get_or_create_primary_thread()` with 8-way concurrency.
2. The test must assert that all eight calls succeed, return the same thread id, and that only one row exists in the database.
3. First reproduce the unique constraint failure on the current implementation.

### Implementation

Replace the `SELECT -> INSERT` race window with SQLite `INSERT ... ON CONFLICT(user_id, kind) DO NOTHING` plus a read-back in the same transaction; preserve the existing contract of not committing on its own when an external connection is passed in.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_coach_store.py -q
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_routes_coach.py webapp/tests/test_desktop_runtime.py -q
.\.venv\Scripts\python.exe -m pytest -q
```

### Stop rule

If this requires a schema migration, changing owner/thread uniqueness or extending retry to arbitrary database errors, stop.

## Task 3 - Commit only verified frontend closeout changes

### Allowed files

- `webapp/frontend/components/kovaak/KovaaKConnectionPanel.tsx`
- `webapp/frontend/components/task6/CoachPanel.tsx`
- `webapp/frontend/components/task6/SettingsWorkspace.tsx`
- `webapp/frontend/components/task6/task6.css`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- `webapp/frontend/tests/task6-source.test.ts`

### Verification

```powershell
npm.cmd --prefix webapp\frontend test
npm.cmd --prefix webapp\frontend run type-check
npm.cmd --prefix webapp\frontend run build
git diff --check -- webapp/frontend
```

Review the staged diff file by file. Existing `e2e/*-snapshots`, untracked review scripts, `.bak`, research materials, `artifacts/**` and `.firecrawl/**` must not be committed with this Task. Screenshot baselines may only go into a later independent commit after the current E2E passes and they have been manually compared against the original design.

### Stop rule

If any frontend file mixes in unverified product scope, invented Mock DTOs, Provider/Steam identity leakage, or can only pass by updating baselines, leave it uncommitted and report.

## Task 4 - Run the real Web integration gate

### Allowed files

- By default this Task only runs commands and does not modify product code.

### Procedure

1. Start the real FastAPI, worker and Coach sidecar using a temporary `DATABASE_URL` / `DATA_ROOT` and a nonexistent `KOVAAK_INSTALL_DIR`.
2. Start production Next in normal API mode, without setting Mock environment variables.
3. Verify product-state, onboarding, Provider catalog, History, Tasks, Settings, Coach primary and clean exit.
4. Run production Browser E2E without overwriting screenshot baselines, and distinguish missing environment, fixture drift and product failures.

### Stop rule

If integration testing requires real Provider secrets, private KovaaK data, modifying stable DTOs, creating product test backdoors or overwriting screenshot baselines, stop and report. Any necessary code fix must first register new Allowed files and a failure reproduction; do not expand scope ad hoc within this Task.

## Closeout

After completing Tasks 1-4, update this plan's status and `docs/PROGRESS.md`, and report each commit, current verification results, unclosed field/release Gates and the final `git status`. The official release remains No-Go until the Roadmap's real KovaaK, high polling-rate, Tracking latency and distribution Gates are each closed.

### Completion evidence

- `20f1b13` restores the Tauri command registration of the trusted `scenario_open`; Rust fmt/check/test/clippy pass, with tests at `75 passed, 7 ignored`.
- `e807bd5` changes Coach primary thread creation to an atomic SQLite insert-or-read; the 8-way concurrency regression and repo-wide Python `1570 passed, 5 skipped` pass.
- `d466712` converges Settings/KovaaK/Coach frontend semantics and narrow-screen layout; frontend unit/contracts `94 passed`, type-check, production build, and a manual 704px narrow-screen check pass.
- The real Web Gate ran the Pi sidecar, FastAPI, worker and production Next using an isolated SQLite/Data Root and a nonexistent KovaaK path; health/ready, Onboarding, Provider catalog, Tasks, History, Settings and Coach primary passed, Desktop-only APIs were correctly rejected, the browser console had no errors, and all processes and ports exited cleanly.
