# Analysis / Coach Knowledge Boundary Remediation Implementation Plan

> **Status: Completed; Diandian authorized Tasks 1-5 on 2026-07-29.** The no-calibration policy and metric-ref version contract blocker for Task 5 have been recorded; follow-up work must be set up and authorized as a new contract migration Task. Existing changes in the current dirty worktree must be preserved; do not commit, do not push.

**Goal:** Retire Analysis's legacy Provider narration side effect; make Analysis produce only deterministic observation/candidate projections; make the versioned Knowledge Registry the single source of truth for full educational and prescription content; preserve the Provider Coach's natural expression; display evidence boundaries in a neutral UI; add a retest meaningful-change policy only where existing Analysis/history evidence supports it.

**Success criteria:** New v2 Analysis no longer requests a Provider or writes narration; v1/unversioned history remains readable; Registry v4 supports capabilities such as explanation-only while remaining exactly compatible with v3; new Analysis uses stable refs; Coach is exact-ref first, and legacy text can only be displayed and never write plans; the UI no longer presents candidate explanations as known root causes; retests do not invent thresholds.

**Out of scope:** New Coach/store/route, Provider authored state, deleting historical fields, rewriting TeachingSession/Training Plan/confirmation, promoting community articles to analyzer rules, generic external scenario identity, automatically changing settings, committing or pushing.

## Task 1 - Retire active Analysis narration

### Allowed files

- `webapp/backend/worker.py`
- `webapp/tests/test_worker.py`
- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- `docs/coach-community-frontier.md`
- This plan and `docs/superpowers/plans/README.md`

### Tests first

1. When a new video fallback v2 completes, it does not load the selected Provider, does not call the narration backend, and the result contains no `narration`.
2. Legacy v1/unversioned results with `narration` still pass the existing read/adapter contract.
3. Deterministic diagnosis, figures, source provenance and queue terminal semantics are unchanged.

### Minimal implementation

Remove Provider loading and `run_report(summary, backend)` from the worker completion path, keeping the local report/diagnosis/figures. Update active narrator descriptions in the architecture, progress and community docs; do not delete legacy modules.

### Frozen decisions

- Without a Provider, local Analysis, History, metrics and rule-based suggestions are still available, but there is no Coach.
- `kovaak_tracker/coach/report.py` remains a deterministic report dependency; the legacy Python runtime may still be used via the `COACH_RUNTIME=python` fallback.
- The read contract continues to allow historical narration; this Task only stops new production.

### Stop rule

If cutting off the Provider requires changing queue/schema/route, deleting historical fields, modifying legacy adapters, or would break non-video-fallback runtimes, stop and report.

### Verification

Focused worker pytest, related contract/history tests, Python compile, scoped `git diff --check`.

### Task 1 closeout

- The video-fallback worker no longer reads the selected Provider profile, loads a backend or issues narration requests; `run_report(summary)` always builds the deterministic report with `backend=None`.
- New v2 results keep a `narration: {status: "not_requested", text: null}` compatibility envelope; the v1/unversioned history read contract is unchanged.
- No changes to queue/schema/route, `kovaak_tracker/coach/report.py`, the Coach runtime, Provider profile/credential, TeachingSession or the frontend adapter.
- The four expected failures from Tests first were reproduced; final `webapp/tests/test_worker.py` is `86 passed`, worker + contracts + routes is `152 passed`; Python compile and scoped `git diff --check` pass.

## Task 2 - Establish versioned Registry v4

### Allowed files

- `knowledge/coach/schema.v3.json`
- `knowledge/coach/schema.v2.json`, only to fill in legacy enum parity already accepted by the existing Python / TypeScript
- `knowledge/coach/registry.v4.json`
- `knowledge/coach/registry.v3.json`, only when tests prove the current file format is wrong, and without changing the semantics of existing entries
- `knowledge/coach/migrations/2026-07-29-v3-to-v4-audit.json`
- `kovaak_tracker/coach/knowledge_registry.py`
- `webapp/coach-runtime/src/knowledge-registry.ts`
- `webapp/backend/coach_runtime.py`
- `tests/coach/test_knowledge_registry.py`
- `webapp/coach-runtime/test/knowledge-registry.test.ts`
- `webapp/tests/test_coach_runtime.py`
- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- `docs/coach-community-frontier.md`
- This plan and the index

