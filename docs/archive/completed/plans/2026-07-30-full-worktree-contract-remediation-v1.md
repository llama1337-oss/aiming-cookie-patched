# Full Worktree Contract Remediation Implementation Plan

> **Status: Completed; Tasks 1-16 have converged through the authorized process.** On 2026-07-30, Diandian authorized follow-up issues to continue converging through the process "independent re-verification -> minimal Task -> agent implementation -> root session hunk-by-hunk review -> focused/cross/aggregate verification", with commits and pushes in batches after all implementable items are complete. This plan only takes over
> [`2026-07-30-full-worktree-recovery-audit.md`](../../../superpowers/assessments/2026-07-30-full-worktree-recovery-audit.md)
> defects jointly confirmed by the lead reviewer and an independent read-only re-review. Task 7 must still first satisfy Task 9's CAP-01 prerequisite contract; the authorization covers archiving documents within this plan, staging/committing in batches according to recovery slicing, and the final push, but does not cover release, deployment, signing, access to real credentials/product databases, or rewriting product decisions. Temporary dispatch baselines may only be moved to the recycle bin after final acceptance.

**Goal:** While preserving the current combined state of the dirty worktree, fix the confirmed issues in the analysis quality gate, Coach locating, TeachingSession deletion lifecycle, nullable reply, Analysis trust labels and partial failures, via non-overlapping minimal Tasks.

**Implementation boundary:** The upstream PRD, Architecture and UI/UX contracts are unchanged; code returns to the existing contracts. Each executor executes only the single Task explicitly assigned by Diandian, modifies only Allowed files, and first reproduces that Task's failure. Shared dirty files may only have authorized hunks changed; existing changes must not be overwritten or tidied.

**Tech stack:** Python 3.11 repository venv / pytest, React 19 / Next 16 / TypeScript, Node test runner, Playwright.

## Dependencies and parallel order

- First batch, parallelizable: Task 1 (AN-01), Task 2 (UX-01), Task 3 (COACH-01). Their Allowed files do not overlap.
- Task 4 (COACH-02) must be a standalone Coach sidecar Task and must not be mixed with Task 3 changes.
- Task 5 (AN-03) and Task 6 (UX-02) run in parallel only after Task 1's analysis quality gate conclusion is merged into the current worktree.
- Task 7 (UX-03) waits for the CAP-01 capture-entry continuity contract in the audit to be completed first; it may only be executed after the lead reviewer confirms the prerequisite, otherwise record the block per the Stop rule and do not bypass it.
- `PERF-01 + MB-01` are taken over by Task 5 of the same-batch completed [`2026-07-30-kovaak-connected-account-and-coach-lookup-v1.md`](2026-07-30-kovaak-connected-account-and-coach-lookup-v1.md); history is preserved, and only the latest complete/available read and its callers are fixed.
- Second batch, parallelizable: Task 9 (CAP-01), Task 10 (SEC-01) and score Task 5; Task 7 may resume only after Task 9 is accepted.
- Third batch, parallelizable: Task 11 (EXT-01), Task 12 (TOOL-01) and Task 13 (TEST-01).
- Task 14 (GOV-01/02) may only be executed after the code state is stable; Task 15 only closes out the release No-Go for REL-01/02 and must not fake release capability.
- After each batch returns, the lead reviewer reviews hunk by hunk, then runs focused, cross and aggregate verification; agent self-reported results must not be accepted alone.

## Task 1 - Preserve the upstream quality gate for the Switching episode projection (AN-01)

### Allowed files

- `kovaak_tracker/visual_signals.py`
- `tests/test_visual_signals.py`
- `tests/test_target_switching_analysis.py`
- This plan, only to record Task closeout

Do not modify the analyzer schema, worker, other aim families, scenario Registry/Manifest, real Run/media or product documents.

### Tests first

1. Construct an upstream visual quality with `status="rejected"`, `enabled_metric_families=[]` and a failing limitation; even if episodes are available, the projection must still be rejected, keep the limitation, and must not enable `target_switching`.
2. Construct a quality object with `status="limited"` where upstream has not enabled Switching; the projection must not re-enable the family.
3. Feed the above projected quality into `analyze_target_switching_v1`; the result must be `support_status="outcome_only"` and generate no processed metric rows.
4. Keep a positive control that is accepted/limited with upstream `switching` enabled; it can still be mapped to `target_switching`.

