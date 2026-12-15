# Flicking Module Progress

> Last updated: 2026-07-12 (Desktop local-first vertical slice implementation, regression and review handoff)

## Current Delivery Compass (2026-07-11)

### Release Verdict

- **Long-term goal**: the complete Desktop hybrid product defined in `docs/PRD.md`, with no scope cuts.
- **2026-07-13 to 2026-07-19**: release only a **flicking-only internal technical preview** in a controlled environment; do not call it the complete product v1.
- **Current status**: complete product v1 is `No-Go`; the internal technical preview becomes `Go` only after all P0 Gates in `docs/ROADMAP.md` §5 are completed.

### Desktop local-first vertical slice (latest this round)

Implementation basis: `docs/archive/frozen/plans/2026-07-12-desktop-local-first-vertical-slice.md`. Sol is responsible for freezing contracts, review and release approval; Terra executors implement per Task. **Code construction and regression are complete, but Gate C has not yet passed acceptance**, because managed video / seek currently has no user-reachable entry point.

**Completed and committed, none pushed:**

```text
9be14e6 feat(desktop-data): add local path import and managed storage
e3ed122 feat(desktop-runtime): add Tauri shell and local runtime lifecycle
3bde07e feat(desktop): connect native import and local media playback
81dcb1d feat(frontend): add governed light and dark themes
0ea354c feat(desktop): add managed storage settings
6df35e3 fix(desktop-runtime): make Tauri shell compile cleanly
73d232c fix(desktop-runtime): exit when shell pipe closes
1c6fc31 fix(desktop-runtime): shut down managed process trees gracefully
8fe841d fix(desktop-security): require launch token for local APIs
```

**Verified capabilities:**

- Desktop native MP4 / CSV path import; source files remain unchanged, and files are copied into the managed App Data session workspace;
- The local Python API + worker are managed by Tauri, with a dynamic loopback port, and the launch token is kept only in memory; in Desktop mode all `/api/` requests require the token, while `/healthz` remains a token-free readiness check;
- After Ctrl-C / shell pipe EOF, Tauri, Next, Python and residual process groups all exit; re-verification shows the ports are no longer listening;
- Managed storage accounting and the delete entry point for done / failed sessions;
- Light / Dark / System tokens and theme controls are wired in;
- Browser transport keeps the relative `/api` and does not attach the Desktop token.

**Latest regression:**

- Python: **295 passed, 3 skipped**;
- desktop runtime integration: **5 passed**;
- Rust / Tauri: `cargo fmt --check`, `cargo check --locked --all-targets`, `cargo test --locked --all-targets` (**4 passed**), `cargo clippy --locked --all-targets -- -D warnings`;
- frontend: `npm run type-check`, `npm test` (**2 passed**), `npm run build`;
- Coach runtime: **8 passed**;
- `git diff --check` and `git diff --cached --check`.

**Process audit:**

- No orphaned Playwright, Playwright Chromium, ChromeDriver, Tauri, Desktop Python runtime or Next processes, and no 3000 / 8000 listeners;
- The user's normal Google Chrome was not terminated; the existing `chrome-devtools-mcp` processes are all direct subtrees of the current Codex and are not orphans;
- Old Playwright temporary profiles / artifacts held by no process were found; they have not been deleted without authorization.

#### Outstanding review issues (to discuss next session; not an indication they are fixed)

**High**

1. **Gate C managed video / seek is unreachable for users**: `sessions/[id]/coach/page.tsx` currently redirects to the global `/coach?analysis=<id>`; `CoachView.tsx`, which contains `convertFileSrc`, `<video>`, seek and timestamp locking, is not rendered by any page, and Report has no player either. Need to decide whether to put the player in Report, restore the session-scoped Coach, or add a video workspace to the global Coach.
2. **An import crash may get permanently stuck in `uploading`**: the DB row is created first, so a crash during copying leaves an active session that blocks subsequent imports; the existing stale lease recovery only covers `running`. Need to freeze the contract for stale timeout, startup recovery, failure status, and temporary workspace + atomic rename.
3. **Deletion order lacks rollback-capable file semantics**: the managed workspace is permanently deleted before the DB transaction commits; if a later Coach reference / DB operation fails, the database can roll back but the files cannot be recovered. Need to decide on tombstone rename, post-commit cleanup, rollback restoration and startup reconciliation.

**Medium**

1. The Desktop CSV native picker does not auto-parse FOV the way the Browser upload flow does; it currently usually sends the input box default `103`, and the backend only falls back to the CSV when `fov=None`.
2. If the Python runtime crashes after READY, Tauri `RuntimeState` may still return the cached stale base URL / token; there is no restart or fatal-state strategy yet.
3. `AIMING_COOKIE_DESKTOP_TOKEN` is inherited by the Coach Node subprocess; it should be removed after Python reads it, or explicitly filtered when creating the subprocess environment.

