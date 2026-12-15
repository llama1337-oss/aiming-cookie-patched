# webapp Backend + Defense-in-Depth Security Review (2026-07-09)

**scope**: all of `webapp/backend/` + the defense-in-depth security dimension
**reviewer**: security-focused backend reviewer agent
**Health**: **C (v1 can ship but IDOR must be fixed; defense-in-depth has multiple exploitable paths)**

**Key finding**: The **IDOR** flagged as "must-fix #1" in yesterday's review is **not fixed** — all `/api/sessions/{id}/...` endpoints still have no ownership check, so the very first user is affected once registration opens. This review newly found multiple exploitable paths in defense-in-depth (path traversal, command injection risk, key management flaws).

---

## Graded List

### Critical

#### C-1. IDOR: all session read/write endpoints lack ownership checks (**must-fix #1 not fixed**)

**Files**: `webapp/backend/routes.py:89-101` (get_session), `163-264` (chat POST), `267-281` (chat GET), `289-302` (video), `305-348` (timeline)

**Current state**: none of the `/api/sessions/{session_id}/...` endpoints **check whether the caller owns that session**. session_id is an AUTOINCREMENT integer and can be enumerated. Any caller can:

| Endpoint | Attack scenario | Impact |
|---|---|---|
| `GET /sessions/{id}` | Enumerate session_id | Read others' diagnosis results, profiles, three-layer root causes |
| `GET /sessions/{id}/video` | Enumerate session_id | Download others' training videos (severe privacy leak) |
| `POST /sessions/{id}/chat` | Enumerate session_id + send messages | Consume others' budget (LLM billing) + read others' conversation history |
| `GET /sessions/{id}/chat` | Enumerate session_id | Read others' full conversation history |
| `GET /sessions/{id}/timeline` | Enumerate session_id | Read others' timeline events (minor) |

**Current authentication state**:
- The `X-User-Id` header (routes.py:42) is entirely self-reported by the client, with no signature verification
- `_USER_ID_RE` only prevents path traversal (`^[A-Za-z0-9_-]{1,64}$`), not identity spoofing
- Slice 3 plans to switch to Clerk, but the current code has no auth middleware at all

**Attack demo**:
```bash
# User A's session id=42; user B can access it directly:
curl http://localhost:8000/api/sessions/42
curl http://localhost:8000/api/sessions/42/video -o stolen.mp4
curl http://localhost:8000/api/sessions/42/chat -X POST -H "Content-Type: application/json" \
  -d '{"message":"send whatever, spend A'\''s budget"}' -H "X-User-Id: B"
```

**Impact**:
- **Privacy leak**: diagnosis results, training videos and conversation history fully exposed
- **Budget theft**: malicious users can consume others' quota
- **The first real user is affected once v1 opens registration**

**Fix direction**:
1. **v1 minimal fix** (must do): add an ownership check to every endpoint
   ```python
   # Add at the start of every /sessions/{id}/... endpoint:
   s = await queue.get_session(session_id)
   if s["user_id"] != x_user_id:  # assuming it is returned by get_session
       raise HTTPException(403, "Not authorized to access this session")
   ```
   **Note**: the current `get_session` (queue.py:108-125) **does not return user_id**! queue.py must first be changed to return the user_id field.

2. **Full fix** (slice 3): switch to Clerk session tokens with server-side signature verification

**Current blocker**: the SELECT statement at queue.py:111-112 **does not include the user_id column**, making the ownership check impossible to implement — this is the direct obstacle to the IDOR fix.

---

#### C-2. Path traversal: session_id can indirectly trigger directory traversal via the timeline endpoint

**Files**: `webapp/backend/routes.py:305-348`, `webapp/backend/queue.py:108-125`

**Problem**: although video_path is read from the DB (not directly user-controllable), the following combination is risky:
1. Filename construction in the `analyze` endpoint (routes.py:69-70): `VIDEO_TMP_DIR / f"{x_user_id}_{uuid.uuid4().hex[:8]}{video_ext}"`
2. `get_session_video` (routes.py:289-302) passes the video_path from the DB straight to `FileResponse`
3. If an attacker can control the video_path field in the DB (via another vulnerability or direct DB access), arbitrary files can be read

