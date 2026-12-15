# Complete Coach Analysis and Evidence Context v1 - Implementation Plan

> **Status: active.** On 2026-07-20, capture integration and pre-activation documentation governance were completed; Diandian approved activation and authorized continuing from Task 1 onward. Still execute only one Task at a time, and obey Allowed files, Tests first, frozen decisions and Stop rule.
> **For executor:** implement only the explicitly authorized Task; obey Allowed files, Tests first, frozen decisions and Stop rule.
> Dependent spec: [`../specs/2026-07-20-complete-coach-analysis-context-design.md`](../specs/2026-07-20-complete-coach-analysis-context-design.md)
> Related specs: [`../specs/2026-07-13-analysis-evidence-coach-context-design.md`](../specs/2026-07-13-analysis-evidence-coach-context-design.md), [`../specs/2026-07-14-versioned-coach-knowledge-registry-design.md`](../specs/2026-07-14-versioned-coach-knowledge-registry-design.md), [`../specs/2026-07-17-automatic-run-capture-design.md`](../specs/2026-07-17-automatic-run-capture-design.md)

**Goal:** Turn Run-owned Raw, Stats, Performance and optional MP4 into traceable analysis covering static/dynamic clicking, tracking and target switching, and use bounded evidence tools to drive the Coach, profile, training plan and retest loop.

**Architecture:** First unify time and scenario semantics, then keep high-frequency full time series in private derived artifacts; each aim family uses an independent analyzer to produce a ProcessedEventTable covering all analysis units, unified MetricRecord/EvidenceSegment, and deterministic candidate diagnoses. By default the Coach receives within-budget complete normalized Run facts, an action-table catalog and safe summaries, and through the existing owner-scoped product-command bridge performs fixed exact, sorting, filtering, aggregation, co-occurrence, temporal and counterexample analysis over the full processed rows, before forming the final teaching explanation.

**Tech Stack:** Python 3.9, FastAPI, SQLite/app-owned workspace, existing Pi TypeScript runtime, OpenCV/NumPy/Pandas, JSON schema, pytest/Node tests.

---

## 1. Current implementation facts

- The production worker only has a static flicking producer; the fact that the `analysis_type` storage field accepts strings does not mean tracking/switching are wired up.
- `kovaak_tracker/tracking.py`, `analysis.py` and `advice_tracking.py` are candidate/legacy implementations and must not be used directly as v2 producers.
- The Coach already has allow-list context, the Knowledge Registry and the owner-scoped `run_product_command` bridge; new evidence queries should reuse this channel.
- The production Training Plan is a safe persistence command; the deterministic planning logic in the legacy `coach/planning.py` is not connected to the current product main path.
- Capture closeout commit `b8c8502` has been integrated via a normal Git merge, preserving the implementation and evidence of `time_alignment.v2`, Run window persistence, Capture Coordinator/Finalizer and lifecycle repair.
- After the merge, the worker snapshot still does not freeze and pass a CanonicalTimeWindow; the native analyzer re-resolves the source, and the legacy duration path still contains end-inclusive compatibility. Stats/Performance parser presence/order, midnight crossing, per-weapon, multi-payload and timestamp validity are also still Task 1 deltas; correctness must be fixed first, before expanding analyzers.
- The capture implementation and verification are the baseline for Task 1; this plan only fixes the listed correctness deltas and does not redo or roll back capture capabilities that are already closed.

## 2. Global frozen decisions

1. The Coach does not receive Raw, full private signal arrays, internal event payloads that have not passed the allow-list, MP4, frames, paths or any arbitrary query language; a complete, typed, field-allow-listed ProcessedEventTable is not among the forbidden items.
2. The Coach may receive the complete CanonicalRunFacts under the current schema, a catalog/within-budget compact index of the complete processed event table, and may, within budget, use fixed operations to query all processed rows, the whole-run/segment outcome timeline and normalized events; raw CSV/protobuf/private parser/analyzer payloads must never be passed off as these facts.
3. Once the user enables the Coach and selects a Provider, L1-L3 bounded context/tool results may be sent to that Provider as ordinary Coach turn data, with no per-Run consent; not sending L0 is a cost/volume/consumability boundary, not a sensitive-data classification.
4. The Coach queries restricted evidence through the existing product-command bridge; no new arbitrary data channel is created.
5. In v1, MP4 is consumed only by the local deterministic preprocessor; the Coach references EvidenceSegments, and the user plays local clips in the UI.
6. Not letting the Coach read video at present is a capability/cost boundary, not a permanent ban; future vision models must have a separate versioned, explicitly authorized, clip-scoped contract.
7. Scenario hash is the formal identity; name heuristics must not drive family-specific diagnosis.
8. Static clicking, dynamic clicking, tracking and switching each have their own analyzer; they share the schema but do not share unvalidated thresholds.
9. Movement aiming stays outcome-only when there is no player movement telemetry.
10. Uncalibrated metrics may be used for distributions, self-baselines and matched comparisons, but must not have absolute health lines hard-coded.
11. By default each user question gets 1 primary EvidenceSegment and at most 2 supplementary clips; this is a cap on explanation/video-playback references, not a cap on the number of actions visible to the Coach.
12. Measured/derived values, events, times, sources, quality and limitations are immutable facts; deterministic diagnoses/prescriptions are candidate observations and initial rankings. The Coach may accept, downgrade or reject candidate explanations based on supporting evidence, counterexamples, history and knowledge, but must never recompute formal metrics or write hypotheses as measurements.
13. All schema, metric, scenario, analyzer, alignment and knowledge references must be versioned and replayable.

## 3. Execution order

```text
Pre-activation upstream reconciliation/activation (not an executable Task)
  -> Task 1 canonical time
  -> Task 2 scenario profiles
  -> Task 3 signal/evidence artifacts
  -> Task 4 bounded Coach evidence queries
  -> Task 5 static clicking migration
  -> Task 5A processed event tables and Coach synthesis authority
  -> Task 6 visual numerical preprocessing
  -> Task 6A validated outcome association repair
  -> Task 10R cross-family knowledge research prerequisite (completed 2026-07-22)
  -> Task 10 minimum knowledge/diagnosis coverage
  -> Task 7 dynamic clicking
  -> Task 8 tracking
  -> Task 9 target switching
  -> Task 11 profile/plan/retest loop
  -> Task 12 integrated release gates
```

The Task 10R research prerequisite is complete, but it does not replace Task 6's code and real visual-quality Gate. Task 6A first completes the versioned association contract among Stats outcomes, Raw clicks and reviewed visual tracks, and fixes kill/first-damage semantics; without an accepted rule/profile it continues to fail closed. Task 10 can formally pass its Gate only after Task 6/6A are complete, and it is a prerequisite for Tasks 7, 8 and 9; it first fills in minimum knowledge coverage for definition/scope/limitation and prescription/verification. Tasks 7, 8 and 9 can then be developed separately, but changes to shared contracts or worker dispatch must be merged serially with separate regression runs; multiple executors must never edit the same file at the same time.

## Pre-activation governance record - completed 2026-07-20

### Purpose

The capture branch has been integrated via a normal Git merge; the architecture/documentation governance session has written the complete Coach launch goal confirmed by Diandian back into the primary-responsibility sources of truth, resolved the conflict between the original PRD's "v1 flicking-first / tracking later" and the new goal, and completed spec/plan activation. This section only retains the activation audit record and is not a repeatable plan Task.

### Reconciliation scope

- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/ROADMAP.md`
- `docs/PROGRESS.md`
- `docs/frontend-uiux-design.md`
- `docs/README.md`
- `docs/superpowers/specs/2026-07-20-complete-coach-analysis-context-design.md`
- `docs/superpowers/specs/2026-07-17-automatic-run-capture-design.md`
- `docs/superpowers/specs/2026-07-13-analysis-evidence-coach-context-design.md`
- `docs/superpowers/specs/2026-07-13-coach-product-commands-explanations-provider-design.md`
- `docs/superpowers/specs/2026-07-14-versioned-coach-knowledge-registry-design.md`
- `docs/superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md`
- `docs/superpowers/specs/README.md`
- `docs/superpowers/plans/2026-07-13-coach-productization-provider-management.md`
- `docs/archive/completed/plans/2026-07-13-frontend-product-reconstruction.md`
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md`
- `docs/superpowers/plans/README.md`

### Acceptance

- The PRD clearly states the launch scope, phase commitments and the movement aiming outcome-only boundary;
- PRD/Architecture clearly state that L1-L3 is ordinary Provider Coach context, with no added per-Run consent; the L0 boundary is explained by cost/volume/consumability.
- Architecture freezes data ownership, dependency direction, the Evidence Broker and the current/future video boundary;
- The Roadmap gives the real order of the capture Gate and downstream Tasks;
- Progress only records the implementation/verification snapshot at the time and does not copy long-term contracts;
- Spec/plan index status, backlinks and documentation entry points are consistent.
- The automatic capture spec and CanonicalTimeWindow are consistent on the primary/secondary relationship for Stats exact anchors, Performance identity checks and source precision; it is made explicit whether the old contract is revised or superseded by the new active contract.
- The active Analysis/Coach spec's ban on "complete raw CSV/performance payload" is narrowed precisely to a ban on L0 raw carriers/private parser payloads, while allowing complete allow-listed CanonicalRunFacts, a paginated exact timeline and normalized events; the two active specs must never reach opposite conclusions on Coach data permissions.
- Active Coach commands, Knowledge, and frontend UI/UX spec/plan each give a conclusion of "revised, superseded by the new contract, or kept compatible"; conflicts between the complete Coach and the old rule that Raw can enter context via ordinary confirmation, the flicking-only UI and old knowledge coverage are cleared.
- Provider onboarding only needs to clearly list the L1-L3 field categories the current version will send and the L0 forbidden items; per the ordinary Coach context rule already signed off by Diandian, no per-Run consent or new sensitive-data state machine is added.
- The merged `time_alignment.py` and worker/snapshot are checked item by item against Task 1; already completed steps are marked/removed from the plan and must not be reimplemented, nor may capture verification be rolled back.

### Completed review steps

1. [x] The capture worktree was integrated via a normal Git merge, with commits from both sides preserved.
2. [x] PRD/Architecture/Roadmap and this spec completed layered reconciliation; product/stable contracts are written only into the corresponding primary-responsibility documents.
3. [x] This spec's hard budgets, scope and future vision extension have been reviewed.
4. [x] Diandian approved moving the spec/plan from proposed to active and authorized continuing from Task 1 onward.
5. [x] Link, status, conflict-marker, diff and regression checks were included in this integration verification.

