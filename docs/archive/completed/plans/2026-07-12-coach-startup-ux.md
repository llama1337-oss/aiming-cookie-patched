# Coach startup experience — engine starts with the app + UI status

> **Status: completed (Task 1–4, 2026-07-12). Diandian 2026-07-12: start the Coach service on launch to avoid blank cold-start chat.**

## Frozen

1. **dev default**: `scripts/dev-up.sh` starts the sidecar first, then the API (configurable to only print the worker/frontend commands).
2. **API**: `GET /api/coach/runtime-status` →
   `{ "ok": true, "runtime": "pi"|"python", "sidecar": "up"|"down"|"n/a", "ready_for_fast_path": bool, "message": "..." }`
3. **UI `/coach`**: after mount, poll runtime-status (2s, at most N times or until ready); a banner explains the status; sending is not hard-disabled (the slow path is still usable), but the **sending copy distinguishes** "Engine starting..." vs "Coach thinking...".
4. Desktop auto-launch is out of scope for this plan; no schema changes.

## Tasks

### Task 1 — runtime-status API + tests
Allowed: health or routes, schemas optional, tests

### Task 2 — scripts/dev-up.sh + one line in README
Allowed: scripts/, webapp/README.md, a short section in deployment-guide

### Task 3 — CoachClient status banner + copy
Allowed: frontend coach + api.ts + types

### Task 4 — Regression
pytest + tsc; PROGRESS / plans README