**Current mitigations**:
- `_USER_ID_RE` restricts the user_id character set
- Extension allowlist (`.mp4` / `.csv`)
- uuid.hex randomizes filenames

**Residual risk**: once the DB is compromised or an injection succeeds, the video_path field becomes a springboard for arbitrary file reads.

**Fix direction**:
- Add a path allowlist check to `get_session_video`: `if not str(video_path).startswith(str(VIDEO_TMP_DIR)): raise 403`
- Or use UUID filenames associated with session_id instead of storing absolute paths

---

### High

#### H-1. Inconsistent budget accounting: the chat failure path fails to record cost (**not fixed**)

**Files**: `webapp/backend/routes.py:236-244`, `webapp/backend/llm_budget.py:31-38`

**Current state**: the chat path **skips `add_llm_cost`** when `reply is None` (routes.py:236-244). `reply is None` has three causes:

| Cause | LLM called? | Cost recorded? | Correct? |
|---|---|---|---|
| `backend is None` | No | Skipped ✓ | Correct |
| `chat_with_coach` returns None (agent finished with no reply) | **Yes** | Skipped ✗ | **Not recorded** |
| `chat_with_coach` raises an exception | **Yes** | Skipped ✗ | **Not recorded** |

In the latter two cases the LLM really was called (tokens consumed), yet the budget is not updated. An attacker can repeatedly trigger the "agent idle" path so the budget stays forever at the pre-check level.

**Compare with the worker path** (worker.py:164-165): when narration=None it **still records cost** (using the `_estimate_llm_cost_cny("")` lower bound). chat and worker **behave inconsistently**.

**Impact**: a cost black hole after freemium. Low risk under single-user dev, but will be abused once registration opens.

**Fix direction**:
- Change the criterion to "was the LLM called": whenever `backend is not None` (regardless of whether reply is None), call `add_llm_cost`
- Or add try/finally to ensure cost is always recorded after an LLM call

---

#### H-2. Concurrent chats can bypass the budget pre-check (TOCTOU, **not fixed**)

**Files**: `webapp/backend/routes.py:193-195`, `webapp/backend/llm_budget.py:31-38`

**Current state**: the budget pre-check is a read-then-act pattern:
```python
total = await _today_total(user_id)   # read
return (total + cost) <= BUDGET        # compute
# The actual add_llm_cost happens tens of seconds later, after the reply (routes.py:239)
```

Two concurrent chat requests pass the pre-check simultaneously, both see the same total, both pass; then both call the LLM + both call add_llm_cost. The budget can exceed `LLM_DAILY_BUDGET_CNY`.

**Impact**: chat takes 10-30s, so the TOCTOU window is large. There is no frontend concurrency guard (users spam the send button), so freemium can be overrun.

**Fix direction**:
- Short term: add a per-user in-memory lock to the chat endpoint (a dict of `asyncio.Lock` keyed by user_id)
- Medium term: a `budget_ledger` table + atomic check-and-insert in a `BEGIN IMMEDIATE` transaction

---

#### H-3. The has_active + enqueue one-job-per-user guard has a TOCTOU window (**not fixed**)

**Files**: `webapp/backend/routes.py:52-53`, `webapp/backend/queue.py:97-105`

**Current state**:
```python
if await queue.has_active(x_user_id):   # check
    raise HTTPException(429, ...)
# ... write file ...
sid = await queue.enqueue(...)           # act
```

Two concurrent `/analyze` requests with the same user_id both pass `has_active` (neither has enqueued yet), and both get enqueued. The one-job-per-user limit is bypassed.

**Impact**: a user submits multiple videos concurrently, the worker processes them serially → backlog; disk/tmp grows. Under freemium this can be abused to farm free CV compute.