### Verify

```powershell
rg -n "complete-coach-analysis-context|Status: active|Status: proposed" docs
git diff --check
git status --short
```

### Activation stop rule - closed

- The capture commit, upstream scope, documentation ownership and activation authorization are all closed; if these conditions arise again in the future, work must stop again rather than reusing this record to bypass governance.

## Task 1 - Canonical Challenge time window

### Purpose

Fix the correctness gap where the exact Stats start point does not reach the worker analyzer, so that Raw, MP4, Stats, Performance, events and all analyzers consume the same `[start, end)` window.

### Allowed files

- `kovaak_tracker/csv_parser.py`
- `kovaak_tracker/performance_parser.py`
- `kovaak_tracker/time_alignment.py` (the canonical file after the capture branch merge)
- `kovaak_tracker/native_flicking_analysis.py`
- `webapp/backend/kovaak_run_store.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py`
- `tests/test_csv_parser.py`
- `tests/test_performance_parser.py`
- `tests/test_time_alignment.py`
- `tests/test_native_flicking_analysis.py`
- `webapp/tests/test_kovaak_runs.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_contracts.py`

### Tests first

- When Stats `Challenge Start` contains `.797`, the snapshot/result preserves millisecond precision and all sources use the same zero;
- When Stats time-of-day exists alone, UTC is not fabricated; the date mapping to the Performance epoch is verified only when the fixture provides an explicit, versioned local-to-UTC mapping. Within Stats, `23:59:59.xxx -> 00:00:00.xxx` uses a 24-hour unwrap to obtain a positive challenge-relative time, but it is still not called UTC;
- Performance and Stats anchors being consistent, slightly different, conflicting or missing each have a stable status/warning;
- A 60-second window uses `[0, 60000)`; Raw/events on the boundary are neither duplicated nor out of bounds;
- The regression test for the native analyzer's current `<= end_ms` first fails, then is changed to end-exclusive;
- High-polling samples within the same millisecond preserve record order;
- Synthetic 118 click events and 118 Stats shots are not reduced to 117 due to offset;
- The Stats per-weapon aggregate row parses `Weapon/Shots/Hits/Damage Done/Damage Possible`, and must never copy values that come after empty-delimited header columns and do not exist in the row as weapon facts;
- A valid Performance event allows only one `oneof` payload; when the same event contains multiple known payloads, v1 must reject it, and must not keep the current lossy "later overwrites earlier" behavior or split it on its own;
- The Performance parser saves known field presence for header/profile/event, distinguishing source explicitly writing `0/0.0/""/[]` from a missing wire field; when this cannot be distinguished, it must not be marked complete;
- A Performance event missing a timestamp or with no payload at all is rejected; a future event with only an unknown payload is omitted from the L1 record and marked source detected + timeline partial, but its top-level index slot is kept; each accepted record saves an immutable `source_event_index`, and duplicate timestamps are still output stably in source order;
- Observability of unknown Performance fields is explicitly detected/none/not-observable; while the parser currently skips them silently, it must not claim there are no unknown fields;
- Performance float32 timestamps must be finite and non-negative; canonical ms is fixed as `floor(float32_seconds * 1000 + 0.5)` over non-negative values, while preserving the source-native value. After quantization only `[0, duration_ms)` is accepted; NaN/Infinity, negative values, the end boundary and out-of-window records go into an explicit error/partial policy;
- Retries consume the same frozen CanonicalTimeWindow and do not re-read drifting source files.

### Implementation steps

1. Write synthetic sub-second, midnight-crossing, end-exclusive, per-weapon and multi-payload regression fixtures, first proving the current path fails or is lossy.
2. Fix the Stats/Performance parsers: preserve source-native precision, known-field presence and source record order, parse per-weapon aggregates, reject invalid/missing-field events, and expose provable unknown-field observability.
3. Freeze the Stats/Performance observed anchors and the selected CanonicalTimeWindow in the Run snapshot.
4. Have the worker explicitly pass the frozen window to the analyzer; remove the production path where the analyzer independently selects an anchor internally, and uniformly use `[start, end)`.
5. Project alignment/coverage/warnings into AnalysisResult v2; unknown/failed fail closed.
6. Run regression on current static flicking metrics and Run ingestion.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_csv_parser.py tests/test_performance_parser.py tests/test_time_alignment.py tests/test_native_flicking_analysis.py webapp/tests/test_kovaak_runs.py webapp/tests/test_worker.py webapp/tests/test_contracts.py -q
```

### Stop rule

- The merged `time_alignment.py` contract conflicts with this spec and cannot be resolved via a compatibility adapter;
- Stats wall-clock lacks timezone/locale evidence, requiring UTC to be guessed;
- The capture clock or capture coordinator needs to be modified;
- Real discrepancies cannot distinguish source clock error from parser bugs.
- The mapping between Stats time-of-day and Performance UTC cannot be explained without guessing the date/timezone.

## Task 2 - Versioned ScenarioProfile registry

### Purpose

Establish a hash-first, human-reviewed, fail-closed scenario taxonomy so the worker can select the correct analyzer, with unknown items degrading to outcome-only.

### Allowed files

- `docs/superpowers/specs/2026-07-20-complete-coach-analysis-context-design.md` only for the approved empty-manifest/fail-closed transition amendment
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md` only for the matching Task 2 contract/Allowed-files amendment
- create `knowledge/scenarios/schema.v1.json`
- create `knowledge/scenarios/registry.v1.json`
- create `knowledge/scenarios/launch-manifest.v1.json`
- create `kovaak_tracker/scenario_profiles.py`
- `webapp/backend/kovaak_run_store.py`
- `webapp/backend/contracts.py`
- `webapp/backend/worker.py`
- `webapp/backend/history_trends.py`
- create `tests/test_scenario_profiles.py`
- `webapp/tests/test_kovaak_runs.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_contracts.py`
- `webapp/tests/test_history_trends.py`

### Tests first

- An exact scenario hash returns stable family/subdomain/allowed analyzers/metrics;
- Same name with different hashes is not merged; same hash with a changed display name still keeps its identity;
- A name-only heuristic may only return candidate/unknown and cannot dispatch a formal analyzer;
- An unknown/pending/retired hash does not dispatch a family analyzer; the Task 2 transitional result may omit family metrics, severity or prescriptions, and the complete outcome + general input metrics are taken over by Task 3;
- The schema rejects cross-entry duplicate hashes, multiple active versions for the same hash, duplicate entry versions, unknown enums, empty limitations, and an out-of-bounds Registry; historical hash versions of the same entry are replayable;
- Classification ref/source/review/supersession are replayable, and old Analyses continue to resolve the version in effect at that time;
- The Registry version and scenario profile ref enter the result/comparability;
- Every static/dynamic/tracking/switching scenario publicly claimed as supported at launch has, in the exact hash manifest, a fixture, review source, family/motion/target-count, allowed analyzer/metric and limitation; anything outside the manifest is uniformly outcome-only;
- Manifest status only allows `pending_gate | active | retired`; Task 2 may first register future-family `pending_gate` entries, but they cannot dispatch a formal analyzer or be claimed as supported by the UI/Coach. Tasks 5/7/8/9 each change them to `active` after the corresponding Gate passes, and Task 12 verifies that all four launch families are present;
- The production Registry/manifest may be empty when there is no real distributable hash fixture and review evidence; an empty set claims no support and must not be populated from names or test hashes;
- `classification_confidence` only allows `confirmed | candidate | unknown`;
- New Task 2 snapshots use `analysis_input_snapshot.v3` and require a complete `scenario_resolution.v1`; only pre-migration v1/v2 lacking a resolution may enter legacy compatibility, and v3 lacking one fails closed;
- Pre-migration frozen `analysis_type=flicking` requests can still go through the restricted `legacy_static_compatibility`; new unknown Runs cannot inherit it automatically. The semantics of an explicit user static declaration are fixed as `classification_source=user_declaration`, `claim_ceiling=descriptive_only`, `family_analyzer_dispatch=none`, but the real input entry point is deferred to a later Task whose Allowed files include request/route/UI; Task 2 does not infer a declaration from existing fields.

### Implementation steps

