# Launch Family Production Activation Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.
>
> **Status: active / Diandian authorized full-speed progress on 2026-07-27.** Still execute only one Task at a time; move to the next Task only after the current Task is completed and re-reviewed. Do not commit, do not push, do not modify the PRD / Architecture, and do not write private Raw, MP4, Stats or Performance data into the repository.

**Goal:** Using the already-captured real Static, Dynamic and Switching Runs, build a reproducible, strictly fail-closed production activation Gate for each of the three exact scenario hashes.

**Architecture:** Keep the exact-hash ScenarioProfile + launch manifest as the sole production switch. Static reuses the verified input-native analyzer; Dynamic uses an independently annotation-calibrated single-target visual producer and one-shot outcome association; Switching combines `Stats` kill boundaries with event-local target episodes for transition/acquire/settle/path, without building whole-run target identity and without relying on continuous-LG outcome association. The three families do not share unverified visual thresholds, identity models or outcome rules.

**Tech Stack:** Python 3.11, pytest, OpenCV, local MP4/Raw/Stats/Performance, versioned JSON registries, FastAPI/SQLite worker, pinned Pi Coach runtime.

---

## 1. Frozen inputs and decisions

### Real field inputs

| Family | Run | Scenario | Exact hash | Verified source |
|---|---:|---|---|---|
| Static | `1030` | `1wall 6targets small` | `7378a811f430b6072d052a75896afb98` | Stats / Performance / Raw / MP4, 60 seconds, `Pause Count=0` |
| Dynamic | `1032` + `1347` | `pasu small reload` | `a37d2ba4f3f33d59ae7018e37445a5e9` | Both runs have all four sources complete, 85.714 seconds, zero pauses; frozen `1032=calibration`, `1347=untouched holdout` |
| Switching | `1036` + `1038` | `beanTS Larger` | `3b42bdfd38a6b194737d650f3f53e8c1` | Both runs have all four sources complete, 60 seconds, zero pauses; frozen `1036=calibration`, `1038=untouched holdout` |

The `voxTargetSwitch Click` in `Run 1034` serves only as a boundary sample for click-based target switching and does not replace the continuous-LG Switching Gate. Historical `Analysis 6 / 7 / 8` keep their frozen outcome-only results; after activation, create new Analyses and do not rewrite historical snapshots.

### Adopted approach

1. **Adopted: per-family exact activation.** Each hash independently binds profile, fixture, review, quality and association rule.
2. **Rejected: classification by scenario name or keywords.** Same-name, revised and unknown hashes remain outcome-only.
3. **Rejected: one generic CV producer covering both Dynamic and Switching.** Dynamic only needs target geometry near the click; Switching needs cross-frame dual-target identity, and the failure modes differ.
4. **Rejected: treating complete capture as proof of algorithm quality.** Source completeness only proves the inputs are usable; it does not prove the detector, identity or outcome association is correct.

### Private data boundary

- Raw MP4, Raw, Stats, Performance and absolute paths stay only in the field data root.
- The repository only allows small, redistributable synthetic fixtures, quantified annotation summaries, source digests, protocol/version/ref and irreversible aggregate values.
- Frames, video bytes, Raw points and raw CSV/protobuf never enter Coach, Provider, regular APIs, test logs or Git.

## Task 1 - Activate exact Static input-native scenario

> **Implementation status: completed (2026-07-27).** Exact hash `7378a811f430b6072d052a75896afb98` is bound to a reviewed static profile, a path-free redistributable fixture and an active launch manifest. Final field `Analysis 11` generated `native_flicking.v1` from Run 1030, with 123/123 per-flick rows complete and 0 target-relative metrics; due to `alignment_partial` the result stays `support_status=partial`, without masking the 0.999866 coverage. The two Static profile dimensions are medium/comparable; the Coach v3 context is 30,640 bytes, retains 8 table query types and does not duplicate inline sample refs. Focused verification is `157 passed`, Coach context is `42 passed`; historical Analysis 6 stays outcome-only.