### Minimal implementation

- `project_visual_target_episodes_v1` must merge rather than replace the upstream quality.
- The episode projection may only narrow status, enabled families and limitations; it must not expand a rejected or disabled family into accepted/enabled.
- Map to `target_switching` only when upstream explicitly enables `switching`; episode limitations are appended to the upstream limitations, and `safe_summary` stays consistent with the final quality.

### Frozen decisions

- The analyzer's current consumption of the quality gate is correct; do not add a second set of patches inside the analyzer.
- Episode availability is not an independent global proof of quality and cannot override upstream coverage, alignment or runtime rejection.
- Do not change the quality schema, thresholds, family naming or the outcome-only contract.

### Stop rule

- The fix requires changing the quality schema, thresholds, other family gates, evidence retention or the worker contract.
- An existing active product contract explicitly allows the episode projection to override upstream rejection.
- The positive accepted control cannot be preserved without expanding scope.

### Verification

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_visual_signals.py tests/test_target_switching_analysis.py -q
.\.venv\Scripts\python.exe -m compileall -q kovaak_tracker/visual_signals.py
git diff --check -- kovaak_tracker/visual_signals.py tests/test_visual_signals.py tests/test_target_switching_analysis.py
```

## Task 2 - Report Coach as located only after the Analysis workspace actually receives it (UX-01)

### Allowed files

- `webapp/frontend/components/task6/CoachPanel.tsx`
- `webapp/frontend/components/task5/AnalysisWorkspace.tsx`
- `webapp/frontend/tests/task5-source.test.ts`
- `webapp/frontend/tests/task6-source.test.ts`
- `webapp/frontend/e2e/interaction-polish.spec.ts`, only to add the Coach locator path
- This plan, only to record Task closeout

Do not modify the backend locator schema, Coach context persistence, Analysis API, global navigation, design system or unrelated frontend adapters.

### Tests first

1. When there is no receiver or the locator is invalid, clicking a reference must not show "Located"; it must instead show retryable not-located feedback.
2. After a valid `{view:"video", relative_start_ms}` is received by the workspace, the tab switches to video and the playhead updates, and only then is "Located" shown.
3. A valid `diagnosis` / `data` locator only switches to the corresponding existing tab; unknown views, negative values and non-finite times must not be confirmed.
4. Listener mount/unmount does not register duplicates; after switching pages, the old workspace no longer confirms events.

### Minimal implementation

- Reuse a single cancelable `CustomEvent`: Coach dispatches the locator; the workspace calls `preventDefault()` as the acknowledgement only after validating and actually applying the locator.
- Only a `false` return from `dispatchEvent()` means it was received; otherwise show not-located feedback.
- The receiver only operates on the existing `tab` and `playheadMs` state; do not create an event bus, store or a second locator type.

### Frozen decisions

- Do not expand the backend locator schema, and do not guess the target from label/kind text.
- "Located" describes that the current page has completed locating, not that the event has been dispatched.
- The existing Analysis workspace is the receiver; Coach does not directly hold or copy workspace state.

### Stop rule

- Precise locating requires new backend fields, a cross-page navigation protocol, a global store, or changing Analysis/Coach ownership.
- The current locator cannot be safely validated within the existing `view` / `relative_start_ms` contract.
- The focused E2E requires rewriting fixtures, routes or the entire workspace.

### Verification

```powershell
Set-Location webapp/frontend
npm.cmd run type-check
node --import ../../third_party/pi/node_modules/tsx/dist/loader.mjs --test tests/task5-source.test.ts tests/task6-source.test.ts
npx.cmd playwright test e2e/interaction-polish.spec.ts
git diff --check -- components/task6/CoachPanel.tsx components/task5/AnalysisWorkspace.tsx tests/task5-source.test.ts tests/task6-source.test.ts e2e/interaction-polish.spec.ts
```

## Task 3 - Revoke source-backed TeachingSession state after an Analysis is deleted (COACH-01)

### Allowed files

- `webapp/backend/coach_agent_runs.py`
- `webapp/backend/coach_context_refs.py`, only if existing state reads are insufficient to distinguish active from deleted/unavailable source refs
- `webapp/tests/test_coach_agent_runs.py`
- `webapp/tests/test_queue.py`, only to add a real deletion lifecycle integration regression
- This plan, only to record Task closeout

Do not modify DB/schema/routes, the TeachingSession store, Training Plan/confirmation, message history, the deletion transaction, Provider runtime or the frontend.

### Tests first

1. Delete the only Analysis via the real `queue.delete_session`: the next `create_run` must not keep using the old observation, candidate, alternatives, cue, changed variable or matched retest; the planner returns to `intake / unresolved`.
2. User confirmations without source refs / ordinary context-free lessons remain as-is when `contexts=[]` and must not be bulk-cleared.
3. Existing teaching whose source ref is still active, but with no new Analysis in this turn, continues on its original state machine.
4. When an unrelated active context exists, it must not substitute for the deleted source, and the deleted source-backed lesson must not be retained.
5. Deletion only makes evidence unavailable; historical messages and confirmed Training Plan/execution/retest facts are not deleted or rewritten.

### Minimal implementation

- Before hydration, use existing `coach_context_refs` facts to determine whether non-empty source refs in the session are still available.
- Only when the ref of source-backed teaching state is deleted/unavailable, clear its derived teaching fields and return to a safe intake/unresolved.
- Do not treat a bare `bundle.contexts=[]` as proof of deletion; no-source-ref lessons and still-active source-backed lessons must have independent controls.

### Frozen decisions

- Analysis deletion does not cascade-delete Coach sessions, messages or confirmed training facts.
- TeachingSession does not build a second evidence liveness state; reuse the existing context ref status.
- The Provider does not decide whether evidence is available, and must not rebuild a deleted lesson from message text.

### Stop rule

- Distinguishing deleted, detached and unavailable requires a new schema, route, state machine, or rewriting the deletion transaction.
- The fix would clear confirmed Training Plan/execution/retest facts, or change owner/CAS/idempotency.
- The source ref would need to be guessed from historical messages, Provider output or label text.

### Verification

```powershell
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_coach_agent_runs.py webapp/tests/test_queue.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp/backend/coach_agent_runs.py webapp/backend/coach_context_refs.py
git diff --check -- webapp/backend/coach_agent_runs.py webapp/backend/coach_context_refs.py webapp/tests/test_coach_agent_runs.py webapp/tests/test_queue.py
```

## Task 4 - Preserve the nullable reply on Coach runtime failure (COACH-02)

### Allowed files

- `webapp/backend/coach_service.py`
- `webapp/tests/test_routes_coach.py`
- `webapp/tests/test_coach_commands.py`, only if `None` / string controls for the redactor are missing
- This plan, only to record Task closeout

### Tests first

1. First run the existing `test_coach_runtime_pi_failure_no_fallback` and confirm that currently `reply=""` while the contract requires `None`.
2. Runtime failure + no fallback preserves `reply=None`; ordinary string replies still go through Steam profile redaction.
3. Do not relax the nullable API schema, and do not rewrite failure as successful empty text.

### Minimal implementation

Call the string redactor only when `engine_result.reply is not None`; project `None` unchanged.

### Stop rule

If preserving `None` requires changing the schema, frontend, engine error contract or other callers of the redactor, stop and report.

### Verification

```powershell
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_routes_coach.py webapp/tests/test_coach_commands.py -q
git diff --check -- webapp/backend/coach_service.py webapp/tests/test_routes_coach.py webapp/tests/test_coach_commands.py
```

## Task 5 - Partial/descriptive families must not be labeled as formal metrics (AN-03)

### Allowed files

- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/tests/task5-analysis.test.ts`
- `webapp/frontend/e2e/analysis-data.spec.ts`, only to add trust-label assertions
- This plan, only to record Task closeout

