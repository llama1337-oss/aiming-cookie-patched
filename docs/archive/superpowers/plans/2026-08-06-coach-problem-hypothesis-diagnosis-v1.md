# Coach Problem-Hypothesis Diagnosis v1 Implementation Plan

> **Status: active for Tasks 1-5.** On 2026-08-06, Diandian explicitly authorized continuously advancing this feature independently until completion, and requested a simulated conversation once complete.

> **Implementation closeout (2026-08-06):** Code and automated verification for Tasks 1-5 are complete. Real-Provider synthetic TeachingTurns for Static/Dynamic/Tracking/Switching all returned `HTTP 502` at the current endpoint, and the subprocess fallback reproduced the same result for Static; therefore this plan remains active, waiting only on the real-Provider continuous-diagnosis field Gate, and automated passes are not disguised as that Gate being closed.

**Goal:** Reuse the existing Coach loop to compile one or more grounded data observations into a single user problem that is explainable, open to follow-up questions, testable by experiment and revisable, and soft-start Coach after the first completed Analysis.

**Architecture:** Add a new non-persistent deterministic problem compiler; extend the expressiveness of the existing TeachingTurn; upgrade the existing Registry; soft start continues to use context, agent run, message and TeachingSession. The Analysis/Data UI does not display cause hypotheses.

**Tech stack:** Python/FastAPI/SQLite, TypeScript/Node Coach runtime, Next.js/React, JSON Knowledge Registry.

## Frozen Decisions

- Do not add a second Registry, Session, Plan, message, profile or diagnosis store.
- Handle only one main problem at a time; do not combine different families into a total score.
- Body, reading, reaction and equipment can only be revisable candidates, not facts inferred directly from the trace.
- Soft start does not write a user message, is idempotent once per Analysis, and does not advance the TeachingSession before the user answers.
- Peripheral troubleshooting is free, reversible and single-variable first; do not proactively recommend purchases or specific models.

## Task 1 - Active Contracts And Problem Compiler

### Allowed files

- `docs/README.md`
- `docs/superpowers/specs/README.md`
- `docs/superpowers/specs/2026-08-06-coach-problem-hypothesis-diagnosis-design.md`
- `docs/superpowers/plans/README.md`
- this plan
- `webapp/backend/coach_problem_compiler.py`
- `webapp/tests/test_coach_problem_compiler.py`

### Tests first

1. Multiple issues within each supported family can be grouped into the correct functional problem; do not merge across families.
2. Explicit issues still take precedence; otherwise, ordering by repeated support, teachable scenario and priority is deterministic and stable.
3. Output one main problem, bounded evidence, counterexample status, at most three candidates and one discriminating question/experiment.
4. Return `None` when there is no grounded issue, quality is insufficient, or there is only unregistered free text.

## Task 2 - TeachingTurn Integration

### Allowed files

- `webapp/backend/coach_agent_runs.py`
- `webapp/backend/teaching_session_store.py`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/teaching-policy.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/prompts/coach-system.md`
- `webapp/tests/test_coach_agent_runs.py`
- `webapp/tests/test_teaching_session_store.py`
- `webapp/coach-runtime/test/teaching-policy.test.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts`

### Tests first

1. TeachingTurn strictly contains the problem, evidence strength, supporting evidence, counterexample status, candidate causes and one discriminating question.
2. The Provider must not add evidence, upgrade evidence strength, write candidates as causes, or ask multiple questions at once.
3. Existing phase, command, confirmation, prepared item, fallback and retest behavior remain unchanged.

## Task 3 - Knowledge Registry v5 Peripheral Differential

### Allowed files

- `knowledge/coach/registry.v5.json`
- `kovaak_tracker/coach/knowledge_registry.py`
- `webapp/coach-runtime/src/knowledge-registry.ts`
- `webapp/backend/coach_runtime.py`
- `tests/coach/test_knowledge_registry.py`
- `webapp/coach-runtime/test/knowledge-registry.test.ts`
- `webapp/tests/test_coach_runtime.py`

### Tests first

1. v1-v4 historical references remain readable, the default Registry becomes v5, and Python/Node parity passes.
2. Equipment-fit entries require a user report, system latency troubleshooting, a single-variable experiment and a matched retest.
3. Entries explicitly forbid inferring grip, comfort, best mouse, purchase need or specific models from the trace.

## Task 4 - Idempotent Analysis Soft Start

### Allowed files

- `webapp/backend/db.py`
- `webapp/backend/schemas.py`
- `webapp/backend/routes.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_agent_runs.py`
- `webapp/tests/test_db.py`
- `webapp/tests/test_routes_chat.py`
- `webapp/tests/test_coach_agent_runs.py`

### Tests first

1. The v23 migration adds explicit `initiator` and `trigger_ref` to runs, and system runs are idempotent by owner + trigger.
2. Soft start atomically attaches an owned done Analysis; concurrent requests return only the same run.
3. A system run writes zero user messages and at most one assistant message, issues no tools, and does not advance the TeachingSession.
4. Provider unavailability is gated by the caller; Analysis unavailable, no problem, or busy state fail closed.

## Task 5 - Frontend Trigger And End-To-End Verification

### Allowed files

- `webapp/frontend/components/task3/AppShell.tsx`
- `webapp/frontend/components/task6/CoachSidebar.tsx`
- `webapp/frontend/components/task6/CoachPanel.tsx`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/api.test.ts`
- `webapp/frontend/tests/task6-source.test.ts`
- `webapp/frontend/e2e/browser-smoke.spec.ts`
- `docs/PROGRESS.md`
- `docs/superpowers/plans/README.md`
- this plan

### Tests first

1. `ready + done Analysis` expands Coach and calls soft start once; refreshes are made idempotent by the backend, without relying on localStorage as the source of truth.
2. Non-ready, non-done, ordinary pages and invalid Analysis ids do not trigger the call; failure only leaves a recoverable Coach and does not affect Analysis.
3. CoachPanel can pick up the soft-start run and poll/refresh the same message stream, without automatically sending user text.

## Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_coach_problem_compiler.py tests/coach/test_knowledge_registry.py webapp/tests/test_teaching_session_store.py webapp/tests/test_coach_agent_runs.py webapp/tests/test_routes_chat.py webapp/tests/test_db.py webapp/tests/test_coach_runtime.py -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$coachTests = (Get-ChildItem webapp\coach-runtime\test -Filter *.test.ts | Sort-Object Name).FullName
node "--import=$loaderUrl" --test --test-name-pattern="knowledge|teaching|problem|hypothesis" @coachTests
cd webapp\frontend
npm.cmd test
npm.cmd run type-check
npm.cmd run build
cd ..\..
git diff --check
```

Run at least one usable Static/Dynamic/Tracking/Switching sample against the real Provider, checking the proactive first turn, follow-up questions, rejected candidates, single-variable experiments and revised conclusions after retest. Real Tauri/KovaaK/hardware and distribution remain separate Gates.

## Stop Rule

If a problem must be generated from the raw trace, model free text or a cross-family total score; if soft start requires fabricating a user message; if the Provider can write cause facts or bypass confirmation; if the equipment direction cannot stay reversible and non-purchase-first; or if the implementation requires a second store/registry/session/plan, stop immediately and return to review of this contract.