### Allowed files

- `knowledge/scenarios/registry.v1.json`
- `knowledge/scenarios/launch-manifest.v1.json`
- create `tests/fixtures/scenarios/1wall-6targets-small-static.v1.json`
- `tests/test_scenario_profiles.py`
- `tests/test_native_flicking_analysis.py` only if an exact packaged fixture assertion is needed
- `webapp/tests/test_worker.py`
- `webapp/tests/test_aiming_profile_store.py` only for exact supported contribution eligibility
- `webapp/backend/worker.py` only for the reviewed Static scenario result projection defect proven by field Analysis 9
- `webapp/backend/aiming_profile_store.py` only for one-to-one native Static metric-key projection into existing namespaced profile dimensions
- `webapp/backend/coach_context.py` only to deduplicate per-event refs from v3 metric summaries when the same rows remain queryable through ProcessedEventTable refs
- `webapp/tests/test_coach_context.py` only for fresh projection and serialized v3 re-coercion coverage
- `docs/PROGRESS.md`
- this plan for evidence/status only

### Tests first

1. Add a failing packaged-asset test: exact hash resolves `active`, `aim_family=static_clicking`, `allowed_analyzers=[native_flicking.v1]`, metric families `input_kinematics/static_clicking`.
2. Assert name-only, another `1wall 6targets small` hash, `pending_gate`, `retired` and unlisted profiles remain outcome-only.
3. Assert the exact v3 snapshot dispatches `native_flicking.v1`, emits complete per-flick ProcessedEventTable and no target error/overshoot/undershoot.
4. Assert supported deterministic metrics may create profile contribution; outcome-only results still may not.
5. Keep legacy frozen static compatibility unchanged.

### Minimal implementation

