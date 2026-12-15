# Backend Full Review Ledger

> Status: complete. Created and completed on 2026-07-24. This file is the execution contract, cross-session/compaction recovery point, and final assessment for this round's 12-track audit; confirmed, pending field measurement, release Gate, and rejected candidate are partitioned into separate sections, and conclusion strength must not be rewritten across sections.

## 1. Audit Goals

Perform a full read-only audit of the current dirty worktree's backend, native capture, analysis, Coach, data layer, tests, release boundaries, and their primary owning documents. The final answers must address the following questions:

1. When real users run KovaaK, whether any unacceptable CPU, GPU, memory, disk, thread, queue, or frame-time burden exists at each stage: idle, game running, Challenge capture, post-run analysis, and Coach invocation.
2. Whether there are confirmed duplicate features, duplicate state machines, duplicate schema/validator/projector, unnecessary complexity, and maintenance risks.
3. Whether data, queues, retry, delete recovery, migration, legacy-version reading, security, and diagnostics boundaries are reliable.
4. Whether the current architecture can be extended at reasonable cost to Aim Lab, hand cameras, new observation channels, new aim families, and new frontend consumers.
5. What direct conflicts, outdated conclusions, or omissions exist among the current code, tests, PRD, Architecture, Roadmap, Progress, active spec/plan, Development, UI/UX, and the design system.

## 2. Frozen Boundaries

- Audit target: the complete actual state of the current dirty worktree, not just `origin/main`; use Git to distinguish the committed baseline from uncommitted changes.
- Allowed: reading code and docs; running static checks, tests, and fixture/synthetic benchmarks; reading existing non-product field evidence explicitly intended for auditing; temporary artifacts go only in `E:\DevCache\temp`.
- Forbidden: modifying business code; modifying the PRD or product decisions; launching KovaaK; initiating real Challenge capture; reading or modifying the real product database; committing, pushing, or creating branches; scattering subagent intermediate records across the repository.
- Performance conclusions that require human A/B testing are marked `pending field measurement`; static reasoning or old evidence must never be passed off as current measurements.
- PRD, UI/UX, and architecture modifications only produce recommendations; items requiring sign-off from Diandian must be explicitly marked.
- Each subagent is read-only and returns evidence. Only the lead reviewer may update this ledger.

## 3. Git Baseline

- Workspace: `C:\Users\Wazi\Desktop\Aiming-cookie`
- Branch: `main`
- HEAD: `e5598939ae1f4a688b3b52696986dbef6b0314e7`
- Relation to upstream: `main...origin/main [ahead 12]`
- State at audit start: 68 tracked modified entries, 36 untracked entries, 104 dirty entries in total.
- Changes known to exist before this audit round include docs, Coach, the Python analyzer, the FastAPI backend, the Node coach runtime, Rust/Tauri capture, tests, the knowledge registry, and the scenario registry. Except for this file and the `docs/README.md` index line required at the end, all are treated as the user's pre-existing changes.

## 4. Evidence and Severity Criteria

Each confirmed finding must include:

- A unique ID and P0/P1/P2/P3;
- Exact file and line numbers;
- Verifiable evidence or commands;
- User/developer impact;
- Boundaries between verified facts, static evidence, reasoning, and pending field measurement;
- Minimal fix direction, without writing speculative refactors as mandatory items;
- Whether sign-off from Diandian is required;
- Lead reviewer verification status.

Severity:

- P0: can currently cause data corruption, serious security problems, game/capture unavailability, or requires an immediate release stop.
- P1: high-probability errors in the real main flow, obvious performance contention, unrecoverable states, direct violation of a frozen contract, or extension substantively blocked by core coupling.
- P2: reliability, maintainability, performance, or documentation-consistency issues with clear trigger conditions; fixes should be scheduled.
- P3: low-risk debt, insufficient diagnostics, outdated descriptions, or structural issues to address before a future trigger.

Invalidity conditions: a long file, duplicated text, theoretical possibility, generic best practices, or unconfirmed dependency warnings alone must never become a finding.

## 5. Twelve-Track Audit Matrix

| ID | Wave | Track | Core Scope | Status | Owner/Recovery Notes |
|---|---:|---|---|---|---|
| R01 | 1 | Burden during game and Challenge | Rust capture, Raw Input, WGC, MF encoder, watcher, threads, frame time | verified | Terra high wave-1; lead reviewer reopened release/polling/backpressure call chains |
| R02 | 1 | Post-run processing burden | MP4 decoding, CV, analyzer, worker, peak memory, disk I/O, concurrency | verified | Terra high wave-1; lead reviewer reopened native/video/evidence call chains |
| R03 | 1 | Lifecycle and capacity | 300-second buffer, queues, backpressure, dropped frames, exit recovery, long-term storage growth | verified | Terra high wave-1; lead reviewer reopened Raw/barrier/storage/recovery call chains |
| R04 | 2 | Duplicate implementations and test quality | schema, validator, projector, state machines, error handling, fixtures, fake coverage | verified | Terra high wave-2; lead reviewer verified fixture/parity/forbidden-key drift |
| R05 | 2 | Complexity and module boundaries | Oversized functions, coupling, private helpers, hidden dependencies, unnecessary abstractions and compatibility layers | verified | Terra high wave-2; 1 false positive rejected, 2 downgraded/phased |
| R06 | 2 | Data reliability | SQLite migration, transactions, retry, idempotency, delete recovery, races, legacy data compatibility | verified | Terra high wave-2; P0 shared-connection interleaving reproduced by lead reviewer on a temporary DB |
| R07 | 3 | Analysis and teaching correctness | Metric definitions, confidence, Scenario Gate, degradation, Coach over-interpretation, validity boundaries | verified | Terra high wave-3; lead reviewer verified product-path reachability |
| R08 | 3 | Extension architecture | Aim Lab, hand cameras, new sensors, new aim families, versioned observation channels | verified | Terra high wave-3 + lead reviewer; no current P0/P1, trigger-based migration Gate formed |
| R09 | 3 | API, security, and Provider | owner isolation, secret/path/raw leakage, permissions, context cost, interface versioning | verified | Terra high wave-3; lead reviewer verified sidecar lifecycle, preview deployment contract, and public result path |
| R10 | 4 | Tests, CI, dependencies, and release | Coverage blind spots, flaky/slow tests, Windows, Python/Node/Tauri, licenses | verified | Terra high wave-4; lead reviewer distinguished new findings from Roadmap's known No-Go Gates |
| R11 | 4 | Documentation source-of-truth consistency | PRD, Architecture, Roadmap, Progress, spec, plan, Development, and code | verified | Terra high wave-4; PRD needs no change due to this round's findings, Progress/Roadmap closeout must be corrected |
| R12 | 4 | UI/UX, operability, and adversarial review | partial/outcome-only/failure/retry/delete/missing video/diagnostics/storage; challenge the previous 11 tracks | verified | Terra high + lead reviewer; UI state contract sufficient, reject/downgrade/merge/keep completed |

Status uses only `pending | running | agent-complete | verified | blocked | deferred-field-test`. At most 3 subagents run concurrently per wave; start the next wave only after slots are released.

## 6. Lead Reviewer Verification Rules