**Low**

1. Browser-native `<video src>` cannot attach the identity header of the current `apiFetch()`; under trusted reverse proxy / non-default user mode, cookies, signed URLs or a controlled media transport are needed.

#### Decisions to freeze first in the next session

1. Where managed video / seek lives in the redesigned information architecture; frontend visuals have been explicitly deferred to a full redo in the next phase, and no partial visual patches are made this round;
2. The `uploading` crash recovery and session workspace atomic persist-to-disk contract;
3. The tombstone / transaction / reconciliation contract for deletion;
4. The source of truth for Desktop CSV FOV;
5. Pick one of three after a runtime crash: automatic restart, fatal UI, or on-demand rebuild;
6. The minimal implementation for isolating the launch token from the child process environment.

#### Known release blockers (not part of this fix)

- Next static frontend / package strategy; Python runtime bundling / distribution;
- `project_root()` depends on the compile-time source path by default, and the default Python does not auto-select `.venv`;
- `bundle.active: false`, official brand icon, installer, signing / notarization, updater;
- Windows CI / process lifecycle tests and Windows Job Object; complete Xcode / bundle toolchain;
- The current frontend visuals need a full redesign in the next phase.

#### Workspace handoff

- The Desktop commits above are local only, **not pushed**; this progress update has not been committed yet either;
- This change only modifies `docs/PROGRESS.md`;
- The following are user workspace changes that existed before this round, not modified and not staged: `output/frame_errors.csv`, `output/metrics.json`, `.firecrawl/`, `DESIGN.md`, `FPS Aiming Theory Evolution.md`, `aiming-theory-compendium.html`, `macos-vibrancy-style-pack/`.

### Prior Web / Coach capability baseline

**Verified**:

- Repo-wide single entry point: **274 passed, 2 skipped** (2026-07-12 coach-startup-ux Task 4 regression, `.venv`);
- Verified separately: core **116 passed**; `webapp/tests` **158 passed, 2 skipped** (including `test_coach_runtime_status`, health/auth, browser skeleton skip, E2E_VIDEO skip);
- Repo real MP4 + Stats CSV E2E: upload → enqueue → worker → CV → deterministic report → done has passed;
- frontend production build has passed (2026-07-12);
- **Pi assessment/Spike completed**: `spikes/pi-coach-runtime/` 21 tests; assessment ruled **CONDITIONAL GO** (`docs/superpowers/assessments/2026-07-11-pi-assessment-decision.md`).
- **Line A persistent Coach data ownership**: schema v2, `coach_store`, deletion that does not cascade-erase messages, `/coach` API+page, related pytest — **completed** (Task 1–5).
- **Line B Pi Coach runtime thin slice (Task 1–4 code + Task 5 regression)**:
  - `third_party/pi/` vendored (frozen commit + `PROVENANCE.md`);
  - `webapp/coach-runtime/` single Pi turn (product system prompt, no coding tools, Node tests);
  - `webapp/backend/coach_runtime.py` subprocess bridge + `coach_runtime_turn.v0`;
  - `POST /api/coach/primary/messages` (and session chat compatibility) defaults to **`COACH_RUNTIME=pi`**; on failure, **`COACH_RUNTIME_FALLBACK_PYTHON=1`** falls back to `chat_with_coach`;
  - **Sidecar (`2026-07-12-pi-sidecar-and-runtime-hardening.md` Task 1–3)**: loopback HTTP `POST /v0/turn` + `GET /healthz`; `run_pi_coach_turn` prefers the sidecar, with optional subprocess fallback; `./scripts/run-coach-sidecar.sh`; `webapp/coach-runtime/test` **8 passed** (import boundary + sidecar server);
  - **Not done**: full cloud proxy billing, Desktop sandbox, full browser E2E release gate; with a key, it is still recommended to manually log one real-machine `/coach` turn (not mandatory for this Task).
- **Coach structure hardening (`2026-07-12-coach-structure-hardening.md` Task 1–3 + Task 4 regression)**:
  - schema **v3**: `legacy_chat_message_id`, single `migrate_session_legacy_messages`, idempotent migration;
  - `delete_session`: **single transaction** (lock → migrate → mark refs → delete rows; file deletion still happens after commit);
  - **`coach_engine.py` + `coach_service.py`**: Pi/Python engines and single-turn orchestration moved out of routes; `COACH_RUNTIME` + fallback behavior matches current tests;
  - **`routes.py` about 572 lines** (the large coach if pi/python block has been moved out; target <600 achieved).
