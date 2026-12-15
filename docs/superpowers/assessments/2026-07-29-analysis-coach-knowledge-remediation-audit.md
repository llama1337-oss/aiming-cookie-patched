# Analysis / Coach Knowledge Semantics Remediation Audit Ledger

> Status: read-only audit complete, implementation entry point established
> Goal: before modifying the implementation, confirm the full impact surface of legacy Analysis narration, Analysis semantics, stable observation references, Knowledge Registry, Provider Coach expression, localization and retest decisions.
> Boundary: this document only preserves audit evidence and recovery state; it is not a product contract or implementation authorization.

## User Goals

- Fix structural problems in the current knowledge system without promoting new articles to diagnosis rules by default.
- Without a Provider, there is only local deterministic Analysis; do not fake a "Provider-less Coach".
- Provider Coach shares reviewed facts and knowledge boundaries, but retains freedom of natural expression, tentative synthesized judgment and teaching organization.
- Preserve read compatibility for legacy Analysis / History, without breaking TeachingSession, Training Plan, confirmation, owner/privacy and exact-scenario boundaries.
- Reuse the existing Registry, resolver, contract, store and validator; do not build a second knowledge or state system.

## Audit Division of Work

| Track | Scope | Status |
|---|---|---|
| A | Legacy Analysis narration production calls, Provider side effects, wire/history compatibility, docs and tests | Done |
| B | advice/analyzer -> Diagnosis -> frontend semantics, stable observation ref, Registry dual body sources | Done |
| C | Registry supported uses, Provider natural expression, localization, TeachingSession/plan/retest boundaries | Done |
| Root | PRD / Architecture / active plan conflicts, approach selection, deduplication, implementation batching and final verification | Done |

## Non-Breakable Conditions

1. Analysis completion must not depend on the Provider, and the Provider must not rewrite measured facts.
2. New results stop producing the deprecated narration, but legacy persisted results must remain readable.
3. The Provider's natural rewriting must not regress into a verbatim script; numbers, units, claim ceiling, cue/dose/retest and writes remain constrained by deterministic boundaries.
4. An Analysis observation is a candidate observation; do not claim an unmeasured physical mechanism as a known root cause.
5. New knowledge constrains consumers via the existing `supported_uses` first; do not create a parallel Registry for the nine articles.
6. Do not overwrite user changes in the current dirty worktree; do not commit, push, or clean up unrelated files.

## Confirmed Producer / Consumer Matrix

| Concern | Current producer | Current consumer | Remediation boundary |
|---|---|---|---|
| Analysis `narration` | The video fallback in `webapp/backend/worker.py` additionally loads the owner-selected Provider and calls `run_report()` after the local report completes | Not shown in the official frontend; legacy adapter and wire/history fixtures still allowed to read it | Only stop generation and Provider requests for new v2 results; keep v1/unversioned/history read compatibility; do not delete `report.py` or the legacy Python Coach runtime |
| Static/flicking issue body text | `kovaak_tracker/advice.py` and `kovaak_tracker/coach/diagnosis.py` generate symptom/physical/training and prescription from `profiles.ROOT_CAUSES` | Analysis UI, Coach context | Analysis keeps only the deterministic observation/candidate projection; full teaching body text belongs to the Registry; legacy fields remain readable |
| New family issue refs | dynamic/tracking/switching advice already emits `knowledge_registry_version` and `knowledge_entry_refs` | `webapp/backend/coach_context.py` currently ignores stable refs and re-looks up by `signal + metric_refs` | Producer adds a stable `observation_ref`; resolver is exact-ref first; text fallback is used only for legacy history display |
| Registry v3 | `knowledge/coach/registry.v3.json`; Python / TypeScript validators and JSON Schema | Coach context, TeachingTurn, prepared Training Plan item, registry events | v3 already has real traces and must be preserved exactly; new capabilities go into versioned v4, do not change v3 semantics in place |
| Provider Coach expression | The completed `2026-07-29-real-coach-semantic-remediation-v1.md` | Regular Coach, TeachingSession, plan confirmation | Do not redo; the Provider may rewrite naturally, the deterministic validator only locks facts, claim ceiling, dose, question count, state and write boundaries |
| Analysis UI root cause/prescription labels | `frontend/lib/contracts.ts` and Analysis display components; design docs also use "three-layer root cause" and "prescription" | Analysis Data page | New results display "Key observations / Candidate explanations / Rule-based practice suggestions"; legacy adapter keeps displaying old data, persisted fields unchanged |
| Retest decision | `webapp/backend/coach_retest_decision.py` reuses `history_trends.compare_analysis_results()`, but all non-zero deltas fail closed | TeachingSession follow-up actions and plan adjustments | The meaningful-change policy must come from the Analysis/history metric layer; never invent a generic percentage threshold in the Coach layer |

