# Session Workspace + Streaming Upload — Executable Construction Blueprint

> **Status: completed (2026-07-12, Task 1–3).**
> **Plain-language goal**: Don't read large videos entirely into memory; each analysis gets its own folder; deleting an analysis also cleans up its folder.

## Frozen

1. Per-session workspace: `{DATA_ROOT}/sessions/{session_id}/` (or use a pending uuid before creation and rename after enqueue — choose the simpler option: **create the session row first, then write files into the session directory**; if the current flow writes files first and then inserts, change it to insert to get the id and then stream-write).
2. Upload: **stream** writes to disk (chunked via `aiofiles` or `shutil`), validating `MAX_VIDEO_BYTES` / `MAX_CSV_BYTES` against cumulative bytes.
3. **No automatic TTL** by default (consistent with the Roadmap); deletion goes through the existing delete_session + directory removal.
4. Minimal manifest: `workspace.json` records the video/csv relative paths and size (optional Task).
5. Full quota accounting is out of scope for this plan; a simple check "reject upload if free space on the DATA_ROOT drive < threshold" may be added (optional Task 3).

## Tasks

### Task 1 — Workspace path convention + delete removes directory

**Allowed:** `webapp/backend/config.py`, `workspace.py` (new), `queue.py`, `tests`

**Implementation:** `session_dir(session_id)`; after delete_session commits, `rmtree` the session directory (safety: it must be under DATA_ROOT).

### Task 2 — Streaming upload rewritten to write into the session directory

**Allowed:** `routes.py`, `workspace.py`, `config.py`, `test_routes.py` / upload-related tests

**Implementation:** No more `await video.read()` of the whole payload; write in chunks; abort and clean up when the limit is exceeded.

### Task 3 — Low-disk rejection (optional, minimal) + regression

**Allowed:** config + routes + tests + PROGRESS

**Verify:** `pytest webapp/tests -q`

---

Definition of done: the 100MB-class upload path does not hold the entire file in memory; deleting a session leaves the workspace clean.
