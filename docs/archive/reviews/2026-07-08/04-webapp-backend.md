# webapp backend review (2026-07-08)

**scope**: all of `webapp/backend/` + backend tests in `webapp/tests/`
**reviewer**: webapp backend reviewer agent
**Health**: **B+ (v1 can ship, but several concurrency/IDOR/budget consistency issues should be addressed before or immediately after v1 launch)**

All five 07-07 fixes have landed and are directionally correct (see §Verification at the end), with no signs of regression. The core issues are concentrated in three areas: **budget metering consistency** (check doesn't record + chat failure path misses accounting), **IDOR** (no ownership check on any session read/write endpoint; known backlog tracked with Clerk), and **TOCTOU races** (both the single-user single-job guard and the budget pre-check have check-then-act windows).

No Critical issues (no SQL injection path, API keys all go through env vars and never reach the client, no RCE/path traversal — `_USER_ID_RE` + the extension whitelist already close that off).

---

## Graded list

### Critical

None.

The closest candidate is the IDOR + budget drain combination, but v1 is a single-user dev scenario + IDOR is already marked as Clerk slice 3 backlog at PROGRESS.md line 539, so it is not a release blocker. Ownership checks must be added before launch (see H-3).

### High

#### H-1. budget check_and_record only reads, never writes + chat failure path misses cost recording

**Files**: `webapp/backend/llm_budget.py:31-38`, `webapp/backend/routes.py:236-244`

**Problem**:
1. The name `check_and_record` implies "check and record", but it actually **only reads today_total to make a prediction and writes nothing** (the docstring already admits "actual accounting is written by queue.mark_done"). There is a TOCTOU window between the pre-check and the actual accounting: concurrent requests all see the old total and all pass the pre-check.
2. The chat path **skips `add_llm_cost`** when `reply is None` (routes.py:240-244), but `reply is None` has three causes:
   - `backend is None` (LLM not called) → no accounting ✓ correct
   - `chat_with_coach` returns None (agent ran N turns without producing a reply, **LLM was actually called**) → no accounting ✗ missed
   - `chat_with_coach` raises an exception (LLM died midway, **LLM was actually called**) → no accounting ✗ missed

   In the latter two cases real tokens have been consumed, yet the budget is not updated. Repeatedly triggering the "agent idle spin" path can keep the budget stuck at the pre-check level forever.

**Comparison**: the worker path (worker.py:164-165) **still records cost** when narration=None (using `_estimate_llm_cost_cny("")` with the min_output_tokens=500 floor), because the LLM was genuinely called. The chat path and worker path **behave inconsistently**.

**Impact**: budget can be bypassed (by repeatedly triggering the latter two scenarios), and freemium metering becomes inaccurate. Real risk is low under single-user dev, but once freemium launches it is a real cost black hole.

**Recommendation**:
- Use "whether the LLM was called" as the accounting criterion rather than "whether a reply was produced": whenever `backend is not None` (regardless of whether reply is None), call `add_llm_cost`.
- Mid-term, rename `check_and_record` to `check_budget` (removing the misleading "recorded" implication), or make it actually record atomically (a SQLite transaction wrapping check+insert of one budget ledger row). The latter is the more thorough fix but requires adding a `budget_spends` table. v1 can do just the rename + the chat accounting fix.

---

#### H-2. Concurrent chat can bypass the budget pre-check (TOCTOU)

**Files**: `webapp/backend/routes.py:193-195`, `webapp/backend/llm_budget.py:31-38`

**Problem**: the budget pre-check follows a read-then-act pattern:
```
total = await _today_total(user_id)   # read
return (total + cost) <= BUDGET        # compute
# actual add_llm_cost happens after the reply, tens of seconds later
```

Two concurrent chat requests enter the pre-check at the same time, both see the same total, both pass; afterwards both call the LLM + both call add_llm_cost. The budget can exceed `LLM_DAILY_BUDGET_CNY`.

**Impact**: chat takes 10-30s (synchronous LLM call), so the TOCTOU window is large. There is no frontend/UI concurrency guard (user spamming send), so overspending is possible under freemium.

**Recommendation**:
- Short-term: add a per-user in-memory lock to the chat endpoint (a dict of `asyncio.Lock` keyed by user_id) to serialize "pre-check → call LLM → record cost". Note that the worker also writes cost under the same user_id, but the worker runs in another process where the in-memory lock can't reach — cross-process can only rely on DB transactions.
- Mid-term: `budget_ledger` table + `BEGIN IMMEDIATE` transaction for atomic check-and-insert (aligned with the worker's `claim_next` pattern).

---

#### H-3. All session read/write endpoints lack ownership checks (IDOR)

**Files**: `webapp/backend/routes.py:89-101` (get_session), `163-264` (chat POST), `267-281` (chat GET), `289-302` (video), `305-348` (timeline)

**Problem**: none of the `/api/sessions/{session_id}/...` endpoints **verify that the caller owns the session**. session_id is an AUTOINCREMENT integer and can be enumerated. Any caller can:
- Read diagnosis results of others' sessions (`GET /sessions/{id}`)
- Read others' videos (`GET /sessions/{id}/video`)
- Read/write others' chat history (`GET/POST /sessions/{id}/chat`)
- Consume others' budget (`POST /sessions/{id}/chat` deducts from session.user_id's quota)

The `X-User-Id` header of the `/analyze` endpoint (routes.py:42) is entirely self-reported by the client, with no signature.

**Impact**:
- Privacy leaks (diagnosis results, videos, conversation history)
- Budget theft (chat consumes others' quota)
- Once v1 opens registration, the very first real user is affected

**Known**: PROGRESS.md:539 marks "IDOR / session ownership (tracked with Clerk slice 3)". But PRD §9 says v1 opens registration, and IDOR affects real users' privacy, so it should not wait for Clerk.

**Recommendation**:
- v1 minimal fix: add the `X-User-Id` header + `s["user_id"] != x_user_id → 403` to all `/sessions/{id}/...` endpoints. The existing `_USER_ID_RE` check can be reused.
- Mid-term: switch to Clerk session tokens (already planned).

---

#### H-4. has_active + enqueue single-user single-job guard has a TOCTOU window

**Files**: `webapp/backend/routes.py:52-53`, `webapp/backend/queue.py:97-105`

**Problem**:
```python
if await queue.has_active(x_user_id):   # check
    raise HTTPException(429, ...)
# ... write file ...
sid = await queue.enqueue(...)           # act
```

Two concurrent `/analyze` requests with the same user_id both pass `has_active` (since neither has enqueued yet), and both get enqueued. The single-user single-job limit is bypassed.

**Impact**: users submit multiple videos concurrently, the worker processes serially → backlog; disk/tmp grows. Under freemium this can be abused to farm free CV compute.

**Recommendation**: wrap check + enqueue in one `BEGIN IMMEDIATE` transaction (aligned with the `claim_next` pattern), or add a `UNIQUE` constraint / INSERT ... WHERE NOT EXISTS.

---

### Medium

#### M-1. After a worker crash, the job stays stuck in running and is never reclaimed

**Files**: `webapp/backend/queue.py:43-47` (claim_next sets running), `webapp/backend/worker.py:138-177`

**Problem**: after `claim_next` sets `status='running'`, if the worker process crashes during `run_analysis` (OOM, SIGKILL, power loss), the session stays in `running` forever. `claim_next` only picks `status='queued'` and never goes back for `running` ones. `has_active` counts `running` as active, so that user **can never submit a new job again** (permanent 429).

**Impact**: a single worker crash permanently locks out a user. In real v1 usage, OpenCV processing of abnormal videos carries crash risk.

**Recommendation**:
- Add stale-job reclamation: have `claim_next` also pick up `status='running' AND updated_at < now - 10min` (10min far exceeds normal analysis of ~160s); or start a periodic GC.
- Or have `has_active` count only "recent" running jobs (old running ones treated as stale).

---

#### M-2. Analysis tasks have no timeout; a hang stalls the entire worker

**Files**: `webapp/backend/worker.py:145-148`, `180-189`

**Problem**: `process_one` **calls `run_analysis` synchronously** inside the event loop (OpenCV + numpy CPU-intensive, ~160s). If `analyze_flicking_fair_summary` hangs indefinitely on `cv2.VideoCapture.read()` due to an abnormal video (corrupt mp4, bad frames), the whole worker event loop freezes, `asyncio.sleep(2)` doesn't run either, and new jobs are never claimed.

**Impact**: a single bad video can DoS the entire worker.

**Recommendation**: `await asyncio.wait_for(asyncio.to_thread(run_analysis, ...), timeout=600)` to impose a hard limit (10min); on timeout, cancel + mark_failed. Note that `run_analysis` is currently called synchronously and directly; it must first be moved into `to_thread` before `wait_for` can cancel it.

---

#### M-3. `_estimate_llm_cost_cny` hardcodes DeepSeek pricing; badly inaccurate after switching provider

**File**: `webapp/backend/worker.py:109-119`

**Problem**: `¥1/1M input + ¥2/1M output` is DeepSeek pricing. When `LLM_PROVIDER` is configured as Anthropic (Claude Sonnet ~$3/1M input) or OpenAI, budget metering is underestimated by tens of times, making the freemium budget meaningless.

**Impact**: budget becomes inaccurate after switching provider; it also goes inaccurate if DeepSeek raises prices.

**Recommendation**: read price fields from `providers.json` (add `price_input_cny_per_mtOk`, `price_output_cny_per_mtok` per provider), or maintain a price table. Since v1 only uses DeepSeek, it can first add a TODO + hard alert (manual update when switching provider).

---

#### M-4. `DB_PATH` defaults to a relative path; web and worker use different DBs if started from different directories

**File**: `webapp/backend/config.py:7-21`

**Problem**: the default `sqlite+aiosqlite:///./aiming_cookie_dev.db` → `./aiming_cookie_dev.db` (relative to cwd). The README example starts uvicorn + worker from the repo root, but if they are started from different directories (e.g. inconsistent WorkingDirectory in production systemd units), the two processes connect to different DB files and the worker never sees web's enqueued jobs.

**Impact**: a deployment pitfall — web can enqueue but the worker doesn't consume, which looks like the worker died.

**Recommendation**: change the default to an absolute path (e.g. `Path(__file__).parent.parent.parent / "aiming_cookie_dev.db"`), or require the deployment layer to set the `DATABASE_URL` environment variable (explicitly noted in the README).

---

#### M-5. Sync work in worker process_one blocks the event loop

**File**: `webapp/backend/worker.py:138-148`

**Problem**: `process_one` is an async function, but `run_analysis` / `run_report` / `_load_backend` are all synchronous blocking calls running directly on the event loop thread. During that time all async tasks (including `asyncio.sleep(2)` in `_run_loop_async`) are blocked.

**Impact**: the worker currently only runs the consume loop with no other async tasks, so there is no observable harm in practice. But:
1. When periodic tasks like health check / metrics / stale-job GC are added later, they will be blocked by analysis.
2. `claim_next` DB operations and `mark_done` are also serialized (already serial, so no concurrency benefit is lost).
3. The chat path's `asyncio.to_thread` (07-07 fix) shows the team already realizes synchronous LLM calls belong in the thread pool — the same applies to the worker's synchronous CV calls.

**Recommendation**: `summary, extras = await asyncio.to_thread(run_analysis, ...)`, consistent with the chat path pattern. This also paves the way for M-2's `wait_for` timeout.

---

#### M-6. No rate limiting at all

**File**: all of `routes.py`

**Problem**: apart from the single-user single-job check on `/analyze`, endpoints such as `/sessions/{id}`, `/sessions/{id}/chat` and `/sessions/{id}/video` have no rate limits. Anonymous callers can enumerate session_id at high frequency + pull videos/diagnosis results.

**Impact**: once v1 opens registration, bots can enumerate and drain all user data.

**Recommendation**: add `slowapi` or nginx-level rate limiting. At minimum add per-IP limits to `/sessions/{id}/...`.

---

#### M-7. Video files are not deleted on the success path; disk accumulates indefinitely

**File**: `webapp/backend/worker.py:169-171`

**Problem**: the worker success path keeps videos (needed for playback on the coach page), but there is no TTL / GC / archival mechanism. The comment already admits "archival/cleanup strategy is handled separately by the deployment layer (disk accumulation risk, Diandian TODO)".

**Impact**: disk fills up under long-term operation. Each session has ~12-100MB of video; 10 sessions per day = 1GB growth per day.

**Recommendation**:
- v1 minimum: asynchronously delete video files N days (e.g. 7 days) after worker completion (keeping the session row).
- Or: store video files in a separate per-session directory, paired with cron cleanup.
- The coach page's 404 for deleted videos is already handled (routes.py:301).

---

### Low

#### L-1. `_migrate_add_column_if_missing` uses `assert` as SQL injection defense

**File**: `webapp/backend/db.py:83-87`

**Problem**: `assert table.isidentifier()` / `assert col_type.upper() in {...}` can be disabled by `python -O`, after which the f-string concatenation has no protection.

**Impact**: **actual injection risk is zero** — table/col/col_type are all hardcoded literals in `init_schema` (`"sessions"` / `"cm_per_360"` / `"REAL"`), not user input. The asserts are purely defense-in-depth.

**Recommendation**: stylistically, replacing `assert` with `if not ...: raise ValueError(...)` is more robust. Very low priority — no real injection path.

---

#### L-2. app lifespan doesn't close_conn

**File**: `webapp/backend/app.py:13-17`

**Problem**: `lifespan` startup calls `init_schema()`, but shutdown doesn't call `close_conn()`. Connections are closed by GC on process exit.

**Impact**: in WAL mode, committed data won't be lost; the worst case is losing the last batch of uncommitted writes. Negligible.

**Recommendation**: add `await db.close_conn()` after the lifespan's yield. A one-line change.

---

#### L-3. `_reconstruct_diagnosis` is fragile to data structure changes

**File**: `webapp/backend/routes.py:109-150`

**Problem**: `CoachDiagnosis` is deserialized manually, field by field with `.get(..., default)`. If `CoachDiagnosis` / `DiagnosisIssue` / `ProfileMatch` / `Prescription` gains a new required field, deserialization will raise `TypeError` (positional argument without default). The currently tested cases pass, but adding a new field won't automatically raise an error.

**Impact**: chat silently breaks as the coach package evolves.

**Recommendation**: Low priority. Consider adding a `from_dict` classmethod to the dataclass (requires touching kovaak_tracker/coach). The current manual deserialization + test coverage is acceptable.

---

#### L-4. Budget estimation severely underestimates input tokens for long chat histories

**Files**: `webapp/backend/worker.py:109-119`, `webapp/backend/routes.py:193`

**Problem**: The chat pre-check uses `_estimate_llm_cost_cny("", min_output_tokens=500)`, with input_tokens falling back to the default 2000. But chat_with_coach feeds the **full chat history + diagnosis + KB** to the LLM, so after a long conversation the input easily exceeds 10k tokens. The budget estimate is 5-10× too low.

**Impact**: Inaccurate budget (too lenient). Compounds with M-3.

**Recommendation**: During the pre-check, roughly estimate input tokens from the return value of `load_chat_history` (total characters // 2), or backfill with real values once the DeepSeek usage field is wired up. For v1, add a TODO first.

---

#### L-5. CORS allow_methods=["*"] + allow_credentials=True

**File**: `webapp/backend/app.py:25-31`

**Problem**: The CORS config allows all methods + all headers + credentials. Origins have already been narrowed to an env variable list (good), but methods/headers are still wildcards.

**Impact**: Irrelevant in dev; in production it should be narrowed to `["GET", "POST", "OPTIONS"]` + whitelisted headers.

**Recommendation**: Tighten before launch. Low priority.

---

#### L-6. Pre-check skipped when `video.size is None`

**File**: `webapp/backend/routes.py:57`

**Problem**: `if video.size is not None and video.size > MAX_VIDEO_BYTES` — if `video.size` is None (e.g. uploads with chunked transfer encoding), the pre-check is skipped and execution goes straight to `await video.read()`, bringing back the OOM risk.

**Impact**: Multipart form uploads have a known size (Starlette sets `.size`), so the actual trigger probability is low. Chunked encoding can be crafted by a malicious client.

**Recommendation**: Also reject when `video.size is None` (or require the client to declare Content-Length). Low priority.

---

#### L-7. `_load_backend_or_none` reloads the provider config on every chat

**File**: `webapp/backend/routes.py:153-160`

**Problem**: Every chat call re-runs `load_backend(LLM_PROVIDER)`, rereading providers.json + constructing a backend instance.

**Impact**: A single chat LLM call takes 10-30s and loading the config <10ms, so the share is negligible. But if the backend instance has a connection pool, creating a new one each time may leak.

**Recommendation**: Cache the backend at module level (reuse after first load). Low priority.

---

## Top 3 (should be handled before launch)

1. **H-3 IDOR**: Add ownership checks to all `/sessions/{id}/...` (compare `X-User-Id` against `session.user_id`). Once v1 opens registration, the very first real user is affected; this should not wait for Clerk. The minimal change is adding one line at the start of each endpoint: `if x_user_id != s["user_id"]: raise 403`.

2. **H-1 budget accounting consistency**: On the chat path, when `reply is None` but the LLM was actually called, cost is not recorded. Change to "record cost whenever backend is not None" (aligned with the worker path). Also rename `check_and_record` to `check_budget` (removing the misleading "already recorded" implication).

3. **H-2 + H-4 TOCTOU**: Both the chat budget pre-check and the analyze single-job check have a check-then-act window. Short term, add a per-user `asyncio.Lock` to serialize (chat path) + wrap check+enqueue in a `BEGIN IMMEDIATE` transaction (analyze path, reusing the `claim_next` pattern).

---

## 07-07 fix verification

| # | Fix | Verification result |
|---|---|---|
| 1 | Video `.read()` OOM → `video.size` pre-check | **PASS**. `routes.py:57-60` first checks `video.size > MAX_VIDEO_BYTES` / `csv.size > MAX_CSV_BYTES`, rejecting before `await video.read()`. Regression tests `test_analyze_rejects_oversized_video` / `test_analyze_rejects_oversized_csv` cover 413. Residual: `video.size is None` (chunked encoding) skips the pre-check (see L-6); actual risk is low. |
| 2 | chat `asyncio.to_thread` to unblock the event loop | **PASS**. `routes.py:226-228` uses `await asyncio.to_thread(chat_with_coach, ...)` to offload the synchronous LLM call to the thread pool. Direction is correct; other requests/worker concurrency are not held. |
| 3 | Budget across days → query `updated_at` instead of `created_at` | **PASS**. `llm_budget.py:22-28` filters by `date(updated_at)=?`. Regression test `test_budget_counts_cross_day_session_by_updated_at` (test_llm_budget.py:45-69) covers the cross-day case. The docstring clearly explains why created_at can't be used (the chat path's `add_llm_cost` refreshes updated_at but doesn't touch created_at). |
| 4 | Windows tmp directory | **PASS**. `config.py:24-26` uses `tempfile.gettempdir()` instead of hardcoded `/tmp`, cross-platform compatible. `VIDEO_TMP_DIR` supports env override. |
| 5 | db SQL assert defense | **PASS (with note)**. `db.py:83-87` has three asserts: `table.isidentifier()` / `col.isidentifier()` / `col_type.upper() in {REAL,INTEGER,TEXT,BLOB,NUMERIC}`. Direction is correct. **Note**: `assert` can be disabled by `python -O` (see L-1), but the actual injection risk is zero (all values are literals hardcoded by the caller), so this is acceptable. |

**Conclusion**: All five fixes have landed, in the right direction, with regression test coverage. No new issues introduced. L-1 and L-6 are edge residuals of the fixes, low priority.

---

## Style/observations (not graded)

- `db.py` uses a module-level `_conn` global singleton. The web process and worker process each hold one (process isolation), and all requests within the same process share it. aiosqlite serializes internally via a thread, so correctness is OK, but it is a bottleneck under high concurrency — irrelevant for v1 single-user dev.
- `claim_next` in `queue.py` serializes with `BEGIN IMMEDIATE`, safe with a single worker; multiple workers would wait on the lock serially (poor performance but correct). The comment about switching to `FOR UPDATE SKIP LOCKED` when deploying on Postgres is clear.
- `_estimate_llm_cost_cny` in `worker.py` is reverse-imported by `routes.py` (`from .worker import _estimate_llm_cost_cny`), with a function-level import to avoid circular dependencies. Reasonable, but consider moving it to a standalone `costing.py` for a cleaner dependency direction.
- `schemas.py` uses Pydantic BaseModel for response models; `SessionStatus.result: Optional[dict]` has no schema constraint (bare dict) — frontend TypeScript types are kept in sync by hand in `frontend/lib/types.ts`, with drift risk. Acceptable for v1.
- Test coverage: 47 passed 1 skipped. Covers the happy path + main error branches (404/409/400/413/429) + cross-day budget + degraded paths. Missing IDOR tests (no test verifies "user A cannot read user B's session") and concurrency race tests.

---

## Test recommendations (reinforcement)

1. **IDOR test**: `POST /api/sessions/{sid}/chat` with `X-User-Id: other_user` → should be 403 (currently returns 200, exposing the bug).
2. **Concurrent chat race**: two coroutines POST chat simultaneously; verify the budget is not double-spent (it currently is).
3. **Stuck job reclamation**: manually set a session to `running` + `updated_at` to 1 hour ago, call `claim_next`, and verify whether it gets reclaimed (it currently doesn't).
4. **Chat failure accounting**: mock `chat_with_coach` to return None and verify whether `add_llm_cost` is called (it currently isn't, exposing H-1).