### Tests first

1. Deterministic metrics with `support_status="partial"` or `claim_ceiling="descriptive_only"` must go into the limited/descriptive group.
2. Deterministic metrics that are supported and whose claim ceiling allows it remain formal.
3. Unavailable/outcome-only families are not upgraded just because metric values exist.

### Minimal implementation

Make formal/limited metric grouping reuse the existing family trust predicate; do not add a coverage threshold or a second classification.

### Stop rule

If the fix requires changing the backend Analysis contract, thresholds, persistence or UI information architecture, stop and report.

### Verification

```powershell
Set-Location webapp/frontend
npm.cmd run type-check
node --import ../../third_party/pi/node_modules/tsx/dist/loader.mjs --test tests/task5-analysis.test.ts
npx.cmd playwright test e2e/analysis-data.spec.ts
```

## Task 6 - EvidenceSegments failures must not masquerade as an empty timeline (UX-02)

### Allowed files

- `webapp/frontend/components/task5/VideoView.tsx`
- `webapp/frontend/e2e/failure-matrix.spec.ts`
- `webapp/frontend/tests/task5-source.test.ts`, only to add the partial failure/retry contract
- This plan, only to record Task closeout

### Tests first

1. When the video succeeds but EvidenceSegments returns 404/503, the player is kept and the segments area shows a local unavailable state and retry.
2. After a successful retry, segments are restored without resetting the usable player.
3. A genuinely empty segments response continues to show empty-segments semantics and is not conflated with a request failure.

