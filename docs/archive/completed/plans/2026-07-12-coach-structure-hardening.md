# Coach Structural Hardening — Review P0 Refactor Blueprint

> **Status: active. Authorized by Diandian on 2026-07-12 (follow-up to code-review Request Changes).**  
> **Goal**: keep behavior unchanged as far as possible; eliminate the engine branching and fake diagnosis in routes; make deletion atomic; harden migration idempotency.  
> **Out of scope**: Pi daemon, vendor trimming, major frontend changes, trusted identity, file TTL.

## 0. Executor Instructions

Do only one Task at a time. Echo back Task / Allowed / Tests first / Stop. Do not commit/push. Do not expand into frontend IA.

---

## 1. Goal

```text
routes.py          → only parse HTTP + call service + build response
coach_service.py   → single-turn conversation orchestration (budget, DB persistence, engine, notes)
coach_engine.py    → Protocol + PiEngine + PythonEngine + fallback
coach_store.py     → persistence; single migrate entry point + idempotent legacy id
queue.delete_session → single transaction: lock → migrate → mark refs → delete
```

Success: full-repo pytest green; `COACH_RUNTIME=pi|python` and fallback behavior match current tests; deletion still preserves coach messages.

---

## 2. Frozen decisions

1. **Do not change** external API paths or main JSON field names (`/api/coach/primary*`, session chat).
2. `CoachTurn` input: `messages: list[{role,content}]`, `analysis_summary: str|None`, `user_message: str`. The Python engine may internally construct a diagnosis from the summary/empty; **routes no longer construct `_empty_coach_diagnosis`**.
3. Fallback: `COACH_RUNTIME=pi` and Pi fails and `COACH_RUNTIME_FALLBACK_PYTHON` is truthy → PythonEngine.
4. `delete_session`: complete validation + migrate + mark + delete rows within one `BEGIN IMMEDIATE`; file deletion still happens after commit.
5. Schema: `coach_messages.legacy_chat_message_id INTEGER` nullable; `UNIQUE(legacy_chat_message_id)` or a `UNIQUE` partial index where not null; `user_version` **2 → 3**.
6. Merge migrate: keep only `migrate_session_legacy_messages(conn|None, session_id)`; full migration loops over it.

---

## 3. Tasks

# Task 1 — Schema v3 + single migrate entry point + legacy id

## Allowed

- `webapp/backend/db.py`
- `webapp/backend/coach_store.py`
- `webapp/tests/test_db.py`

## Tests first

1. init reaches user_version=3, with a `legacy_chat_message_id` column.
2. Migrating the same chat_messages row twice does not duplicate it (via legacy id).
3. Upgrading an old v2 DB to v3 is idempotent.

## Implementation

- TARGET_USER_VERSION=3; ALTER to add column + unique constraint (SQLite: unique index on legacy_chat_message_id WHERE NOT NULL).
- Rewrite migrate to use legacy id; remove the duplicated ensure/migrate branching logic (ensure becomes a thin wrapper).

## Verify

```bash
python -m pytest webapp/tests/test_db.py -q
```

---

# Task 2 — delete_session single transaction

## Depends on

Task 1.

## Allowed

- `webapp/backend/queue.py`
- `webapp/backend/coach_store.py` (only: migrate/mark accept a passed-in conn, no individual commits inside the transaction)
- `webapp/tests/test_queue.py`
- `webapp/tests/test_history.py` (if deletion tests fail)

## Tests first

Keep/strengthen: deleting done preserves coach messages; legacy migrated first; queued rejected; cross-user rejected.

## Implementation

- `coach_store` functions accept a `conn` parameter; `commit=False` within an external transaction.
- `delete_session` single-transaction path.

## Verify

```bash
python -m pytest webapp/tests/test_queue.py webapp/tests/test_history.py webapp/tests/test_db.py -q
```

---

# Task 3 — CoachEngine + coach_service; slim down routes

## Depends on

Task 2.

## Allowed

- `webapp/backend/coach_engine.py` (new)
- `webapp/backend/coach_service.py` (new)
- `webapp/backend/routes.py` (keep only HTTP adaptation)
- `webapp/backend/coach_runtime.py` (only if the engine needs a minor signature change)
- `webapp/tests/test_routes_coach.py`
- `webapp/tests/test_routes_chat.py`
- `webapp/tests/test_coach_runtime.py` (if needed)

## Tests first

Existing runtime branch tests must remain green:

- python path
- pi path mock
- pi failure fallback
- primary + session chat write to coach_messages

## Implementation

```python
# coach_engine.py
class CoachEngine(Protocol):
    def complete(self, turn: CoachTurn) -> str: ...  # or async

def get_engine() -> CoachEngine:  # reads config, wraps fallback
```

```python
# coach_service.py
async def run_chat_turn(...) -> CoachChatResult:
    # budget, append user, engine.complete, append assistant, cost
```

- routes: `post_coach_primary_message` / session `chat` only build the turn and call the service.
- **Delete** the large if pi/python block in `_execute_coach_chat_turn` within routes; delete the externally exposed empty diagnosis construction (may move to PythonEngine as private).

## Verify

```bash
python -m pytest webapp/tests/test_routes_coach.py webapp/tests/test_routes_chat.py webapp/tests/test_coach_runtime.py webapp/tests -q
```

## Stop

If routes.py is still >600 lines and coach logic has not been moved out → not done. Goal: coach orchestration is not in routes.

---

# Task 4 — Regression + docs

## Allowed

- `docs/PROGRESS.md`
- `docs/superpowers/plans/README.md`
- On failure, make minimal test fixes

## Verify

```bash
python -m pytest -q
cd webapp/frontend && npx tsc --noEmit
```

---

## 4. Explicitly Out of Scope

- Do not delete third_party coding-agent (separate plan)
- Do not change the Coach UI
- Do not introduce a daemon