### Tests first

1. v1/v2/v3 continue to pass exactly under their original version/schema; v3 refs are unchanged.
2. Python, TypeScript and JSON Schema accept/reject v4 `supported_uses` identically.
3. `explanation_only` does not require cue/dose/retest/scenario; `candidate_experiment`, `diagnosis_support` and `scenario_prescription` each have incremental constraints, and only the last requires an exact scenario + cue/dose + matched/near retest.
4. The nine articles may only enter as low-privilege entries; they cannot be compiled into unsupported exact scenario prescriptions.
5. The registry event allow-list accepts v4; unknown versions still fail closed.

### Minimal implementation

Add a new schema/registry version rather than rewriting v3 in place; add capability-based supported uses, source metadata and a migration audit. Each of the nine articles gets its own reviewed entry, with uses and `not_applicable` fields set according to the audited admission scope.

### Frozen decisions

- Continue using one Registry loader/query API; do not build a parallel community store.
- Community material provides explanations, cues or reversible experiments; it does not automatically become an analyzer rule, a physical fact or an exact scenario identity.
- The Provider may still organize language naturally, but cannot elevate an entry's capability.

### Stop rule

If v4 requires a DB migration, a new store/route, changes to the existing trace semantics of v3, or an article lacks sufficient local source evidence to form a structured entry, keep the source record but do not fabricate capabilities.

### Verification

Focused Python/Node red-green, JSON Schema validation, full Registry suites, migration audit diff, `git diff --check`.

### Task 2 closeout

- Added the `coach_knowledge_registry.v3` schema and a staged `2026-07-29.v4` Registry; the default remains `2026-07-28.v3`, to be switched together with all consumers in Task 3.
- v4 bumps the 10 migrated v3 entries from `@1` to `@2` to avoid reusing historical references across capability or field changes; v3 `@1` assets were not rewritten. Also added 9 Raw Input author-level sources and low-privilege `@1` entries; 19 entries / 27 sources in total. Community material only receives explanation or reversible-experiment capability, not analyzer rule, physical fact or exact scenario prescription authority.
- Python, TypeScript and JSON Schema uniformly enforce the strict four-level capability prefix, and validate boundaries with a shared corpus covering source counts, topic counts, unsafe/blank/long prose and invalid aliases; the v4 loader no longer fills in forbidden fields for low-capability entries. Explicit v1/v2/v3 versions remain readable, legacy enum parity for the v2 schema has been filled in, and the v4 runtime event allow-list is wired up.
- Verification: Python Registry/Agent/Diagnosis/Runtime `129 passed`; Node knowledge Registry `12 passed`; the standard Draft 2020-12 validator passes both `registry.v3.json` and `registry.v4.json`; Python compile and scoped `git diff --check` pass; no `???` corrupted text found.

## Task 3 - Stable observation refs and a single knowledge projection

### Allowed files