1. First establish the minimal Registry schema and exact hash launch manifest; production assets may be empty. Future manifest entries contain at least `scenario_hash`, `scenario_profile_ref`, `fixture_ref`, `review_source_ref`, `reviewed_at`, `family_gate_refs` and `status`, and must not be associated via display name. Do not aim to cover all of Workshop at once; entries that have not passed the later analyzer/knowledge/visual Gates stay `pending_gate`.
2. Record family, motion, target-count and allowed metrics from official/editor metadata or human review; never auto-upgrade from Stats names.
3. For each classification, store a stable entry ref, source refs, review time, status and supersession chain.
4. Freeze the complete scenario hash/profile/review/supersession/manifest provenance in `analysis_input_snapshot.v3` and validate it before worker dispatch; retain versioned legacy compatibility only for pre-migration v1/v2 frozen flicking requests. Task 2 does not implement or infer a user declaration entry point.
5. Treat unknown/outcome-only as a normal, user-explainable state; Task 2 first guarantees no erroneous dispatch, and Task 3 then completes the unified outcome/general-metric producer.
6. Retain a review process for future curated additions; do not add online downloads or LLM classification.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_scenario_profiles.py webapp/tests/test_kovaak_runs.py webapp/tests/test_worker.py webapp/tests/test_contracts.py -q
python -m pytest webapp/tests/test_history_trends.py -q
```

### Stop rule

- Needing to produce a formal classification directly by guessing from scenario names or a model;
- Needing to fabricate a stable identity without a scenario hash;
- Needing an online service, a user account, or automatic modification of the Registry;
- The taxonomy changes the PRD launch scope without an upstream update.
- A non-empty launch manifest cannot provide a distributable fixture, review source and family Gate for every advertised hash; without qualified assets it must stay an empty set.

## Task 3 - Signal/Event/Metric/Evidence contracts and local artifacts

### Purpose

Implement private SignalBundle/EventBundle, fully projectable CanonicalRunFacts/NormalizedOutcomeTimeline, public MetricRecord/EvidenceSegment, and the Analysis-owned derived artifact lifecycle, providing a unified foundation for all analyzers and Coach queries.

### Allowed files

- create `kovaak_tracker/analysis_evidence.py`
- create `webapp/backend/evidence_store.py`
- `webapp/backend/contracts.py`
- `webapp/backend/workspace.py`
- `webapp/backend/db.py` only if stable artifact metadata requires a migration
- `webapp/backend/queue.py`
- `webapp/backend/worker.py`
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- create `tests/test_analysis_evidence.py`
- create `webapp/tests/test_evidence_store.py`
- `webapp/tests/test_contracts.py`
- `webapp/tests/test_workspace.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_routes.py`

### Tests first

- Valid bundles/records/segments round-trip; unknown fields/versions fail closed;
- `source_field_registry.v1` precisely covers the Stats 26 summary, 16 config, 13 kill-row and 5 per-weapon fields, as well as the Performance 4 header, 12 profile and 17 metric-change payload fields; the field registry version and type/unit/projection policy have golden parity;
- CanonicalRunFacts + paged timeline/events jointly preserve all allow-listed Stats/Performance facts of the current parser schema, declaring per section present/source-absent/omitted, complete/partial, parser/source versions, recognized schema status and unknown-field observability;
- Source-derived scenario/config strings are length-limited per schema, reject control characters and path/URL/secret sentinels, and are always marked as untrusted data in the Coach runtime, never to be interpreted as tool/system instructions;
- The Stats `Crosshair` asset value only projects presence and does not leak basename/path-like tokens; Input Lag/sensitivity/FOV with unknown source scale/unit are not disguised as unified physical quantities;
- Field normalization covers invalid/empty numbers, NaN/Infinity, `Cheated` not `0/1`, bad resolution, bad RGBA and abnormal array alignment; all become `partial + omitted_known_fields` or source-absent, with no silent coercion/default;
- The normalized whole-run/segment outcome timeline preserves Stats/Performance's respective source-native time precision, source refs and count/delta/value semantics; Stats only generates kill-row records and does not fabricate per-shot/hit/miss timestamps;
- Exact pages are stably sorted by `(canonical_time_ms, source_priority, source_event_index)`, capped at 120 records (not timestamps), and subject to a 24 KiB limit; same-time records are not lost, and the overview is explicitly marked downsampled;
- Oversized facts return safe section refs; the typed reader generates a stable page descriptor from owner/analysis/immutable evidence revision/query digest/sort/contract version, rejecting stale revisions and query drift; the bridge-bound opaque cursor is wrapped by Task 4, and Task 3 does not create Coach capabilities itself;
- Complete samples are only written to local derived artifacts, not inlined into result/API;
- Atomic temp-write -> validate -> commit; worker crash/retry leaves no half artifact;
- Artifact refs are bound to owner/analysis/version; cross-owner/deleted/nonterminal are unreadable;
- Segment intervals must fall within the CanonicalTimeWindow, and the focus range within the segment;
- Family analyzers can add spec-permitted channel/event/metric keys through explicit versioned registration, without changing the storage format or bypassing the validator;
- Analysis deletion cleans up Analysis-owned derived artifacts and does not delete Run-owned Raw/MP4/Stats/Performance;
- Result/API/message/log contain no path, raw CSV/protobuf/private parser, Raw samples or video/frame payload; legitimate CanonicalRunFacts/normalized timeline/event fields are allowed.

### Implementation steps

1. Write the pure-Python field Registry and validators/serializers, including CanonicalRunFacts, NormalizedOutcomeTimeline, exact record ordering and family-neutral extension registration, without wiring into the worker yet.
2. Implement the versioned derived artifact writer/reader and checksum validation in the app-owned workspace.
3. Extend the safe refs of the Artifact Manifest and AnalysisResult.
4. Place the artifact commit within the recoverable boundary of the terminal result commit.
5. Add public projection and deletion/reconciliation regression tests.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_analysis_evidence.py webapp/tests/test_evidence_store.py webapp/tests/test_contracts.py webapp/tests/test_workspace.py webapp/tests/test_worker.py webapp/tests/test_routes.py -q
```

### Stop rule

- Needing to write high-frequency complete SignalBundles, Raw samples or private EventBundles into SQLite, AnalysisResult or Coach messages; bounded/exact pages of the normalized outcome timeline are not covered by this prohibition;
- Incompatibility with the existing deletion/reconciliation atomicity contract;
- Needing Analysis to delete Run-owned sources;
- Needing to expose absolute paths or arbitrary artifact enumeration.

## Task 4 - Bounded Coach evidence query commands

### Purpose

On the existing owner-scoped product-command bridge, implement metric distribution, evidence list, signal window, comparison, run facts, outcome timeline and normalized events, giving the Coach sufficient analysis granularity while preventing it from touching raw carriers or untyped internal payloads. `profile.aiming.snapshot` is only registered once Task 11 has a real store; until then it is stably unavailable.

### Allowed files

- `webapp/backend/coach_commands.py`
- `webapp/backend/coach_context.py`
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_store.py`
- `webapp/backend/routes.py`
- `webapp/coach-runtime/prompts/coach-system.md`
- `webapp/coach-runtime/src/analysis-summary-tool.ts`
- `webapp/coach-runtime/src/product-command-tools.ts`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/tests/test_coach_commands.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_coach_tool_runtime.py`
- create `webapp/tests/test_coach_store.py`
- `webapp/tests/test_routes_coach.py`
- `webapp/coach-runtime/test/product-command-tools.test.ts`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts`

### Tests first

- Valid payloads, owner scope and stable result refs for the seven analysis read-only commands; when the profile capability is not built, it is unregistered or returns `unavailable/profile_not_built`;
- Arbitrary time/frame/path/artifact/SQL/Python/channel/metric is rejected;
- Signal window limited to 1 segment, 12 seconds, 4 channels, 600 points/channel, 2400 points total per turn;
- metric <= 8, list <= 20, compare 2-4 refs, with comparability failing closed;
- Default context carries the complete allow-listed facts when CanonicalRunFacts <= 8 KiB; when over the limit, it only carries section summaries/refs;
- Historical `coach_diagnostic_context.v1` remains readable/displayable as-is and may only keep v1 low-granularity semantics; it must not be upgraded out of thin air to a v2 containing CanonicalRunFacts. Only newly completed Analyses generate v2; coerce, store append/load, runtime canonicalization and route output all accept both schemas, and v2 still satisfies the 32 KiB Gate;
- `analysis.run_facts.get` can return complete allow-listed sections, explicitly sectioned beyond 24 KiB, with no silent truncation;
- `analysis.outcomes.timeline` only accepts whole-run or existing segment scope, at most 8 series/120 records; exact pages use a server-side cursor, fixed ordering and a byte limit, and the overview is marked downsampled;
- `analysis.events.list` initially only accepts allow-listed event kinds, whole-run/segment scope and limit <= 20, and subsequently may only pass back a server-side cursor; facts/timeline/events cursors are not interchangeable;
- The bridge only accepts the default context or reachable refs returned by the same bridge handler; even if the analysis belongs to the same owner, unreached refs guessed by the model are rejected;
- Backend bridge state stores an unforgeable `bridge_id/turn_id`; the cursor registry is bound to that id and cleaned up on revoke/expiry. A new bridge for the same owner, a revoked bridge, cross-command-kind or expired cursors are all rejected; cursor values never enter SQLite, the safe-parameters summary, tool events or traces;
- Prompt-injection-like scenario/config text may only be returned as bounded structured data and cannot register tools, change policy or trigger product commands;
- Bridge turn state atomically maintains calls, canonical-JSON UTF-8 serialized bytes and signal points via a per-bridge lock; every attempt consumes a call, and only returned schema-valid results consume bytes/points; 6 concurrent/consecutive heterogeneous calls cannot exceed 64 KiB/2400 points, SignalWindow may occupy at most 32 KiB, and at least one list/compare can still be completed;
- Default context <= 32 KiB, single response <= 24 KiB, histogram <= 16 bins, limitations/string bounds and a deterministic truncation shape;
- queued/running/deleted/other-owner/unknown version are unavailable;
- The current loopback bridge transport HTTP response/Provider transcript receives the complete schema-valid tool result; beyond that, `coach_product_commands.result_json`, tool events, message traces and ordinary API responses/logs only store an audit projection of refs/keys/query digest/budget/status, never facts/events/points/cursor/path/raw carrier/video/frame/secret;
- The complete result is not returned before the audit projection is successfully persisted; on write failure only `unavailable/audit_unavailable` is returned, and it must not switch to persisting or returning an unaudited complete result. The complete result lives only in the current Provider turn and is not used as a source for recovering the command journal;
- Default context is limited to 24 metrics, 6 issues and 4 trends, and retains segment refs/limitations.

### Implementation steps

1. Write payload validators and the seven read-only handlers in the backend command registry; read only through the Task 3 typed evidence reader, never parsing worker result JSON directly; do not yet register the profile command as an available capability.
2. Extend bridge id/turn id, the reachable-ref set, per-bridge lock, cursor registry and budget ledger, atomically performing owner/status/version/call/byte/point checks; revoke also cleans up cursors; do not trust Coach payloads, and do not rely on per-call limits alone.
3. Establish the Provider full-result / journal audit-projection dual projection and audit-write fail-closed for the seven evidence commands; extend v1/v2 context store/coerce/runtime/route canonicalization and the event validator.
4. Generate SignalWindow with deterministic extrema-preserving downsampling, and keep downsampling according to the remaining serialized-byte ledger; when facts/exact records do not fit, return refs/unavailable, with no silent truncation.
5. Expose the commands via the existing `run_product_command`, without adding a filesystem/data-lake tool.
6. Update the prompt to describe only when to drill down, how to cite and when to stop, without stuffing in data bodies.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest webapp/tests/test_coach_commands.py webapp/tests/test_coach_context.py webapp/tests/test_coach_runtime.py webapp/tests/test_coach_tool_runtime.py webapp/tests/test_coach_store.py webapp/tests/test_routes_coach.py -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$tests = @((Resolve-Path webapp\coach-runtime\test\product-command-tools.test.ts).Path, (Resolve-Path webapp\coach-runtime\test\system-prompt-and-tools.test.ts).Path)
node "--import=$loaderUrl" --test @tests
```

### Stop rule