- **Session workspace + streaming upload (`2026-07-12-session-workspace-streaming-upload.md` Task 1–3)**:
  - `{DATA_ROOT}/sessions/{id}/` workspace; `delete_session` does `rmtree` after commit;
  - `/api/analyze` streams writes in chunks, aborting on limit exceed and cleaning up the session + directory;
  - When below `MIN_FREE_DISK_BYTES` (default 500MB, `MIN_FREE_DISK_BYTES` env), upload returns **507** with explicit wording and is not enqueued.

- **Preview operable (`2026-07-12-preview-ops-health-identity-e2e.md` Task 1–4)**:
  - `GET /healthz`, `GET /readyz` (DB + configured sidecar);
  - With `TRUST_PROXY_USER=1`, only `X-Forwarded-User` / `Remote-User` are trusted (`webapp/backend/auth.py` + pytest);
  - `webapp/tests/test_browser_smoke.py` Playwright skeleton (skips without playwright/Chromium; optional `BROWSER_E2E_FRONTEND_URL`);
  - `docs/deployment-guide.md` §5.1 liveness/identity/sidecar notes.

**Web / internal technical preview blockers** (the Desktop slice does not automatically pass these Gates):

1. Automatic TTL, full quota/orphan governance and productized active deletion are still missing (workspace + streaming upload + directory deletion + low-disk threshold have landed);
2. Preview/production only holds with `TRUST_PROXY_USER=1` + a trusted reverse proxy; local dev can still use `X-User-Id`;
3. No supervisor or structured logs; browser E2E is only a skeleton (skips when Playwright is not installed), not a full release gate;
4. Desktop shell, local runtime and native import vertical slice have landed; installer, signing, updates and release bundling are still incomplete;
5. With an LLM key, a real-machine `/coach` turn is **not mandatory acceptance for this Task** (no key does not block; with a key, it is recommended to manually log one entry in this file).

### Current execution order

1. Line A / Line B thin slice / structure hardening — **completed**.
2. 2026-07-12 Web / Coach queue (sidecar, workspace upload, preview ops, coach startup UX) — **completed**.
3. `2026-07-12-desktop-local-first-vertical-slice.md` — **construction and regression complete, Gate C not passed, awaiting the review decisions above**.
4. Frontend visual redo — **next phase; first discuss information architecture and `DESIGN-cursor.md` / token governance; no partial patches on the current code**.
5. **P1 / P2**: see Roadmap.

### 2026-07-12 Handoff

- **Sidecar in plain words**: a persistent little Node helper attached beside the main service, with Pi already loaded inside; chat calls it instead of restarting Node every turn.
- **Sidecar manual acceptance (with LLM key)**: `./scripts/run-coach-sidecar.sh` → set `COACH_SIDECAR_URL` → one API `/coach` turn, confirming there is no per-turn node cold start (logs/latency).
- **Recommended for local dev**: `./scripts/dev-up.sh` (sidecar + API); open separate terminals for the worker + `cd webapp/frontend && npm run dev`.
- **coach-startup-ux**: **completed** (runtime-status API + UI banner).
- **Browser skeleton (optional)**: `pip install playwright && playwright install chromium` → `pytest webapp/tests/test_browser_smoke.py -v`.

### Execution model tiers

- **Can be handed to weaker models (when a precise plan exists)**: pytest collection, health/readiness, small-scope regression tests, default routing or UI empty states after rules are frozen.
- **Can be implemented, but a strong model must freeze the contract first**: session workspace, streaming upload, artifact deletion, lack of automatic TTL/orphan/quota, structured logging, browser E2E.
- **Strong-model rulings/planning only**: Pi source inclusion and productization edit boundaries, Coach schema/migration/legacy data compatibility, trusted owner boundary, quota/low-disk thresholds, Web/Desktop roadmap.

Fast/executor may only execute one explicit Task from an approved plan. Before starting, it must echo back the Task, Allowed files, Tests first, Frozen decisions and Stop rule; stop immediately if the code is inconsistent with the plan, scope needs to expand, tests cannot run, or a new schema/default/migration decision arises. On completion, report changed files, verification commands, checks not run, deviations and `git status`; never automatically proceed to the next Task.

### Document responsibilities

- `docs/PRD.md`: source of truth for product goals, full scope and phases;
- `docs/ARCHITECTURE.md`: system boundaries, data contracts and evolution order;
- `docs/ROADMAP.md`: release definition, P0/P1/P2, 2–4 week roadmap and Gates;
- This file: current status and the historical R&D record below;
- `docs/design-system.md`: frontend visual governance.

## History

The day-by-day R&D log from 2026-06-27 to 2026-07-10 has been moved to `docs/archive/history/PROGRESS-2026-06-27-to-2026-07-10.md`. That archive is for traceability only and does not inform current decisions.