1. For every subagent finding, reopen the corresponding code and call chain; do not copy conclusions directly.
2. Prioritize looking for counter-evidence, existing guards, tests, and upstream contracts; confirm the trigger conditions actually exist.
3. Performance numbers must state the machine, input, command, sample size, and whether they ran in parallel with the game. Old field evidence can only prove results at that time.
4. Security findings must state the asset, entry point, trust boundary, and actual impact; a local single-user design must not be held to unrelated Web multi-tenant assumptions.
5. Distinguish documentation conflicts: direct conflict at the same layer, gap between upstream contract and implementation, outdated status, reasonable summary difference, proposal not implemented.
6. After verification, write conclusions into this file; rejected candidates are recorded only under "Adversarial Review and Exclusions" to avoid repeated re-raising later.

## 7. Findings

### Summary

- Final confirmed: `2 P0 / 5 P1 / 13 P2 / 7 P3`; additionally 4 known No-Go release Gates, 5 groups pending human/hardware field measurement, and 8 explicitly rejected or out-of-scope candidates.
- Real-use performance: the current direction of GPU capture, drop-first bounded queue, and no CPU encoder fallback is correct; there is no A/B evidence from this round proving that running Aiming Cookie significantly slows KovaaK. Confirmed risks are concentrated in capture not being released after KovaaK exits, missing QoS for finalizer/CV/next run, and full materialization of post-run Raw/visual; game frame time, three GPU vendors, and high polling rates still must be field-measured.
- Correctness and data: test DB isolation and the globally shared SQLite transaction are the two P0s; uploading stuck permanently, Raw integrity, frame PTS completeness, and partial native 1.0 diagnosis make up the rest of the five P1 main-flow issues.
- Code quality: no "large-scale duplication" was found that would justify forcing the four families into a table-driven design or merging cross-language security validation; confirmed duplication/drift is mainly native trajectory double construction, the Knowledge validator acceptance set, snapshot shape, and a few projector/test entry-point dependencies.
- Maintainability and extension: the current KovaaK-specific source adapter conforms to v1 least privilege and should not be generalized into plugins now. Introduce versioned `run_ref + source_kind` only after Aim Lab is approved; hand cameras must first freeze consent, local-only raw, camera/biometric classification, calibration/clock, retention/tombstone, and the Coach allowlist.
- Docs and UI/UX: the most recent PRD commit is 2026-07-20, and the current dirty PRD also has new changes, so it is not "long un-updated"; this round requires no PRD changes. UI/UX coverage of onboarding, partial/outcome-only, missing video, Coach unavailable, History/Storage, and deletion states is sufficient; the real gaps are that formal routes are not yet implemented and the frontend adapter has drifted from backend/native DTOs. The backend closeout in Progress/Roadmap must be reopened due to the two P0s.

### Confirmed

#### P1-01 - No runtime release path for the capture session after KovaaK exits

- Evidence: `webapp/frontend/src-tauri/src/capture_coordinator.rs:854-870` only closes Raw and enters `Finalizing` when the process exits; that phase returns immediately in subsequent monitoring. Only `release_capture_session()` at `1014-1031` in the same file stops WGC/encoder and returns to waiting. The only Python call site in the entire repo is the runtime shutdown in `webapp/backend/kovaak_capture_finalizer.py:103-130`; the normal finalizer path has no release, and `webapp/backend/desktop_runtime.py:267-268` also only calls it when the entire desktop runtime exits.
- Trigger and impact: the user enables automatic capture, exits KovaaK, but Aiming Cookie keeps running. On the next KovaaK launch, the coordinator is still in `Finalizing` and will not establish a new Raw/WGC session; old WGC/hardware encoding/up to 384 MiB replay resources can also remain alive.
- Boundary: the state machine and call sites are verified static facts; actual GPU driver usage after exit is still pending field measurement. Releasing simply "after each Run is finalized" is not viable, because Stats can arrive between multiple runs within the same KovaaK process, and early release would break the next run's pre-roll.
- Minimal direction: add an explicit process-exit -> pending finalizer drain -> same-session release handshake, and define a bounded grace timeout for exit paths where no new Stats/Performance arrives; add restart-without-app-exit and exactly-once release tests.
- Sign-off: Diandian must freeze the post-exit evidence grace window; fixing the stuck-in-`Finalizing` issue itself does not require changing product scope.

#### P1-02 - Raw barrier does not carry dropped-point/expiry quality; an incomplete trace can be marked as attached

- Evidence: the ring in `webapp/frontend/src-tauri/src/raw_input.rs:145-163` drops the oldest points once it exceeds 1,000,000 points, and the bounded queue at `1313-1321` only accumulates drops when full; the barrier/receipt at `935-960` returns only covered time and point count. `webapp/backend/kovaak_capture_finalizer.py:248-268` and `webapp/backend/kovaak_run_store.py:993-1047` decide trace attachment mainly by `coveredThrough >= challenge end`, without consuming session-scoped drop/expiry quality.
- Trigger and impact: high polling rate, scheduling stalls or long sessions. A 300-second ring needs 1.2 million points at 4 kHz and 2.4 million points at 8 kHz, while the hard cap is only 1 million; even if the final time is covered, dropped points at the start or in the middle may go unexpressed, and input-native metrics will be built on an incomplete trace.
- Boundary: the capacity formula and the missing receipt fields are facts; the real drop rate at 4/8 kHz has not yet been measured. The current drop-first strategy correctly protects the game input thread; the problem is that the quality semantics do not enter the Run/Analysis Gate.
- Minimal direction: include capture-session scoped queue drops, ring expirations and completeness within the requested window in the barrier receipt/Run quality; any nonzero gap must be explicitly `limited` or fail closed, and must not continue to be represented as complete native evidence.
- Sign-off: Diandian must choose whether to allow limited analysis or reject entirely when data is missing.

#### P2-13 - Post-run native/visual evidence is fully materialized, with no unified resource budget

- Evidence: `kovaak_tracker/native_flicking_analysis.py:42-64` first constructs the trajectory; `160-174` then passes it to alignment, which calls `derive_trajectory()` again at `83`. `224-398` then retains the full point dictionaries and copies multiple sets of arrays for position x/y, speed and acceleration. The visual path likewise accumulates whole-run observations/samples between `kovaak_tracker/visual_signals.py` and the analyzer, and `webapp/backend/evidence_store.py:110-177` then performs canonical JSON, fsync and read-back on the complete artifact. The public AnalysisResult strips Raw points in `webapp/backend/worker.py:1547-1582`, so this is not a public JSON leak.
- Trigger and impact: high polling rate, long Runs or multiple targets. The lead reviewer's isolated synthetic 100,000-point native path took 2.154 s, with `tracemalloc` peak 71.73 MiB and internal JSON 8.12 MiB; synthetic visual runs of 3,600/18,000 frames took about 1.587/8.002 s with 4.79/23.64 MiB peak respectively. Neither includes real decode, input bytes, parallelism with the next run or full RSS, so no claim of degraded game frame time can be made on this basis.
- Minimal direction: alignment accepts a trajectory validated once; design a bounded derived representation based on the actual needs of analyzers/queries; establish a unified wall/RSS/artifact-size budget for 60/300 seconds, multiple targets and 100k/300k/1M Raw.
- Sign-off: eliminating the second derive needs no sign-off; changing derived evidence resolution or the retention contract requires Diandian's approval.

#### P2-01 - The finalizer has no concurrency/QoS bound and can compete with the worker and the next run for the default thread pool

