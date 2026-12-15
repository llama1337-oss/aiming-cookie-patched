# 2026-08-20 Architecture Maintainability and Test Debt Review

> **Status: read-only review snapshot, not a current contract.** This document records the findings of a 2026-08-20 inspection of the current code's actual architecture, coupling hotspots and test debt. Product scope is governed by `PRD.md`, the system contract by `ARCHITECTURE.md`, and current status by `PROGRESS.md`. This document does not constitute implementation authorization; fix decisions are approved separately by Diandian.

## 1. Scope and Method

- Scope: `webapp/backend/`, `webapp/coach-runtime/`, `webapp/frontend/`, `kovaak_tracker/`, `webapp/frontend/src-tauri/`, checked against `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md`.
- Method: parallel read-only scouts inspecting by domain + the main session re-reading the code to verify key evidence item by item. All line numbers are facts as of the inspection date, not "what they should be".
- Excluded: items already fixed and committed in the previous batch before 2026-08-20 (Coach dropped replies, raw bad buffer isolation + monitor health restart, CV hypothesis set grab/retrieve, run list batch count, process_one no longer recovering on every job).

## 2. Actual Runtime Topology (Compared Against Docs)

```text
Tauri
  ├─ Capture Coordinator / Raw Input / WGC replay buffer (Rust)
  ├─ Python Analysis runtime (loopback FastAPI + worker, same process)
  │    Run    = runs/{id}/meta.json + run-owned evidence (kovaak_run_store)
  │    Session= sessions/{id}.json (queue holds lease/claim/terminal result)
  │    Progressive disclosure = analyses/{session_id}/ (analysis_output)
  │    CV executes isolated in the visual_worker_process child process
  └─ Node Coach sidecar (Pi AgentHarness, loopback)
       Direct to UI; read/ls/write @ app-data
       product commands mostly native; only analysis creation calls out to Python
       session = conversations/--coach--/*.jsonl (Pi JsonlSessionRepo)
```

Conclusion: the five responsibility-domain boundaries (Domain Core / Local Analysis Runtime / Coach Agent Runtime / Client Surfaces / Online Surfaces) are broadly consistent with `ARCHITECTURE.md` §1.1; this round of doc governance has aligned the §5 Coach contract (restricted fs tools, materialized knowledge retrieval) with the implementation.

## 3. Maintainability Debt (Backed by Code Evidence, Unfixed)

### 3.1 worker god module + circular dependency (highest priority)

- `worker.py` 3416 lines, `kovaak_run_store.py` 2138 lines, `routes.py` 1219 lines, `visual_signals.py` 3803 lines.
- `worker_family_analysis.py:162/303` and `visual_worker_process.py:75/84/129` reversely do `from . import worker` / `from .worker import _parse_frozen_stats_for_visual, run_visual_preprocessing` — the Domain/Runtime dependency direction is required to be one-way, but in practice it is a cycle.
- Symptom: after splitting files they still call each other's `_` private symbols, which amounts to "splitting files without splitting boundaries".

### 3.2 Store facade breached

- `analysis_service.py:93` calls `kovaak_run_store._get_analysis_count_for_run`; `queue.py` / `analysis_output.py` directly call private symbols such as `run_store._load_run`, `file_store._sanitize`, `evidence_store._artifact_file` (recorded by BackendArchScout).
- `kovaak_run_store.py` re-exports projection/evidence/codec private symbols, and the projection module in turn calls back into run_store `_*` — module boundaries are blurred, a pseudo-split.

### 3.3 Domain private symbols imported directly by Runtime

- `analysis_service.py:261-264`: `from kovaak_tracker.scenario_profiles import _FAMILY_BASELINE_LIMITATIONS, _family_baseline_resolution`. The Domain's stable public surface is bypassed.

### 3.4 Frontend hand-written mirror schema

- `lib/types.ts` 1294 lines, `lib/contracts.ts` 984 lines, hand-mirroring the Python `analysis_result.v2` / session / run shapes; `lib/api.ts` uses `(await res.json()) as T` throughout with no runtime validation. Drift is unprotected when the backend schema changes.
- `lib/contracts.ts` embeds English backend string → Chinese display mappings (DIAGNOSIS/LIMITATION, etc.), creating a dual-source risk against the `metric_definitions.py` single-source-of-truth principle.

### 3.5 The Coach confirmation surface is fake