- Coach would need arbitrary-range, arbitrary-code, arbitrary-file or full-artifact read capability;
- the command bridge cannot re-run owner/status authorization in the handler;
- the tool trace must store full points/payload in order to work;
- the budget can only rely on the prompt and cannot be enforced by the server.
- the existing command journal cannot maintain the audit/idempotency contract without storing the full evidence result.

## Task 5 - Migrate static clicking onto the unified evidence model

### Purpose

Migrate the existing input-native flicking producer into the first unified analyzer, keeping current metrics and diagnosis free of regressions, and generate queryable/playable EvidenceSegments.

### Allowed files

- `knowledge/scenarios/launch-manifest.v1.json` only to activate reviewed static entries after this Task's gates pass
- `kovaak_tracker/analysis_evidence.py` only to register the versioned native static-clicking evidence extension
- `kovaak_tracker/native_flicking_analysis.py`
- `kovaak_tracker/advice.py`
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/worker.py`
- `webapp/backend/coach_context.py`
- `webapp/coach-runtime/src/analysis-summary-tool.ts` only to accept the frozen primary/supporting EvidenceSegment refs on issues
- `tests/test_native_flicking_analysis.py`
- `tests/test_scenario_profiles.py`
- `tests/coach/test_diagnosis.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_history_trends.py`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts` only for the issue EvidenceSegment ref projection

### Tests first

- Existing movement timing, decel, path, reverse, submovement, SPARC distributions/limitations remain unchanged;
- Every flick event has a stable event ref, and typical/worst/improved segment ranks are explainable;
- Without a target track, no overshoot/undershoot/target error is generated;
- Each issue defaults to 1 main and at most 2 supporting segment refs;
- Old results remain readable; new results use the new analyzer/metric/evidence version;
- All static launch scenarios registered in Task 2 go through the new profile dispatch; pre-migration frozen flicking requests may use restricted legacy compatibility, and new unknown Runs are not silently treated as static;
- A static manifest entry changes from `pending_gate` to `active` only after all of this Task's analyzer/regression/knowledge prerequisites pass;
- Current History comparability does not cross metric/alignment/scenario versions.

### Implementation steps

1. First use the existing golden/synthetic fixtures to lock down metric distributions and diagnosis refs.
2. The new adapter generates unified Event/Metric/Evidence without rewriting the already-validated algorithm core.
3. Worker dispatch selects this analyzer for ScenarioProfile `static_clicking`; versioned legacy compatibility with limitations is retained only for pre-migration frozen flicking requests.
4. The default context projects the new refs; deleting legacy duplicate fields requires a separate migration Task, and this Task keeps compatible reads.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_native_flicking_analysis.py tests/test_scenario_profiles.py tests/coach/test_diagnosis.py webapp/tests/test_worker.py webapp/tests/test_coach_context.py webapp/tests/test_history_trends.py -q
```

### Stop rule

- Migration requires changing existing metric formulas or thresholds;
- Legacy result compatibility would need to be deleted;
- Target-relative facts would need to be inferred from Raw;
- Static regression cannot be explained or exceeds the existing allowed error.

## Task 5A - Processed event tables and Coach synthesis authority

> **Implementation status: completed (2026-07-21).** Each static flick is now projected into a complete ProcessedEventTable without copying rows; new Analyses generate a `coach_diagnostic_context.v3` table catalog by default and consume all processed rows through fixed exact/rank/filter/aggregate/co-occurrence/sequence/compare queries. Rule diagnosis remains a candidate observation, and Coach must check supporting evidence and counterexamples. Verification results are recorded in [`../../PROGRESS.md`](../../PROGRESS.md); Task 6 has not started.

### Purpose

Formally project every static flick event saved by Task 5 into a complete ProcessedEventTable, so that Coach knows the table's fields, row count and completeness by default, and can perform exact/rank/filter/aggregate/co-occurrence/sequence and real event/segment comparison over all processed rows. Rule-layer diagnosis becomes candidate observations and initial ranking; Coach forms the final teaching explanation based on supporting evidence and counterexamples, but does not recompute metrics.

### Allowed files

- `kovaak_tracker/analysis_evidence.py` only for ProcessedEventTable validator/catalog projection
- `kovaak_tracker/native_flicking_analysis.py` only for static field catalog/table metadata and existing-row refs; metric formulas/thresholds are frozen
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only if the public safe table catalog requires a versioned result field
- `webapp/backend/coach_context.py`
- `webapp/backend/coach_commands.py`
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_store.py`
- `webapp/coach-runtime/prompts/coach-system.md`
- `webapp/coach-runtime/src/analysis-summary-tool.ts`
- `webapp/coach-runtime/src/product-command-tools.ts`
- `webapp/coach-runtime/src/contracts.ts`
- `tests/test_analysis_evidence.py`
- `tests/test_native_flicking_analysis.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_coach_commands.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_coach_tool_runtime.py`
- `webapp/tests/test_coach_store.py`
- `webapp/coach-runtime/test/product-command-tools.test.ts`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts`

### Tests first

- Each valid static flick has exactly one row in the ProcessedEventTable; row count, included/excluded count, completeness and event refs match the EventBundle, not just typical/worst/improved;
- The static field catalog declares stable type/unit/metric version for movement/peak/accel/decel/settle, path/displacement/efficiency/straightness, reverse/correction/submovement, SPARC, quality/confidence/limitations; without visual facts, target error and overshoot/undershoot do not appear;
- New Analyses generate `coach_diagnostic_context.v3`: a compact index inlined within the total budget covers the whole table; when over budget, the whole table switches to a table ref while still providing the full field catalog/row count/completeness/query capabilities, and partial rows may never masquerade as complete; v1/v2 remain readable as-is;
- `analysis.events.get` requires both a reachable table ref and a previously returned event ref, and validates table membership; guessed refs, wrong event types, another table, cross-owner, deleted/nonterminal/stale revision refs fail closed;
- rank/filter/aggregate/co-occurrence/sequence must explicitly specify a single table ref, accept only fields registered in its catalog and fixed operators, and may not guess the table from the analysis ref; filter pagination is stable, aggregate returns a fixed distribution, co-occurrence returns both supporting/counterexample refs and does not claim causation, and sequence uses only fixed run phase/decile/adjacent semantics;
- All operations report evaluated/included/excluded, coverage, completeness and limitations; low-quality/missing values are never silently treated as 0;
- Compare between two single-event static segments uses each one's own event attributes; real `corrective_count=3` and `0` must return different values/delta, and must not both return the whole-run median; multi-event segments aggregate only rows within range;
- The prompt treats values/events/times/quality/limitations as unalterable facts, and deterministic issues as testable candidates; when forming a diagnosis, it requires checking supporting evidence and counterexamples or stating that they are unavailable;
- Fixed queries remain subject to bridge reachable refs, owner, call/byte budget, audit projection and raw/path/video/frame/secret sentinel constraints; the Provider sees the full result, while the persisted journal/trace sees only the audit projection.

### Implementation steps

1. Build a ProcessedEventTable validator/catalog/read model on top of the existing EventBundle, without copying or recomputing rows.
2. Have the static adapter declare the field catalog, completeness and table ref for the existing per-flick rows; keep metric formulas, thresholds, SPARC version and target-relative fail-closed behavior unchanged.
3. Add the processed table catalog/compact index to the v3 default context, while keeping v1/v2 compatibility and the 32 KiB cap.
4. Add fixed exact/rank/filter/aggregate/co-occurrence/sequence handlers to the existing product-command bridge; fields, operators, groups and relations are all server-side allow-listed, reusing atomic budget/audit/cursor/reachability.
5. Fix evidence compare: events read row values, segments aggregate rows within range, and only runs read the whole-run MetricRecord; incomparable or missing fields are explicitly unavailable.
6. Update Pi contracts/tools/prompt so that Coach first tests rule candidates and counterexamples before giving explanations and training plans; do not hardcode data content into the prompt.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_analysis_evidence.py tests/test_native_flicking_analysis.py webapp/tests/test_worker.py webapp/tests/test_coach_context.py webapp/tests/test_coach_commands.py webapp/tests/test_coach_runtime.py webapp/tests/test_coach_tool_runtime.py webapp/tests/test_coach_store.py -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$tests = @((Resolve-Path webapp\coach-runtime\test\product-command-tools.test.ts).Path, (Resolve-Path webapp\coach-runtime\test\system-prompt-and-tools.test.ts).Path)
node "--import=$loaderUrl" --test @tests
```

### Stop rule

- Static metric formulas, thresholds, SPARC or segmentation would need to change;
- Coach would need to read Raw samples, unregistered event attributes, arbitrary expressions/code/time ranges or artifact paths;
- A stable type/unit/version cannot be given for some field, yet Coach is still required to rank or compare it;
- v3 cannot satisfy the context/response budget without silently dropping tables/rows;
- compare can only return results by continuing to reuse the whole-run MetricRecord;
- LLM candidate causation would need to be written back into formal measurements, severity, profile or plan targets.

## Task 6 - Local visual numerical preprocessing

> **Implementation status: dynamic detector v2 candidate Gate passed; one exact single-target Tracking producer has passed the real production Gate (2026-07-24).** The dynamic numerical producer, artifact/worker integration, annotation-quality evaluator, false-positive Gate, reviewed exclusion regions, canonical detector-config hash binding and bounded visual events are all implemented. Producer `visual_round_detector.circularity_0_60_center_overlay_0_50.v2` performs bounded recovery when a single central target is occluded by the crosshair; when multiple target peaks appear in the same component, it does not guess the target or identity, but outputs `merged_target_component` ambiguity and disables tracking/switching with `target_merge_ambiguous`. Independent calibration is `60/62` and holdout is `74/78`, totaling `134/140` matched targets, `0` observed false positives, center P95 `2.96 px`, radius error `0.76 px`, coverage `95.71%`; this still only supports a dynamic-clicking candidate for the exact scenario/config. Another single-target producer, strictly bound to scenario hash `b2ae4a24b710e36afc6e57c61f590ab4` and `1920x1080`, reuses the old black-ball HSV initialization with CSRT continuous tracking, without falling back to KCF; a real 60-second Run has `3599/3600` samples with a target and `99.972%` coverage, and is ready for Task 8 production dispatch. This success must not be extrapolated to other Tracking, Dynamic or Switching scenarios. For the evidence index see [`../assessments/2026-07-22-real-run-analysis-capability-audit.md`](../assessments/2026-07-22-real-run-analysis-capability-audit.md).