- Evidence: `FinalizerFutureTracker` in `webapp/backend/desktop_runtime.py:34-64` only tracks/cancels and does not limit concurrency; `181-204` immediately calls `run_coroutine_threadsafe(finalizer.finalize())` for each stable discovery. The finalizer's Raw flush/export and the worker's CV/native both use `asyncio.to_thread` and share the default executor; although worker jobs themselves have a single consumer, capture finalization does not.
- Trigger and impact: multiple stable files discovered on first launch, rapid consecutive Runs or pending retries, while the user simultaneously starts an Analysis/the next run. CPU, disk and the default thread pool may contend concurrently; the actual impact on game frame time is pending measurement.
- Minimal direction: establish a bounded queue and priority/QoS for finalization/export; retain source revision deduplication and the worker's single consumer.
- Sign-off: Diandian must choose between a "next run smoothness first" and a "post-run results visible ASAP" strategy.

#### P2-02 - Orphan quarantine is not counted in Storage and has no user-visible management path

- Evidence: `webapp/backend/kovaak_run_store.py:2337-2343` and `2535-2541` move unreferenced video/Raw into `runs/orphans`; `run_storage_usage()` at `2191-2243` only traverses Run files in the database. `webapp/backend/routes.py:226-244` feeds that result directly into `/storage`.
- Trigger and impact: after a crash, partial finalization or reconciliation produces orphans, they persistently occupy disk space, but the settings page total and categories do not show them, and the user cannot review/remove them.
- Minimal direction: expose orphan count/bytes as a separate storage category and provide explicit review/remove; never silently delete before derived evidence is verified.
- Sign-off: the retention period and the final delete action must be decided by Diandian.

#### P2-03 - Long-term History/Storage read paths have no pagination and walk synchronously on the API event loop

- Evidence: `webapp/backend/queue.py:514-590` returns all of the owner's sessions; `494-508` synchronously calls `workspace_size_bytes()` for each session, which uses `os.walk` in `webapp/backend/workspace.py:74-83`. Run storage likewise traverses all known Run files. Each item's correlated `analysis_count` in the Run list relies on `(kovaak_run_id,user_id)`, while the current schema only has a `sessions(user_id,status)` index.
- Trigger and impact: after long-term use accumulates many Analyses, Runs and artifacts, History/Storage requests linearly scan files on the event loop; the Run list further amplifies sessions scans. The UI may show perceptible stutter and compete with background work for disk metadata I/O.
- Minimal direction: History uses cursor pagination; storage accounting becomes async/cached incremental; add a `(user_id,kovaak_run_id)` index matching the actual query, or a single group aggregate.
- Sign-off: not needed.

#### P3-04 - The managed MP4 visual path computes full-file SHA-256 three times

- Evidence: `webapp/backend/worker.py:2833-2837` validates before dispatch; `run_visual_preprocessing()` at `293-330` validates again; `3401-3405` validates a third time before evidence/terminal commit. Each `_assert_managed_video_matches_snapshot()` at `826-857` reads the entire file and computes SHA-256.
- Trigger and impact: any managed MP4 analysis. Long videos incur extra full-file reads and CPU hashing; the pre-CV and pre-commit checks are deliberate TOCTOU guards, only the adjacent duplicate check is suspect, and user perceptibility awaits a 10/100/500 MiB benchmark, so it was ultimately downgraded to P3.
- Minimal direction: keep the pre-CV and pre-commit TOCTOU guards; have preprocessing accept an already-validated immutable revision token and remove the adjacent duplicate check, without weakening the existing test that "a source change during CV must be rejected".
- Sign-off: not needed.

#### P0-02 - webapp pytest may migrate and rewrite external/product databases

- Evidence: `webapp/tests/conftest.py:15` uses `os.environ.setdefault()`, so a caller's existing `DATABASE_URL` is preserved; `webapp/backend/config.py:9-23` freezes it as `DB_PATH` at import time. Yet the fixture at `conftest.py:37-41` always deletes `./aiming_cookie_test.db` and then calls `init_schema()` on the actual `DB_PATH`; all subsequent tests use that actual connection.
- Trigger and impact: running `pytest webapp/tests` after a developer shell, CI or Desktop environment has pre-set `DATABASE_URL` pointing at a development/product database. The tests will not reset that external database, but will migrate it and write/delete its data; they may also mistakenly delete an unrelated `aiming_cookie_test.db` in cwd.
- Minimal direction: before importing backend, unconditionally set `DATABASE_URL` to a SQLite path unique to this test run, absolute, and located in the test temp root; fixture deletion must use the same resolved test path, and add a process-isolation test asserting "an external DATABASE_URL cannot be consumed by tests".
- Documentation consequences: `1202 passed, 5 skipped` in `docs/PROGRESS.md:14` can only serve as a historical snapshot of a specific environment and can no longer prove the fixture is isolated; the commands in `docs/DEVELOPMENT.md:115-117` must state the safety preconditions until fixed.
- Sign-off: not needed; until fixed, never run the full webapp test suite in a shell that inherits an unknown `DATABASE_URL`.

#### P0-03 - A globally shared aiosqlite connection allows one coroutine to prematurely commit another's transaction

- Evidence: `webapp/backend/db.py:11-24` exposes only one connection for the whole process. The delete transaction in `webapp/backend/queue.py:654-693` executes `BEGIN IMMEDIATE -> tombstone -> delete row -> COMMIT` across multiple `await`s; the heartbeat at `210-222` independently calls `commit()` on the same connection. Each store's module-local locks cannot protect queue/Run/Coach or each other's transactions.
- Lead reviewer reproduction: in a fresh DB under `E:\DevCache\temp`, T1 runs `BEGIN IMMEDIATE` and inserts a deletion tombstone, T2 calls the real `queue.heartbeat()`; after closing/reopening the connection, both the tombstone and the session still in `done` are persisted. After running the real `reconcile_analysis_deletions()`, the session row is still `done`, the tombstone is cleared, and the session workspace is deleted.
- Trigger and impact: any explicit transaction interleaving across awaits with independent commits such as heartbeat, enqueue or store writes, followed by a process crash or exception. Operations meant to be atomic are partially persisted, and deletion recovery can remove managed evidence of a still-live Analysis; the same class of risk covers command reservation and plan/profile/provider/Run evidence transactions.
- Minimal direction: establish DB-wide transaction ownership, guaranteeing that no other statement/commit can use the same connection during an explicit transaction; or give transactions dedicated connections with uniformly configured PRAGMAs. Merely adding a lock in one module is ineffective.
- Documentation consequences: the deletion/reconciliation closeout in `docs/ROADMAP.md:51-55,100` and the backend handoff in `docs/PROGRESS.md:13-15` are invalidated by this reproduction; the transaction-ownership Gate must be reopened.
- Sign-off: not needed; until fixed and covered by concurrency regression tests, current SQLite transaction atomicity cannot be used as release evidence.

#### P1-04 - Interrupted uploads stay in uploading forever and block that owner's subsequent analyses

