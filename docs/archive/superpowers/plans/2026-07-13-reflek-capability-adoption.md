# RefleK Capability Adoption — Implementation Plan

> Status: active, but there is currently no executable Task. Tasks 1–6A are complete; frontend consumption for Task 6B remains deferred,
> and any new frontend work must still be explicitly designated by Diandian per the frontend reconstruction plan. The implemented local Benchmark
> backend capability is retained, but does not constitute v1 frontend authorization.
> Upstream assessment: [`../assessments/2026-07-13-reflek-capability-adoption.md`](../assessments/2026-07-13-reflek-capability-adoption.md)
> Dependent specs: [`../specs/2026-07-13-kovaak-run-trace-lifecycle-design.md`](../specs/2026-07-13-kovaak-run-trace-lifecycle-design.md), [`../specs/2026-07-13-analysis-evidence-coach-context-design.md`](../specs/2026-07-13-analysis-evidence-coach-context-design.md)
> This plan does not authorize copying RefleK GPL-3.0 source code; the implementation must be written independently, and the license boundary is reviewed separately.



## Goal

Integrate KovaaK Stats, Performance, Windows Raw Input and optional MP4 uniformly into Aiming Cookie's:

```text
recoverable Run
  → evidence-aware input mode
  → deterministic AnalysisResult
  → History / evidence replay
  → structured Coach context
```

Benchmark, external rank, a standalone Dashboard, updater and cloud trace sync are not part of this plan's P0 implementation; they may only enter a separate plan after the corresponding product contract is approved.

## Frozen Decisions

1. `KovaaKRun` is independent of `Analysis Session`; a Run may have no video and no analysis; an Analysis may reference a Run.
2. The Raw Input canonical record remains relative `dx/dy`, timestamps and buttons; cumulative `x/y` is only a versioned derived trajectory.
3. Raw trace is off by default, Windows-only, gated to the KovaaK process only, and never enters the cloud, ordinary logs or the Coach default context.
4. input-native, multimodal and video-fallback must be explicitly expressed by a versioned result contract, not guessed by the frontend.
5. Stats/Performance/Raw Input/MP4 are different evidence sources; an inference from one source must not be serialized as a measurement of another source.
6. History uses a lightweight list + lazy details; the list does not load full events/trace.
7. Coach reads only stable, structured, user-visible Analysis/Run/History summaries; the raw trace requires separate confirmation and is not sent by default.
8. Without a license review, do not copy RefleK source code, frontend files, assets or large portions of implementation.

## Task 1 — Raw Input and ingestion correctness

### Allowed files

- `webapp/frontend/src-tauri/src/raw_input.rs`
- `webapp/frontend/src-tauri/src/lib.rs`
- `webapp/backend/kovaak_ingest.py`
- `webapp/backend/desktop_runtime.py`
- `webapp/backend/kovaak_run_store.py`
- `webapp/backend/db.py`
- `webapp/tests/test_kovaak_ingest.py`
- `webapp/tests/test_kovaak_runs.py`
- inline `#[cfg(test)]` tests in `webapp/frontend/src-tauri/src/raw_input.rs` only
- `webapp/frontend/src-tauri/src/lib.rs` tests only if needed for the existing command boundary

### Tests first

- after process exit, the trace can still be paired within the ingestion grace period;
- an ingestion failure is not permanently marked emitted, and the next round can retry;
- Stats/Performance pair identity and idempotent completion;
- Run + trace attach crash recovery and orphan reconciliation;
- snapshot write failures are observable;
- Rust/Python golden fixtures are mutually readable;
- snapshot limits, timestamp monotonicity, resource limits;
- the high-rate buffer does not take a full synchronous snapshot on the capture thread.

### Stop rule

- This Task must not modify this plan, the spec or any index, nor mark Proposed as Active on its own;
- requires changing the AnalysisResult schema;
- requires changing Run/Analysis ownership;
- requires defining trace retention/delete while the lifecycle spec is not yet active;
- behavior that can only be decided on a real Windows machine cannot be covered by fixtures/tests;
- requires expanding Allowed files.