### Minimal implementation

Maintain a separate loading/error state for segments; its failure only affects the timeline segments area, does not reuse video failure, and is not projected as an empty array.

### Stop rule

If backend route/schema changes, a full-page error state or rebuilding the player is required, stop and report.

### Verification

```powershell
Set-Location webapp/frontend
npm.cmd run type-check
node --import ../../third_party/pi/node_modules/tsx/dist/loader.mjs --test tests/task5-source.test.ts
npx.cmd playwright test e2e/failure-matrix.spec.ts
```

## Task 7 - The Run selected in History reaches Analyze (UX-03; completed after Task 9 acceptance)

### Allowed files

- `webapp/frontend/components/task3/AnalyzeClient.tsx`
- `webapp/frontend/tests/task3-source.test.ts`
- `webapp/frontend/e2e/interaction-polish.spec.ts`, only to add History-to-Analyze continuity
- This plan, only to record Task closeout

`HistoryClient.tsx` currently generates `/analyze?run=<run_ref>` correctly and is not within the default modification scope.

### Prerequisite

An independent active Task must first fix and freeze CAP-01 capture-entry continuity; this Task must not be executed until that is satisfied.

### Tests first

1. With two pending Runs, when the second is selected from History, Analyze must select the second one specified by the query.
2. An invalid/expired ref must not select the wrong Run and keeps the existing unselected/single-item default behavior.
3. The query selection is applied only after the real pending list is loaded and validated.

### Minimal implementation

Read the `run` search param and exact-match only among loaded pending Runs; do not guess from label/index, and do not change Run ownership or capture lifecycle.

### Stop rule

If CAP-01 is not completed, or the fix requires changing the History route, backend Run contract, capture state or navigation IA, stop and report.

## Task 8 - Aiming Profile must re-check the frozen Scenario metric allowlist (EXT-02)

### Allowed files

- `webapp/backend/aiming_profile_store.py`
- `webapp/tests/test_aiming_profile_store.py`
- `webapp/tests/test_worker.py`, only to update the result fixture of the direct Profile projector
- This plan, only to record Task closeout

Do not modify worker dispatch, result schema, Scenario Registry/Manifest, Profile DB schema, historical contributions or product documents.

### Tests first

1. Construct an `analysis_result.v2` where both `scenario` and the frozen `input_snapshot.scenario_resolution` are an exact static scenario and the allowlist contains only `static_clicking`; it contains an available deterministic `target_switching.transition_time_ms`. The existing projector wrongly generates this dimension; after the fix it must return `None`.
2. Keep a positive control with a matching static metric, and require the scenario ref, aim family, allowed analyzer and allowed metric family to be consistent with the frozen resolution.
3. Modern results that are missing, or cannot prove, the relationship among the frozen resolution, analysis version/analyzer or metric family must fail closed; do not guess the family from the metric display name, analysis type or scenario label.
4. Existing worker projector fixtures are completed with the same public frozen resolution and still only project supported, evidence-backed matching family metrics.

### Minimal implementation

`build_contribution_from_analysis_result` only consumes the `input_snapshot.scenario_resolution` already published with the result: it generates a contribution only after verifying that the exact scenario ref, aim family, analysis version/analyzer and every metric namespace family are explicitly authorized by the resolution. Never add fields to the worker projection for this, because the public frozen snapshot already contains the same resolution.