**Fix direction**:
- Wrap check + enqueue in a `BEGIN IMMEDIATE` transaction (aligned with the `claim_next` pattern)
- Or add a `UNIQUE` constraint / `INSERT ... WHERE NOT EXISTS`

---

#### H-4. `DB_PATH` defaults to a relative path, so web and worker use different DBs if started from different directories (**not fixed**)

**File**: `webapp/backend/config.py:7-21`

**Current state**: the default `sqlite+aiosqlite:///./aiming_cookie_dev.db` → `./aiming_cookie_dev.db` (relative to cwd). If started from different directories (e.g. inconsistent WorkingDirectory in production systemd units), the two processes connect to different DB files and the worker never sees the web's enqueued jobs.

**Impact**: a deployment pitfall — web can enqueue but the worker never consumes, which looks like the worker died.

**Fix direction**:
- Change the default to an absolute path (`Path(__file__).parent.parent.parent / "aiming_cookie_dev.db"`)
- Or require the deployment layer to set the `DATABASE_URL` environment variable

---

### Medium

#### M-1. After a worker crash, jobs stay stuck in running and are never reclaimed (**not fixed**)

**Files**: `webapp/backend/queue.py:43-47`, `webapp/backend/worker.py:138-177`

**Current state**: after `claim_next` sets `status='running'`, if the worker process crashes (OOM, SIGKILL, power loss), the session stays in `running` forever. `claim_next` only picks `status='queued'` and never goes back for `running` ones. `has_active` counts `running` as active, so that user **can never submit a new job again** (permanent 429).

**Impact**: a single worker crash permanently locks out a user. In real v1 use, OpenCV processing abnormal videos carries crash risk.

**Fix direction**:
- Have `claim_next` also pick up `status='running' AND updated_at < now - 10min` (10min far exceeds a normal analysis of ~160s)
- Or start a scheduled GC
- Or have `has_active` count only "recent" running jobs

---

#### M-2. Analysis tasks have no timeout; a hang stalls the whole worker (**not fixed**)

**Files**: `webapp/backend/worker.py:145-148`, `180-189`

**Current state**: `process_one` **calls `run_analysis` synchronously** inside the event loop (OpenCV + numpy CPU-intensive, ~160s). If `analyze_flicking_fair_summary` hangs indefinitely on `cv2.VideoCapture.read()` due to an abnormal video, the entire worker event loop freezes, `asyncio.sleep(2)` never runs, and new jobs are never claimed.

**Impact**: a single bad video can DoS the entire worker.

**Fix direction**:
- `await asyncio.wait_for(asyncio.to_thread(run_analysis, ...), timeout=600)`
- On timeout, cancel + mark_failed
- `run_analysis` is currently called synchronously and directly; it must first be moved into `to_thread`

---

#### M-3. Sync work in worker process_one blocks the event loop (**not fixed**)

**File**: `webapp/backend/worker.py:138-148`

**Current state**: `process_one` is an async function, but `run_analysis` / `run_report` / `_load_backend` are all synchronous blocking calls running directly on the event loop thread. During them all async tasks (including `asyncio.sleep(2)` in `_run_loop_async`) are blocked.

**Impact**: the worker currently runs only the consumer loop with no other async tasks, so there is no observable harm in practice. But periodic tasks added later, such as health check / metrics / stale-job GC, will be blocked by analysis.

**Fix direction**: `summary, extras = await asyncio.to_thread(run_analysis, ...)`

---

#### M-4. `_estimate_llm_cost_cny` hardcodes DeepSeek pricing and becomes badly inaccurate after switching provider (**not fixed**)

**File**: `webapp/backend/worker.py:109-119`

**Current state**: `¥1/1M input + ¥2/1M output` is DeepSeek pricing. When `LLM_PROVIDER` is set to Anthropic (Claude Sonnet ~$3/1M input) or OpenAI, budget metering is low by tens of times, rendering the freemium budget meaningless.