1. Add a reviewed Static profile with exact hash. Set `target_count_model=concurrent` only after field-frame review confirms simultaneous targets; otherwise stop and record `unknown` rather than guessing.
2. Add a small fixture containing taxonomy, source-contract versions, field-review refs and aggregate evidence only.
3. Add the matching `active` manifest entry after all focused tests pass.
4. Do not modify analyzer formulas, thresholds, worker dispatch or Coach knowledge unless a failing test proves a real integration defect; any such defect requires scope review first.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
.\.venv\Scripts\python.exe -m pytest tests\test_scenario_profiles.py tests\test_native_flicking_analysis.py webapp\tests\test_worker.py webapp\tests\test_aiming_profile_store.py -q
```

Field verify: create a new input-native Analysis from `Run 1030`; require `native_flicking.v1`, supported static metrics, complete rows, no visual claims, Coach-safe evidence and eligible profile contribution.

### Stop rule

- Static regression changes an existing formula, threshold, SPARC version or segmentation.
- Activation requires target-relative facts from Raw or unreviewed video.
- Any unknown hash gains a family claim.

## Task 2 - Calibrate and activate exact Dynamic scenario

> **Implementation status: completed (2026-07-27, partial evidence ceiling).** Exact hash `a37d2ba4f3f33d59ae7018e37445a5e9` is bound to a reviewed round detector, independent calibration/holdout annotation ledgers, an accepted quality profile and an active manifest. Calibration is `133/133`, coverage `1.0`, FPR `0`; untouched holdout is `124/125`, coverage `0.992`, FPR `0`, and the only real miss is `99px²`, below the frozen `min_area=100`. The conservative envelope is center median `1.032295px`, P95 `3.519083px`, radius error `0.749257px`; identity/re-entry remain unavailable.
>
> Final field `Analysis 16 / 17` generated `dynamic_clicking.v1` from Run `1032 / 1347` respectively, worker wall time `111s / 137s`, ProcessedEventTable `107/107` and `106/106` complete, artifact `3,334,224 / 3,319,603` bytes, quality `accepted`, support `partial`. Each has 1 playable EvidenceSegment, 128 bounded markers, a Coach v3 table ref and 8 query capabilities; path / CSV / Performance / protobuf / secret/token sentinels are `0`. Normalized click error coverage is only `9.35% / 12.26%`, so contributions remain low/not-comparable, History explicitly marks `insufficient_metric_coverage`, and Coach does not generate knowledge candidates without a comparable basis. The one-shot outcome rule is not registered; acquisition, relative velocity and target-state outcome remain unavailable; this is not hiding failures via prompt or UI.
>
> Tests-first fixed the Dynamic top-level scenario projection, cross-Analysis condition taxonomy and History parsing of versioned visual profile refs. The final Task 2 focused run is `289 passed, 2 skipped`; compileall and scoped `git diff --check` pass.

### Prerequisite

Two complete Runs with the same exact hash/profile/condition are required: one calibration Run and one untouched holdout Run. Currently frozen: `Run 1032 = calibration`, `Run 1347 = untouched holdout`; both are `pasu small reload`, exact hash `a37d2ba4f3f33d59ae7018e37445a5e9`, all four sources complete, 85.714 seconds, zero pauses. `Run 1040` is a different scenario, `1wall5targets_pasu`, and must not be mixed into this split.

### Allowed files

- `knowledge/scenarios/registry.v1.json`
- `knowledge/scenarios/launch-manifest.v1.json`
- `knowledge/scenarios/outcome-association-rules.v1.json`
- `kovaak_tracker/visual_signals.py` only for a versioned reviewed-profile/selector adapter or a defect proven by annotation
- `kovaak_tracker/outcome_association.py` only if the existing one-shot rule cannot represent the reviewed contract without weakening it
- `webapp/backend/worker.py` only for reviewed producer registration and exact dispatch
- `kovaak_tracker/dynamic_clicking_analysis.py` only for a proven adapter defect; metric formulas stay frozen
- create bounded fixtures under `tests/fixtures/visual_signals/` and `tests/fixtures/scenarios/`
- `tests/test_visual_signals.py`
- `tests/test_outcome_association.py`
- `tests/test_dynamic_clicking_analysis.py`
- `tests/test_scenario_profiles.py`
- `tests/coach/test_advice_dynamic_clicking.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/backend/history_trends.py` only for the explicitly authorized versioned visual-profile ref parser fix
- `webapp/tests/test_history_trends.py`
- `docs/PROGRESS.md`
- this plan for evidence/status only

### Tests first

1. Freeze calibration/holdout split before tuning; tests reject overlap and digest mismatch.
2. Annotation ledger validates independent reviewer, target ID, center/radius, HUD exclusion, visible/occluded/merged state and click-window coverage.
3. Exact selector binds scenario hash, decoded resolution and canonical video mapping version; another hash/profile cannot reuse it.
4. Measure center median/p95, radius error, false-positive rate and coverage on calibration and holdout. Identity/re-entry claims remain disabled unless those conditions were actually observed and annotated.
5. One-shot association requires the reviewed hitscan condition, exact source bindings, Raw click, stable target geometry and unambiguous timing; ambiguous/non-one-shot events remain unavailable.
6. Dynamic analyzer may expose click-relative geometry without outcome association, but target-conditioned accuracy/outcome claims require a valid association.
7. Active manifest dispatches only after producer/profile/rule/analyzer/knowledge tests pass; unlisted/pending/mismatched inputs stay outcome-only.

### Minimal implementation

1. Run the existing round detector against both field Runs without changing thresholds; collect annotated errors first.
2. If existing detector passes both sets, register a new exact reviewed quality profile. If it misses, tune only against calibration, then rerun untouched holdout; do not relax the quality schema.
3. Register a scenario-specific one-shot outcome rule only for conditions demonstrated by Stats/Raw/visual annotations.
4. Add profile and manifest entry last, after all focused and field Gate checks pass.
5. Run new multimodal Analyses for both Dynamic Runs; require real `dynamic_clicking.v1`, complete rows, bounded EvidenceSegments, Coach knowledge refs and comparable exact-scenario history.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
.\.venv\Scripts\python.exe -m pytest tests\test_visual_signals.py tests\test_outcome_association.py tests\test_dynamic_clicking_analysis.py tests\test_scenario_profiles.py tests\coach\test_advice_dynamic_clicking.py webapp\tests\test_worker.py webapp\tests\test_coach_context.py webapp\tests\test_history_trends.py -q
```

