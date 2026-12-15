# Pi Sidecar + Runtime Hardening — Executable Construction Plan

> **Status: completed (2026-07-12, Task 1–3).**
> **Plain-language goal**: the Coach should not "boot up" again for every chat; tighten the dependency surface.
> **Out of scope**: Desktop installer, full cloud proxy billing, deleting the Python fallback.

## What a Sidecar is (for product / Diandian)

**Sidecar = a small helper process that sits alongside the main service.**

- Main service: Python FastAPI (uploads, analysis queue, chat storage)
- Sidecar: a long-running Node process with the Pi Coach engine already loaded
- During chat: the main service **calls out to the helper next to it**, instead of restarting Node + loading Pi every time

Currently: `subprocess` cold-starts on every turn → slow and brittle.
Goal: the helper stays resident, with either an HTTP or stdio persistent connection; this plan freezes the choice as **local loopback HTTP** (easier to test, better health checks).

## Frozen

1. The Sidecar listens on `127.0.0.1` only, default port `COACH_SIDECAR_PORT=8765`.
2. The contract remains `coach_runtime_turn.v0` (compatible with the current run-turn); path `POST /v0/turn`.
3. Python `run_pi_coach_turn`: prefer the HTTP sidecar; on failure, when `COACH_SIDECAR_REQUIRED=0` (default), it may fall back to a **one-shot subprocess** (transitional), and if that also fails, use the existing Python coach fallback.
4. Startup script: `scripts/run-coach-sidecar.sh` or `webapp/coach-runtime/start-sidecar.ts`.
5. Runtime imports may only resolve from `packages/ai` + `packages/agent`; tests assert that coding-agent is not imported.
6. This plan does not physically delete the coding-agent directory under third_party (to be discussed separately); it only **forbids product-path dependencies** on it.

## Tasks

### Task 1 — Sidecar HTTP server + client

**Allowed:** `webapp/coach-runtime/**`, `webapp/backend/coach_runtime.py`, `webapp/backend/config.py`, `webapp/tests/test_coach_runtime.py`, optionally `webapp/coach-runtime/test/*`

**Implementation:**
- Node: `start-sidecar.ts` starts an HTTP server; `POST /v0/turn` body=turn request, returns turn response; `GET /healthz` → 200.
- Python: `run_pi_coach_turn` first calls the sidecar via `httpx`/`urllib`; timeout reuses the existing config.
- Config: `COACH_SIDECAR_URL` defaults to `http://127.0.0.1:8765`.

**Tests:** mock HTTP success/failure; health; change existing mock subprocess tests to mock HTTP, or keep them as subprocess fallback tests.

**Verify:** `pytest webapp/tests/test_coach_runtime.py -q` + node test if any.

### Task 2 — Startup instructions + import boundary tests

**Allowed:** `webapp/coach-runtime/**`, `docs/PROGRESS.md` (one sentence), `scripts/run-coach-sidecar.sh` (new)

**Implementation:** sidecar startup script; tests: static/dynamic load paths from the coach-runtime entry point must not contain `coding-agent`.

**Verify:** script `--help` or dry-run; related tests green.

### Task 3 — Regression

**Allowed:** minimal fixes for failures + `docs/PROGRESS.md` + check off in plans README

**Verify:** `pytest -q`; `tsc --noEmit`

---

Definition of done: with a key present, start the sidecar + API, and one `/coach` turn does not cold-start node (documenting the manual steps is sufficient).