## Existing Capabilities and Deduplication for This Work

- `TeachingSession`, Training Plan, confirmation, idempotency, owner/privacy, prepared-item exact equality and the retain/reject state machine already exist; this work does not create a new store, route or parallel state machine.
- Provider natural expression and the split between regular Q&A and guided practice were already completed and field verified by `2026-07-29-real-coach-semantic-remediation-v1.md`; this work does not turn Coach into a verbatim reader.
- Registry v3 already has exact scenario, candidate hypothesis, cue/dose/retest and single-variable experiments; this work only adds capability expression, stable references and community knowledge, without duplicating the Registry.
- `history_trends` and `aiming_profile_store` already have comparability, metric direction and profile trend; retest only adds evidence-backed policy within these sources of truth, without duplicating the algorithm in the Coach layer.

## Admission Conclusions for the Nine Community Articles

| Topic / Author | v4 allowed uses | Explicitly forbidden |
|---|---|---|
| Friction / immie | explanation, reversible single-variable experiment | Automatic physical attribution, exact scenario prescription |
| Perfect Sensitivity / Keeah | explanation, sensitivity experiment | Claiming a single perfect sensitivity |
| TacFPS / linear clicking / MattyOW | explanation | Automatic diagnosis rule |
| Flick strategy / pinguefy, Viscose | explanation, user-feedback experiment | Unmeasured causation, generic deterministic cue |
| Mouse grip / Viscose | explanation, safety clarifying questions | Inferring grip or injury from aim data |
| Score Farming / MattyOW | goal/context explanation | Treating score-farming strategy as a skill mechanism |
| Top 10 transfer / Viscose | goal/context explanation | Treating the community list as local exact scenarios |
| Muscle memory / Viscose | explanation, variation experiment | Treating "muscle memory" as a single proven mechanism |
| Mouse acceleration / Viscose | explanation, reversible settings experiment | Automatically changing settings or claiming universal superiority/inferiority |

## Approach Comparison

1. **Hard-cut the schema and delete legacy fields**: most direct to implement, but would break v3 field traces, legacy Analysis/History and uncommitted work; not adopted.
2. **Versioned Registry v4 + staged consumers**: preserves exact parsing of v1/v2/v3, new results use stable refs and capability, consumers switch over incrementally; clearest history compatibility and Provider expression boundaries; adopted.
3. **Only change UI copy**: reduces surface-level attribution, but keeps the dual body sources, fragile signal lookup and inaccurate supported uses; not adopted.

## Implementation and Verification Matrix

| Task | Tests first | Core verification |
|---|---|---|
| 1. Retire active narration | worker provider-call negative test, v1/v2 history compatibility | focused pytest; confirm new v2 has no `narration` and does not load the Provider |
| 2. Registry v4 | Python / TypeScript / JSON Schema parity, v3 exact compatibility, negative admission cases for the nine articles | migration audit; full Registry suites; registry event version |
| 3. Stable refs and single projection | per-family producer refs, exact resolver, legacy fallback/write denial | Python Coach/context, Node summary tool, frontend contract tests |
| 4. Analysis UI semantics | contract/source/component/E2E tests | Browser E2E, accessibility, `1280x820` and `960x640` screenshots |
| 5. metric change policy | version/direction/comparability/no-policy fail-closed tests | history/profile/retest suites; if there is no evidence-based threshold, keep the blocker per the Stop rule |

The formal Task contract is in [`2026-07-29-analysis-coach-knowledge-boundary-remediation-v1.md`](../../archive/completed/plans/2026-07-29-analysis-coach-knowledge-boundary-remediation-v1.md).

## Audit Conclusions

- [x] Producer / consumer / compatibility path file matrix.
- [x] Deduplication between what the existing active plan has completed and what remains incomplete in this work.
- [x] Three remediation approaches and the rationale for the recommendation.
- [x] Per-Task Allowed files, Tests first, frozen decisions and Stop rule.
- [x] Verification matrix required for automation, history fixtures, frontend semantics and the real Provider.