- Evidence: `webapp/backend/routes.py:214-230` and `287-330` first persist an `uploading` session, then write the final-named file and finish. On startup, `webapp/backend/app.py:21-38` only reconciles Analysis deletion; worker claim excludes uploading at `queue.py:158-166`, while the active gate at `queue.py:453-462` includes it. Normal deletion only allows done/failed.
- Trigger and impact: the process exits after enqueue but before finish/exception cleanup. After restart, the row and partial workspace persist forever, cannot be worker-claimed/normally deleted, and new requests from the same owner keep getting 429.
- Minimal direction: on startup, atomically clean up/terminalize stale uploading rows, deleting only the corresponding managed workspace; uploads write to a temporary name first, atomically publish after full validation, then finish.
- Sign-off: not needed; uploading has no complete user result worth keeping.

#### P2-06 - The Python/TypeScript acceptance sets of Knowledge Registry v2 have drifted

- Evidence: `kovaak_tracker/coach/knowledge_registry.py:510-534` requires the `section_ref` of every entry section to be globally unique; `webapp/coach-runtime/src/knowledge-registry.ts:460-497` only checks entry/version and active uniqueness, with no section uniqueness. Changing an entry's `scope.section_ref` to its `definition.section_ref` is rejected by Python but accepted by TypeScript. The existing `knowledge-parity.test.ts:7-34` only compares 4 valid query results and cannot detect differences in acceptance sets for invalid assets.
- Impact: future asset edits may fail closed in the Python backend while loading successfully in the Coach sidecar, splitting the runtime surfaces; the current canonical asset is valid, and existing user data is unaffected.
- Minimal direction: add equivalent global uniqueness to TS; use a shared malformed corpus to run accept/reject parity across both validators, keeping independent safety validation on both sides.
- Sign-off: not needed.

#### P3-05 - Coach tools and the backend have inconsistent parameter rejection sets for `password`/`secret`

- Evidence: `webapp/backend/coach_commands.py:88-104` rejects `password` and `secret`; `webapp/coach-runtime/src/product-command-tools.ts:32-36` does not include these two. TS already rejects `trace_path` via `normalized.includes("path")`, so that part of the original candidate does not hold; the backend still ultimately rejects password/secret.
- Impact: the sidecar cannot block model-generated sensitive shapes from entering the loopback bridge at the local first boundary; the backend is an effective final line of defense, so this is not a current privilege escalation, and it was ultimately downgraded to P3 contract/test drift.
- Minimal direction: add password/secret to TS and use parameterized tests to assert that no bridge fetch occurs; independent backend validation must be retained.
- Sign-off: not needed.

#### P2-08 - claim/retry apply inconsistent shape rules to legacy snapshot JSON

- Evidence: `get_session()` in `webapp/backend/queue.py:796-805` converts non-object JSON to `None`; `claim_next()` at `199-203` only does `json.loads`, and can hand a list/string/scalar to the worker. `worker.py:1830-1851` immediately assumes `.get()`; the generic exception is written as a retryable `analysis_failed`, while the retry in `queue.py:363-375` only checks that the raw JSON is non-empty.
- Trigger and impact: a legacy DB or malformed row with `input_snapshot_json='[1]'` etc. The job repeatedly enters a misleading internal retry instead of reaching a stable invalid/migration outcome.
- Minimal direction: share a single dict-only decoder; Run-backed retry must validate the corresponding snapshot contract, and illegal shapes must be stably terminalized as input validation.
- Sign-off: not required.

#### P3-01 - REST route depends on a private projector in the Coach command module

- Evidence: `webapp/backend/routes.py:1323` directly calls `coach_commands._safe_segment()`; this private helper is defined at `coach_commands.py:1623-1633` and is also used for Coach tool results.
- Impact: changing the Coach command return or "cleaning up private helpers" would unexpectedly break the frontend evidence endpoint; the dependency direction is unclear.
- Minimal direction: before frontend integration, promote it to a public `project_evidence_segment()` in a leaf projection/contract module, reused by both sides.
- Sign-off: not required.

#### P3-02 - lease loss can leave evidence revisions not referenced by any terminal result

- Evidence: `webapp/backend/worker.py:3406-3418` first atomically publishes the evidence revision, then performs the `mark_done` lease CAS; a CAS false only logs. There is no revision reachability reconciliation.
- Impact: failure/retry can leave extra immutable revisions in the same session workspace. They are still counted by Analysis workspace storage accounting, and the user deleting a done/failed Analysis cleans them up entirely, so the original report's claim of "completely invisible and impossible to clean up" does not hold; the real issue is redundant disk usage within a single Analysis.
- Minimal direction: after the accepted terminal commit, keep the winning revision and clean up/quarantine other revisions, or add compensating cleanup for failed leases; must not wrongly delete a revision already referenced by another worker.
- Sign-off: not required.

#### P3-03 - Knowledge parity test depends on the invoking cwd

- Evidence: `webapp/coach-runtime/test/knowledge-parity.test.ts:14-16,28-31` resolves `.venv/Scripts/python.exe` via `process.cwd()`. Running from the coach-runtime directory gives ENOENT; it only passes from the repo root with an explicit `PYTHON_BIN`.
- Impact: the same test produces false failures depending on the entry cwd, reducing the maintainability of the parity Gate.
- Minimal direction: derive the repo root via `import.meta.url`, or fix the cwd in a single package script.
- Sign-off: not required.

#### P1-05 - Missing/abnormal frame PTS does not lower metric completeness and can enter a high-confidence profile

- Evidence: `kovaak_tracker/visual_signals.py:2471-2486` marks `missing_frame_pts`, `non_monotonic_frame_pts`, and `frame_pts_outside_canonical_window` as artifact partial, but the runtime disable at `2260-2301` only covers other conditions such as identity/event/frame-gap. `webapp/backend/worker.py:1421-1448` unconditionally writes retained target/crosshair samples as `measurement_complete=True`; the tracking analyzer computes usable measurements based on this. `webapp/backend/aiming_profile_store.py:193-245` allows contributions with support `partial`, metric coverage >= .95, and no metric limitations.
- Trigger and impact: the producer emits missing/out-of-order/out-of-window PTS, but the remaining observations can still form samples. Although the artifact top level is partial, specific metrics can still show full coverage and enter History/profile, giving the user an untrue target-relative capability profile or training direction.
- Boundary: static + synthetic has confirmed that PTS `[0,17,None,51]` still retains the dynamic/tracking/switching family; the occurrence rate on real GPUs/codecs remains to be measured. This is not a demand to "permanently reject on a single missing frame", but the missing data must not be erased from metric quality.
- Minimal direction: lower channel/metric coverage and `measurement_complete` according to the proportion and position of missing/out-of-order frames; when this cannot be bounded, disable families that depend on temporal continuity. Profile contributions must see the same limitation/coverage.
- Sign-off: not required; consistent with the existing quality/fail-closed contract.

#### P1-06 - partial native evidence can be diagnosed as `fluid_precise` with confidence 1.0

- Evidence: `kovaak_tracker/native_flicking_analysis.py:206-243` still produces metrics for partial alignment, and writes `alignment_partial`/missing click anchor into limitations. `_native_diagnosis()` in `webapp/backend/worker.py:1585-1639` only filters unavailable metrics and does not receive result status, coverage, or limitations. `kovaak_tracker/coach/diagnosis.py:133-147` returns a fixed positive `fluid_precise`/`fluid_tracker` with confidence 1.0 when there is no negative finding.
- Reachability: the readiness in `webapp/backend/kovaak_run_store.py:393-429` enables input-native as long as the Stats/Performance/trace files are available; trace attach at `974-1065` only requires points within the window and barrier coverage up to end, and does not prove completeness at the start/middle. This connects to the drop/expiry receipt gap in P1-02, and is not merely an unreachable synthetic case.
- Impact: a Run with insufficient evidence will show a positive type label and 1.0 confidence, potentially masking the fact that recapture/retesting is needed.
- Minimal direction: before native diagnosis, require status available, complete alignment/coverage, and usable flick evidence; otherwise profile=`unclassified`, confidence=0, and keep the quality limitation in the UI/Coach.
- Sign-off: not required.