### Frozen decisions

- Worker dispatch remains the first gate; the Profile store only adds downstream canonical defense in depth.
- Do not add or migrate the result/Profile schema, do not change the Scenario Registry/Manifest, and do not clean up existing historical contributions.
- Native static continues to use the existing namespace adaptation; the adapted family must still be explicitly authorized by the frozen allowlist.
- `partial` results are not upgraded to formal Profile evidence by this fix; the existing usable deterministic metric rules still apply.

### Stop rule

- The public frozen snapshot does not contain a verifiable `scenario_resolution` in real results, so the worker/schema must be modified, persisted results migrated, or Analysis rerun.
- A new metric-family mapping is needed, or the family cannot be derived from the current canonical metric namespace.
- An existing compatibility contract explicitly requires modern results lacking a resolution to continue being written to the Profile.

### Verification

```powershell
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_aiming_profile_store.py -q
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_worker.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp/backend/aiming_profile_store.py
git diff --check -- webapp/backend/aiming_profile_store.py webapp/tests/test_aiming_profile_store.py docs/superpowers/plans/2026-07-30-full-worktree-contract-remediation-v1.md
```

## Task 9 - Release the capture session immediately after finalizer drain (CAP-01)

### Allowed files

- `webapp/backend/desktop_runtime.py`, only to revert the dirty hunk that skips observe while pending; if the code has already returned to the correct HEAD path, do not manufacture an equivalent change
- `webapp/tests/test_desktop_runtime.py`, only to add a drain-to-release regression
- This plan, only to record the Task closeout

### Tests first

1. A pending finalizer exists when the monitor starts; after it completes, the session must be released within the next poll and must not wait for the full hard grace.
2. While the finalizer is pending, the monitor can still recognize the finalizing session, but release must wait for the pending future to drain.
3. With no pending history, hard grace is still retained; KovaaK alive, status failure and shutdown behavior are unchanged.

### Minimal implementation

Make the existing release drain task observe state transitions starting from the pending phase; if the error comes only from the dirty hunk, restore the committed implementation and keep only the regression test. Never add a second set of capture states or shorten the global hard grace.

### Frozen decisions

- Do not change Run ownership, finalizer retention, the native coordinator state machine or capture retry semantics.
- Automation only proves local timing; real KovaaK exit/quick restart remains an unclosed Windows field Gate.

### Stop rule

If the Rust coordinator, finalizer schema, release API, retention or real process detection must be modified, stop and report.

### Verification

```powershell
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_desktop_runtime.py -q
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_kovaak_ingest.py webapp/tests/test_native_capture_client.py webapp/tests/test_queue.py -q
git diff --check -- webapp/backend/desktop_runtime.py webapp/tests/test_desktop_runtime.py
```

## Task 10 - Coach sidecar only allows explicit loopback HTTP (SEC-01)

### Allowed files

- `webapp/backend/config.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_provider_auth.py`, only if the existing provider-auth sidecar path needs the same configuration regression
- This plan, only to record the Task closeout

### Tests first

1. `http://127.0.0.1:<valid-port>`, `http://127.x.y.z:<valid-port>` and `http://[::1]:<valid-port>` are usable; the existing path prefix is preserved.
2. Hostname `localhost`, non-loopback IPs, HTTPS, missing/invalid ports, userinfo, query and fragment all fail closed before the request.
3. A controlled fake HTTP client proves that a rejected configuration does not receive the Provider credential, bridge bearer or Desktop launch token.

### Minimal implementation

Validate `COACH_SIDECAR_URL` at the configuration entry point with a standard URL/IP parser: the scheme must be `http`, the host must be an IP literal loopback, the port must be within the valid range, and it must not contain userinfo/query/fragment; the existing path prefix is allowed, and callers and secret payloads are not changed.

### Frozen decisions

- Do not accept DNS names, even if the name is `localhost`; this prevents name resolution and the hosts file from widening the trust boundary.
- Do not change the Provider credential store, bridge token, OAuth, HTTP client or sidecar protocol.
- An invalid explicit configuration must fail at startup and must not silently fall back to another target.

### Stop rule