### Purpose

Locally convert MP4 into crosshair/target tracks, hitbox/radius, confidence and visual events for use by dynamic clicking, tracking and switching; never hand video to Coach/Provider.

### Allowed files

- create `kovaak_tracker/visual_signals.py`
- `kovaak_tracker/analysis_evidence.py` only for visual channel/event/outcome-association registration
- `kovaak_tracker/video.py`
- `kovaak_tracker/vision.py`
- `kovaak_tracker/tracking.py` only for reviewed detector primitives
- `kovaak_tracker/start_frame.py` only for canonical window adapter
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only for the new registered producer/profile refs
- `webapp/backend/evidence_store.py` only if the generic Task 3 writer cannot consume the registered artifact without a versioned adapter
- create `tests/test_visual_signals.py`
- `tests/test_analysis_evidence.py` only for OutcomeAssociation cross-field validation regressions
- `webapp/tests/test_worker.py`
- small, redistributable fixtures under `tests/fixtures/visual_signals/`

### Tests first

- Synthetic target/crosshair tracks recover position, identity, radius and known change-points within declared tolerance;
- fps/frame PTS map to CanonicalTimeWindow, and variable/missing frames are explicitly partial;
- Occlusion, effects, results UI, no target and multiple targets produce confidence/limitations, without filling in fake tracks;
- Track identity crossing/re-entry has deterministic behavior;
- First run an offline field Gate using the real-machine normal/timescale/restart four-file sets already indexed by the assessment; pause/Raw-tail gaps may only serve as negative cases; do not request the same kind of capture again;
- Each producer/version binds an annotation protocol and a quantified visual quality profile; center/radius error, false positives, identity switches, occlusion reentry and coverage each gate the usable metric families;
- The runtime selector uses only the exact scenario hash, decoded resolution, canonical video mapping version, and Stats FOV when the profile explicitly depends on it; background/target/HUD semantics belong to annotation/profile review metadata, are not guessed from video as labels, and must not be required from the capture receipt;
- The quality profile declares required selector keys per metric family; unknown but irrelevant conditions do not blanket-block, while other scenarios/profiles or actual mismatches still fail closed as limited/rejected; candidate morphology/coverage may only serve as runtime quality and must not let the detector circularly self-certify correctness;
- directly observed / validated aligned / inferred / unavailable OutcomeAssociation semantics are kept separate; `.perf` ~1 Hz aggregates or nearest-target must not fabricate per-shot-target ground truth;
- The OutcomeAssociation validator rejects contradictory combinations of kind/availability/ref/confidence/limitation; available may only reference hit/miss/kill/first_damage outcome events, a shot itself may not be treated as an outcome, and the target track ref must be bound to the current Analysis and reach complete position x/y + radius/hitbox channels in the final artifact; EventBundle v1 has no resolvable validation-rule registry/binding, so `validated_aligned` is always rejected, and a second opaque provenance ref may not masquerade as validated; a future contract version must persist a role-bearing, registrably verifiable rule ref before this state can be enabled;
- When frames are missing at the start or end of the window, or boundary coverage cannot be estimated from source PTS, the visual artifact must be partial/limited; a truncated window must not be marked complete based on "number of frames read";
- Output writes only local Signal/Event artifacts and a safe summary, and provides the registered visual fields/quality/association metadata needed by later family analyzers to generate a complete ProcessedEventTable;
- MP4 failure preserves the native/outcome result;
- Coach payload/tool trace contains no frame/image/video bytes/path.

### Implementation Steps

1. Use the real-run capability assessment as the entry point, and freeze the purposes of the normal/timescale/restart positive examples and the pause/coverage negative examples; they must not be passed off across families.
2. Audit the old `tracking.py`/`vision.py` primitives; first lock down the mathematical behavior on synthetic fixtures, then measure false positives, center/radius, identity and HUD contamination on real static/dynamic frames.
3. Build a sparse, reviewable annotation ledger; external field evidence does not go directly into CI, and redistributable small fixtures must record the source hash, protocol and licensing boundary.
4. Change the provisional seven-field runtime domain into a minimal runtime selector + profile calibration metadata, and enforce compatibility per metric family.
5. Implement frame -> canonical time, fixed viewport aim point, multi-target tracker, radius/confidence, low-confidence/occlusion events and deterministic smoothing; raw frames do not enter the derived contract.
6. The worker writes the visual Signal/Event artifact on the multimodal path; a visual failure preserves the native/outcome result. Only reviewed producers/profiles may register for production.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_analysis_evidence.py tests/test_visual_signals.py webapp/tests/test_worker.py -q
```

### Stop rule

- Requires modifying or reimplementing MP4 capture;
- Requires re-capturing the same kind of evidence for the existing normal/timescale/restart set of four, or requires the receipt to report theme/target/background classifications that only the detector can observe;
- The detector can only be tuned on a single real video with no reproducible fixture;
- Target/crosshair confidence cannot be quantified;
- Requires handing video, frames or external media URLs to the Coach/Provider.

## Task 6A - Validated outcome association repair

> **Implementation status: implemented + automated + reviewed candidate replay passed / production pending (2026-07-23).** The versioned association contract, validation and consumption are complete, without modifying the capture/native receipt; the production rule registry and launch manifest remain empty. In the timescale field audit, all `55` one-shot kills have a unique `0..50 ms` Raw click candidate, with latency of `0..8 ms`; the `44` unique crosshair-center overlap candidates were independently reviewed as `41 stable / 3 not_stable`, and the existing `1 px` inner-hitbox Gate strictly forms `36` `validated_aligned` associations, with the remaining samples staying unavailable. Detector v2 has recovered the unique center-target observations for `029/043`, but both human truths are still `not_stable`, so they will not be automatically upgraded to usable associations; `033` is explicitly marked as a merged ambiguity and no longer masquerades as a stable target. The opt-in association replay is `11 passed`, and the full MP4 opt-in replay is `1 passed`; full Python is `1163 passed, 5 skipped`. The actual candidate-mode joint replay of `video preprocessing -> track -> association -> dynamic analyzer`, a same-condition dynamic baseline, identity continuity and occlusion re-entry remain Gates before production activation.

### Purpose

Add an auditable `event_bundle.v2` that associates Stats one-shot kills, Raw clicks and reviewed stable visual tracks under an accepted hitscan rule as `validated_aligned`, and ensure kills are no longer misreported by Target Switching as `first_damage`.

### Allowed files

- `docs/superpowers/specs/2026-07-20-complete-coach-analysis-context-design.md` only for this versioned contract
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md`
- `docs/PROGRESS.md` only for four-state implementation/Gate status
- create `knowledge/scenarios/outcome-association-rules.v1.json`
- create `kovaak_tracker/outcome_association.py`
- `kovaak_tracker/analysis_evidence.py`
- `kovaak_tracker/visual_signals.py` only for version-dispatch / artifact merge if required
- `kovaak_tracker/dynamic_clicking_analysis.py` only for validated outcome consumption
- `kovaak_tracker/target_switching_analysis.py`
- `webapp/backend/worker.py`
- `webapp/backend/evidence_store.py`
- `webapp/backend/contracts.py`
- `webapp/backend/coach_commands.py`
- create `tests/test_outcome_association.py`
- `tests/test_analysis_evidence.py`
- `tests/test_visual_signals.py`
- `tests/test_dynamic_clicking_analysis.py`
- `tests/test_target_switching_analysis.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_evidence_store.py`
- `webapp/tests/test_contracts.py`
- `webapp/tests/test_coach_commands.py`
- small redistributable PNG/JSON fixtures under `tests/fixtures/visual_signals/`; no private MP4/Raw/Stats/Performance

### Frozen decisions

- `event_bundle.v1` historical behavior is unchanged and continues rejecting `validated_aligned`;
- `analysis_evidence_artifact.v1` remains read-only and accepts only `event_bundle.v1`;
- new association evidence uses `analysis_evidence_artifact.v2`, which may contain unchanged visual `event_bundle.v1` plus outcome association `event_bundle.v2`; store, AnalysisResult contract and Coach evidence broker dual-read v1/v2 without migration;
- `event_bundle.v2` persists the exact immutable rule binding used by the calculation plus a typed `outcome_association_validation.v1` per validated association; opaque rule refs in v1 do not count;
- first accepted rule shape is hitscan `one_shot_kill + unique_fixed_aim_overlap + stable_identity` only;
- Stats `Shots/Hits` remain kill-row aggregates and are usable only as the rule's one-shot/one-hit prerequisite, not as synthetic per-shot events;
- target disappearance is corroborating/quality evidence only and never selects the target or proves a hit;
- validated kill may support previous/next target identity and transition timing, but never `first_damage`;
- no accepted rule/profile means no validated association and no production family activation.

### Tests first

- v1 historical bundles still round-trip and reject every `validated_aligned` variant;
- producer rejects unknown/retired registry rule; persisted v2 evidence rejects binding digest mismatch, wrong scenario/profile/window/source refs, projectile/unknown temporal model, multiple or zero temporal/geometric candidates, non-one-shot kill, unstable identity, excess sample gap, sample confidence below the first-rule fixed `1.0` threshold, center outside radius and unavailable visual quality;
- a valid synthetic one-shot hitscan fixture produces exactly one Raw shot event, Stats kill event, stable target ref and `validated_aligned + available` association with complete validation record;
- target disappearance without Stats kill, Raw click or unique center overlap remains unavailable;
- Target Switching consumes validated kill for chain identity/transition but leaves first-damage fields unavailable;
- v1 artifact/bundle round-trip remains byte-for-byte semantic compatible; v2 artifact write/read/retry preserves the exact rule binding and validation record, while new production calculations fail closed when the active registry rule changes or becomes unavailable;
- no raw trace, media frame/path or private parser payload enters Coach/public result.

### Implementation Steps