Record both Run wall times, quality metrics, association included/excluded counts, artifact size and limitations. No latency target is invented before the first measurement.

### Stop rule

- Only one complete exact-condition Run exists.
- Detector can only pass by using holdout for tuning, lowering quality thresholds or hiding misses/false positives.
- Cross-frame identity, occlusion/re-entry or predictive-lead is claimed without corresponding annotation evidence.
- Outcome association relies on nearest target, `.perf` aggregate or scenario name.

## Task 3 - Build and activate exact event-local Switching episode path

> **Field split frozen (2026-07-27):** `Run 1036 = calibration`, `Run 1038 = untouched holdout`. Both have exact hash `3b42bdfd38a6b194737d650f3f53e8c1`, complete Stats / Performance / Raw / MP4, resolved/finalized, 60 seconds, zero pauses; at freeze time `1038` had no associated Analysis. Any source identity or status change invalidates this split.
>
> **Scope decision (2026-07-28, ruled by Diandian):** The formal Switching model is fixed as `Stats kill boundary -> event-local post-kill acquisition/tracking episode -> transition/acquire/settle`. `Stats` confirms "the previous target is already dead"; vision only proves the subsequent crosshair acquire, settle and path onto the next observable target, and need not and must not infer the persistent identity of the just-killed target. Reuse the existing detector, per-frame observations, Tracking geometry and Evidence primitives; never create or extend global multi-target identity, persistent-ID, re-entry or a second generic tracker. Crossing, merge, disappearance and re-entry only end the affected local candidates; when overlap occurs at the kill, determining which target died is not required. Continuous-LG hold and discrete clicks serve only as input provenance and do not define the family; never synthesize shot, first-damage or selection. Without a verifiable `Stats` kill, no formal Switching row may be produced; visual ambiguity after a single kill excludes only that kill chain. Whole-run persistent identity, identity-switch rate, cross-occlusion recovery and re-entry accuracy are permanently removed from this Task Gate.
>
> **Implementation status: completed (2026-07-28, partial evidence ceiling).** Exact beanTS hash `3b42bdfd38a6b194737d650f3f53e8c1` is bound to an accepted event-local producer, a frozen detector config ref and an active manifest. An observation gap `>50ms` cuts the episode; merge/crossing only ends spatially affected episodes, and a safe third target continues. The Switching producer bypasses whole-run identity/re-entry computation; continuous-LG association, the fallback analyzer and dedicated dead test paths have been deleted, with the second wave netting about `680` lines removed from production code and about `827` lines removed from tests. The final focused suite is `307 passed, 1 skipped`. After the fix, new `Analysis 20 / 21` generated `64/64` and `83/83` complete Stats-bounded chains from `Run 1036 / 1038` respectively, worker wall time about `73s / 77s`; the distribution of the five public event types matches the chain count, public EvidenceSegments are `64/64` playable, and the managed MP4 range returns HTTP `206`. Both Coach contexts are v3, each with 1 table ref and 8 query capabilities; profile contributions each write 4 exact-scenario dimensions. Due to strict evidence coverage, History stays `no_comparable_baseline` without lowering the bar. Selection, first-shot, first-damage, persistent identity and re-entry are not metrics; path/secret/token/traceback sentinels in public DTOs are `0`. The old `Analysis 18 / 19` are kept as pre-fix diagnostic evidence and do not serve as the final Gate.

### Allowed files