If the current Desktop needs a remote sidecar, HTTPS/mTLS, Unix socket/named pipe or dynamic port discovery, stop and hand off for an architecture decision.

## Task 11 - Knowledge prescription refs must resolve to an active scenario (EXT-01)

### Allowed files

- `kovaak_tracker/scenario_profiles.py`
- `kovaak_tracker/coach/knowledge_registry.py`
- `webapp/backend/coach_agent_runs.py`, only to reuse the canonical active-ref helper
- `tests/test_scenario_profiles.py`
- `tests/coach/test_knowledge_registry.py`
- `webapp/coach-runtime/src/knowledge-registry.ts`
- `webapp/coach-runtime/test/knowledge-registry.test.ts`
- This plan, only to record the Task closeout

### Tests first

1. Both Python and TypeScript reject unregistered, retired or manifest-inactive prescription refs in packaged knowledge.
2. Active exact refs in the current Registry/Manifest continue to pass, and parity is maintained between both sides.
3. The prepared-plan compiler continues to use the same active intersection; never introduce a second registry or change Training Plan state.

### Minimal implementation

Extract or reuse the canonical active ScenarioProfile ref set so that packaged knowledge validation and the prepared-plan compiler use the same intersection; only strengthen release/asset validation, without changing JSON, schema or migrations.

### Stop rule

If scenario/knowledge assets, schema, migrations, prescription content, manifest activation or the Training Plan contract must be modified, stop and report.

## Task 12 - Define and enforce the CPython 3.11 test entry point (TOOL-01)

### Allowed files

- `conftest.py` (new)
- `docs/DEVELOPMENT.md`
- `webapp/README.md`
- This plan, only to record the Task closeout

### Tests first

1. Before the fix, `py -3.9 -m pytest --collect-only -q webapp/tests/test_auth.py` collects normally, proving the entry point does not reject unsupported versions; never claim that Python 3.9 is currently guaranteed to fail to parse the code.
2. After the fix, the same command exits non-zero and explicitly requires CPython 3.11 and the repository `.venv`.
3. `.\.venv\Scripts\python.exe -m pytest --collect-only -q tests/test_time_alignment.py webapp/tests/test_auth.py` passes, proving both test directories load the preflight.

### Minimal implementation

The root `conftest.py` uses only stdlib/pytest for a session preflight and accepts CPython 3.11.x; the docs create the venv with `py -3.11` / `python3.11`, and all Python install, run and test commands explicitly use the venv interpreter and `-m`.

### Frozen decisions

- Do not pin the patch version, do not add/upgrade/lock dependencies, and do not add a version manager, CI or release matrix.
- Do not change the Tauri `AIMING_COOKIE_PYTHON`/PATH fallback, sidecar, Rust or business code.

### Stop rule

If other Python minor versions need to be supported, lock/constraints/CI added, or Desktop runtime detection changed, stop and hand off to REL-01.

## Task 13 - The default frontend gate covers unit, contracts and standalone E2E (TEST-01)

### Allowed files

- `webapp/frontend/package.json`
- `docs/DEVELOPMENT.md`
- This plan, only to record the Task closeout

### Tests first

1. Fast unit, Task contract/source tests and Playwright must have three explicit commands, and the default `npm test` must no longer miss `tests/*.test.ts`.
2. E2E remains a standalone command, not hidden inside the unit/contract runner; the release Gate explicitly runs type-check, unit/contracts, production build and E2E.
3. The existing Windows `npm.cmd` constraint and the pinned Pi tsx loader remain unchanged.

### Minimal implementation

Keep the fast unit subcommand, add a contracts subcommand, and make the default test aggregate both; the documented release Gate separately invokes the existing build-producing Playwright command.

### Stop rule

If a new CI provider, changes to the fixture/server architecture, browser installation or rewriting test content is needed, stop and hand off to REL-01.

## Task 14 - Single current state for Active plans and Progress (GOV-01 / GOV-02)

### Allowed files

- `docs/superpowers/plans/README.md`
- `docs/README.md`
- `docs/PROGRESS.md`
- Existing `docs/superpowers/plans/*.md` confirmed completed/blocked through per-file header/Task review
- The corresponding `docs/archive/completed/plans/`, `docs/archive/blocked/plans/` and `docs/archive/history/` targets
- This plan, only to record the Task closeout

