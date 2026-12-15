# Persistent Coach Data Ownership — Executable Construction Plan (Line A)

> **Status: active. Diandian authorized starting work ASAP on 2026-07-11.**  
> **Scope**: canonical Coach data ownership + deletion semantics + minimal `/coach` entry point + legacy chat migration.  
> **Out of scope**: Pi `third_party` vendor, Node sidecar, new agent loop, cloud auth, billing, tracking, Desktop.  
> **Upstream**: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/superpowers/specs/2026-07-10-persistent-coach-design.md`, `docs/superpowers/assessments/2026-07-11-pi-assessment-decision.md`.  
> **Explicitly not executed**: `docs/archive/retired/plans/2026-07-10-persistent-coach-migration.md`.

## 0. Executor Start Command

After receiving **a single Task number** from Diandian, first echo back verbatim:

```text
Task: <number + title>
Depends on: <completed Task>
Allowed files: <list each one>
Tests first: <exact tests>
Frozen decisions: see §2; must not re-choose schema/default/deletion semantics
Stop rule: source/tests don't match, scope expansion needed, or new architecture decision → stop immediately
```

Do only one Task at a time; stop after completion, do not automatically proceed to the next Task, do not commit/push unless Diandian requests it.

---

## 1. Goal

```text
user
  └─ coach_threads (primary, one per user)
       ├─ coach_messages (authoritative source for conversation)
       └─ coach_analysis_refs (0..N; can be deleted)
```

After success: deleting a `done/failed` analysis **no longer** runs `DELETE FROM chat_messages`; Coach messages and relationships are retained; references display as deleted; the user can continue chatting from `/coach` (with or without analysis context).

## 2. Frozen decisions (apply to all Tasks)

### 2.1 Schema: `PRAGMA user_version` 1 → 2

```sql
CREATE TABLE IF NOT EXISTS coach_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'primary',  -- only 'primary' in this phase
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, kind)
);

CREATE TABLE IF NOT EXISTS coach_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL,
    role TEXT NOT NULL,                    -- user | assistant | system
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    trace_json TEXT,
    legacy_session_id INTEGER,             -- migration source; may be NULL
    FOREIGN KEY (thread_id) REFERENCES coach_threads(id)
);
CREATE INDEX IF NOT EXISTS idx_coach_messages_thread
    ON coach_messages(thread_id, id);