#### P2-09 - Knowledge Registry's `family_scope` is not a hard query filter

- Evidence: the Registry v2 schema requires every entry to have a family scope; `webapp/coach-runtime/src/knowledge-registry.ts:545-565` only scores by topic/signal/metric/supported_use, and `knowledge-tools.ts:108-140` has no family parameter. Although the current context carries scenario/support, the retrieval layer does not restrict by it.
- Impact: Coach can obtain cues/mechanisms that do not apply to the current Run family; entries themselves still carry scope/forbidden inference, and the prompt also has evidence-level constraints, so actual overreach has not been proven; this is a fail-closed gap rather than an already-occurred erroneous prescription.
- Minimal direction: make the resolved aim family a tool context that the model cannot forge, and hard-filter by default; if the product needs cross-family transfer, add an explicit `general/transfer` query mode and label it in the answer.
- Sign-off: requires Diandian to decide whether to default to a strict family lock or allow explicit cross-family transfer; strict by default is recommended.

#### P2-14 - Desktop Coach sends credentials and the launch token to an unauthenticated fixed loopback listener

- Evidence: `webapp/backend/config.py:346-349` fixes the Coach sidecar to `127.0.0.1:8765` by default; `webapp/backend/coach_runtime.py:265-294,649-655` POSTs the full Provider credential, turn payload, bridge bearer, and optional Desktop token to that address. `webapp/coach-runtime/src/sidecar-server.ts:95-239` performs no caller capability check on the credential/status/turn routes. Tauri `webapp/frontend/src-tauri/src/runtime.rs:34-71` only starts the Python runtime; no Desktop path anywhere in the repo starts and binds a sidecar for this launch; only the dev scripts manage it independently.
- Trigger and impact: Desktop calls Coach while the fixed port is already being listened on by a leftover or pre-emptively bound local listener. That listener can receive the Provider API/OAuth credential; turns with a tool bridge also include a short-lived bearer and the Desktop launch token. The threat boundary is a local listener under the same OS user, not a remote or cross-identity attack; the PRD also allows credentials to be stored in plaintext in app-owned SQLite, so this is ultimately rated P2 as an architecture-boundary violation. The subprocess fallback only happens after the request fails and cannot retract secrets already sent.
- Contract: `docs/ARCHITECTURE.md:43-54,292-295` requires Desktop to manage the runtime for this launch, use a launch-scoped token, and limit secret propagation. The current implementation neither proves that the sidecar belongs to this controlled process tree, nor keeps Desktop Coach usable without an external sidecar.
- Minimal direction: Tauri starts the sidecar as a direct child process, using a random loopback port and a separate one-time sidecar capability; Python obtains both only from this launch's startup arguments, the sidecar verifies the capability on every request except health, and exits along with the Desktop process tree.
- Sign-off: no change to product scope needed; the packaging plan needs to decide the distribution form of the Node/Pi sidecar.

#### P2-10 - `analysis_result.v2` accepts unknown private fields and passes them verbatim into the public Session DTO

- Evidence: `webapp/backend/contracts.py:809-922` validates v2 required fields, path shapes, and some nested contracts, but does not recursively reject unknown fields; `deterministic` and `input_snapshot` remain open dicts. `webapp/backend/queue.py:401-415,813-830` persists and reads the full validated dict; `SessionStatus.result` in `webapp/backend/schemas.py:126-132` is an unconstrained `dict`, and `webapp/backend/routes.py:336-342,580-588` returns it verbatim.
- Trigger and impact: a future producer, migration/import, or corrupted DB adds non-path-shaped private/parser/secret fields into otherwise valid v2. Path checks can block absolute-path shapes, but cannot stop ordinary keys and values such as `private_parser_blob` from entering the Session API, the frontend, or downstream Coach.
- Boundary: the current worker first applies the public snapshot/projector, and no existing canonical producer has been found leaking secrets; this is a fail-closed gap in the public contract, not an already-occurred data exfiltration.
- Minimal direction: establish a recursive allowlist or a separate public projection for public result/error; separate the persisted internal contract from the API DTO, and use regression cases with unknown private/raw/secret fields to prove they do not leave the system.
- Sign-off: not required.

#### P3-06 - Web preview's trusted-proxy security condition exists only as a deployment convention, with no fail-closed check at startup

- Evidence: `docs/ARCHITECTURE.md:59-61` explicitly states that a public preview must sit behind VPN/SSO/a trusted reverse proxy, and the browser owner header must not become the root of trust. `webapp/backend/auth.py:31-52` still accepts the client `X-User-Id`/default `dev` when `TRUST_PROXY_USER=0`; `webapp/backend/app.py:44-56` only applies global auth when a Desktop launch token exists. The official dev entry point `scripts/dev-up.sh:6,60` binds only to `127.0.0.1` by default, so the local development path itself has no remote exposure.
- Trigger and impact: a deployer exposes FastAPI on a non-loopback address but omits `TRUST_PROXY_USER=1` and trusted-proxy header sanitization. A requester can forge the owner, read the corresponding Analysis/History/video/Provider state, or call Coach.
- Boundary: this is a deployment contract not enforced programmatically, not a proven attack on a formal public service; the default dev bind, No-Go, and the Architecture's controlled-preview requirements are all valid guards, so it is ultimately downgraded to a P3 release/preview Gate. CORS is still not an identity boundary.
- Minimal direction: non-loopback/preview startup must explicitly select trusted-proxy mode and validate the proxy contract, otherwise refuse to start; keep one explicit test/dev-only unsigned owner switch.
- Sign-off: requires Diandian to freeze the startup configuration for controlled preview and the unsigned dev mode.

#### P2-15 - The product repository has no automated CI Gate

- Evidence: the root repository has no tracked `.github/workflows`; the only existing workflow is in the vendored `third_party/pi/.github/workflows/ci.yml`, and it only covers Pi's Linux/Node checks. The Python, Coach, frontend, and Windows MSVC matrix listed in `docs/DEVELOPMENT.md:110-173` all depend on manual execution.
- Impact: the current large-scale dirty changes or subsequent PRs can be merged without backend DB isolation, Coach parity, frontend build, or MSVC locked check/test/clippy; there is also no product dependency audit. The confirmed test DB P0 also makes the most direct backend command temporarily unsafe, further weakening handoff credibility.
- Boundary: the project is still No-Go with no formal release, so this is not a production regression; manual verification and this round's focused suites are the existing guards. Missing CI is a continuous integration and maintenance risk, not equivalent to any test having failed, and is ultimately rated P2 as a pre-release Gate.
- Minimal direction: first fix the P0 test DB isolation, then add a product workflow: isolated DB/temp root, full Coach env, frontend tests/build, Windows MSVC locked checks; real capture/high polling/three-vendor GPU remain manual Gates.
- Sign-off: requires Diandian to decide on hosted runners, CI secrets, and future release workflow permissions.

