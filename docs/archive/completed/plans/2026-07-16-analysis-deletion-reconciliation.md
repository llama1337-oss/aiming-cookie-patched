# Analysis Deletion and Workspace Reconciliation Implementation Plan

> **Status: completed (2026-07-16).** Tasks 1–3 are complete; the formal frontend and the real Windows/KovaaK/Raw Input device Gate are not covered by this plan's completion claim.
> **Executor:** Execute according to each Task's Allowed files, Tests first, frozen decisions and Stop rule; never commit, push or enter the formal frontend.

**Goal:** Ensure that terminal Analysis SQLite logical delete and managed workspace cleanup converge deterministically after Windows file locks, process crashes and SQLite rollbacks.

**Architecture:** SQLite v13 adds a single-purpose transient tombstone. A delete request first, within one transaction, retains Coach, writes the tombstone and deletes the session; only after commit is the workspace cleaned. Before Desktop is ready, pending/failed cleanup is retried, and the tombstone is deleted on success.

**Tech Stack:** Python 3.11, FastAPI, aiosqlite/SQLite WAL, pathlib/shutil, pytest/pytest-asyncio.

**Design contract:** [`../../../superpowers/specs/2026-07-16-analysis-deletion-reconciliation-design.md`](../../../superpowers/specs/2026-07-16-analysis-deletion-reconciliation-design.md)

---

## Task 1 — SQLite v13 transient deletion tombstone

**Status: completed (2026-07-16).** Exact DDL, fresh/v12 transactional migration, full
`init_schema()` rollback, v13 idempotent self-heal and CHECK on invalid combinations have been accepted; results in
[`../../../PROGRESS.md`](../../../PROGRESS.md).

### Allowed files

- `webapp/backend/db.py`
- `webapp/tests/test_db.py`

### Tests first

1. A fresh schema creates `analysis_deletion_tombstones` via the v13 migration helper, with columns, defaults and CHECK constraints exactly matching the spec;
2. The v12→v13 upgrade creates the same structure and sets `PRAGMA user_version=13`;
3. A second `init_schema()` is idempotent;
4. The migration helper leaves no table after a caller transaction rollback;
5. A full v12→v13 `init_schema()` with failure injected after the v13 table is created: `user_version` remains 12 and the table does not exist;
6. Invalid state, negative attempts, empty owner, and inconsistent pending/error and failed/attempt combinations are all rejected by CHECK;
7. The table contains no path/workspace path column, has no foreign key to sessions, and creates no state index.

### Implementation

- Raise `TARGET_USER_VERSION` from 12 to 13;
- Add `_V13_ANALYSIS_DELETION_TOMBSTONES` containing the spec's exact DDL, plus a transactional migration helper;
- Do not put the v13 DDL into the canonical `SCHEMA` executed before the transaction;
- Call the same helper on the fresh/idempotent/v12 upgrade paths, with table creation and `PRAGMA user_version=13` in the same outer transaction;
- Store only the stable session id, owner, state, attempt/error code and timestamps.

