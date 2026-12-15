# KovaaK Runs + Windows Raw Input — Executable Construction Plan

> **Status: completed (2026-07-12, Task 2–3)**
> **Authorized by Diandian:** Execute both Task 2 and Task 3, completing and verifying them strictly in order.
> **Upstream source:** RefleK’s GPL-3.0 run ingestion, process watcher, Raw Input tracker and trace encoding.

## Frozen decisions

1. `KovaaKRun` is a local record independent of Analysis Session; it can exist without a video. Future Analysis Sessions may only reference a run and never own the run in reverse.
2. `KovaaKRun` canonical metadata lives in local SQLite; KovaaK's original Stats/Performance files remain owned by the user. This round only records absolute paths and parsed summaries, and does not delete or move source files.
3. The run source key uses the normalized Stats/Performance stem; it is unique per user, and a later-arriving paired file performs an idempotent completion.
4. Task 2 only provides a Desktop-local API; it does not change the Web identity model and does no frontend UI, filtering, deletion or cloud sync.
5. The first version of Raw Input is Windows-only, implemented in the Tauri Rust native layer; non-Windows returns unsupported, and no Go/Wails sidecar is introduced.
6. Raw Input is off by default; it can be explicitly enabled via an environment variable or a Tauri command. Only relative mouse `dx/dy`, timestamps and mouse buttons are captured; keyboard and absolute desktop coordinates are not captured.
7. Raw Input only enters the ring buffer when a KovaaK process is detected; by default at most 10 minutes are retained; on disable, the unassociated buffer is cleared.
8. Rust exchanges data with the Python local runtime via an atomic snapshot at `DATA_ROOT/raw-input/buffer.bin`; the format is versioned. Python slices according to Performance `challenge_start_utc` and the challenge time limit, and writes to `DATA_ROOT/runs/{run_id}/mouse_trace.bin`.
9. The trace is always local and never enters the cloud, Coach requests or ordinary logs; Task 3 adds no upload API.
10. If during execution it becomes necessary to change the existing Analysis Result, Coach, frontend IA or cloud contracts, stop immediately.

## Task 2 — KovaaKRun + auto ingestion

### Allowed files

- `docs/superpowers/plans/README.md`
- This plan
- `webapp/backend/config.py`
- `webapp/backend/db.py`
- `webapp/backend/kovaak_ingest.py`
- `webapp/backend/kovaak_run_store.py` (new)
- `webapp/backend/desktop_runtime.py`
- `webapp/backend/schemas.py`
- `webapp/backend/routes.py`
- `webapp/tests/test_db.py`
- `webapp/tests/test_kovaak_runs.py` (new)
- `webapp/tests/test_desktop_runtime.py`

### Tests first

- v3 → v4 migration creates `kovaak_runs`, and repeated init is idempotent;
- Idempotent upsert by source key; when Stats arrives first and Performance arrives later, it can be completed;
- list/get only return runs of the Desktop local profile;
- The watcher callback upserts runs via an event-loop-safe bridge;
- The runtime starts and stops the watcher, and watcher exceptions do not turn into API/worker crashes;
- `GET /api/kovaak-runs` and `GET /api/kovaak-runs/{id}` are protected by the Desktop token.

### Stop rule

- The Analysis Session schema or History session API must be modified;
- User source files need to be copied or deleted;
- Frontend involvement is needed to verify ingestion;
- The watcher lifecycle cannot be safely bound to the desktop runtime.

## Task 3 — Windows Raw Input + run trace pairing

### Allowed files

- This plan
- `webapp/frontend/src-tauri/Cargo.toml`
- `webapp/frontend/src-tauri/Cargo.lock`
- `webapp/frontend/src-tauri/src/lib.rs`
- `webapp/frontend/src-tauri/src/raw_input.rs` (new)
- `webapp/frontend/src-tauri/src/runtime.rs`
- `webapp/backend/config.py`
- `webapp/backend/kovaak_ingest.py`
- `webapp/backend/kovaak_run_store.py`
- `webapp/backend/desktop_runtime.py`
- `webapp/tests/test_kovaak_runs.py`

### Tests first

- Cross-platform pure Rust ring buffer: retention window, ordering, clearing, button state;
- snapshot codec: magic/version/record count, rejection of truncated and unknown versions;
- Non-Windows backend is explicitly unsupported;
- Python reads the snapshot and slices by `[start_ms, end_ms]`;
- After the trace is paired with a Run, `mouse_trace_path` is updated; without a Performance time anchor, no pairing is fabricated;
- disable clears the buffer; nothing is recorded when the process gate is false.

### Stop rule

- Windows Raw Input requires administrator privileges or a global keyboard hook;
- Traces need to be uploaded or exposed through an ordinary Web API;
- Threads cannot be stopped within the existing Tauri lifecycle;
- When the current machine cannot verify the Windows backend, the Windows-only unverified risk must be written into the report, and release completion must not be claimed.

## Verify

```bash
.venv/bin/pytest tests webapp/tests -q
cd webapp/frontend/src-tauri
cargo fmt --check
cargo check --locked --all-targets
cargo test --locked --all-targets
cd ../../../..
cmp -s AGENTS.md CLAUDE.md
git diff --check
git status --short
```

## Definition of Done

- Task 2: The Desktop runtime automatically discovers and idempotently saves KovaaKRun, readable via a minimal API;
- Task 3: Windows Tauri can capture Raw Input according to opt-in/process gate, and the ring buffer snapshot can be sliced by Python and associated with a Run;
- Non-Windows degrades explicitly;
- Python and current-platform Rust regressions pass;
- If the Windows backend has not been verified on a real Windows machine, the release Gate is explicitly kept in place.