#### P2-12 - Python/frontend toolchains lack reproducible versions and a dependency security baseline

- Evidence: the root `requirements.txt` and `webapp/requirements.txt` use floating/unbounded dependencies, and the repository has no Python lockfile or supported Python version declaration; the frontend has a lockfile but `webapp/frontend/package.json` has no Node engine. There is currently no product-level `pip-audit`, `npm audit`, or Cargo audit/deny report.
- Impact: installs on different dev machines/at different times can yield different Python dependencies, and Python 3.9 annotation compatibility has already caused focused suite collection problems; before release, there is also no stable dependency set that can be reviewed for vulnerabilities and licenses.
- Boundary: no dependency vulnerability scan was run, and no specific CVE has been confirmed; never write "unaudited" as "vulnerable". Pi and Cargo already have partial guards via their own lock/engine.
- Minimal direction: declare the supported Python/Node/Rust toolchains, generate a reproducible Python lock, and have CI install from locked dependencies and save dependency audit results.
- Sign-off: requires Diandian to choose a lock/audit update strategy; no PRD change needed.

#### P2-16 - Frontend adapter has drifted from existing backend/native DTOs

- Evidence: `StorageResponse` at `webapp/backend/schemas.py:55-65` already includes category totals, while `webapp/frontend/lib/types.ts:436-446` still only has the total and sessions; the Session status at `types.ts:259` omits `uploading`, which the backend persists at `webapp/backend/queue.py:147-151`. The backend already has Provider routes (`webapp/backend/routes.py:811-1060`), EvidenceSegment DTO/route (`schemas.py:389-425`, `routes.py:1282-1355`) and plan/execution/retest routes, and native already has capture commands, but frontend `lib` has no corresponding complete types/API adapter.
- Impact: if the formal page rebuild uses the current adapter directly, it cannot express Storage categories, upload recovery, Provider onboarding, EvidenceSegment playback, training plans and capture lifecycle per the frozen UI contract.
- Boundary: `webapp/frontend` currently has no `app/`/`pages/`, so no incorrect rendering exists yet; this is a wiring contract that must be corrected before frontend Tasks start, not a currently reachable UI regression.
- Minimal direction: use backend public DTOs/native commands as the single source to fill in or generate adapter contract tests; do not restore old shapes from the deleted prototype.
- Sign-off: not needed; implement after Diandian authorizes the corresponding frontend reconstruction Task.

### Documentation vs. code consistency conflicts

The P0 test evidence and reliability closeout conflicts have been merged into P0-02/P0-03 respectively, to avoid double-counting the same root cause. The PRD's four families, movement outcome-only, automatic capture/pause fail-closed, Run-owned storage, No-Go and three-vendor Gate are all consistent with the code/manifest.

#### DOC-01 (P2) - The July 24 closeout does not indicate it is an unmerged dirty-worktree fact

- `docs/PROGRESS.md:9-15` and the active plan record the tracking manifest and Task 11/12 closeout in multiple places; in reality `knowledge/scenarios/`, the related backend and docs are still uncommitted. The code facts exist, but they are not a merged baseline.
- Minimal doc action: in the July 24 snapshot and Task 12 status, state explicitly "current dirty worktree, not merged", so the next recovery does not treat it as capability already committed to `main`.

#### DOC-02 (P3) - Progress header timestamp and historical status are easily misread as the same current snapshot

- `docs/PROGRESS.md:3` still says last organized 2026-07-23, but `:9-15` already records 2026-07-24; the July 23 history at `:29` still says the manifest is empty and Task 11 has not started. The latter is dated, so it is not a direct factual conflict, but the header metadata and mixed current/historical content amplify the ambiguity.
- Minimal doc action: update the timestamp, and move the superseded details into history or explicitly mark them "superseded by the July 24 snapshot above".

### Known release Gates (not new code defects from this round)

- `RG-01 Desktop distribution`: the bundle at `webapp/frontend/src-tauri/tauri.conf.json:33` is still disabled, and the runtime depends on the source directory and system Python; the current EXE is not an independently distributable installer. Roadmap/Progress already state packaging is incomplete and No-Go; a separate plan is needed to freeze Python/Coach sidecar bundling, installer, signing, update/rollback and clean-machine tests.
- `RG-02 Third-party notices`: the root `NOTICE` only covers the current explicit RefleK attribution, and vendored Pi has its own LICENSE/PROVENANCE; before formal distribution, a third-party dependency/asset notice inventory must be generated from the final installer, and Diandian must make the release/legal decision. Nothing is currently distributed, so no license violation is claimed to have occurred.
- `RG-03 Physical matrix`: Raw Input/GPU live tests are ignored by design; the Roadmap correctly retains the high-polling and NVIDIA/AMD/Intel Gate. Existing NVIDIA evidence cannot replace this round's real A/B or AMD/Intel; these remain under `PF-01` through `PF-05`.
- `RG-04 Frontend reconstruction`: `webapp/frontend` currently has only adapters/Tauri, no `app/`/`pages/`; `docs/frontend-uiux-design.md:745-753` and Progress already state that formal product routes are unavailable. Onboarding, capture, Tasks, History, Storage, Coach and long-term plan UI are all unreachable; this is a single known No-Go blocker, not split into one finding per state.

### Pending Field Measurements

- `PF-01`: KovaaK baseline vs capture enabled non-Challenge vs Challenge+export; record average/1% low/p99 frame time, input latency, process/thread CPU, context switches, GPU 3D/Copy/Video Encode, VRAM and power draw.
- `PF-02`: NVIDIA/AMD/Intel, 1080p/1440p/4K and 60/120/240 Hz; confirm the cost of same-adapter hardware encode, the 384 MiB ring and export on the real game. Existing NVIDIA field evidence cannot replace this round's A/B or AMD/Intel.
- `PF-03`: 1/4/8 kHz Raw, 60/120/300 seconds; record queue drops, ring expirations, snapshot flush latency, disk queue and Analysis coverage/quality.
- `PF-04`: exit KovaaK, wait 5 minutes and restart; confirm old WGC/MFT threads, GPU/memory resources and coordinator phase.
- `PF-05`: 10/100/500 MiB MP4, 100k/300k/1M Raw points, 1/10/50 concurrent discoveries; record wall, CPU, private bytes/RSS, read/write bytes and default executor queue.

### Rejected Or De-scoped Candidates