- `knowledge/scenarios/registry.v1.json`
- `knowledge/scenarios/launch-manifest.v1.json`
- `knowledge/scenarios/outcome-association-rules.v1.json`
- `kovaak_tracker/visual_signals.py` only for a thin exact-scenario contact-episode adapter over existing detector/observation primitives
- `kovaak_tracker/outcome_association.py` only for optional versioned Stats outcome enrichment; it must not gate base transitions
- `kovaak_tracker/target_switching_analysis.py` for the thin episode composer; existing metric meanings stay frozen
- `webapp/backend/visual_worker_process.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py` only for new producer/rule version registration
- create bounded fixtures under `tests/fixtures/visual_signals/` and `tests/fixtures/scenarios/`
- `tests/test_visual_signals.py`
- `tests/test_outcome_association.py`
- `tests/test_target_switching_analysis.py`
- `tests/test_scenario_profiles.py`
- `tests/coach/test_advice_target_switching.py`
- `webapp/tests/test_visual_worker_process.py`
- `webapp/tests/test_worker.py`
- `webapp/tests/test_coach_context.py`
- `webapp/tests/test_history_trends.py`
- `docs/PROGRESS.md`
- this plan for evidence/status only

### Tests first

1. Existing target observations form independent contact/tracking episodes only inside continuous, unambiguous local visibility windows; detector order changes do not change a safe episode.
2. Crossing, merge, disappearance and re-entry end only the affected episode. Later observations start new episodes, never recover an old identity, and do not invalidate other safe episodes in the Run.
3. The composer creates one formal chain only from a parsed `Stats` kill boundary to the first following, locally verifiable acquisition episode. It does not need to identify the dead target. Ambiguous or incomplete post-kill evidence rejects only that kill chain; other safe chains remain available.
4. Transition/acquire/settle/path rows and metrics require the parsed `Stats` kill boundary. They begin at that boundary and never infer a previous visual target, selection, shot or first damage.
5. continuous-LG hold and discrete click provenance are both accepted without defining the Switching family. A held interval may span many kills, but no per-shot, first-damage or selection event is synthesized.
6. Merge, crossing, disappearance or re-entry at the kill boundary do not require a target-identity decision. Only ambiguity that prevents finding the next locally verifiable acquisition rejects the affected kill chain; nearest-target or post-hoc identity matching is forbidden.
7. Selection, first-shot, first-damage, persistent identity and re-entry remain unavailable in all paths.
8. Worker child supports `target_switching` postprocess and downgrades only missing or unsafe kill chains, or the whole Analysis to outcome-only when no safe chain remains, without losing native evidence.
9. Only the exact accepted observation/episode producer + profile + active manifest dispatches `target_switching.v1`. All hash/profile/producer mismatches fail closed. Complete ProcessedEventTable, EvidenceSegments, Coach refs and profile contribution use only Stats-bounded observable rows.

### Annotation protocol

1. Freeze source digests, canonical window, selector and detector config.
2. Use only `Run 1036` to freeze versioned post-kill acceptance criteria: kill timestamp alignment, minimum next-target observation/local duration, local uniqueness and acquire/settle evidence. Do not preselect or retune those values on holdout.
3. Annotate each `Stats` kill candidate: kill boundary, first following local acquire, settle, path observability and every rejection reason. A merge at the kill boundary is not an identity annotation failure. `selection`, `first-shot`, `first_damage`, persistent identity and re-entry default unavailable.
4. Run the frozen criteria unchanged on untouched `Run 1038`. Independent review reports Stats-kill chains included and rejected counts, coverage, ambiguity reasons and false positives. Unpassed post-kill acquire/settle quality disables Switching activation.

### Minimal implementation