- `kovaak_tracker/advice.py`
- `kovaak_tracker/advice_dynamic_clicking.py`
- `kovaak_tracker/advice_tracking.py`
- `kovaak_tracker/advice_target_switching.py`
- `kovaak_tracker/coach/diagnosis.py`
- `webapp/backend/worker.py`, only to project the producer's stable refs as-is into the existing v2 issue, and to consolidate the teaching content of new Analysis
- `webapp/tests/test_worker.py`
- `webapp/backend/contracts.py`, only if the existing v2 validator needs to accept backward-compatible optional issue fields
- `webapp/backend/coach_context.py`
- `kovaak_tracker/coach/agent_tools.py`, only to let the existing Registry payload read capability-aware sections
- `webapp/backend/coach_agent_runs.py`, only to make the existing prepared-item compiler explicitly require the `scenario_prescription` capability
- `webapp/coach-runtime/src/analysis-summary-tool.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- Corresponding producer, Coach context, Node contract and frontend adapter tests
- Corresponding agent payload and prepared-item compiler tests
- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- This plan and the index

### Tests first

1. New static/dynamic/tracking/switching issues emit a stable `observation_ref`, an exact registry version and knowledge refs; rewording the display signal does not change the resolution result.
2. The resolver prefers exact version + refs; metric refs are used only for completeness/ambiguity checks; wrong version/ref fails closed.
3. Legacy history without refs can be displayed via signal fallback, but cannot be used to generate new prepared Training Plan items.
4. The Analysis deterministic projection no longer copies the Registry's full definition/cue/dose/retest; Coach context still obtains the full Registry entry.
5. The wire/frontend allow-list accepts the new optional fields without changing old fixtures.

### Minimal implementation

Add an optional stable ref to the existing issue contract, supplied explicitly by the producer. Convert the existing resolver to exact-ref first; keep a read-only legacy fallback. Consolidate full teaching content into the Registry; Analysis outputs only brief, evidence-bounded observation/candidate/projection.

### Frozen decisions

- Do not infer new refs from display text; do not create a text-to-ref table.
- Do not delete persisted `root_causes` / `prescriptions`; old data is displayed in degraded form by the adapter.
- After obtaining the same Registry entry, the Provider may rephrase naturally; verbatim repetition is not required.
- Training Plan continues to use the existing owner, active plan, exact scenario, prepared item and confirmation boundaries.

### Stop rule

If AnalysisResult v3, a DB migration, a second resolver/registry or Provider authored refs are needed, or legacy display fallback cannot be distinguished from write authorization, stop and report.

### Verification

Per-family producer tests, Coach context tests, Node runtime tests, frontend contract/source tests, full affected Python/Node suites, `git diff --check`.

### Task 3 closeout

- New Registry-backed issues for Static, Dynamic, Tracking and Switching all carry a stable `observation_ref`, an exact Registry version and an entry ref; existing local observations not covered by Static are still displayed, but have no refs and cannot trigger Coach teaching or plan writes.
- Coach context resolves only by exact version + single entry ref + Registry observation ref; explicit `metric:*` only checks consistency. Legacy signal fallback no longer authorizes prepared Training Plans; the prepared-item compiler additionally requires the `scenario_prescription` capability.
- Both the Python and Pi frontend projections pass these three optional fields as a paired, allow-listed safe contract; low-capability Registry entries are not padded with fake cue/dose/retest fields, and the Provider may still naturally rephrase approved content.
- The default Registry has been atomically switched to `2026-07-29.v4`; historical v1/v2/v3 remain explicitly readable. Verification: affected Python suites `358 passed`; Coach runtime Node `165 passed`; frontend contract/source `22 passed`; `git diff --check` passes.

## Task 4 - Fix attribution semantics in the Analysis UI

### Allowed files

- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/tsconfig.json`, only to exclude the Git-ignored `src-tauri/target` binary build artifacts so the existing frontend type-check can verify this Task
- Existing Analysis Data display components and their styles, limited to what semantic display requires
- `webapp/frontend/fixtures/task7-fixtures.ts`
- Corresponding frontend unit/source/E2E tests and screenshot snapshots
- `docs/frontend-uiux-design.md`
- `docs/design-system.md`, only if claim-level presentation requires supplementing existing token rules
- `docs/PROGRESS.md`
- This plan and the index

### Tests first

1. New results use "Key observations / Candidate explanations / Rule-based practice suggestions", and never show unsupported "Most needs attention / Three-layer root causes / Prescriptions".
2. The claim level is visible, and body text does not present physical limitation as a proven root cause.
3. Legacy `root_causes/prescriptions` can still be rendered, labeled as historical candidate notes; evidence, metrics and the "Ask Coach" entry point are preserved.
4. No overflow, occlusion or layout shift at compact desktop sizes.

### Minimal implementation

Modify the existing adapter and display labels without changing API persistence. New results prioritize observation/candidate/projection; old fields serve only as legacy candidate display. Use the existing design system; do not build a new card system.

### Frozen decisions

- The UI does not replace fixing the source of truth; Task 3 must be completed first.
- Without a Provider, no fake Coach copy is shown, and rule-based suggestions remain clearly attributed to local Analysis.
- The Provider Coach's natural expression is not bound verbatim by UI labels.

### Stop rule

If a full-page refactor, design system overhaul, deletion of old fixtures/adapters, or changes to navigation or Coach interaction are needed, stop and pull back to the semantic layer.

### Verification

Frontend unit/source tests, Playwright E2E and accessibility; manual screenshot review at `1280x820` and `960x640`; dev server URL; `git diff --check`.

### Task 4 closeout