- `RJ-01`: automatic video would fall back to CPU readback/CPU encoder and slow the game. The current automatic path requires same-adapter, D3D11-aware hardware H.264; when unavailable, video fails closed/degrades, and the CPU writer is only a diagnostic baseline.
- `RJ-02`: the bounded queue would apply backpressure and block Raw/game input. Raw/video producers use `try_send`/drop-first; the real issue is whether evidence quality and diagnostics are correctly expressed, not synchronous blocking of the producer.
- `RJ-03`: `candidate_limit=50` is itself a data-loss bug. It is a frozen bounded-discovery safeguard that only guarantees the latest candidates; whether to import an older backlog is a product behavior decision. One "historical backlog not visible" UI/product issue is retained for the R11/R12 audit, but it is not treated as the current implementation violating an existing contract.
- `RJ-04`: public AnalysisResult persists the full Raw trajectory. `_native_deterministic_v2()` only keeps unit/point_count; the full arrays exist only in post-run internals and local-only derived evidence. The performance/capacity concern holds; the public payload leak does not.
- `RJ-05`: `continuous_tracking` and visual quality's `tracking` are an undeclared alias drift. The former is the Scenario `aim_family`/analyzer contract; the latter is independently frozen by `visual_signals.py` as the visual metric-family vocabulary, and both tests and spec use it explicitly. Currently the same field is not written under two names.
- `RJ-06`: immediately force the four family analyzers into fully table-driven form to reduce line count. The four differ in inputs, events and degradation semantics, and the current PRD has no 5th launch family. The multiple touch points in `worker.py` are a future extension cost, listed under R08 as "change before a new family/new source", not a refactor required tonight.
- `RJ-07`: all duplicated validators/codecs across Python/TypeScript/Rust should be merged. Cross-process untrusted boundaries must validate independently; ACRI has a shared golden fixture, and Knowledge uses a canonical JSON asset. Only fix the proven accept-set drift.
- `RJ-08`: because Aim Lab/hand camera may be added in the future, abstract the KovaaK capture/process allowlist and all Run APIs into a generic plugin now. PRD `7`/`11` explicitly state multi-game and hand camera are long-term, not v1; premature generalization would expand capture permissions and migration risk.

## 8. Decisions and fix ordering

### Current extensibility assessment

- The existing KovaaK process/window allowlist and KovaaK discovery/finalizer/parser chain are a source adapter consistent with v1 least privilege, and should not be changed to arbitrary-process/dynamic plugins now.
- Normalized `analysis_evidence`, the SignalBundle extension registry, ScenarioProfile, family-specific analyzers and Coach/profile/plan stable refs can be reused; unknown schema/channel/family continue to fail closed.
- The real multi-game migration surface lies in `sessions.kovaak_run_id`, `kovaak_runs`, the `KovaaKRun*` API, AnalysisResult v2 `kovaak_run_ref` and `kovaak_run` artifact ownership. These are currently reasonable hard couplings, but Aim Lab must not masquerade as KovaaK.

### Only after Diandian approves Aim Lab/multi-game

1. A new contract version introduces a source-agnostic `run_ref` + `source_kind` + source-specific normalized payload; old v2/KovaaK readers remain readable permanently.
2. An independent Aim Lab source adapter produces versioned Run candidates, clock capability, parser provenance and normalized events; its format must not be stuffed into the KovaaK parser.
3. Only reliable window/clock/event sources may hook into automatic capture; otherwise keep a manual source or outcome-only.
4. A new family delivers ScenarioProfile, evidence extension, analyzer, and quality/fixture/knowledge/real-Run Gate together; decide at that time whether to introduce a small analyzer descriptor.

### Only after Diandian approves the hand camera

1. First freeze opt-in, local-only raw, camera/biometric/keypoint data classification, no egress by default and revocable deletion semantics; the existing path/secret blocklist alone is not enough.
2. Establish an owner/consent/calibration/retention/tombstone/storage contract for run-owned sensor artifacts; the current deletion layer only recognizes video/raw and cannot borrow ordinary MP4 handling.
3. An independent camera adapter aligns with existing Runs via explicit clock-offset, placement, occlusion, fps and calibration profile; do not expand Raw Input's KovaaK process gate.
4. Only send versioned derived observations and coverage/confidence/alignment/calibration refs into Analysis/Coach; raw frames/keypoints never enter ordinary APIs, logs or Providers.
5. History/profile only compares within the same calibration profile; uncalibrated data is descriptive/unavailable. Frontend capture UI must wait for the above backend safety contracts.

### Must change now

1. `P0-02` test DB isolation: this is the prerequisite for safely restoring the full backend suite; until fixed, running `webapp/tests` in a shell that inherits an unknown `DATABASE_URL` remains forbidden.
2. `P0-03` DB transaction ownership: choose a DB-wide owner or per-transaction connection, add cross-store/heartbeat concurrency regression tests, then restore the deletion/reconciliation, plan/profile/provider/Run atomicity claims.
3. `P1-01` capture process-exit release: freeze the grace window, guarantee exactly-once release after drain, and allow restarting KovaaK without exiting the app.
4. `P1-04` stale uploading recovery: atomically terminalize/cleanup at startup, lifting the owner's permanent 429.
5. `P1-02`, `P1-05`, `P1-06` evidence quality chain: propagate Raw drops/expiry, frame PTS completeness and native result status/coverage/limitations all the way into analyzer/profile/Coach; partial evidence must never receive an unconditional 1.0 positive diagnosis.

### Before frontend implementation

- `P2-10` establish the AnalysisResult/error public projection; `P2-16` then fill in the frontend adapter per public DTOs/native commands, without restoring shapes from the old prototype.
- `P2-03` add pagination and non-blocking accounting to History/Storage; also incorporate `P2-02` orphan category/user management, so that the formal long-term History does not degrade linearly or under-report disk usage as soon as it launches.
- `P2-14` have Tauri manage a random-port, capability-bearing Coach sidecar; this is a prerequisite for Provider onboarding/Coach pages to be usable.
- `P2-06`, `P2-08` fix validator/snapshot accept-set drift; `P3-01` promote the private projector to a stable public projection before wiring the evidence endpoint.

### Performance and runtime policy Gate

- Validate `P2-01` finalizer QoS, `P2-13` post-run resource budget and `PF-01` through `PF-05` together; first measure real KovaaK frame time, CPU/GPU/RSS/I/O, then decide on concurrency, sampling or artifact representation.
- `P3-04` triple MP4 hash: do not change until a 10/100/500 MiB benchmark proves it perceptible; never weaken the pre-CV/pre-commit TOCTOU guard to save one read.

### Before release

- `P2-15` product CI, `P2-12` locked toolchain/dependency audit, plus `RG-01` packaging, `RG-02` notices, `RG-03` three-vendor/high-polling and `RG-04` frontend reconstruction are all No-Go Gates.
- CI must come after `P0-02`, otherwise it merely automates a dangerous command that may touch an external DB; Desktop clean-machine, installer, signing and update/rollback need an independent active plan.

### Needs Diandian's sign-off

- Capture exit grace window; limited analysis vs. outright rejection when Raw is missing; finalizer priority of "smooth next run vs. visible as soon as possible"; orphan retention/remove semantics; whether derived evidence may be downsampled.
- `P2-09` whether Knowledge defaults to strict family lock or only allows explicit, annotated cross-family transfer; recommend strict by default.
- Web preview trusted-proxy/unsigned dev mode, hosted CI and secret permissions, Python/toolchain lock update policy, Desktop packaging/notice/release policy.
- This round has no new product decisions requiring PRD changes; the most recent PRD commit is 2026-07-20, and the current dirty PRD already has changes. Any further PRD changes remain subject to Diandian's sign-off.

### Change only after new sources are approved

- Aim Lab and hand camera are implemented only per the triggered migration contracts above. Do not currently abstract the KovaaK process/window gate, Run API or capture permissions into generic dynamic plugins.

### Not worth handling for now

- `P3-02` lease-loss redundant revision, `P3-03` parity test cwd, `P3-05` TS first-layer secret key drift and `P3-06` preview startup enforcement can be fixed alongside adjacent authorized Tasks; do not launch a standalone refactor.
- Do not merge independent untrusted-boundary validators across Python/TypeScript/Rust; do not force the four family analyzers into table-driven form to reduce lines; do not repackage `candidate_limit=50` or `continuous_tracking`/visual `tracking` as bugs.