**Impact**: budget becomes inaccurate after switching provider; it also drifts if DeepSeek raises prices.

**Fix direction**: read the price fields from `providers.json`, or maintain a price table.

---

#### M-5. No rate limiting at all (**not fixed**)

**File**: all of `routes.py`

**Current state**: apart from the one-job-per-user check on `/analyze`, endpoints such as `/sessions/{id}`, `/sessions/{id}/chat` and `/sessions/{id}/video` have no rate limits. Anonymous callers can enumerate session_id at high frequency + pull videos/diagnosis results.

**Impact**: once v1 opens registration, bots can enumerate and drain all user data.

**Fix direction**: add `slowapi` or nginx-level rate limiting. At minimum add per-IP limits on `/sessions/{id}/...`.

---

#### M-6. Video files are not deleted on the success path; disk accumulates without bound (**not fixed**)

**File**: `webapp/backend/worker.py:169-171`

**Current state**: the worker success path keeps the video (needed for playback on the coach page), but there is no TTL / GC / archiving mechanism.

**Impact**: disk fills up over long-term operation. Each session has ~12-100MB of video; 10 sessions per day = 1GB added per day.

**Fix direction**:
- v1 minimal: asynchronously delete video files N days (e.g. 7 days) after the worker finishes
- Or: store video files per session in separate directories, combined with cron cleanup

---

#### M-7. CORS allow_methods=["*"] + allow_headers=["*"] is overly permissive (**not fixed**)

**File**: `webapp/backend/app.py:25-31`

**Current state**: the CORS config allows all methods + all headers + credentials. origin has already been narrowed to an env-variable list (good), but methods/headers are still wildcards.

**Impact**: irrelevant in dev; should be tightened in production.

**Fix direction**: before launch, tighten to `["GET", "POST", "OPTIONS"]` + allowlisted headers.

---

### Low

#### L-1. `_migrate_add_column_if_missing` uses `assert` as SQL injection defense (**not fixed**)

**File**: `webapp/backend/db.py:83-87`

**Current state**: `assert table.isidentifier()` / `assert col_type.upper() in {...}` can be disabled by `python -O`, after which the f-string concatenation is unprotected.

**Impact**: **actual injection risk is zero** — table/col/col_type are all hardcoded literals in `init_schema`, not user input. The assert is purely defense-in-depth.

**Fix direction**: stylistically, replacing `assert` with `if not ...: raise ValueError(...)` is more robust.

---

#### L-2. app lifespan does not close_conn (**not fixed**)

**File**: `webapp/backend/app.py:13-17`

**Current state**: `lifespan` startup calls `init_schema()`, but shutdown does not call `close_conn()`.

**Impact**: in WAL mode committed data will not be lost; at worst the last batch of uncommitted writes is lost.

**Fix direction**: add `await db.close_conn()` after the lifespan's yield.

---

#### L-3. `_reconstruct_diagnosis` is fragile to data structure changes (**not fixed**)

**File**: `webapp/backend/routes.py:109-150`

**Current state**: manually deserializes `CoachDiagnosis`, field by field with `.get(..., default)`.

**Impact**: as the coach package evolves, chat silently breaks.

**Fix direction**: add a `from_dict` classmethod to the dataclass.

---

#### L-4. Budget estimation severely underestimates input tokens for long chat histories (**not fixed**)

**Files**: `webapp/backend/worker.py:109-119`, `webapp/backend/routes.py:193`

**Current state**: the chat pre-check uses `_estimate_llm_cost_cny("", min_output_tokens=500)`, with input_tokens falling back to the default of 2000. But chat_with_coach feeds the **full chat history + diagnosis + KB** to the LLM, so after a long conversation the input easily exceeds 10k tokens.

**Impact**: inaccurate budget (too lenient).

**Fix direction**: during the pre-check, roughly estimate input tokens from the return value of `load_chat_history`.

---

#### L-5. Pre-check skipped when `video.size is None` (**not fixed**)

**File**: `webapp/backend/routes.py:57`