- `agent-runs.ts:559-566`: `decideConfirmation` always does `return null` (comment "Confirmations are not used in the file-based architecture").
- But the HTTP route `/v1/confirmations/:ref/decision` and the frontend `CoachConfirmationV1` type still exist; `FORBIDDEN_TOOL_NAMES` in `contracts.ts:13-16` contains `read/write` yet has zero references across the repo.
- The `ARCHITECTURE.md` §5.1 contract requiring confirmation for inferential consequential operations is still in place — the gap between implementation and contract has been recorded in PROGRESS; the contract was not changed.

### 3.6 Leftover dead paths

- `tool_bridge.v1` is still in the turn contract and validateBridge, the product path does not pass a bridge (bridge=null on the agent-runs path), and commands not covered by the bridge fail outright — a misleading dead branch.
- `contracts.ts` `FORBIDDEN_TOOL_NAMES` (containing read/write) contradicts the implemented fs tools, with zero references.

## 4. Test Debt (Backed by Code Evidence)

### 4.1 Scale of source assertions

- The frontend `*-source` series measures **644** `assert.match|doesNotMatch` assertions (`task6` 199, `task3` 135, `task5` 133, `task7` 46, `task4` 35, etc., actual counts via `grep -c` on 2026-08-20).
- Pattern: locally copied `async function source()` ×9 files; pinning JSX identifiers, CSS literals, Chinese copy, exact selectors, negative dead symbols (`CoachSidebar`).

### 4.2 Most rigid files

1. `task6-source.test.ts` ~199 pins: Coach/Settings/CSS/copy/fixture self-tests
2. `task5-source.test.ts` ~133 pins: standalone Analysis page components — the route already does `redirect("/history")` (`app/analysis/*/page.tsx`), the components are not mounted, so it tests an unmounted implementation
3. `task3-source.test.ts` ~135 pins: AppShell/onboarding implementation details
4. `coach-runtime/test/teaching-policy.test.ts`: the entire TeachingTurnContract contract, while the product path is already `teaching/session.json`
5. `coach-runtime/test/knowledge-registry.test.ts`: locks down the v1–v5 historical registry bodies, while the current materialized path is v8

### 4.3 Contract changed but still testing the old IA

- `analysis-auto-teach.test.ts:53-56` pins the AnalysisWorkspace live done→event; the main path is the AppShell list transition.
- `task4-source.test.ts:45` positively asserts the `data-coach-open="true"` CSS, while `task3-source` forbids `data-coach-open` and AppShell has no such attribute — testing dead CSS.
- `e2e/interaction-polish.spec.ts` still does `goto /analysis/42` + coach-open localStorage (old IA).
- `test_worker.py:2153+` still patches `recover_stale_jobs` in multiple places in process_one scenarios — boilerplate coupling (the contract itself is already aligned, see `:1167`).
- `test_capability_contracts.py:720-773` still tests `/api/tasks`, while the frontend has already redirected the Tasks page.

## 5. Suggested Fix Priorities (Not Executed)

1. Break the `worker` ↔ `worker_family_analysis` ↔ `visual_worker_process` cycle: expose a set of stable child-process/family APIs and forbid `_` private imports.
2. Tighten the `kovaak_run_store` facade: consolidate projection/evidence/codec private symbols, with callers going through public functions.
3. Frontend: delete the mirrors related to the retired Analysis page (task5 page-level); for schema drift, first add startup/CI contract validation, then consider code generation; do not do it all in one step.
4. Coach: delete the `/v1/confirmations` fake surface and `FORBIDDEN_TOOL_NAMES`, or restore the confirmation implementation — pick one, no dual track.
5. Tests: keep source tests only for routing/security negatives; convert UI to behavior tests; delete the whole task5-source page, the TeachingTurn dual track, and shrink the knowledge historical registry tests into a migrate smoke test.

## 6. Doc Governance Completed in the Same Batch as This Review (Separate Commit)

- Archived `2026-08-13-architecture-rewrite.md` → `archive/completed/plans/`; `docs/README.md` no longer marks ARCHITECTURE as historical reference.
- `ARCHITECTURE.md` §5 aligned: restricted app-data file tools, materialized knowledge index retrieval, managed state goes through product commands.
- `DEVELOPMENT.md` code entry points add `webapp/coach-runtime/`, `knowledge/`, `analysis_output.py`, `capture_coordinator.rs`, and remove the nonexistent `provider_store.py`.
- `PROGRESS.md` records the 2026-08-20 doc snapshot; PRD unchanged; the product conflict between PROGRESS "Stats from before installation are not imported" and ARCHITECTURE/ROADMAP "can be imported as historical Runs" was not reopened in this review.