### Verify

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_db.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp\backend\db.py webapp\tests\test_db.py
git diff --check -- webapp/backend/db.py webapp/tests/test_db.py
```

Expected: all focused tests pass; no frontend/queue/workspace changes.

### Stop rule

- Modifying `sessions.status` or deleting existing columns is required;
- Completed tombstone retention, a generic operation journal or any path column is required;
- The migration cannot truly roll back within a SQLite transaction.

## Task 2 — Commit-first logical delete and idempotent cleanup

**Status: completed (2026-07-16).** Phase A commit-first delete, post-commit managed workspace cleanup,
pending/failed tombstone reconciliation, failure/cancellation rollback and stable API outcome have been accepted; results in
[`../../../PROGRESS.md`](../../../PROGRESS.md).

### Allowed files

- `webapp/backend/queue.py`
- `webapp/backend/workspace.py` only if the existing managed cleanup helper cannot express absent-as-success
- `webapp/backend/coach_store.py` only for same-connection transaction helpers
- `webapp/tests/test_queue.py`
- `webapp/tests/test_workspace.py`
- `webapp/tests/test_desktop_local.py` only for existing terminal delete ordering/failure expectations

### Tests first

1. Phase A fails before legacy migration, ref update, tombstone insert, chat delete, session delete or commit: DB rolls back, workspace untouched;
2. Simulated crash after Phase A commit but before cleanup: session absent, Coach message retained, ref deleted, tombstone pending, workspace retained;
3. Cleanup raises OSError or deletes only part of the content: returns `deleted=true` + `cleanup_failed=[workspace]`, tombstone failed, and no exception/path is leaked;
4. A nonexistent workspace is treated as success;
5. After successful cleanup the tombstone is deleted; a crash after cleanup but before tombstone delete can be converged by reconcile;
6. `reconcile_analysis_deletions()` is idempotent for pending/failed, and a single item failure does not block the others;
7. Wrong owner/non-terminal creates no tombstone and does not touch the workspace;
8. Legacy message exactly-once, ref deleted exactly-once;
9. Run row, Run-owned trace, and user Stats/Performance/source MP4 fixtures remain unchanged.
10. Update existing desktop-local delete tests: cleanup OSError occurs after Phase A commit, session absent, ref deleted, tombstone failed, partial workspace retryable; must no longer assert that the workspace is cleaned before the DB delete.

### Implementation

- Reorder `queue.delete_session`: Phase A does SQLite only; the workspace helper is called only after commit;
- Phase A writes the transient tombstone and, in the same transaction, completes legacy Coach migration, ref invalidation and session/chat delete;
- Successful cleanup deletes the tombstone; failure writes only a stable error code/attempt count;
- Add an owner-safe, path-free `reconcile_analysis_deletions()` aggregate result;
- A rollback must not be masked by a secondary rollback error.

### Verify

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_queue.py webapp\tests\test_workspace.py webapp\tests\test_desktop_local.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp\backend\queue.py webapp\backend\workspace.py webapp\backend\coach_store.py
git diff --check -- webapp/backend/queue.py webapp/backend/workspace.py webapp/backend/coach_store.py webapp/tests/test_queue.py webapp/tests/test_workspace.py webapp/tests/test_desktop_local.py
```

Expected: all focused tests pass; Windows cleanup failure is recoverable; no Run/source/trace deletion.

### Stop rule

- Scanning or deleting workspaces without a tombstone is required;
- Changing the Coach deleted ref, legacy message retention or the Analysis terminal-only rule is required;
- A Run/source/trace retention decision is required;
- Touching the file system before Phase A commit is required.

## Task 3 — Startup reconciliation and API outcome

**Status: completed (2026-07-16).** FastAPI lifespan reconciliation, safe aggregate log, non-blocking workspace failure, fail-closed on unexpected DB failure and API/Coach invariants have been accepted; results in [`../../../PROGRESS.md`](../../../PROGRESS.md).

### Allowed files

- `webapp/backend/app.py`
- `webapp/backend/routes.py` / `schemas.py` only if existing delete envelope cannot express cleanup pending
- `webapp/tests/test_app.py` (new) or focused existing lifespan tests
- `webapp/tests/test_routes.py`
- `webapp/tests/test_routes_coach.py` only for deleted/unavailable invariants

### Tests first

1. The app lifespan calls reconciliation after `init_schema()` and before the API is ready;
2. Successful pending cleanup leaves no workspace/tombstone;
3. Cleanup failure does not block startup, but the tombstone is retained and the aggregate failed is observable;
4. API Phase A success + cleanup failure still returns `deleted=true` and `cleanup_failed=[workspace]`;
5. After deletion, Analysis detail/video/timeline are unavailable, Coach messages/context are retained and the ref is deleted;
6. Response/log/tombstone contain no absolute paths, underlying OSError or traceback.

### Implementation

- Run reconciliation once after schema init in the FastAPI lifespan;
- Log only aggregate counts/stable code, never paths or exception text;
- Keep the existing delete response envelope, unless a focused test proves it cannot express the frozen semantics;
- Do not run the same reconciliation again in `desktop_runtime.py`.

### Verify

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_app.py webapp\tests\test_routes.py webapp\tests\test_routes_coach.py -q
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m compileall -q kovaak_tracker webapp\backend webapp\tests tests
git diff --check
```

Expected: focused and full Python suites pass; startup failure policy and API outcome conform to the spec.

### Stop rule

- Frontend files or formal UI are required;
- Making a recoverable cleanup failure block Desktop/API startup is required;
- Exposing tombstone/path/internal exceptions is required;
- Simultaneously implementing uploading/importing orphan recovery is required.

## Global verification gate

- Windows pytest must run single-process and serially to avoid SQLite `WinError 32`;
- v12→v13, fresh schema, rollback, locked-file/partial cleanup and restart reconciliation all have automated coverage;
- `AGENTS.md` / `CLAUDE.md` byte parity;
- The final report lists changed files, focused/full tests, checks not run, deviations, remaining risks and `git status --short`;
- Do not commit or push without Diandian's instruction; do not start the formal frontend before Tasks 1–3 are complete.