**Current state**: `if video.size is not None and video.size > MAX_VIDEO_BYTES` — if `video.size` is None (e.g. uploads with chunked transfer encoding), the pre-check is skipped.

**Impact**: multipart form uploads have a known size (Starlette sets `.size`), so the actual trigger probability is low. Chunked encoding can be crafted by a malicious client.

**Fix direction**: also reject when `video.size is None`.

---

#### L-6. `_load_backend_or_none` reloads the provider config on every chat (**not fixed**)

**File**: `webapp/backend/routes.py:153-160`

**Current state**: every chat call re-runs `load_backend(LLM_PROVIDER)`.

**Impact**: a single chat LLM call takes 10-30s while loading the config takes <10ms, a negligible share. But if the backend instance has a connection pool, creating a new one every time may leak.

**Fix direction**: cache the backend at module level.

---

## Security in-depth dimensions

### 1. Secrets and sensitive information

#### S-1. LLM API key read from environment variables, no leak path

**File**: `kovaak_tracker/coach/providers.py` (not in this scope, needs confirmation)

**Current state**: the FastAPI code itself does not store the key; it reads from `providers.json` or directly from environment variables. routes.py makes no LLM calls; it only calls `load_backend` on the worker/chat path.

**Risk**: if `providers.json` is tracked by git or written to logs, the key leaks.

**Verification**: need to check whether `providers.json` is in `.gitignore`.

#### S-2. Error logs may leak sensitive information

**Files**: all of `routes.py`, `worker.py`

**Current state**:
- `log.exception("chat_with_coach failed session=%s", session_id)` (routes.py:232)
- `log.exception("analysis failed session=%s", sid)` (worker.py:173)

**Risk**: exception stacks may contain user upload file paths and internal variables.

**Recommendation**: configure logging in production to not output exception details, or sanitize them.

---

### 2. Authentication and sessions

#### A-1. X-User-Id is entirely self-reported by the client, no signature verification

**File**: `webapp/backend/routes.py:42`

**Current state**:
- `x_user_id: str = Header(default="dev", alias="X-User-Id")`
- No signature or token verification of any kind
- `_USER_ID_RE` only guards the character set, not forgery

**Risk**: anyone can impersonate any user_id.

**Recommendation**:
- v1 minimum: add a shared secret (HMAC signature)
- Complete: switch to Clerk session tokens (already planned for slice 3)

---

### 3. Known dependency vulnerabilities

#### D-1. Dependency version check

**Files**: `requirements.txt`, `webapp/requirements.txt`

| Package | Version range | Known CVEs (needs manual verification) |
|---|---|---|
| fastapi | >=0.110 | Need to check latest version (currently 0.115+) |
| uvicorn | >=0.27 | Needs checking |
| aiosqlite | >=0.20 | Needs checking |
| pydantic | >=2.6 | Needs checking |

**Recommendation**: run `pip-audit` or `safety check` before launch.

---

### 4. Command injection risk

#### I-1. No direct command injection path

**Files**: entire codebase

**Current state**:
- No direct command execution such as `os.system` / `subprocess.call`
- `os.path.exists` / `os.remove` / `Path.unlink` only operate on already-sanitized paths

**Risk**: currently no command injection path.

---

### 5. Template injection

#### T-1. No template engine

**Files**: entire codebase

**Current state**: FastAPI uses no template engine and returns JSON or FileResponse directly.

**Risk**: no template injection risk.

---

### 6. Path traversal (already covered)

See C-2.

---

### 7. CSRF

#### CSRF-1. CORS allow_credentials=True but no CSRF token

**File**: `webapp/backend/app.py:28`

**Current state**:
- `allow_credentials=True` allows the browser to send cookies
- But there is currently no cookie-based auth (X-User-Id is a header)

**Risk**: currently no CSRF risk (since there is no cookie auth). Must be re-evaluated after switching to Clerk.

---

### 8. DoS protection

#### DoS-1. Analysis tasks have no timeout (see M-2)