### Tests first

1. Every item in the Active index must still have an executable Task; completed/blocked items appear only in the corresponding archive index/path.
2. Progress keeps only one current snapshot; dated blocks overturned by current conclusions are moved into history and traceable via summary links.
3. All moves synchronously update `docs/README.md` and the plan index, and must never read, move, stage or reference unknown assessments explicitly excluded by the audit ledger.

### Minimal implementation

Perform a traceable `Move-Item` only for entries whose state is jointly proven by the plan itself and the current code/verification; do not rewrite archived bodies, and do not falsely mark the release Gate or unfinished Tasks as complete.

### Stop rule

When the state is still ambiguous, the target file already exists, link ownership is unclear or the PRD/Architecture would need rewriting, leave it in place and record it as unresolved; do not guess.

## Task 15 - Explicit No-Go closeout of Release risks (REL-01 / REL-02)

### Allowed files

- `docs/ROADMAP.md`
- `docs/PROGRESS.md`
- This plan, only to record the assessment-only closeout

### Required conclusion

1. REL-01 has no approved Python lock/constraints, Node/Rust version matrix or CI ownership; this round does not invent a version/dependency policy; Tasks 12/13 only fix the current entry point and gate visibility.
2. REL-02 remains a distribution No-Go; never disguise it as a distributable product via `bundle.active=true`, source-relative paths or the locally available Python.
3. Installer, sidecar/resource packaging, signing, updates, hash/download, clean-machine and the real network/hardware field matrix remain listed as unclosed Gates.

### Stop rule

Any implementation requires a new distribution architecture, version/dependency ownership and per-Task authorization; this Task does not modify Tauri config/runtime, does not build a bundle, does not sign and does not deploy.

## Task 16 - Review the 960px partial Analysis screenshot drift

### Allowed files

- `webapp/frontend/e2e/screenshots.spec.ts-snapshots/analysis-partial-960-light-win32.png`, updated only if visual review proves the current rendering is correct
- This plan, only to record the Task closeout

### Tests first

1. Reproduce the `analysis partial 960 light` screenshot on its own on the latest production build; never use stale `.next` results from the period concurrent with Task 13.
2. Compare expected, actual and diff, confirming there is no text overflow, occlusion, unexplained displacement, wrong breakpoint or missing content.
3. If the difference comes only from page height changes caused by the accepted Analysis trust labels/partial-failure semantics, update only this one baseline and run it once more to pass.

### Stop rule

If there is an actual UI defect, component/CSS/fixture/spec changes are needed, or the update would also rewrite other snapshots, stop and report a new minimal UI Task; never use a snapshot update to mask a regression.

## Execution Log