## Task 2 — Run / Analysis / evidence contract

> 2026-07-14 Diandian ruling: to close the consistency gap between the real producer and the frozen v2 contract,
> this Task is allowed, without changing Task 3 scientific semantics or Task 4 mode dispatch,
> to modify only `worker.py` / `test_worker.py` to fill in result ownership, version, metric provenance
> and artifact metadata.
> Implementation status: completed (2026-07-14); subsequent Tasks 3–6A are also complete, and there is currently no executable Task.

### Allowed files

- `webapp/backend/contracts.py`
- `webapp/backend/schemas.py`
- `webapp/backend/db.py`
- `webapp/backend/queue.py`
- `webapp/backend/routes.py`
- `webapp/backend/kovaak_run_store.py`
- `webapp/backend/worker.py` only for v2 producer/contract alignment
- `webapp/tests/test_db.py`
- `webapp/tests/test_contracts.py`
- `webapp/tests/test_routes.py`
- `webapp/tests/test_queue.py`
- `webapp/tests/test_worker.py` only for v2 producer/contract alignment
- no spec/index changes by executor

### Tests first

- serialization and reading of the three `AnalysisResult v2` input modes;
- backward compatibility with legacy `analysis_result.v1`;
- Run → Analysis reference owner validation;
- evidence availability/source provenance;
- missing/partial/alignment-failed states;
- the API does not leak arbitrary local paths;
- artifact IDs are stable; moving/deleting a source file shows source unavailable.

### Stop rule

- requires directly defining deletion, retention or sync defaults not decided in the PRD/Architecture;
- requires changing the Coach raw trace boundary;
- requires introducing benchmark/provider identity;
- requires modifying a front-end route without a UI spec.

## Task 3 — Input-native analysis adapter

> 2026-07-14 Diandian ruling: to ensure the Raw trace is not silently swapped to a new version during queuing and retries,
> this Task is additionally allowed to have `kovaak_run_store.py` freeze the trace fingerprint, and to have
> `test_kovaak_runs.py` verify that snapshot contract; it does not change Run/trace ownership,
> retention, deletion or Task 1 lifecycle semantics.
> Implementation status: completed (2026-07-14); subsequent Tasks 4–6A are complete, and there is currently no executable Task.
> 2026-07-15 correctness correction: the worker no longer "validates the path first, then has the parser reopen the path";
> instead it performs one bounded read each of Stats, Performance and Raw trace, validates that set of bytes and passes them directly to
> the bytes parser; only a bytes entry point in `csv_parser.py` and a Raw snapshot bytes decoder are added for this,
> and multimodal visual validation reuses the same Stats object parsed in the native stage, no longer re-reading by path after native
> validation ends. 2026-07-15 further fixed SPARC: the frequency axis of the selected band is normalized by the cutoff
> span, preventing the same profile from drifting with sampling interval; native/video-fallback each write an independent v2
> SPARC metric version, legacy values must not be mixed into trends, and v2 does not trigger the legacy
> `-5.0` absolute threshold before calibration on real data; native also outputs the honestly named
> `trough_depth_ratio` and the downstream-compatible key `submovement_overlap`; both are explicitly the same trough-depth proxy,
> and do not pose as literal temporal overlap. The above corrections do not copy the original Stats/Performance files, nor change
> the ownership, retention or deletion contract. When a frozen source is missing, unreadable or its revision has changed, the worker
> uniformly writes a non-retryable `input_validation / source_unavailable`, no longer misreporting a retryable internal error, and does not
> write absolute paths, underlying exceptions or tracebacks into the error object or ordinary logs; recovery is to resubmit and freeze a new snapshot.

### Allowed files