#### DoS-2. No rate limit (see M-5)

#### DoS-3. Video upload size capped at 100MB, but no concurrency limit

**File**: `webapp/backend/routes.py:57-60`

**Current state**: 100MB limit per file, but no global concurrent upload limit.

**Risk**: multiple users uploading simultaneously can fill up the disk.

**Recommendation**: add a global concurrent upload limit (e.g. 5 simultaneous uploads).

---

## worker history_path not wired up

#### W-1. worker.process_one does not pass history_path

**File**: `webapp/backend/worker.py:145-148`

**Current state**:
```python
summary, extras = run_analysis(
    job["video_path"], job["csv_path"],
    cm_per_360=job.get("cm_per_360"), fov=job.get("fov"),
)
# run_analysis only accepts video_path + csv_path + cm_per_360 + fov
# no history_path parameter
```

**Impact**: `kovaak_tracker.coach.progress.build_progress_report` needs `history_path` (a JSONL file) to compute trends. The worker doesn't pass it, so the webapp version of coach cannot use the progress feature.

**Comparison with the coach package**:
- `kovaak_tracker/coach/report.py:build_report`: has a `history_path: str | None = None` parameter
- `worker.py:run_report`: `report = build_report(summary, backend=backend)` **does not pass history_path**

**Fix direction**:
1. Add a `history_path` field to the `sessions` table (storing the JSONL location)
2. `worker.py:run_report` passes `history_path=job.get("history_path")`
3. `coach.report.build_report` persists the history JSONL to disk at the specified path

---

## Verification of yesterday's fixes

| Fix item | Status | Notes |
|---|---|---|
| llm_budget updated_at across days | ✅ Verified | `llm_budget.py:22-28` filters by `date(updated_at)=?` |
| Other 07-07 fixes | ✅ Verified | See yesterday's report §Verification |

**But must-fix #1 IDOR is not fixed** — queue.py does not return user_id, which directly blocks implementing the ownership check.

---

## Top 3 (should be handled before launch)

1. **C-1 IDOR** (**must-fix #1 not fixed**) — queue.py must first be changed to return user_id, then add ownership checks to each endpoint. Once registration opens, the very first real user is affected.

2. **H-1 inconsistent budget accounting** (**not fixed**) — on the chat path, when `reply is None` but the LLM was actually called, the cost is not recorded. Change to "record cost whenever backend is not None".

3. **C-2 + H-2 + H-3 TOCTOU / concurrency** (**not fixed**) — three check-then-act windows (chat budget / analyze single job / path traversal). Add a per-user `asyncio.Lock` for chat; for analyze, wrap check+enqueue in `BEGIN IMMEDIATE`.

---

## Overall security assessment

**One-sentence summary**: **IDOR is the only Critical risk, but queue.py must be fixed first before the ownership check can be implemented; security in depth has clear gaps in the three dimensions of secrets/auth/DoS, but the actual risk is manageable in the v1 single-user dev scenario; once registration opens, IDOR + budget billing + rate limit must all be fixed together.**

**Urgency ranking**:
1. **IDOR (C-1)** — must be fixed before opening registration; blocker: queue.py does not return user_id
2. **budget accounting (H-1)** — fix before the freemium wall goes up in phase B
3. **concurrency TOCTOU (H-2/H-3)** — fix before the freemium wall goes up in phase B
4. **rate limit (M-5)** — add after opening registration
5. **stale job reclamation (M-1)** — required for stable production operation
6. **task timeout (M-2)** — required for stable production operation
7. **CORS tightening (M-7)** — before launch
8. **secret management verification (S-1)** — before launch, confirm providers.json is not committed to git

---

## Pending decisions

- [ ] **IDOR fix priority** — before opening registration (v1), or wait for Clerk (slice 3)?
- [ ] **Whether queue.py returns user_id** — this is the direct blocker for the IDOR fix
- [ ] **freemium timing** — the urgency of fixing the budget billing bug depends on this