1. First implement the rule registry and the `event_bundle.v2` and `analysis_evidence_artifact.v2` validators/dispatcher; v1 validators and tests remain unchanged.
2. Implement a pure association producer: generate complete or unavailable records from frozen Stats kill rows, Raw left-button rising edges and reviewed visual tracks.
3. Hook the producer in after Worker visual completion; it runs only when the frozen ScenarioProfile family gate, rule digest and visual profile all match.
4. Dynamic/Switching consume only associations of the same outcome kind that pass the validator; fix the kill/first-damage semantics.
5. Use the existing normal/dynamic field evidence to build a local annotation ledger; without independent review/identity truth, do not write a production rule, producer or manifest entry.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_outcome_association.py tests/test_analysis_evidence.py tests/test_visual_signals.py tests/test_dynamic_clicking_analysis.py tests/test_target_switching_analysis.py webapp/tests/test_worker.py -q
python -m pytest -q
git diff --check
```

### Stop rule

- Requires guessing a temporal threshold, quality threshold or weapon model instead of reading it from an accepted rule/annotation;
- Requires disambiguating via target disappearance, nearest target, aggregate accuracy or scenario name;
- Requires treating a projectile/unknown weapon as hitscan;
- Requires modifying the capture/native receipt, re-capturing existing static/dynamic evidence, or committing private raw data;
- Cannot keep v1 historical artifacts readable, or must migrate/relax v1 in order to validate v2 artifacts.

## Task 7 - Dynamic clicking analyzer

> **Implementation status: implemented + automated + opt-in real replay passed / production pending (2026-07-23).** The analyzer, advice, Worker, History and synthetic fixtures exist; the exact timescale replay has verified `5,142` frames, `36` bounded visual events and `127` complete click rows. On clicks that can be uniquely bound to a target, the real visual artifact can provide descriptions such as normalized click error and acquisition/relative motion; without a directly observed/validated hit-or-miss outcome, `target_state_accuracy` and Coach candidate advice remain unavailable/empty, and Stats kills are not upgraded to hits. Cross-frame stable identity, occlusion re-entry and predictive-lead have still not passed a real Gate; the real replay does not modify the production registry/manifest. Formal activation still requires a second complete Run with the same exact scenario/profile/condition, a dynamic comparable baseline, and production producer/profile registration.

### Purpose

Implement acquisition/click error/relative velocity metrics, evidence segments and deterministic diagnosis under moving-target conditions, without directly applying static flicking thresholds to dynamic targets.

Prerequisite: Task 10 has provided resolvable definition/scope/limitation/prescription/verification knowledge refs for this family.

### Allowed files

- `knowledge/scenarios/launch-manifest.v1.json` only to activate reviewed dynamic-clicking entries after this Task's gates pass
- create `kovaak_tracker/dynamic_clicking_analysis.py`
- create `kovaak_tracker/advice_dynamic_clicking.py`
- `kovaak_tracker/analysis_evidence.py` only for dynamic family registration
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only for analyzer/version registration
- `webapp/backend/evidence_store.py` only for a versioned generic-store adapter
- `webapp/backend/history_trends.py`
- create `tests/test_dynamic_clicking_analysis.py`
- `tests/test_scenario_profiles.py`
- create `tests/coach/test_advice_dynamic_clicking.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`

### Tests first

- Known target motion/click fixtures correctly compute normalized error, miss vector, target-state conditioned accuracy and relative velocity;
- Predictable, reactive and unknown motion use different allowed claims;
- When target/click association is ambiguous, the event is unavailable and is not force-matched;
- Without a directly observed/validated OutcomeAssociation, click-relative error is available, but target-conditioned accuracy/outcome claims are unavailable;
- `predictive_lead` requires segment-level scripted/periodic/repeatability/model-fit evidence; with only a ScenarioProfile label, output only a relative lag/lead descriptor;
- MotionPredictabilityEvidence stores segment/model/version/fit metric/value/threshold/source refs; when a formal predictive-lead metric lacks this accepted ref, the schema/validator rejects the mechanism claim;
- When visual confidence/coverage is insufficient, degrade to input-only/outcome-only;
- Static-matched comparison appears only when comparability holds;
- Diagnosis uses observation -> alternatives -> prescription -> retest, and produces no absolute severity when uncalibrated.
- The dynamic-clicking manifest entry changes from `pending_gate` to `active` only after the analyzer, knowledge, fixture and visual-quality prerequisites all pass;

### Implementation Steps

1. First implement pure analyzer synthetic fixtures, without hooking up the worker.
2. Generate a complete ProcessedEventTable for every acquisition/flick/click, then generate MetricRecords and typical/failure/control EvidenceSegments; representative segments must not replace complete rows.
3. Add deterministic candidate advice rules that depend only on formal metrics/processed rows, and retain supporting/counterexample row refs.
4. Hook up ScenarioProfile dispatch, Coach projection and History comparability.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_dynamic_clicking_analysis.py tests/test_scenario_profiles.py tests/coach/test_advice_dynamic_clicking.py webapp/tests/test_worker.py webapp/tests/test_coach_context.py -q
```

### Stop rule

- Target identity/click association cannot be reliably established;
- Requires guessing the predictive/reactive mechanism from target names or final accuracy;
- Requires inventing uncalibrated target-speed thresholds;
- Requires modifying the visual producer contract without versioning it first.

## Task 8 - Continuous tracking analyzer

> **Implementation status: implemented + automated + one exact real product Gate passed (2026-07-24).** The analyzer, advice, Worker, History and synthetic fixtures exist; the single-target `1920x1080` path for scenario hash `b2ae4a24b710e36afc6e57c61f590ab4` has passed a real `analysis.create_from_run -> Worker -> evidence -> profile` replay and entered the production manifest. Other Tracking scenarios continue to fail closed, and family-wide production readiness cannot be inferred from this single exact Gate.

### Purpose

Implement error/time-on-target, loss/reacquisition, lag/gain, change response, correction burden and smoothness, and distinguish predictable/reactive/control conditions.

Prerequisite: Task 10 has provided resolvable definition/scope/limitation/prescription/verification knowledge refs for this family.

### Allowed files

- `knowledge/scenarios/launch-manifest.v1.json` only to activate reviewed tracking entries after this Task's gates pass
- create `kovaak_tracker/tracking_analysis.py`
- `kovaak_tracker/advice_tracking.py`
- `kovaak_tracker/analysis_evidence.py` only for tracking family registration
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only for analyzer/version registration
- `webapp/backend/evidence_store.py` only for a versioned generic-store adapter
- `webapp/backend/history_trends.py`
- create `tests/test_tracking_analysis.py`
- `tests/test_scenario_profiles.py`
- `tests/coach/test_advice_tracking.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_history_trends.py`

### Tests first

- zero lag, known lag, under/over gain, loss/reacquisition, and change-point fixtures precisely recover the known results;
- alignment offset is kept separate from the human response descriptor; systematic error must not be labeled as human reaction time;
- time-on-target is unavailable when hitbox/radius is missing;
- frequency/coherence is only available on sufficiently long and approximately stationary segments;
- reactive/predictable/control scenarios do not share thresholds with each other;
- the predictive-lead claim for predictable tracking likewise requires an accepted MotionPredictabilityEvidence ref; a scenario label or an analyzer-internal boolean is insufficient;
- low confidence/occlusion segments do not enter severity;
- when the visual producer quality profile does not pass the corresponding metric-family threshold, it is descriptive/outcome-only and does not enter the profile/plan;
- only the parts of the old `analysis.py` values that pass parity/review are migrated; the rest stays legacy.
- the tracking manifest entry changes from `pending_gate` to `active` only after the analyzer, knowledge, fixture and visual-quality prerequisites all pass;

### Implementation steps

1. Use analytical synthetic signals to lock down the definition, direction and window of each metric.
2. Implement tracking episodes/change-points/loss/reacquisition events, and declare distinct row kinds/field catalogs for episodes and fixed analysis windows.
3. Generate a ProcessedEventTable, MetricRecords and best/typical/failure/recovery EvidenceSegments covering all analysis units; overlapping row kinds must not be aggregated as independent samples.
4. Review and migrate `advice_tracking.py`: `None`/uncalibrated thresholds stay info/experimental.
5. Wire up the worker, Coach context/tools and exact/matched History.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_tracking_analysis.py tests/test_scenario_profiles.py tests/coach/test_advice_tracking.py webapp/tests/test_worker.py webapp/tests/test_coach_context.py webapp/tests/test_history_trends.py -q
```

### Stop rule

- A target-relative metric is required without target/crosshair/hitbox ground truth;
- lag cannot be separated from capture/alignment latency;
- correction count would need to be directly interpreted as a tension/visual/cognitive cause;
- old module results fail the new fixtures but are still required to be wired into production as-is.

## Task 9 - Target switching analyzer

> **Implementation status: implemented + automated / real and production Gate pending (2026-07-22).** The analyzer, advice, Worker, History and direct-outcome synthetic fixtures exist; `validated_aligned` is unavailable before Task 6A, and there is not yet a complete real Run/identity-outcome annotation for the same family, so it is not enabled in production.

### Purpose

Implement the previous outcome -> leave -> candidate/selection -> transition -> acquire -> settle/fire/damage event chain, and distinguish selection, transition and terminal control from ordinary flicks.

Prerequisite: Task 10 has provided resolvable definition/scope/limitation/prescription/verification knowledge refs for this family.

### Allowed files

- `knowledge/scenarios/launch-manifest.v1.json` only to activate reviewed switching entries after this Task's gates pass
- create `kovaak_tracker/target_switching_analysis.py`
- create `kovaak_tracker/advice_target_switching.py`
- `kovaak_tracker/analysis_evidence.py` only for switching family registration
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only for analyzer/version registration
- `webapp/backend/evidence_store.py` only for a versioned generic-store adapter
- `webapp/backend/history_trends.py`
- create `tests/test_target_switching_analysis.py`
- `tests/test_scenario_profiles.py`
- create `tests/coach/test_advice_target_switching.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_history_trends.py`

### Tests first

- synthetic multi-target identities produce correct transition/acquire/first-shot events;
- known distance/direction fixtures correctly normalize transition time/path efficiency;
- under concurrent candidates, selection observable/unobservable are kept separate;
- `previous outcome` and target-conditioned metrics consistent with the outcome-kind may consume directly observed/validated OutcomeAssociation; a validated one-shot kill only supports previous/next target identity, transition and the first-shot anchor; `first_damage` only consumes first-damage evidence provided directly by the source or a future independent first-damage rule; unavailable when only `.perf` aggregate or nearest-target association is present;
- when target identity is lost, degrade to `unclassified_discrete_acquisition` and generate no selection error;
- carry-over overshoot is kept separate from ordinary terminal correction;
- issue/segment/plan refs are complete and do not reuse static absolute thresholds.
- the switching manifest entry changes from `pending_gate` to `active` only after the analyzer, knowledge, fixture and visual-quality prerequisites all pass;

### Implementation steps

1. First freeze the switching event state machine and ambiguous transitions.
2. Implement distance/direction/target-state conditioned metrics.
3. Generate a complete ProcessedEventTable for each observable switching chain, then generate independent EvidenceSegments for transition, selection, acquisition and settle.
4. Add deterministic candidate advice, supporting/counterexample row refs and verification targets.
5. Wire up the worker, Coach tools/context and History.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest tests/test_target_switching_analysis.py tests/test_scenario_profiles.py tests/coach/test_advice_target_switching.py webapp/tests/test_worker.py webapp/tests/test_coach_context.py webapp/tests/test_history_trends.py -q
```

