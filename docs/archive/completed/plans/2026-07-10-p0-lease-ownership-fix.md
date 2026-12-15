# P0 Fix — mark_done/mark_failed lease ownership

> Source: Codex review (forwarded by Diandian)  
> Status: Completed (subagent implementation + main agent added test calls + full acceptance)  
> Scope: only fixes "a stale worker that has lost its lease overwriting the new worker's result"

## Problem

`claim_next` / `heartbeat` validate `worker_id`, but `mark_done` / `mark_failed` write the terminal state by `session_id` only → a stale worker can overwrite a reclaimed job.

## Frozen

- `mark_done(session_id, result, llm_cost, *, worker_id: str) -> bool`
- `mark_failed(session_id, error, *, worker_id: str) -> bool`
- UPDATE condition: `id=? AND status='running' AND worker_id=?`
- 0 rows updated → return `False`, **do not raise**; the worker logs a warning and exits (it has lost the lease)
- Do not introduce a claim generation column (worker_id is sufficient for this cut; generation is deferred)
- This cut does **not** change the delete-running semantics, auth, or streaming upload

## Task 1 only

**Allowed files**

- `webapp/backend/queue.py`
- `webapp/backend/worker.py`
- `webapp/tests/test_queue.py`
- `webapp/tests/test_worker.py`

**Tests first**

```text
test_mark_done_requires_running_owner_worker
test_mark_failed_requires_running_owner_worker
test_stale_worker_cannot_overwrite_after_reclaim
```

Scenario `test_stale_worker_cannot_overwrite_after_reclaim`:

1. worker A claim → running  
2. Force lease expiry + recover → requeued (attempts still < max)  
3. worker B claim → running, mark_done with B's result  
4. worker A mark_done with A's result → False, DB still holds B's result  

**Worker**: pass `WORKER_ID` to all `mark_done`/`mark_failed` calls; on `False`, log.warning and no longer treat it as success.

## Verify

```bash
.venv/bin/python -m pytest webapp/tests/test_queue.py webapp/tests/test_worker.py -q
.venv/bin/python -m pytest webapp/tests -q
```

## Stop

- Requires a new DB column / migration  
- Requires changing delete/history/auth  