- New `analysis_result.v2` is presented with current semantics only when `observation_ref`, the exact Registry version and the entry ref are fully paired: the page shows "Key observations / Candidate explanations / Rule-based practice suggestions" plus the claim level. Records without a complete pairing are always shown as legacy and cannot be upgraded to knowledge-driven candidates via display text.
- Historical `root_causes` / `prescriptions` remain readable but are uniformly labeled "Historical candidate notes"; Analysis no longer writes physical limitation, movement mechanics or physical state as confirmed root causes. The Provider Coach's natural expression, persistence, navigation and interaction are all unchanged.
- `frontend-uiux-design.md` has been synced with the current/historical display boundary. Verification: Task 4 frontend unit/source `11 passed`, full `npm.cmd run type-check`, full `npm.cmd run build`, Browser smoke + accessibility under production `next start` `16 passed`, and the `1280x820` / `960x640` screenshot baselines manually reviewed and re-run successfully.
- `tsconfig` only excludes the Git-ignored `src-tauri/target` binary build artifacts; no Tauri source or frontend product code is excluded. The temporary Edge `--no-proxy-server` was used only to bypass the system proxy for local testing and did not enter the repository or product runtime configuration.

## Task 5 - Add an evidence-backed metric meaningful-change policy

### Allowed files

- `webapp/backend/history_trends.py`
- `webapp/backend/aiming_profile_store.py`
- `webapp/backend/coach_retest_decision.py`
- Corresponding history/profile/retest tests
- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- This plan and the index

### Tests first

1. Exact metric version, direction, comparability and existing resolution/tolerance jointly determine improve/regress/unchanged.
2. No policy, version mismatch, non-comparability or insufficient evidence continues to yield `mixed_or_inconclusive`; no conclusion may be drawn from an arbitrary nonzero delta.
3. The policy is defined at the Analysis/history metric layer; Coach only consumes the result.
4. The TeachingSession, confirmation, idempotency and retain-lower-reject state machine is unchanged.

### Minimal implementation

First audit the existing precision/resolution/tolerance in metric definitions; register as a versioned policy only metrics with an existing basis, reusing `_METRIC_DIRECTIONS`/the comparison helper. Metrics without a basis remain fail closed.

### Frozen decisions

- Do not invent 5% or any other global threshold; do not automatically adjust lessons based on a single small delta.
- Do not duplicate analyzer thresholds in the Coach layer.
- Do not change the state machine/store/schema.

### Stop rule

If a meaningful threshold can only rely on subjective new numbers, requires real calibration that has not yet been completed, or must change the Analysis metric contract, then close out with zero implementation as a recorded blocker; do not fill the gap with guesses.

### Verification

Focused history/profile/retest red-green, full affected Coach backend tests, Python compile, `git diff --check`.

### Task 5 closeout

- No automatic improve/regress policy was registered: existing metrics only have direction, computation version and strict comparability contracts, with no evidence of repeated-measurement error, worthwhile-change/target-band or necessary outcome guardrails for the exact metric/version/conditions. Non-zero Analysis retests remain `mixed_or_inconclusive + metric_change_policy_missing`; no percentage or absolute threshold was invented.
- Profile previously bypassed this boundary, displaying any same-direction non-zero contribution as improving/deteriorating; it has now been changed to `unknown + metric_change_policy_missing`, and only exact equality stays `stable`. No changes were made to the schema, store lifecycle, TeachingSession, confirmation, idempotency or Provider.
- The canonical version of `expected_metric_ref` remains a blocker: Training Plan/Coach contain both unversioned refs and full `metric_version` refs, so expected version comparison cannot be enforced in this Task without expanding the frozen contract. Next, first unify the ref contract, then add fail-closed tests for expected-version mismatch.
- Focused history/profile/retest suites `47 passed`; final affected Python cross-suite `643 passed, 1 skipped`, Python compileall, pinned Pi Coach runtime `167 passed`, frontend lib/source `18 passed` and scoped `git diff --check` passed. Task 4's type-check/build, production Browser/accessibility and two-size screenshot verification retain their closeout records.

## Final cross-verification

After completing Tasks 1-5, run: Python registry/analysis/Coach/backend suites; full Coach Node suite; frontend unit/source/E2E/accessibility; two-size screenshots; legacy Analysis fixture compatibility; real Provider performs only restricted read-only expression verification and does not write to the field DB. Finally, an independent read-only review checks for duplicate mechanisms, historical compatibility, Provider boundaries and collateral damage to the dirty worktree.
