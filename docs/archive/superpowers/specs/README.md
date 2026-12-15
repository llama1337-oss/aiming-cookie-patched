# Design Reference Index

> This directory retains design materials and historical local contracts for traceability and cross-reference. Product definitions are governed by [`../../PRD.md`](../../PRD.md), stable system boundaries by [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), and desktop IA and interaction relationships by [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md). These materials do not constitute a superpowers development workflow, implementation authorization, or a statement of current status.

## Reference Materials

- [`2026-08-10-coach-product-operator-guided-workflows-design.md`](2026-08-10-coach-product-operator-guided-workflows-design.md): Freezes message-bound product operation authorization for explicit natural-language instructions, ProductReadiness, GuidanceIntent, the frontend GuidanceHost, steps the user must complete personally, and state acceptance; Pi remains the only Agent runtime.

- [`2026-08-08-windows-internal-installer-design.md`](2026-08-08-windows-internal-installer-design.md): Freezes the resource layout, process/data boundaries, NSIS, optional trusted signing, and clean-install acceptance contract for the Windows internal beta installer that runs independently of the source repository.

- [`2026-08-06-coach-goal-feedback-learning-loop-design.md`](2026-08-06-coach-goal-feedback-learning-loop-design.md): Within the existing TeachingSession and Training Plan, stores user goals, distinguishes evidence sources, records training feedback, and versions plan adjustments; Viscose content serves only as sourced community experience, and Analysis data and its presentation remain unchanged.
- [`2026-08-06-coach-problem-hypothesis-diagnosis-design.md`](2026-08-06-coach-problem-hypothesis-diagnosis-design.md): Coach compiles one or more grounded observations into a single functional main problem and completes "look, listen, ask, examine" diagnosis through evidence strength, counterexamples, candidate causes, discriminating questions, single-variable experiments, and retest-driven revisions; Analysis/Data pages do not carry cause hypotheses.

- [`2026-07-30-kovaak-connected-account-and-coach-lookup-design.md`](2026-07-30-kovaak-connected-account-and-coach-lookup-design.md): Identity, storage, tool, and privacy contract for the locally connected KovaaK account and Coach turn-scoped temporary Profile lookups.

- [`2026-07-13-kovaak-run-trace-lifecycle-design.md`](2026-07-13-kovaak-run-trace-lifecycle-design.md): Contract for KovaaK source pairing, Raw Input buffer, trace attach, reconciliation, and stable references.
- [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md): Contract for Raw + 300-second KovaaK window hardware-encoded replay buffer, post-hoc Run slicing via Stats/Performance, normal/timescale permanent MP4, fail-closed handling of paused runs, single-run/multi-run selection, manual fallback, and categorized storage management.
- [`2026-07-13-analysis-evidence-coach-context-design.md`](2026-07-13-analysis-evidence-coach-context-design.md): Three input modes, AnalysisResult v2, evidence provenance, and Coach allow-list context.
- [`2026-07-13-coach-product-commands-explanations-provider-design.md`](2026-07-13-coach-product-commands-explanations-provider-design.md): Coach user-level product commands, the metric-to-training explanation chain, Provider/model/auth Settings, and secret boundaries.
- [`2026-07-13-frontend-product-reconstruction-design.md`](2026-07-13-frontend-product-reconstruction-design.md): Contract for formal frontend routes, page responsibilities, state matrix, Desktop/Web differences, Coach shell, Preview/Benchmark/ownership boundaries, and prototype reconstruction.
- [`2026-07-14-versioned-coach-knowledge-registry-design.md`](2026-07-14-versioned-coach-knowledge-registry-design.md): Contract for the Coach canonical Knowledge Registry, version/source/claim/limitation, Flicking/Tracking/body candidate knowledge, deterministic retrieval, and historical references.
- [`2026-07-16-analysis-deletion-reconciliation-design.md`](2026-07-16-analysis-deletion-reconciliation-design.md): SQLite logical delete of terminal Analysis, Coach retention, transient cleanup tombstone, and managed workspace reconciliation.
- [`2026-07-20-complete-coach-analysis-context-design.md`](2026-07-20-complete-coach-analysis-context-design.md): Contract for complete Coach normalized Run facts, paginated timeline/events, bounded evidence tools, knowledge, profile, plans, and retests.
- [`2026-07-27-coach-guided-teaching-loop-design.md`](2026-07-27-coach-guided-teaching-loop-design.md): Contract for Coach proactive guided coaching intake, candidate hypotheses, teach-back, single-variable practice, execution confirmation, matched/near-transfer retests, and revisions; data ownership and boundaries for `TeachingSession`, `TeachingTurnContract`, and the local planner/renderer/validator are also frozen here.
- [`2026-07-29-viscose-s2-sync-coach-progression-design.md`](2026-07-29-viscose-s2-sync-coach-progression-design.md): Boundaries for limited Viscose S2 Easier/Medium score sync, de-identified Coach projection, course pairing, and Easier→retest→Medium recommendations reusing TeachingSession.

Earlier durable conclusions about IA, the persistent Coach, and the Pi Coach runtime have been absorbed into the PRD, Architecture, and frontend UI/UX contracts respectively. The old files are located in [`../../archive/retired/specs/`](../../archive/retired/specs/), are kept only for historical traceability, and must not be used as current implementation authorization.

## Proposed

There are currently no proposed specs.

## Boundaries for New Specs

A new spec should only freeze a single local contract not yet clearly defined by upstream documents, for example:

- A single interaction flow or state machine;
- The inputs, outputs, and failure semantics of one cross-layer interface;
- The atomicity requirements of one migration, recovery, or deletion flow;
- One explicitly scoped local UI/UX decision.

A new spec must not:

1. Copy large sections of body text from the PRD, Architecture, or UI/UX documents;
2. Change product goals, phase scope, or system boundaries without first updating the corresponding upstream source of truth;
3. Mix in work-order sequencing, completion status, or test logs;
4. Treat the material as implementation authorization or as fact about the current code.