### Stop rule

- target identity/previous outcome cannot be reliably identified;
- multiple click-anchored flicks would need to be directly named switching;
- the "correct target" or selection priority would need to be guessed;
- unvalidated thresholds would need to be reused across aim families.

## Task 10R - Cross-family Coach knowledge research prerequisite (completed 2026-07-22)

This section is a completed research prerequisite, not a repeatable implementation Task. For the evidence audit, community coaching terminology, motor-control boundaries, cross-family coverage matrix and v2 recommendations, see [`../assessments/2026-07-22-task10-cross-family-coach-knowledge-research.md`](../assessments/2026-07-22-task10-cross-family-coach-knowledge-research.md).

The research conclusions only prove that sufficient material exists to write a conservative minimal launch knowledge contract; they do not prove that the Task 6 visual producer, Task 10 Registry v2, Task 7-9 analyzers or the complete Coach are done. Community material provides taxonomy, observation vocabulary and cues; academic material constrains mechanisms, measurement and retesting; product contracts decide when something is observable and when to fail closed. The three source types must never impersonate one another.

## Task 10 - Minimum cross-family Knowledge Registry and diagnosis contracts

> **Implementation status: implemented + automated / formal upstream Gate pending (2026-07-22).** Registry v2, the migration audit, Python/TypeScript retrieval and v2-by-default for new turns exist and pass automation; the reviewed visual/outcome Gate of Task 6/6A is not closed, so it cannot be called cross-family production-ready, and v2 must not be reimplemented.

### Purpose

After Task 6 is complete and before Tasks 7-9, based on the completed Task 10R assessment, fill in minimal knowledge coverage of definition, scope, limitations, prescriptions, feedback and transfer/retest for dynamic clicking, tracking and switching, and freeze each family's candidate diagnosis output reference contract. Knowledge only explains the formal facts of the later analyzers and does not trigger diagnosis by itself; real human coach terminology must be mapped to observable patterns and explicit counterevidence boundaries.

### Allowed files

- create `knowledge/coach/schema.v2.json`
- create `knowledge/coach/registry.v2.json`
- create `knowledge/coach/migration-audit.v2.json`
- create `tests/fixtures/coach/knowledge/family-contracts.v2.json`
- v1 knowledge assets are read-only historical fixtures; do not edit their shape or contents
- `kovaak_tracker/coach/knowledge_registry.py`
- `kovaak_tracker/coach/agent_kb.py`
- `kovaak_tracker/coach/knowledge.py`
- `kovaak_tracker/coach/agent_tools.py`
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/coach_runtime.py`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/knowledge-registry.ts`
- `webapp/coach-runtime/src/knowledge-tools.ts`
- `tests/coach/test_agent.py`
- `tests/coach/test_knowledge_registry.py`
- `tests/coach/test_diagnosis.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/coach-runtime/test/knowledge-registry.test.ts`
- `webapp/coach-runtime/test/knowledge-tools.test.ts`
- `webapp/coach-runtime/test/knowledge-parity.test.ts`
- `webapp/coach-runtime/test/knowledge-analysis-e2e.test.ts`

### Tests first

- The Task 6 shared visual producer has completed the real normal/timescale field Gate; the visual observation context can be replayed from existing Run facts + producer observation without depending on a new capture receipt; OutcomeAssociation explicitly rejects inconsistent combinations such as `inferred + available`; EventBundle v1 fails closed on `validated_aligned` without a resolvable rule registry/binding; formal outcome claims can currently only be supported by `directly_observed`; future new contracts may open `validated_aligned` only when validation rules are registrable and replayable;
- v1 schema/registry/trace parse as-is; v2 is the only active retrieval for new turns; historical parsing selects the version exactly by `registry_version + entry_ref`, and the same entry ref is never cross-read across Registries;
- every new canonical signal/metric frozen in the spec has at least an active entry and limitations, so later analyzers can reference them from the first formal issue;
- static, dynamic, predictable/reactive/control tracking and switching all pass the knowledge coverage matrix in spec 9.1; each item contains definition/scope/quality prerequisite/expected direction/limitations/counterevidence/cue/dose guardrail/matched retest/near-transfer retest, and direction may only use the frozen enum;
- every v2 active entry is an independently consumable complete observation -> explanation -> cue -> retest record; each claim-bearing section has its own claim level/source refs; community first-party cues may coexist with academic mechanisms in the same entry but must not upgrade each other;
- community sources store author/organization, title, publication date (if available), access date, locator, applicable scenarios and supports sections; a single coach/organization source must not be labeled community consensus;
- movement outcome-only cue/dose/retest are fixed to `not_applicable`, and it is verified that they cannot generate an issue, prescription, profile contribution or plan item;
- academic/community/product/experimental claim levels do not exceed their level;
- boundaries between predictable/reactive, smoothness/correction and switching/ordinary flick are explicit;
- coaching terms such as `reading`, `speed matching`, `confirmation` and `tension management` each list their supportable processed fields/conditions, alternative explanations and unobservable boundaries: reading can only be indirectly supported by target motion/change-conditioned response; speed matching requires target/crosshair relative motion; confirmation requires click/settle/outcome timing; tension can only be a candidate hypothesis without body sensors or single-variable experiments;
- exact signal/metric/topic retrieval returns at most 3 entries, and zero hits do not fall back to the whole library;
- Python/TS/backend trace parity, the v1 -> v2 migration audit and historical refs are resolvable; tool events only store registry/entry/section/source/claim refs and do not store knowledge body text;
- knowledge entries do not generate measured facts, final severity or automatic prescriptions; rule severity is only the initial ranking of candidate issues.

### Implementation steps

1. Write failing tests first: v1 historical replay, v2 exact retrieval, cross-Registry anti-cross-reading, field-level source/claim ceiling and the complete prescription chain.
2. Build a shared `family-contracts.v2.json` and freeze the processed field/signal/metric -> observation/coach-term -> knowledge coverage matrix; the fixture only references future analyzer contracts already frozen in the spec and does not pretend that the analyzers are implemented.
3. Implement an independent v2 schema/loader and registry-version resolver; v1 assets stay unchanged, new-turn active retrieval switches to v2, and historical traces are still validated by exact version.
4. Migrate definition, scope, quality, direction, limitation, alternatives and forbidden inference first, then add cue/dose/retest; academic sources anchor mechanism/validation, while community sources only anchor their taxonomy/observation/cue sections.
5. Complete the v1 -> v2 migration audit, legacy Python adapter, Python/TS/backend trace parity and bounded refs-only events.
6. Use the versioned family fixture for diagnosis-shape -> retrieval -> Pi refs-only E2E; Tasks 7-9 then each add real analyzer E2E.

### Verify

```powershell
python -m pytest tests/coach/test_knowledge_registry.py tests/coach/test_diagnosis.py tests/coach/test_agent.py webapp/tests/test_coach_runtime.py -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$tests = (Get-ChildItem webapp\coach-runtime\test -Filter 'knowledge*.test.ts' | Sort-Object Name).FullName
node "--import=$loaderUrl" --test @tests
```

### Stop rule

- Task 6 is not complete, or the `visual_runtime_selector.v1` / OutcomeAssociation consistency Gate is not closed;
- the capture/native receipt would need to be modified, or an auditable visual context cannot be constructed from existing frozen Run facts + producer observation;
- without a real reviewed visual producer, annotation protocol, quality profile and distributable fixtures, an empty registry or synthetic profile must not be claimed as a production visual capability;
- any v1 asset would need to be modified to implement v2, or v1 historical traces cannot be validated by their original registry version;
- v2 cannot express a complete observation/quality/alternatives/cue/retest record with the frozen family contract fixture;
- knowledge entries would need to replace analyzers or trigger severity;
- sources cannot support the claim level, or absolute uncalibrated thresholds are required to be kept;
- Python/TS cannot read the same canonical Registry;
- a claim arises outside the Task 10R assessment that needs new sources to support it; the executor does not search online, use embeddings, or let the model automatically modify the Registry in this Task.

## Task 11 - Persistent aiming profile, plan and retest loop

> **Implementation status: backend implemented + verified (2026-07-24).** Comparable, deterministic, available individual metrics can idempotently enter the profile from a partial Analysis; synthetic, outcome-only, unavailable or inferred metrics remain forbidden. Deletion first invalidates the contribution, then cleans up the workspace; the profile, plan items, explicit user execution, matched/near-transfer retest and bounded Coach snapshot/context refs are all wired up. The combined core backend regression is `543 passed`.

### Purpose

Aggregate comparable evidence across multiple Runs into an updatable profile, and link the current production Training Plan to diagnosis, baseline, goals, execution, matched retest and near-transfer retest.

### Allowed files

- create `webapp/backend/aiming_profile_store.py`
- `webapp/backend/db.py`
- `webapp/backend/history_trends.py`
- `webapp/backend/training_plan_store.py`
- `webapp/backend/queue.py`
- `webapp/backend/worker.py`
- `webapp/backend/coach_commands.py`
- `webapp/backend/coach_context.py`
- `webapp/backend/schemas.py`
- `webapp/backend/routes.py`
- create `webapp/tests/test_aiming_profile_store.py`
- `webapp/tests/test_db.py`
- `webapp/tests/test_history_trends.py`
- `webapp/tests/test_training_plan_store.py`
- `webapp/tests/test_queue.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_commands.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_routes_coach.py`

### Tests first

