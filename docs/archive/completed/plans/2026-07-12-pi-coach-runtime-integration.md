# Pi Coach Runtime Integration — Executable Construction Plan (Line B Thin Slice)

> **Status: active. Diandian authorized starting work on 2026-07-12; system prompt and productization trimming may be changed.**  
> **Goal**: `/coach` conversations go through the **Pi Agent loop** by default; conversation authority remains in SQLite `coach_*`; the old Python `chat_with_coach` serves only as fallback.  
> **Upstream**: assessment CONDITIONAL GO, `docs/superpowers/assessments/2026-07-11-pi-assessment-decision.md`, Spike `spikes/pi-coach-runtime/`, Line A data ownership completed.  
> **Explicitly out of scope (this plan)**: Desktop packaging, trusted SSO, file TTL/quota, browser E2E gate, multiple threads, Pi following upstream upgrades.

## 0. Executor Instructions

Do only one Task at a time. At start, echo back Task / Allowed files / Tests first / Frozen / Stop rule.  
Do not commit/push unless Diandian requests it. Do not rewrite the agent loop. Do not expose coding shell/file tools to the Coach.

---

## 1. Goal (user-perceivable)

```text
User sends a message in /coach
  → FastAPI writes coach_messages(user)
  → Start/invoke Node Coach Runtime (Pi)
  → Pi Agent + Aiming Cookie system prompt + (optional) analysis summary tool/context
  → Via OpenAI-compatible LLM (existing key/env)
  → Return assistant text
  → FastAPI writes coach_messages(assistant)
```

Success criteria:

1. When `COACH_RUNTIME=pi`, primary messages **do not call** `chat_with_coach`;
2. Replies come from the real `@earendil-works/pi-agent-core` `Agent` (loaded from `third_party/pi`);
3. The system prompt is Aiming Cookie Coach copy, editable, and not the coding prompt hardcoded in Pi upstream;
4. No coding tools such as bash/read/write/edit;
5. `COACH_RUNTIME=python` can still fall back to the old path;
6. Deleting an analysis does not lose messages (no Line A regression).

---

## 2. Frozen decisions

### 2.1 Source

| Item | Frozen value |
|---|---|
| Source | `https://github.com/earendil-works/pi.git` |
| commit | `3ea064ea2a0f01965923ce32e1bd17466c502b23` |
| Persisted to disk | In-repo **`third_party/pi/`** (full tree; auditable) |
| Not committed | `node_modules`, build caches |
| Runtime uses only | `packages/ai` + `packages/agent` |
| Removed/disabled by default | coding tools, TUI, CLI main, project trust, arbitrary extension loading, orchestrator in runtime |

If a local checkout already exists, `/tmp/aiming-cookie-pi-assessment` may be used as the copy source, but **its identity must match the commit**; stop if it does not.

### 2.2 Process Boundary

- New product directory: `webapp/coach-runtime/` (Node/TS, **not** the spike directory).
- Python FastAPI invokes via `subprocess` **per conversation turn**:

  ```bash
  node --import <tsx-or-native> webapp/coach-runtime/dist-or-src/run-turn.js
  ```

  stdin/stdout: **one line of request JSON + one line of result JSON** (NDJSON progress optional; the first cut of this plan may require only the final reply).
- **No** long-running daemon in this plan (can be deferred).
- If Pi JSONL is persisted to disk: only in the `webapp` runtime temp directory; it is **not** the canonical conversation; canonical remains `coach_store`.

### 2.3 Request/Response Contract (product v0, not the Spike's placeholder protocol name)

Request `coach_runtime_turn.v0`:

```json
{
  "schema_version": "coach_runtime_turn.v0",
  "run_id": "uuid",
  "user_id": "dev",
  "messages": [{"role": "user|assistant|system", "content": "..."}],
  "analysis_summary": null,
  "system_prompt": "...Aiming Cookie Coach...",
  "model": {
    "base_url": "https://api.deepseek.com",
    "api_key_env": "DEEPSEEK_API_KEY",
    "model_id": "deepseek-chat"
  }
}
```

- `analysis_summary`: Python **serializes into a short text/JSON string** from the deterministic diagnosis of the done session and injects it; Node **does not connect to SQLite directly**.
- `system_prompt`: provided by Python or a runtime default file; **the product may change it**; the Pi coding-agent default system prompt must not be used.

Response:

```json
{
  "schema_version": "coach_runtime_turn.v0",
  "ok": true,
  "reply": "Assistant final text",
  "error": null,
  "notes": []
}
```

Failure: `ok: false`, `error: { category, code, message, retryable }`; the shape just needs to align with existing error conventions.

### 2.4 System Prompt (product-owned, editable)

Default key points (implemented in `webapp/coach-runtime/prompts/coach-system.md` or a `.ts` constant):

- You are the Aiming Cookie aim Coach; speak Chinese, be concise and actionable;
- **Deterministic diagnoses/metrics are the source of truth**; never fabricate numbers or rewrite diagnostic conclusions;
- When there is no analysis context, acknowledge there are no metrics and give general training advice;
- Do not execute code, do not read the user's disk, do not offer shell commands as tools;
- Prescriptions may cite community experience, but must not masquerade as sensor measurements.

### 2.5 Tools

This slice has **at most 1 read-only tool**: `get_analysis_summary`  
- Implementation: return the `analysis_summary` already carried in this turn's request (or "no analysis");  
- **Forbidden**: Node reading video/CSV/DB.  
If stuffing the summary directly into a system message on the first turn also passes tests, the tool may still be registered to prove the Pi tool path, but must not write to the file system as a side effect.

### 2.6 LLM

- `streamFn`: OpenAI-compatible **streaming** chat/completions (or an equivalent API already supported by Pi).
- Key is **read only from environment variables**, never in the repo, never in logs.
- No key / call failure: return ok:false; the Python layer records notes and **may** fall back to python per flag (Task 4 spells out whether default pi failure falls back — frozen as **`COACH_RUNTIME_FALLBACK_PYTHON=1` enabled by default** during preview).

### 2.7 Configuration

| env | Meaning | Default |
|---|---|---|
| `COACH_RUNTIME` | `pi` \| `python` | `pi` (python may be used when testing without a key) |
| `COACH_RUNTIME_FALLBACK_PYTHON` | Whether to fall back on pi failure | `1` |
| `PI_SOURCE_DIR` | Optional override; defaults to repo `third_party/pi` | `third_party/pi` |
| Existing LLM env | DeepSeek, etc. | Same as production |

### 2.8 Licensing

- Keep `third_party/pi/LICENSE`;
- Root or `third_party/pi/PROVENANCE.md` records URL+commit+date;
- This plan **does not produce** a full SBOM/legal conclusion; only technical provenance.

---

## 3. Tasks

# Task 1 — Vendor `third_party/pi` + provenance

## Goal

Persist the Pi source at the frozen commit into `third_party/pi/`, auditable, without node_modules.

## Allowed files

- `third_party/pi/**` (source tree)
- `third_party/pi/PROVENANCE.md` (or `third_party/README.md`)
- `.gitignore` (only if `third_party/pi/**/node_modules` etc. need to be ignored)

## Tests first / evidence

```bash
test -d third_party/pi/.git || test -f third_party/pi/package.json
# If .git is kept: rev-parse must equal the frozen commit
# If .git is not kept: PROVENANCE must hardcode the commit and verify via source files (package version 0.80.6)
node -e 'const p=require("./third_party/pi/packages/agent/package.json"); console.log(p.name,p.version)'
# expect @earendil-works/pi-agent-core 0.80.6
ls third_party/pi/packages/ai third_party/pi/packages/agent
test ! -d third_party/pi/node_modules || (echo 'do not commit node_modules' && exit 1)
```

## Steps

1. Copy from a verified checkout or shallow clone into `third_party/pi` (prefer rsync of source; **do not** bring node_modules).
2. Write PROVENANCE.md.
3. Update `.gitignore`.
4. **Do not** change webapp business logic in Task 1.

## Acceptance

- Commit identity correct; agent package is in the tree; no node_modules; report status and stop.

## Stop

- Checkout commit does not match and cannot be fixed without changing the frozen value.

---

# Task 2 — `webapp/coach-runtime` single Pi turn

## Depends on

Task 1.

## Allowed files

- `webapp/coach-runtime/**` (new)
- May reference but **do not modify** `spikes/pi-coach-runtime/**` (read-only, borrow ideas)

## Tests first

In `webapp/coach-runtime`, use Node test (tsx loader pointing to dependencies already installed in third_party **or** install a minimal devDep in coach-runtime — preferred: local `npm install` in `third_party/pi` **on the dev machine only**, do not commit dirty node_modules beyond the lock; tests use `PI_SOURCE_DIR=third_party/pi`).

