# P0 Min History — Executable Work Plan

> Status: Completed (Tasks 1–2 implemented by subagents; main agent review + integration verification passed)  
> Upstream: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`  
> Execution rules: one Task at a time; main agent reviews; never do trends/export/auth on the side
>
> **2026-07-11 ruling**: The delivery of this plan is the minimal History scope for internal preview P0; trends/comparison are moved to P1. The persistent Coach data ownership migration has been promoted to preview P0, but it must go through a new implementation plan after the Pi assessment/Spike; this file must not continue to modify chat/schema.
>
> ## 0. 2026-07-10 PRD Override Notes (historical facts retained; do not continue implementing from this)
>
> The completion records for Tasks 1–2 still describe the minimal History delivery at that time; it is **not** the final deletion or Coach contract under the new PRD. The new PRD overrides the following old decisions:
>
> | Historical decision in the original plan | Currently valid contract | Follow-up handling |
> |---|---|---|
> | On session deletion, `DELETE chat_messages WHERE session_id` | Deleting an analysis must not cascade-delete Coach conversations/long-term memory | **Internal preview P0**: the replacement Coach migration plan written after the Pi adoption assessment/Spike eliminates the session-bound chat dependency; the old persistent plan is frozen. |
> | queued/running can also be deleted | queued/running cannot be deleted; only done/failed can be deleted | The current implementation and newly added regression tests have been tightened per the new PRD; Section 2 of this plan is kept only as a historical record. |
> | session is the parent of chat | A Coach relationship may reference 0~N analyses; an analysis is not the parent of a session | To be redone by the replacement Coach migration plan after the Pi adoption assessment; the old Tasks must not be executed. |
>
> Therefore, never copy deletion/chat logic from this file's old "Frozen decisions" or Task 1 implementation notes. The new sources of truth for implementation are the PRD, the persistent Coach product migration boundary, and the replacement implementation plan yet to be written after the Pi assessment.

## 1. Goal (Product)

> This section retains the delivery goal of the minimal History, but deletion semantics follow the 2026-07-11 ruling; the chat cascade deletion in the original implementation is not the currently valid contract.

Users can:

1. See their own analysis list (with status: done / failed / running / queued);
2. Click a done item to enter the existing report page;
3. Delete only done/failed analyses and their inputs/artifacts; Coach messages and the long-term profile are retained, and related analysis references become deleted/unavailable.

**Already exists, not redone**: `done` is already written to SQLite `sessions`; `GET /sessions/{id}` + report/coach pages already exist. Chat is currently still session-bound and must be fixed by the replacement Coach migration plan for preview P0; do not continue implementing it in this plan.

**Out of scope for this cut**: trend comparison, export/import, automatic TTL cleanup, login, major visual overhaul, JSONL dual-write.

## 2. Frozen decisions

| Item | Value |
|---|---|
| Canonical store | Existing SQLite `sessions` (no new history table) |
| List scope | All sessions under the current `X-User-Id`, **newest→oldest** `created_at DESC, id DESC` |
| List fields | `id, status, created_at, finished_at, attempts, max_attempts, llm_cost_cny` + optional summary `summary_label` |
| `summary_label` | When done, taken from result `deterministic.diagnosis.profile.label` (if present), otherwise null; the list API does **not** return the full result |
| Deletion semantics | Hard-delete the session row; `DELETE chat_messages WHERE session_id`; best-effort delete of `video_path`/`csv_path` files; a file that no longer exists does not count as a failure |
| Deletion permission | Owner only; cross-user 403; nonexistent 404 |
| Non-deletable | None — queued/running/failed/done can all be deleted (personal use; deleting running abandons the task) |
| Open report | Frontend links to the existing `/sessions/{id}/report` (done); failed → `/sessions/{id}` processing page; running/queued → `/sessions/{id}` |
| Trends | **Not done** |
| user_version | Stays at 1, no migration |
| Visuals | Reuse `globals.css` tokens; minimal list, no new design system |

## 3. API

```text
GET  /api/sessions
     → { "sessions": [ SessionListItem, ... ] }

DELETE /api/sessions/{id}
     → { "deleted": true, "id": <int>, "files_removed": ["video"|"csv", ...] }
```

`SessionListItem`:

```json
{
  "id": 1,
  "status": "done",
  "created_at": "2026-07-10T12:00:00Z",
  "finished_at": "2026-07-10T12:03:00Z",
  "attempts": 1,
  "max_attempts": 3,
  "llm_cost_cny": 0.0,
  "summary_label": "Insufficient deceleration type"
}
```

Time wire format is consistent with the existing SessionStatus (`...Z`).

## 4. Tasks

### Task 1 — Backend list + delete

**Allowed files**

- `webapp/backend/queue.py` or `webapp/backend/db.py` (pick one for list/delete data access; `queue.py` recommended, same module as session)
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- `webapp/tests/test_queue.py` and/or `webapp/tests/test_routes.py` (creating `webapp/tests/test_history.py` is allowed)

**Tests first (exact names)**

```text
test_list_sessions_empty
test_list_sessions_newest_first_owner_only
test_list_sessions_omits_full_result
test_list_sessions_summary_label_from_profile
test_delete_session_removes_row_chat_and_files
test_delete_session_404
test_delete_session_forbidden_other_user
test_delete_running_session_allowed
```

**Implementation notes**

- `list_sessions(user_id) -> list[dict]`
- `delete_session(session_id, user_id) -> dict` (verifies owner)
- Delete files with `os.remove` best-effort (consistent with the existing regenerable temp policy); record `files_removed`
- Delete chat first, then the session (FK)
- Preferably the list SQL does not `SELECT result` in full; if the label is needed, `SELECT result` is allowed but the response must not return the result field

### Task 2 — Frontend History page + API client

**Allowed files**

- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/app/history/page.tsx` (new)
- `webapp/frontend/app/page.tsx` (only add a "History" entry link, minimal change)
- `webapp/frontend/app/sessions/[id]/page.tsx` (optional: link to history from the failed/done area, minimal)
- `webapp/frontend/app/sessions/[id]/report/page.tsx` (optional: back-to-history link)

**Requirements**

- `/history` list: status, time, summary_label, click through to report/processing, delete button (confirmation may use `window.confirm`)
- Refresh the list after deletion
- Empty state: "No analysis records yet" + link to upload `/`
- Use design tokens; no new dependencies; `npm run build` passes

### Task 3 — Integration gate

**Allowed**

- Only fix omissions introduced by this plan (with main agent approval)

**Verification**

```bash
.venv/bin/python -m pytest webapp/tests -q
.venv/bin/python -m pytest tests -q
cd webapp/frontend && npm run build
```

## 5. Stop conditions

- Requires creating a parallel history table or changing Domain Core
- Requires doing trends/export
- Requires bumping `user_version` or a destructive migration
- Tests require changing files outside Allowed and this cannot be resolved within scope

## 6. Completion

Each Task reports in §17 style: changed files, verification, deviations, relevant git status lines. Proceed to the next Task only after main agent review.