- profile dimensions are updated only from comparable deterministic metrics/processed facts; session state recording that Coach accepted or rejected a candidate explanation may store evidence refs, but must never masquerade as a measured dimension;
- append-only profile contributions are idempotent by analysis ref; terminal retries do not duplicate, deletion first invalidates then deterministically rebuilds, and startup reconciliation repairs interrupted state;
- a single low-confidence Run does not override a multi-run high-confidence trend;
- conflicting evidence, counterexample refs and candidate hypothesis revisions are preserved, not averaged into a single definitive causation;
- exact scenario and validated cross-scenario normalized profiles are kept separate;
- plan items require diagnosis/knowledge/scenario/baseline/target/cue/dose/retest refs;
- plan items, plan executions and matched/near-transfer retests have stable owner/revision/status refs; completed dose and user feedback come from execution records, never guessed from chat;
- both matched delayed retests and near-transfer retests can be recorded/reviewed;
- analysis deletion keeps Coach/profile/history reference tombstones, does not keep deleted derived data, and deleted contributions no longer support the current profile;
- `profile.aiming.snapshot` is registered only after store/migration is ready, and returns bounded current dimensions/contribution/retest refs;
- no regression in command idempotency, owner scope, or the activate/adjust/review confirmation contract.

### Implementation steps

1. First build the SQLite migration, append-only contributions and the read/write model; profile updates use an idempotent analysis ref.
2. Extend the comparability predicate, conflict-preserving aggregation, deletion invalidation/rebuild and startup reconciliation.
3. Extend the production Training Plan schema/commands, adding stable facts for plan item/execution/retest; do not reconnect legacy `planning.py`.
4. Create/replace the contribution after the analysis terminal commit; retries do not accumulate duplicates; the deletion transaction invalidates first, and failures are recoverable.
5. Register `profile.aiming.snapshot` after the store is ready; the default Coach context returns bounded profile/retest refs; LLM candidate causation is stored only as revisable hypothesis state and does not enter formal metrics, severity or plan targets unless supported by a later deterministic retest contract.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest webapp/tests/test_aiming_profile_store.py webapp/tests/test_db.py webapp/tests/test_history_trends.py webapp/tests/test_training_plan_store.py webapp/tests/test_queue.py webapp/tests/test_worker.py webapp/tests/test_coach_commands.py webapp/tests/test_coach_context.py webapp/tests/test_routes_coach.py -q
```

### Stop rule

- experimental/inferred metrics would need to be written into the formal capability profile;
- the LLM would need to write directly to the database or bypass plan commands;
- retry/idempotency or owner isolation cannot be guaranteed;
- Coach/profile/plan would need to be deleted in order to delete an Analysis.

## Task 12 - Integrated release gates and frontend handoff

> **Implementation status: in progress / Tracking field blockers remediated, complete release Gate blocked (2026-07-27).** Real `Run 479` has passed the source -> analyzer -> evidence -> Coach query -> profile chain and the Desktop managed playback chain; subsequent remediation has closed video-fallback, Analysis Data, Tasks failure domain/time consistency and product-cadence capture lifecycle, while maintaining Tracking artifact byte parity. The current complete Gate is Python `1301 passed, 5 skipped`, Coach `75 passed`, Browser Playwright `47 passed, 3 skipped`, MSVC Rust `73 passed, 7 ignored`. This Task itself does not create or modify frontend files. Static, Dynamic and Switching do not yet each have a production-active exact scenario, and high polling-rate, AMD/Intel, real Provider/OAuth, real worker restart and release engineering are also not closed, so Task 12 must not be marked completed.

### Purpose

Use cross-family E2E, privacy sentinels, performance benchmarks and real Run validation to prove the complete downstream chain is ready to ship, and hand off the EvidenceSegment local playback interface to the formal frontend plan.

### Allowed files

- focused tests under `tests/**`, `webapp/tests/**`, `webapp/coach-runtime/test/**`
- small redistributable fixtures under `tests/fixtures/**`
- `docs/PROGRESS.md`
- `docs/ROADMAP.md` only for Gate status, not product scope changes
- `docs/DEVELOPMENT.md` only for stable commands/fixture instructions
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md` only for completion evidence
- frontend files are not allowed; playback implementation must be added to and authorized through the active frontend plan after the backend interface is frozen

### Tests first

- one E2E each for static clicking, dynamic clicking, tracking, switching, unknown/outcome-only, and outcome-only where `movement_aiming` is recognized but mechanism diagnosis is still forbidden;
- each launch family's ProcessedEventTable covers all analysis units and declares field catalog/row count/completeness; static explicitly verifies all flicks, not just representative EvidenceSegments;
- the full chain source -> canonical window -> analyzer -> evidence -> Coach query -> knowledge -> plan/profile refs;
- the complete allow-listed CanonicalRunFacts of a small Run enter the default Coach context; oversized facts are explicitly sectioned, and exact timeline/events can be losslessly paginated with an owner-bound cursor;
- the source field Registry golden covers all Stats/Performance fields known at launch; present/source-absent/omitted for known fields and unknown-field observability are auditable;
- Coach can consume scenario/config/outcome totals, whole-run/segment timelines and complete processed event tables; can use rank/filter/aggregate/co-occurrence/sequence to find supporting evidence and at least one counterexample, and can downgrade/reject a rule candidate issue, while raw CSV/protobuf/private parser/unknown fields sentinels do not enter payload/tool trace/message;
- event/segment compare golden proves local true values do not reuse the whole-run MetricRecord;
- the current loopback bridge transport response/Provider transcript can see the complete evidence tool result, while the SQLite command journal, tool events, message trace, and ordinary API responses/logs contain only the audit projection; recovery/retry does not depend on the discarded complete result;
- with no Provider, deterministic analysis/evidence/History remain available;
- raw/path/secret/video/frame sentinels cover payload, tools, trace, message, logs, API;
- crash/retry/deletion/reconciliation/idempotency;
- latency/CPU/peak memory/artifact size/context token/query budget benchmarks;
- real Run validation records the annotation protocol, validated visual domain, runtime compatibility, quantified expected/measured error for center/radius/identity/reentry, coverage/quality profile and failed items;
- when OutcomeAssociation is missing/ambiguous/projectile aggregate, dynamic/switching target-conditioned outcome claims are correctly unavailable.
- for each launch family static/dynamic/tracking/switching, at least one advertised scenario hash passes the corresponding fixture/analyzer/knowledge/visual-quality Gate; outside the manifest and user-declared fallback, no formal family claim is produced.

### Implementation steps

1. First list the release matrix and expected failures; do not let a single happy path masquerade as complete coverage.
2. Run focused/full Python, Pi, TypeScript, schema, sentinel and diff checks.
3. Run real Run validation without committing private raw data, and save aggregated/annotated evidence to Progress.
4. Freeze the EvidenceSegment API/local playback adapter and add a separate Task to the frontend plan; this Task does not overstep its authority to modify the UI.
5. Mark the plan completed only when all Gates pass; failed items remain in Roadmap/Progress.

### 2026-07-27 field checkpoint

| Gate | Status | Evidence / blocker |
|---|---|---|
| Tracking source / capture | passed on current NVIDIA host | `Run 479`: 60 seconds, Stats / Performance / Raw / MP4 available, Raw `51,443` points / `0` drop, MP4 `3,632` packets / `0` encoder/drop error |
| input-native | passed with limitation | `Analysis 1` honestly stays Preview / outcome-only, without fabricating target-relative mechanism conclusions |
| multimodal Tracking | passed with latency target miss | `Analysis 3` product chain passed; production Python 3.11 / OpenCV 5.0 three rounds were `147.242s / 151.134s / 148.039s`, median `148.039s`, artifacts all byte-identical to reference, quality `accepted`, target/crosshair coverage `99.944% / 100%`; the planned `<=130s` target was not met |
| Coach-safe context / profile / no Provider | passed | `coach_diagnostic_context.v3`, `analysis.evidence.list` returns 3 segments, `profile_contribution.v1` has 5 dimensions; when Provider is not configured only the activation entry is shown |
| privacy / owner / idempotency | passed for exercised path | public API, context, tool result and UI have no path / Raw trace / CSV / protobuf / private payload / secret / token / traceback; cross-owner is rejected, same-key replay returns the same Analysis |
| deletion / retry / restart recovery | passed | deletion probe keeps the Run-owned MP4 and deleted Coach ref; `Analysis 2 -> 3` attempt history is recovered after restart. Stale lease uses the existing `kinematics` domain and real write time; v19 only repairs exactly matched anomalous future rows |
| video-fallback Desktop playback | passed | EvidenceSegment and managed MP4 availability are decoupled; with no segment, the formal `VideoView` still plays the Run-owned MP4, missing media degrades locally to path-free HTTP 410, and artifact corruption still fails closed |
| Analysis Data UX | passed for Tracking evidence | `frontend_analysis_data.v1` provides bounded events/distribution and 120-point target-relative error; English limitations appear only in technical details, the formal UI uses user semantics and collapses unavailable metrics, no horizontal scrolling at 1280/960 |
| Desktop lifecycle log | passed at product cadence / stress residual recorded | real Tauri 40 × 250ms status all available, normal shutdown had 0 errors across all four categories and processes/ports were cleaned up; 50ms manual stress once had `1/120` transient unavailable, with no traceback or export misclassification |
| Static / Dynamic / Switching / cross-hardware | blocked | missing production-active exact scenario proof, high polling-rate and AMD/Intel physical Gates; the single Tracking row must not substitute for them |

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
python -m pytest -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$tests = (Get-ChildItem webapp\coach-runtime\test -Filter *.test.ts | Sort-Object Name).FullName
node "--import=$loaderUrl" --test @tests
git diff --check
git status --short
```

### Stop rule

- a reproducible fixture or real validation is missing for any launch family;
- the privacy/cost/owner/correctness Gate has not passed;
- private Raw/MP4/Stats/Performance would need to be committed to the repository;
- the formal UI would need to be modified directly, bypassing the frontend plan;
- analyzer/contract gaps can only be hidden via the Coach prompt.

## 4. Global acceptance

- Each completed Task reports changed files, verification commands/results, checks not run, deviations, risks and the final `git status`.
- Execute only one authorized Task at a time; without explicit instruction from Diandian, do not commit, do not push, and do not start the next Task.
- All Python tests set a nonexistent `KOVAAK_INSTALL_DIR` and must never scan real KovaaK data on the local machine.
- If any Task finds it needs to expand Allowed files, modify a frozen contract or depend on unmerged changes in the capture worktree, stop immediately and return to spec/plan review.
- The ship decision for the complete Coach is based on the Task 12 Gate; "the code path exists" or "the LLM can answer" must not substitute for verifiable completeness.