- Task 1 (AN-01): Complete. The lead reviewer confirmed that the episode projection no longer widens the upstream quality gate, and rejected control from projection to analyzer stays `outcome_only` with no processed rows. Root session verification: `89 passed`, compile/diff check passed.
- Task 2 (UX-01): Complete. The lead reviewer confirmed that acknowledgement happens only after the active Analysis workspace actually applies a valid locator; real CoachPanel clicks cover both the success and not-received paths. Root session verification: type-check, source tests `10 passed`, Playwright `6 passed / 1 skipped`, diff check passed.
- Task 3 (COACH-01): Complete. The lead reviewer confirmed that deleted/detached source-backed lessons return to intake, context-free and active source-backed lessons and confirmed Training Plan facts are retained, and unrelated active context does not replace a deleted source. Root session verification: `132 passed`, compile/diff check passed.
- Task 4 (COACH-02): Complete. The lead reviewer confirmed that `reply=None` from runtime failures is preserved as-is, and ordinary string replies still undergo temporary Steam Profile redaction. Root session verification: specified Python suite `117 passed`, aggregate suite passed, diff check passed.
- Task 5 (AN-03): Complete. The lead reviewer confirmed that only available deterministic metrics with family trust of supported enter formal; partial, descriptive-only, outcome-only and unavailable all stay in limited. Root session verification: type-check, direct tests `8 passed`, Playwright `3 passed`, aggregate suite passed, diff check passed.
- Task 6 (UX-02): Complete. The lead reviewer confirmed that EvidenceSegments uses independent loading/error/retry states, failure does not unmount the player, retry restores segments, and a successful empty response keeps empty semantics. Root session verification: type-check, direct tests combined with Task 5 `14 passed`, related Playwright `13 passed`, aggregate suite passed, diff check passed.
- Task 7 (UX-03): Resumed and completed after Task 9 acceptance. Analyze exactly matches `?run=` only after the pending Run list loads; focused Playwright for the second Run and the invalid ref both pass.
- Task 8 (EXT-02): Complete. The Profile store re-checks the frozen scenario/analyzer/metric-family allowlist; unknown and non-projectable metrics continue to be ignored and do not veto valid dimensions in the same result. Root session focused `10 passed`, including worker cross-check `96 passed`.
- Task 9 (CAP-01): Complete. Reverted the regression that skipped observe in the pending state; the capture session is released immediately after finalizer drain; Python desktop runtime `20 passed, 1 skipped`, capture/ingest/queue cross-check `83 passed`. Real KovaaK quick exit/restart remains a field Gate.
- Task 10 (SEC-01): Complete. The sidecar URL only accepts loopback IP literal HTTP with an explicit port, rejecting DNS/localhost, remote IPs, HTTPS, userinfo, query and fragment. Root session related verification `73 passed`.
- Task 11 (EXT-01): Complete. Python/TypeScript Registry validation uses the active exact-ref intersection of the Registry and launch manifest, and the prepared-plan compiler reuses the canonical helper. Python `154 passed`, Node parity `15 passed`.
- Task 12 (TOOL-01): Complete. The root `conftest.py` enforces CPython 3.11.x before collection, and development commands use the explicit venv interpreter; Python 3.9 exits 4 per the contract, Python 3.11 across both directories `21 passed`.
- Task 13 (TEST-01): Complete. The frontend default `test` aggregates unit and contracts, ending at `58 passed`; type-check, production build and full Playwright passed.
- Task 14 (GOV-01/02): Complete. 8 completed plans and 1 blocked plan have been archived according to their own state; 4 plans whose state is still ambiguous remain in place, listed as `Unresolved` and non-executable. Progress has been consolidated into a single current snapshot, with old dated records moved into history; after the root session fixed 3 relative links broken by the moves, the link check across 15 related documents shows `0` broken.
- Task 15 (REL-01/02): Completed as assessment-only. No Python lock/constraints, Node/Rust matrix or CI ownership was invented; installer, sidecar/resource packaging, signing, updates, hash/download, clean-machine and the real network/hardware field matrix remain release No-Go.
- Task 16 (screenshot drift): Complete. Both the root session and an independent Agent confirmed that the 8px height change in `analysis partial 960 light` comes only from the accepted Analysis trust/partial-failure copy; only that baseline was updated, and both the focused and the final full screenshot suite passed.

Final aggregate: repository Python `1555 passed, 5 skipped`; Python compileall passed; Coach runtime `172 passed`; Pi AI `473 passed, 733 skipped`; frontend type-check and default tests `58 passed`; production build + Playwright `55 passed, 3 skipped`; MSVC Rust fmt/check/clippy passed, tests `73 passed, 7 ignored`; repo-wide `git diff --check`, Agent contract byte parity and the relevant documentation link checks passed. All skip/ignored items remain constrained by real Tauri, KovaaK, hardware-encoding or explicit field conditions.

## Final Cross-Verification

1. The repository Python 3.11 full suite has passed, and COACH-02 no longer produces an aggregate failure;
2. frontend type-check, unit/contracts, production build, full Playwright and screenshot baseline have passed;
3. Coach runtime, Pi AI and MSVC Rust fmt/check/test/clippy have passed their respective product Gates;
4. The root session has checked staged paths, diff summary and `git diff --check` batch by batch, and retained the excluded files;
5. After the final push, separately report the local/remote HEAD and the untracked evidence/unknown files that are still retained.

Diandian has authorized that, after all implementable items, governance wrap-up and final cross-verification are complete, changes be staged/committed hunk by hunk in batches following recovery slicing and then pushed; `.firecrawl/**`, `artifacts/**`, research materials, unknown assessments, real media/credentials or unverified release claims must never be mixed into product commits. The temporary dispatch baseline dedicated to this plan may be sent to the Recycle Bin after final acceptance.