1. Reuse the existing detector and observation primitives through a thin exact beanTS adapter that emits event-local post-kill acquisition/tracking episodes plus explicit local boundaries. Remove or simplify Task 3 code that exists only for global persistent identity.
2. Make `target_switching_analysis` a thin kill-boundary composer: for each `Stats` kill, find the first safe subsequent episode and compute kill-to-acquire transition/path/settle/correction. It must not infer player intent, a dead-target identity or long-lived identity.
3. Keep continuous-LG/discrete input only as provenance. Remove the whole-Run `identity_result.status == accepted` requirement and continuous-LG outcome-association production dependency; each formal row is bounded directly by a parsed Stats kill.
4. Keep the isolated visual child and worker integration only as needed for exact episode production; do not duplicate a general tracker or change capture/native receipts.
5. Validate the frozen episode pipeline on untouched `Run 1038`; register the exact active manifest entry last.
6. Run new multimodal Analyses from `Run 1036` and `Run 1038`; require `target_switching.v1`, Stats-bounded observable transition rows, honest unavailable fields, Coach query/knowledge refs and profile contribution.
7. Report Task 3-owned lines added and removed and identify deleted global-identity-only code; do not count or revert unrelated dirty work.

### Verify

```powershell
$env:KOVAAK_INSTALL_DIR='Z:\__aiming_cookie_test_missing__'
.\.venv\Scripts\python.exe -m pytest tests\test_visual_signals.py tests\test_outcome_association.py tests\test_target_switching_analysis.py tests\test_scenario_profiles.py tests\coach\test_advice_target_switching.py webapp\tests\test_visual_worker_process.py webapp\tests\test_worker.py webapp\tests\test_coach_context.py webapp\tests\test_history_trends.py -q
```

### Stop rule

- Versioned post-kill acceptance criteria were not frozen on calibration, or the frozen criteria cannot distinguish useful and ambiguous kill chains on untouched holdout.
- Any crossing, merge, disappearance or re-entry continues an old identity; an ambiguous/incomplete post-kill window suppresses unrelated safe rows; or an unsafe local episode still emits a transition.
- A formal transition row lacks a parsed Stats kill boundary, is bound to a guessed dead target, or relies on nearest-target matching, a `.perf` aggregate or scenario name.
- Analysis or Coach claims selection, first-shot, first-damage, persistent identity or re-entry; or a new producer would require changing capture/native receipt or exposing media to Coach/Provider.

## Task 4 - Integrated family, Coach and release Gate

> **Implementation status: in progress; the full-suite and Coach conversation-loop blockers were cleared on 2026-07-29, while the complete knowledge/plan field condition still fails closed per evidence.** Existing Runs were reused and `Analysis 22 / 23 / 24 / 25` were newly created serially through the formal `/analyze` API; all four used 1 attempt, `support=partial`, and passed the public DTO privacy sentinel. PowerShell only monitored the existing worker process tree, adding no product telemetry: Static was `14.097s / 13.250 CPU-s / 189.1 MiB peak WS / 3,085,034 bytes / 123 rows`, Dynamic was `85.938s / 394.516 CPU-s / 373.1 MiB / 3,319,603 bytes / 106 rows`, Tracking was `127.611s / 533.703 CPU-s / 393.2 MiB / 869,250 bytes / 382 aggregate rows`, and Switching was `75.123s / 299.172 CPU-s / 380.2 MiB / 2,925,955 bytes / 83 rows`. These are serial warm-cache replays of the same Run; a single Tracking run under `130s` does not override the earlier three-run median of `148.039s`, so the stable performance Gate still has not passed. All four can be read-only projected to `coach_diagnostic_context.v3`, at roughly `30.1 / 10.6 / 22.8 / 9.7 KB`, each with 8 query capabilities. A family without a grounded issue or an active Training Plan still must not fabricate knowledge/plan refs; this evidence boundary is not a conversation dead-loop regression.