## 9. Verification log

| Time | Scope | Command/evidence | Result |
|---|---|---|---|
| 2026-07-24 | Recovery baseline | `git status --short --branch`, `git diff --stat`, `git status --porcelain=v1 -uall` | `main` ahead 12; 104 pre-existing dirty entries; ledger did not previously exist |
| 2026-07-24 | R01-R03 static review | `rg` + precise code ranges: capture release, Raw barrier/drop, native trajectory, video revision, storage/recovery, runtime futures | 3 P1, 5 P2 confirmed; 5 groups of performance conclusions held pending measurement |
| 2026-07-24 | R02 focused tests | `pytest -q tests/test_visual_signals.py`; five analyzer/evidence focused suites | `59 passed`; `143 passed, 1 skipped` (agent isolated run) |
| 2026-07-24 | P2-13 lead-reviewer retest | inline synthetic `analyze_native_flicking()`, 100,000 points, input points constructed before `tracemalloc` | 2.154 s, peak 71.73 MiB, internal result JSON 8.12 MiB, trajectory 100,000 points; this synthetic run was unavailable due to minimal anchor payload, only validating repeated construction/retention cost, not representative of full real Run wall time |
| 2026-07-24 | P0-03 lead-reviewer reproduction | unique temp DB; T1 `BEGIN IMMEDIATE` + tombstone, T2 real `queue.heartbeat().commit()`, close/reopen then run real reconciliation | heartbeat committed the tombstone prematurely; after reconciliation the victim session is still `done` and the workspace deleted, P0 confirmed |
| 2026-07-24 | R04 parity focused | Node knowledge registry/parity + Python knowledge registry focused tests (agent) | Node `7 passed`; Python `41 passed`; a malformed duplicate section ref also proved TS/Python accept/reject drift |
| 2026-07-24 | R07 focused suites | analyzer/evidence/profile/knowledge-related fixtures (agent) | `367 passed, 2 skipped in 17.74s`; real capture not run |
| 2026-07-24 | Rust/capture test attempt | agent ran `cargo test` with the current GNU toolchain | missing `dlltool.exe`, did not reach tests; must retry via the MSVC entry point later |
| 2026-07-24 | Other focused pytest attempts | capture/finalizer/run suites | Python 3.9 annotation compatibility and a pre-existing test DB lock caused collection/setup failures; not treated as a business finding, locked DB not touched |
| 2026-07-24 | R09 security boundary review | sidecar/Tauri/Python call chain, preview auth/deployment contract, AnalysisResult v2 public route | final 2 P2, 1 P3; sidecar/preview both downgraded per local single-user and No-Go guard; no services started or DB read |
| 2026-07-24 | R10 Coach/frontend and format check | full Coach Node command, frontend adapter tests, MSVC `fmt --check`, `git diff --check` | Coach `71/71`, frontend `4/4`, fmt and diff check passed; Python suite not run due to P0, build/check/test/clippy/package/audit/real machine not run |
| 2026-07-24 | R11 documentation consistency | PRD/Architecture/Roadmap/Progress/active spec/plan/Development vs. code/Git | PRD core contracts consistent; confirmed 2 P0 closeout conflicts, 1 P2 dirty-state gap, 1 P3 snapshot ambiguity |
| 2026-07-24 | R12 UI/UX + red-team | UI contract, frontend adapter/backend DTO, reverse review of all confirmed/release/doc findings | UI state contract sufficient; added 1 adapter P2, 1 known frontend No-Go; 7 downgrades, 2 root-cause merges, P0/P1 lifecycle/quality retained |
| 2026-07-24 | Final completeness check | finding ID/count, `npm.cmd --prefix webapp/frontend test`, `git diff --check`, AGENTS/CLAUDE SHA-256, index targets, Git status | 27 unique findings: `2 P0 / 5 P1 / 13 P2 / 7 P3`; frontend `4/4`; diff check passed; Agent Contract consistent; index targets exist; 104 pre-existing dirty entries + ledger added this round |
| 2026-07-24 | Remediation Wave 1 | test DB isolation, task-owned SQLite transaction gate, capture exit drain/release; lead-reviewer focused Python/MSVC | DB/queue/provider/plan `115 passed`; capture Python `46 passed, 1 skipped`; Rust capture `13 passed` |
| 2026-07-24 | Remediation Wave 2 + size audit | Raw receipt, PTS/native quality, stale upload/QoS; removed unused fakes, duplicate tests that passed even before the fix, and arithmetic fake coverage | Python `414 passed, 1 skipped`; MSVC Raw `24 passed, 1 ignored`; Rust fmt and scoped diff check passed; Wave 2 estimated at roughly half production/half tests, no longer passing off the entire dirty diff as this round's increment |
| 2026-07-24 | Remediation Wave 3 | Knowledge malformed parity/secret/cwd; native trajectory single derive; dict-only snapshot, flat error and EvidenceSegment public leaf | lead-reviewer Python `406 passed`; Coach `72 passed`; 100k native synthetic single run before/after went from `5.449s / 89.82 MiB` to `4.464s / 63.88 MiB` tracemalloc peak; RSS not measured, does not replace a real Run |
| 2026-07-24 | Over-implementation counter-review | three terra high agents each reviewed the Wave 2 increment; lead reviewer checked nested public result and family caller context | withdrew the v2 result projector that could only filter the top level; not expanded to a new nested schema; strict family remains No-Go due to missing server-derived caller context; Storage/frontend/sidecar/CI/release/P3 revision not built ahead of time |
| 2026-07-24 | Pre-commit full safety matrix | repo-wide pytest with isolated temp DB/KovaaK path; Coach tsx loader; frontend adapters; Windows MSVC fmt/check/test; repo-wide diff check | Python `1230 passed, 5 skipped`; Coach `72 passed`; frontend `4 passed`; Rust `70 passed, 7 ignored`; ignored items are all explicit real-machine/hardware Gates; real KovaaK, Provider or product DB not run |
| 2026-07-24 | Local batched commits | staged file list, cached diff check, domain boundary review | `4558850` analysis, `2ae4d32` Coach/Knowledge, `84f96d9` platform/capture; this ledger and upstream fact sources go with the fourth docs commit; not pushed |

## 10. Checkpoint

- Current phase: review/remediation complete; the current P0/P1 and small-scope current-contract fixes have passed three waves of primary review and have been committed locally in four batches: analysis, Coach/Knowledge, platform/capture, and docs. From here on, frontend, packaging, release, long-term scale or low-value P3 findings will no longer be turned into tonight's business-code growth.
- Current boundaries: KovaaK/real capture not started, product DB not read or modified, no new frontend pages added, UIUX files not modified; PRD changes come from Coach product semantics already approved by Diandian. Nothing pushed, no branch created. Strict family caller context, the complete nested public result DTO, frontend/Desktop packaging/license, and real-machine testing on the three vendors remain No-Go Gates.
- Next action: verify the final Git status/commit log; never write a deferred Gate as fixed, and do not push without authorization.
- Recovery protocol: after a new session/compaction, first read this file, then run `git status --short --branch`; if HEAD or the dirty set has changed, record the new baseline and do not overwrite unknown changes.