Minimum tests:

1. Load the real `Agent` from third_party (identity check).
2. Drive one turn with a fake/local streamFn, returning a non-empty reply (fetch may be mocked).
3. System prompt comes from the product file; assert the coding-agent default prompt string does not appear.
4. Tools list does not contain bash/read/write.

## Implementation

- `run-turn.ts`: read stdin JSON → Agent.prompt → stdout JSON.
- `prompts/coach-system.md` + loader.
- `stream-openai-compatible.ts`: true streaming + injectable mock.
- `package.json`: private package name `@aiming-cookie/coach-runtime`, Node `>=22`.

## Verification

```bash
# Install only locally in third_party/pi or coach-runtime; do not commit node_modules
cd /Users/clickist/Projects/Aiming-cookie
PI_SOURCE_DIR=$PWD/third_party/pi node --import ... --test webapp/coach-runtime/test/*.test.ts
```

## Stop

- Need to change FastAPI / schema / frontend → stop.
- Enabling coding tools → stop.

---

# Task 3 — Python subprocess client

## Depends on

Task 2.

## Allowed files

- `webapp/backend/coach_runtime.py` (new)
- `webapp/backend/config.py` (only COACH_RUNTIME* and path config)
- `webapp/tests/test_coach_runtime.py` (new)

## Tests first

1. Mock subprocess: pi path returns ok reply.
2. subprocess failure / ok:false → raise or structured error.
3. Timeout configurable (default 120s).

## Implementation

- `run_pi_coach_turn(messages, analysis_summary, system_prompt=None) -> str`
- Assemble `coach_runtime_turn.v0`, invoke node run-turn.
- Helper that generates **analysis_summary short text** from the diagnosis object (read-only fields, does not change the diagnosis algorithm).

## Verification

```bash
source .venv/bin/activate
python -m pytest webapp/tests/test_coach_runtime.py -q
```

---

# Task 4 — Wire up `POST /api/coach/primary/messages` (+ session chat compatibility)

## Depends on

Task 3.

## Allowed files

- `webapp/backend/routes.py` (`_execute_coach_chat_turn` and necessary helpers)
- `webapp/tests/test_routes_coach.py`
- `webapp/tests/test_routes_chat.py`
- `webapp/backend/config.py` (if Task3 did not finish the flag)

## Tests first

1. `COACH_RUNTIME=python`: behavior matches production (chat_with_coach may be mocked).
2. `COACH_RUNTIME=pi`: mock `run_pi_coach_turn` is called, `chat_with_coach` is not called.
3. pi fails and fallback=1: falls back to python.
4. Messages are still written to coach_messages.

## Implementation

- Branch on runtime in `_execute_coach_chat_turn`.
- Build the messages list for Pi (including history).
- analysis_summary comes from diagnosis.

## Verification

```bash
python -m pytest webapp/tests/test_routes_coach.py webapp/tests/test_routes_chat.py webapp/tests/test_coach_runtime.py -q
python -m pytest webapp/tests -q
```

## Stop

- Large-scale frontend changes / changing deletion semantics / files outside vendor scope.

---

# Task 5 — Regression + documentation wrap-up

## Depends on

Task 4.

## Allowed files

- `docs/PROGRESS.md`
- `docs/ROADMAP.md` (status only)
- `docs/superpowers/plans/README.md`
- `docs/superpowers/assessments/2026-07-11-pi-assessment-decision.md` (add one sentence: "Line B started / slice complete")
- If failing, minimally fix tests/wiring

## Verification

```bash
python -m pytest -q
cd webapp/frontend && npx tsc --noEmit
```

Optional: with a key, manually run one `/coach` turn (record in PROGRESS; no key does not block).

---

## 4. Product State After Success (plain language)

The Coach brain is swapped to Pi; we manage the prompts ourselves; analysis data is still ours; the old engine can be fallen back to.  
Not yet done: full cloud proxy billing, Desktop sandbox, browser E2E.

## 5. Discretion Confirmed with Diandian (authorized)

- May change the system prompt and summary injection method (tool vs system message), judged by "tests go green + no product iron rule lost".
- May make **minimal** product patches inside `third_party/pi` (must be recorded in the PROVENANCE patch list); prefer not changing upstream and adapting only in `webapp/coach-runtime`.
