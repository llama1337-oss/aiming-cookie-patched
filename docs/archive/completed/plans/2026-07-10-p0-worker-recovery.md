# P0 Worker Recovery — Executable Work Plan

> Status: Completed (approved and accepted by the architecture lead; Diandian's overall direction: analysis must never spin forever)  
> Upstream: `docs/ARCHITECTURE.md` §4.2 / §7, `docs/ROADMAP.md` P0  
> Product lock: internal preview for personal use; failures/interruptions are readable; user can retry; videos are kept by default and deleted by the user  
> Execution rules: one Task at a time; parallel only when Allowed files do not overlap

## 1. Goal

Eliminate permanent `running`, and allow explicit retry of failed jobs while the files still exist:

1. Write lease + heartbeat on claim;
2. Periodically renew the lease via heartbeat during analysis;
3. The worker loop reclaims stale jobs with expired leases (requeue if retryable, otherwise failed);
4. New jobs default to `max_attempts=3`;
5. `POST /api/sessions/{id}/retry`: failed + input files still exist → queued again;
6. Analysis failure **no longer** auto-deletes the video/CSV (consistent with "users delete them themselves", and supports retry).

## 2. Frozen decisions

| Item | Value |
|---|---|
| `LEASE_TTL_SECONDS` | `300` (CV can take ~160s, leaving headroom) |
| `HEARTBEAT_INTERVAL_SECONDS` | `30` |
| `DEFAULT_MAX_ATTEMPTS` | `3` |
| SQLite `PRAGMA user_version` | Stays at `1` (columns were already added in the contracts plan; no version bump) |
| stale + attempts not exhausted | `running → queued`, clear `worker_id` / lease / heartbeat, do **not** decrement attempts |
| stale + attempts exhausted | `running → failed`, Error v1 `code=stale_lease_exhausted`, `retryable=true` |
| Analysis exception | Immediately `failed` (this plan does not auto-requeue on exceptions) |
| Delete files on failure | **Stop deleting** (the success path never deleted them anyway) |
| User retry | Only `failed`; requires video/csv paths to be non-empty and the files to exist; `attempts=0`, clear error/finished/worker/lease, `status=queued` |
| Explicit retry count | Reset attempts, no separate accounting; sufficient for personal use |
| Lease time storage | SQLite UTC `YYYY-MM-DD HH:MM:SS` (consistent with CURRENT_TIMESTAMP) |

## 3. Out of scope

- History list/delete UI
- supervisor / health endpoint (can be deferred)
- A real job cancellation token
- Desktop / tracking
- Automatic cleanup TTL

## 4. Tasks

### Task 1 — queue lease / heartbeat / recover + max_attempts

**Allowed files**

- `webapp/backend/config.py`
- `webapp/backend/queue.py`
- `webapp/tests/test_queue.py`

**Tests first (exact names)**

```text
test_claim_next_sets_lease_and_heartbeat
test_heartbeat_extends_lease_for_owner_worker
test_heartbeat_ignores_wrong_worker_or_non_running
test_recover_stale_requeues_when_attempts_remain
test_recover_stale_fails_when_attempts_exhausted
test_enqueue_default_max_attempts_is_three
test_requeue_failed_session_for_retry
```

**API**

```python
# config
LEASE_TTL_SECONDS = 300
HEARTBEAT_INTERVAL_SECONDS = 30
DEFAULT_MAX_ATTEMPTS = 3

# queue
async def claim_next(worker_id: str) -> Optional[dict]:  # writes lease_expires_at, heartbeat_at
async def heartbeat(session_id: int, worker_id: str) -> bool
async def recover_stale_jobs(now: str | None = None) -> dict  # {requeued: int, failed: int}
async def requeue_for_retry(session_id: int) -> dict  # raises/returns structured; only failed+files ok
```

`recover_stale_jobs` condition: `status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at < now`  
Legacy `running` with `lease_expires_at IS NULL`: treat as stale if `updated_at` or `started_at` is earlier than now-LEASE_TTL (compatibility for rows that did not write a lease after contracts went live).

### Task 2 — worker heartbeat loop + recover + no delete on fail

**Allowed files**

- `webapp/backend/worker.py`
- `webapp/tests/test_worker.py`

**Tests**

```text
test_process_one_runs_recover_before_claim
test_process_one_heartbeats_during_analysis
test_process_one_failure_keeps_input_files
test_run_loop_recovers_stale_when_idle
```

Implementation notes:

- Call `await recover_stale_jobs()` at the start of `process_one`
- `run_analysis` (and `run_report` if needed) goes through `asyncio.to_thread`, with a parallel heartbeat task
- Failure path: do **not** call `_delete_video_safely` after `mark_failed`
- Can also call `recover_stale_jobs` before idle sleep (double safeguard)

### Task 3 — API retry + retryable failed state in frontend

**Allowed files**

- `webapp/backend/routes.py`
- `webapp/backend/schemas.py` (if RetryResponse is needed)
- `webapp/tests/test_routes.py`
- `webapp/frontend/app/sessions/[id]/page.tsx`
- `webapp/frontend/lib/api.ts`

**Tests / Verification**

```text
test_retry_failed_session_requeues
test_retry_rejects_done_or_running
test_retry_rejects_missing_files
```

- `POST /api/sessions/{id}/retry` + owner check
- Frontend failed card: show `error.message`; the "Re-analyze" button calls retry, then returns to processing polling
- `npm run build` + `pytest webapp/tests -q`

## 5. Verification (full)

```bash
.venv/bin/python -m pytest webapp/tests -q
.venv/bin/python -m pytest tests -q
cd webapp/frontend && npm run build
```

## 6. Stop conditions

- Need to change Domain Core / split tables / bump user_version
- heartbeat cannot be implemented without blocking the event loop
- Conflicts with the user's uncommitted changes