CREATE TABLE IF NOT EXISTS coach_analysis_refs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER NOT NULL,
    analysis_session_id INTEGER,           -- sessions.id; id trace can be retained after deletion
    status TEXT NOT NULL DEFAULT 'active', -- active | deleted
    attached_at TEXT DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT,
    FOREIGN KEY (thread_id) REFERENCES coach_threads(id)
);
CREATE INDEX IF NOT EXISTS idx_coach_refs_thread
    ON coach_analysis_refs(thread_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_refs_thread_session_active
    ON coach_analysis_refs(thread_id, analysis_session_id)
    WHERE status = 'active' AND analysis_session_id IS NOT NULL;
```

- Reject silent downgrade from `user_version > 2` (follow existing pattern).
- Do **not** add run/event/tool tables in this plan.
- Legacy table `chat_messages` is retained; after migration it is read-only for compatibility, and new authoritative writes go to `coach_messages`.

### 2.2 Deletion semantics

`delete_session(session_id, user_id)`:

1. Verify owner; `queued/running` → cannot be deleted (existing behavior).
2. `DELETE FROM chat_messages WHERE session_id=?` is **forbidden**.
3. Mark all `coach_analysis_refs` with `analysis_session_id = session_id` and `status='active'` as `deleted`, writing `deleted_at`.
4. Delete the session row and input files such as video/csv (existing file cleanup logic retained/tightened, do not expand TTL scope).
5. Do **not** delete `coach_messages` / `coach_threads`.
6. If rows still exist only in legacy `chat_messages` and have not been migrated: the migration Task guarantees a migrate-then-delete path; on delete, if unmigrated legacy messages are found, first migrate them into the primary thread and then delete the session (to prevent data loss).

### 2.3 API (minimal)

| Method | Path | Behavior |
|---|---|---|
| GET | `/api/coach/primary` | Return/lazily create primary thread + messages + refs (including deleted summaries) |
| POST | `/api/coach/primary/messages` | body: `{ content, analysis_session_id? }`; chatting works even without an analysis |
| POST | `/api/coach/primary/attach` | body: `{ analysis_session_id }`; idempotently attach a done analysis |
| GET/POST | `/api/sessions/{id}/chat` and coach | Compatibility: map to primary + optionally attach that session |

Owner: continue using the existing `X-User-Id` preview boundary (trusted identity is a separate plan; this plan does not upgrade auth).

### 2.4 Runtime

- Still call `kovaak_tracker.coach.agent.chat_with_coach`.
- With an active ref whose session still exists and is `done`: inject that analysis's deterministic diagnosis (existing logic).
- No usable analysis: state explicitly that there is no metric context; must not fabricate.
- Deleted ref: must no longer inject that analysis's result/paths/video.

### 2.5 Minimal frontend

- Add a `/coach` page: message list + input + refs chips (active / deleted).
- Report "Deep dive with Coach" → `/coach?analysis=<id>` (opened after attach).
- Legacy `/sessions/[id]/coach` may redirect or be a thin wrapper to `/coach?analysis=<id>`.
- **Do not build** multiple threads, trends, major IA changes, or a new visual system.

### 2.6 Migration

On startup or explicitly via `migrate_legacy_chat_messages()` (logic invoked once after `init_schema` v2, idempotent):

1. For each `session_id` that appears in `chat_messages`, resolve `sessions.user_id`.
2. Ensure that user has a primary thread.
3. Insert into `coach_messages` in `chat_messages.id` order (populating `legacy_session_id`); skip if the same legacy mapping already exists.
4. Create `coach_analysis_refs` for that session (session still exists → active; if session no longer exists → deleted).
5. Do **not** physically DROP `chat_messages` in this plan.

## 3. Tasks

# Task 1 — Schema v2 + repository primitives

## Goal

`user_version` 1→2; three tables; get-or-create primary thread; message append/load; ref attach/mark-deleted; legacy migration function skeleton (testable).

## Depends on

None.

## Allowed files

- `webapp/backend/db.py`
- `webapp/tests/test_db.py`
- Only if a helper needs to be exported: `webapp/backend/coach_store.py` (new)

## Tests first

In `webapp/tests/test_db.py` (or a new test in the same directory), write these first and have them fail:

1. `init_schema` from v1 → v2, three tables exist, `user_version=2`.
2. Re-init on v2 is idempotent.
3. `user_version=3` is rejected.
4. `get_or_create_primary_thread(user)` is unique.
5. append + load messages in id order.
6. attach ref is idempotent; status/deleted_at after mark deleted.
7. Legacy migration: old `chat_messages` → `coach_messages`; repeated calls do not duplicate.

## Implementation

Implement per §2.1–2.6; the queue changes for deletion semantics are left to Task 2.

## Verification

```bash
source .venv/bin/activate
python -m pytest webapp/tests/test_db.py -q
```

## Acceptance

- [ ] All the above tests green
- [ ] Only Allowed files changed
- [ ] Report `git status --short` and then stop

## Stop

Expanding into routes/queue/frontend; or table structure changes that don't match §2.1.

---

# Task 2 — New delete_session semantics

## Goal

Deleting an analysis does not delete Coach messages; refs → deleted; unmigrated legacy is migrated first.

## Depends on

Task 1.

## Allowed files

- `webapp/backend/queue.py`
- `webapp/tests/test_queue.py`
- `webapp/tests/test_history.py` (if it covers deletion)
- Store files already created in Task 1 (call only, do not change schema)

## Tests first

1. With coach_messages + active ref, delete done session → session gone, messages still present, ref deleted.
2. queued/running still cannot be deleted.
3. With only legacy `chat_messages`, delete → messages appear in coach_messages, session deleted.
4. Cross-user forbidden.

## Verification

```bash
python -m pytest webapp/tests/test_queue.py webapp/tests/test_history.py -q
```

---

# Task 3 — Coach HTTP API

## Goal

`/api/coach/primary`, messages, attach; session chat/coach compatibility mapping.

## Depends on

Task 2.

## Allowed files

- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- `webapp/tests/test_routes_coach.py`
- `webapp/tests/test_routes_chat.py`
- store files (call)

## Tests first

1. GET primary lazily creates.
2. POST message without analysis.
3. POST message + analysis (done, owner matches).
4. attach is idempotent; a deleted analysis cannot serve as active context.
5. Legacy session chat writes go into the primary thread.

## Verification

```bash
python -m pytest webapp/tests/test_routes_coach.py webapp/tests/test_routes_chat.py -q
```

---

# Task 4 — Frontend `/coach` + Report entry point

## Goal

Minimal `/coach` UI; Report deep-dive navigation; legacy session coach compatibility.

## Depends on

Task 3.

## Allowed files

- `webapp/frontend/app/coach/**` (new)
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/app/sessions/[id]/report/ReportView.tsx`
- `webapp/frontend/app/sessions/[id]/coach/**` (minimal redirect/wrapper change)
- `webapp/frontend/app/history/**` (if linking to coach is needed, minimal)

## Tests first

```bash
cd webapp/frontend && npx tsc --noEmit
```

Write a manual acceptance checklist into the PR description: open `/coach`, send a message without analysis, attach from report.

## Verification

```bash
cd webapp/frontend && npx tsc --noEmit && npm run build
```

---

# Task 5 — Full-repo regression + documentation wrap-up

## Goal

Full-repo pytest; update PROGRESS/ROADMAP to check off data ownership; confirm Line B is still awaiting a plan.

## Depends on

Task 4.

## Allowed files

- `docs/PROGRESS.md`
- `docs/ROADMAP.md` (status checkboxes only, do not change priority definitions)
- `docs/superpowers/plans/README.md`
- Test fixes if regression fails: only files related to the failure; stop and report before expanding

## Verification

```bash
python -m pytest -q
cd webapp/frontend && npx tsc --noEmit
```

---

## 4. Explicitly not doing

- Pi vendor / sidecar / new event protocol
- Trusted SSO replacing `X-User-Id`
- Full file TTL/quota lifecycle
- browser E2E gate
- tracking, payments, Desktop

## 5. Success criteria (Line A complete)

1. After deleting a done analysis, primary thread messages remain and the ref is deleted.
2. `/coach` can chat without an analysis; can attach undeleted analyses.
3. Legacy chat is not lost.
4. Full-repo pytest green; frontend build passes.
5. Line B still has its own separate entry point; do not pretend the runtime has already been taken over by Pi.