- `kovaak_tracker/native_flicking_analysis.py` (new)
- `kovaak_tracker/performance_parser.py` only for required event semantics
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py`
- `webapp/backend/kovaak_run_store.py` only for trace snapshot fingerprint
- `tests/test_native_flicking_analysis.py` (new)
- `tests/test_performance_parser.py`
- `tests/coach/test_report.py`
- `webapp/tests/test_kovaak_runs.py` only for trace snapshot fingerprint

### Tests first

- raw `dx/dy` → derived trajectory units and prefix sum;
- stats/performance/raw trace window alignment;
- input-native does not depend on MP4;
- multimodal appends video evidence;
- video-fallback still passes without Raw Input;
- units, sample count, coverage and missing evidence for deterministic metrics;
- do not output targetInference/uncalibrated sensitivity heuristics as facts.

### Stop rule

- requires treating guessed target positions as measurements;
- requires relying on unverified RefleK heuristics as formal diagnoses;
- requires modifying the scientific contract of existing fair metrics without an upstream decision;
- video fallback cannot be preserved.

## Task 4 — Worker mode dispatch

> Implementation status: completed (2026-07-15). The three mode dispatches have been formally accepted per Tests first;
> run-based multimodal / video-fallback stream-verify the managed MP4's SHA-256 + size before CV, after CV but before provider/report, and before terminal write;
> integrity failures are consistently classified as non-retryable
> `input_validation / source_unavailable`, without leaking paths and without sending the summary of a changed video to the provider.
> input-native ignores video entirely; ordinary visual failures in multimodal retain the native result; legacy upload fallback
> and v1/unversioned legacy reads remain available. 2026-07-15 pre-Task correctness correction: the existing run-based path import already freezes MP4 SHA-256 / size / mtime before entering queued,
> verifies that the Analysis managed copy matches the frozen revision,
> writes the fingerprint/checksum into the snapshot/result manifest, and makes a version change at the same path participate in idempotency conflicts;
> on top of this, Task 4 completes the integrity Gate in the worker consumption stage and before external side effects.

### Allowed files

- `webapp/backend/worker.py`
- `webapp/tests/test_worker.py`
- the contract/adapter frozen in Tasks 2/3 may only be consumed, not redefined in this Task

### Tests first

- `input_native` does not read or require MP4;
- `multimodal` retains the native deterministic result first; visual failures only append a warning;
- `video_fallback` continues through the existing MP4 + CSV path;
- for path-based `multimodal` / `video_fallback`, the MP4 revision and managed copy must match;
  on source change, disappearance or partial copy, fail closed, and result/audit do not leak absolute paths;
- fallback does not generate Raw Input provenance;
- all three modes write `analysis_result.v2`; legacy v1 results remain readable.

### Stop rule

- requires changing Task 2's v2 contract or Task 3's scientific semantics;
- requires writing the source path into result/API;
- legacy video fallback cannot be preserved.

## Task 5 — Unified Coach diagnostic context/tools

> **Implementation status: completed (2026-07-15).** `coach_diagnostic_context.v1` is now generated by a single Python
> allow-list projector, and is re-validated at the Python runtime, Pi request, TypeScript tool, SQLite
> write/read and Coach API boundaries; v2 accepts only deterministic metric/comparison, while v1
> retains legacy metric reads with mode fixed to `unknown`. Raw trace, sample/timestamp, paths,
> file/network URLs, credentials, payloads, heuristics and the Benchmark sentinel all fail closed;
> stable Analysis refs are auditable; internal `deleted` is projected as `unavailable` on the Coach wire, while messages and
> canonical context are retained. Final verification: see [`../../PROGRESS.md`](../../PROGRESS.md).

### Allowed files

- `webapp/backend/coach_context.py` (new)
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_engine.py`
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_store.py`
- `webapp/backend/routes.py` / `schemas.py` / `db.py` only for context refs
- `webapp/coach-runtime/src/**`
- `webapp/coach-runtime/test/**`
- `webapp/tests/test_coach_context.py` (new)
- relevant existing Coach tests

### Tests first

- single allow-list projection `analysis_result → coach_diagnostic_context.v1`;
- Python, Pi, tool response and stored context use the same structure;
- raw trace, absolute paths, raw payloads and unverified heuristic sentinels do not enter any Coach sink;
- context schema/version/ref are auditable; after an Analysis is deleted, the ref becomes unavailable and messages are retained.

### Stop rule

- requires sharing raw trace by default;
- requires writing Coach output back into the deterministic AnalysisResult;
- requires introducing Benchmark into the default Coach context.

## Task 6 — History / Run inspector / evidence replay / comparable trends

> **Execution order ruling (2026-07-15):** Diandian requires the formal frontend to be handled last, so this Task is split into
> the backend-only Task 6A and the deferred Task 6B. Completion of 6A does not mean all of Task 6 or the formal History UI
> is complete; 6B remains subject to the prerequisites and re-designation constraints of the frontend reconstruction plan.

### Task 6A — Backend read models and comparability

**Status: completed (2026-07-16).**

> Analysis/Run now use a lightweight list and lazy detail; the list does not return result/summary blobs and does not perform content
> hashing, while detail retains full source revision validation. Analysis trace state comes from the session's frozen
> snapshot; v2/v1/unversioned legacy replay and the video endpoint share the managed-file Gate; trends only
> output values when full deterministic identity, calibration, coverage and alignment all match strictly.
> The final security review also tightened public source digest refs, malformed comparability identity, and detail availability when the
> fingerprint is missing. Final verification: see [`../../PROGRESS.md`](../../PROGRESS.md).

> **Sol execution ruling (2026-07-15):** merely removing `result` from the response model does not constitute a lightweight list;
> Analysis/Run list must use a shared read path that does not read full result/summary blobs. To avoid the route
> and the Coach product command forming two separate implementations, this Task is allowed to modify the shared read-only entry points below. Existing native v2
> metrics also lack the explicit deterministic classification already required by Task 5/this Task, so this Task only performs
> producer/terminal validator alignment; it does not change algorithm values, the AnalysisResult version or scientific thresholds.

#### Allowed files

- `webapp/backend/history_trends.py` (new)
- `webapp/backend/routes.py` / `schemas.py` / `kovaak_run_store.py` only for read models
- `webapp/backend/queue.py` / `coach_commands.py` only for the shared lightweight list/read path
- `webapp/backend/contracts.py` / `worker.py` only to require and emit explicit
  `classification = deterministic` on persisted v2 deterministic metrics
- `webapp/tests/test_history.py` / `test_history_trends.py` (new)
- focused existing `test_routes.py` / `test_kovaak_runs.py` / `test_coach_commands.py` /
  `test_routes_coach.py` / `test_contracts.py` / `test_worker.py` / `test_queue.py` read-model and
  producer-contract tests

#### Tests first

- lightweight Run and Analysis lists, detail lazy load;
- source unavailable / trace quality / input mode are visible;
- the read model distinguishes seekable MP4 from native-only replay without visuals, without faking media capability or returning local paths;
- diagnosis/evidence location via stable refs;
- only same scenario/mode/metric version/unit/calibration/quality are comparable;
- no trend is fabricated when there are fewer than two entries or they are not comparable.

#### Frozen read-model decisions

- the list DTO returns only scalars, stable `analysis:*` / `run:*` refs, scenario/input mode, session frozen
  source availability and frozen trace state; full result, timeline/events, Stats/Performance summary and
  evidence locators are only lazy-loaded by detail;
- Analysis detail locates diagnosis via `analysis_ref + section`, and returns evidence locators per the active spec's
  `evidence_reference` allow-list; it must not return paths, raw samples or fabricated
  trace drop/button/quality data;
- replay capability is `seekable_mp4` only when the source is not `input_native`, the v2 evidence/manifest explicitly declares a managed MP4, and the file
  currently exists; the frozen legacy video-fallback read first validates the available `input_video` in the path-free
  `artifact_manifest.v1` and the current managed file; if an unversioned legacy has no
  manifest, a compatible read is kept only when it is `video_fallback` and the file is in that session's managed workspace;
  `input_native` is `native_only`, everything else is `unavailable`; the video read endpoint uses the same Gate;
- comparability does not adopt the unfrozen `coverage >= 0.8`. A metric must be explicitly deterministic, available,
  with finite full coverage; result evidence coverage must likewise be explicit and complete; alignment must be
  `aligned | not_required`; metric version/unit, non-empty calibration ref, analysis type, scenario
  identity/version and input mode must be identical; any missing item fails closed;
- current video-fallback metric coverage is `null`, so it does not enter formal trends; this Task does not guess its
  coverage, nor modify algorithm output;
- the schema only adds backward-compatible additive read-model fields, adds no database columns, and does not modify deletion/retention.

#### Stop rule

- requires changing deletion/retention semantics;
- requires downloading raw trace or returning it via the API;
- requires modifying frontend files;
- requires adding a standalone Dashboard or leaderboard.

### Task 6B — Frontend History / replay consumption

**Status: deferred.** Do not execute until the frontend reconstruction prerequisites are complete and Diandian re-assigns it.

#### Allowed files

- `webapp/frontend/app/**`
- `webapp/frontend/components/**`
- `webapp/frontend/lib/api.ts` / `types.ts` / `contracts.ts` and focused tests

#### Tests first

- Consume 6A's lightweight list, lazy detail, evidence locator and comparability reason;
- MP4 is seekable; native-only explicitly has no visual replay, never fake one;
- source unavailable / trace quality / input mode and non-comparability reasons are visible;
- Do not duplicate backend comparability, availability or ref semantics.

#### Stop rule

- frontend reconstruction Task 2–5 prerequisites are not complete or not re-assigned;
- Requires changing the 6A read-model contract, deletion/retention semantics, or returning raw trace;
- Requires adding a standalone Dashboard or leaderboard.

## Task 7 — Benchmark / external progress product domain

**Status: backend capability retained; v1 frontend not executed.** Local recording, storage and API already exist; Benchmark
does not enter the v1 official frontend, the default History main flow, or the default Coach context. Any frontend exposure requires a separate spec/Task and explicit authorization from Diandian.

### Frozen decisions

- Benchmark is separate from AnalysisResult/diagnostic prescriptions; do not reuse the RefleK GPL catalog or rank implementation;
- v1 only provides a provider-neutral local record/import contract and does not enable unreviewed online providers;
- Every record must explicitly include provider, provider license note, catalog version, canonical scenario id, metric/unit, observed_at and availability;
- External identity is not connected by default; an opaque external identity ref is saved only with explicit consent;
- Cache states are `available | stale | unavailable`; different provider/catalog/scenario/metric/unit are not comparable;
- Retained as a standalone local backend recording capability; does not enter the v1 official frontend, the default History main flow, or the default Coach context,
  and no global leaderboard is built.

### Allowed files

- `webapp/backend/benchmark_store.py` (new)
- `webapp/backend/db.py` / `schemas.py` / `routes.py`
- `webapp/backend/history_trends.py` only for explicit external comparison
- `webapp/tests/test_benchmark_store.py` (new) and focused route/db tests

### Tests first

- provider/catalog/scenario identity required;
- owner/consent isolation;
- stale/unavailable/offline behavior;
- comparability predicate;
- no Benchmark fields leak into AnalysisResult or default Coach context;
- The API does not expose provider secrets, absolute paths or raw trace.

### Stop rule

- Requires integrating an online provider that has not completed license/security review;
- Requires storing provider keys or Steam credentials;
- Requires adding a leaderboard, cloud trace sync, or default Coach visibility.

## Global Verification Gate

- Python tests, Rust tests, contract tests, frontend type/build checks;
- cross-language codec golden tests;
- no regressions for video+CSV fallback;
- source paths not exposed as business identifiers;
- Windows real-device / high polling-rate verification before release claim;
- `git status --short` must distinguish this work from pre-existing changes;
- every completed Task must report changed files, tests, unrun checks, deviations and remaining risks.