The 2026-07-28 Coach field probe used four field DB copies, the same saved DeepSeek profile whose public status is `ready`, and the formal Pi sidecar, without rewriting the original field DBs. Dynamic `Analysis 23`, Tracking `24` and Switching `25` each completed one real Agent run and honestly returned a "no clear problem at the moment" intake; none of the three had knowledge, plan, confirmation, target identity or target-selection inference, but the existing planner cannot turn errors the user subsequently describes into a grounded candidate, so this path cannot naturally continue. Static `Analysis 22` has an observation, a primary candidate and an alternative, and should have entered hypothesize after the discriminator; in three consecutive real Agent runs, the Provider draft was downgraded by the Teaching validator to the same local safe fallback each time, the TeachingSession stayed at `intake / version 1` with no tool event, and it never entered teach/knowledge/plan. Both paths correctly blocked ungrounded output and side effects, yet they form a non-continuable product usability defect and do not satisfy this Task's complete real-chain Gate. Targeted existing automation additionally passed with `442 passed, 1 skipped`, covering four-family dispatch, outcome-only controls, privacy/owner/idempotency, retry/deletion/restart, artifact revision/checksum and History comparability. Rerunning the full Python stop test 10 more times consistently exposed the test indexing private `_tasks` after cleanup; this is currently not a production cleanup defect, and the test still needs to be fixed under a separate authorized scope.

The 2026-07-29 follow-up reused the same ready DeepSeek profile on four new field DB copies. Static `Analysis 22` advanced from `intake` to `hypothesize / version 2` in the first turn; the second-turn reply was different, no longer carried the original discriminator question, and did not advance again; neither turn had tool/confirmation. Dynamic `23`, Tracking `24` and Switching `25` all returned bounded no-lesson replies and stayed at `intake / version 0`, with no question, candidate, prescription, tool or confirmation. After the two tests-only fixes, `test_task6_backend_contracts.py` is `18 passed`; the full Coach Node suite is `156 passed`, full isolated Python is `1440 passed, 5 skipped`, and compileall and whole-worktree `git diff --check` pass. The original field DBs, Provider credential and Run/media were not rewritten; temporary copies and child processes have been cleaned up.

### Allowed files

- focused tests already authorized above
- small redistributable fixtures already produced above
- `docs/PROGRESS.md`
- `docs/ROADMAP.md` only for Gate status
- `docs/DEVELOPMENT.md` only for stable replay commands
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md` only for Task 12 evidence
- `webapp/tests/test_task6_backend_contracts.py` only for the two tests-only v20/terminal-cleanup expectation repairs authorized on 2026-07-29
- this plan

### Tests first / field matrix

1. Static, Dynamic, Tracking and Switching each produce one new exact-hash production Analysis; manifest-external and movement-aiming controls remain outcome-only.
2. Source -> canonical window -> analyzer -> evidence -> Coach queries -> knowledge -> profile/plan refs is exercised for every activated family.
3. Coach checks supporting evidence and at least one counterexample where available; it does not invent target identity, selection, first damage or causes.
4. Raw/path/secret/video/frame/private payload sentinels remain absent from public DTO, tool trace, message, logs and Provider transcript.
5. Retry, deletion, restart, owner and idempotency paths remain correct.
6. Record latency, CPU, peak memory, artifact size, query/token budget and unavailable fields per family.
7. Run focused suites, full Python with nonexistent KovaaK path, full Coach Node suite and `git diff --check`. Frontend/desktop smoke is required only if an exposed contract or user-visible state changes.

### Stop rule

- Any privacy/owner/quality/correctness Gate fails.
- A family can pass only by prompt wording or UI hiding rather than analyzer evidence.
- Private source artifacts would need to be committed.
- Required fixes exceed this plan's Allowed files or change a frozen product/architecture contract.

## 2. Execution order and reporting

1. Execute Task 1 first and report changed files/tests/field result/status.
2. Execute Task 2 only after the second Dynamic Run is finalized and calibration/holdout split is frozen.
3. Execute Task 3 after the event-local post-kill annotation protocol is frozen; do not borrow Dynamic thresholds.
4. Execute Task 4 only after Tasks 1–3 are individually reviewed.
5. No commits or pushes until Diandian separately authorizes a commit batch. Preserve the current dirty worktree and report new changes separately.
