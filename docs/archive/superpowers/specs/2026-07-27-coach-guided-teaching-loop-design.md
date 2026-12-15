# Coach Guided Teaching Loop v1 - Design Contract

> Status: active. This document freezes the local interaction contract for upgrading Coach from "explaining analysis" to "proactively guiding the user through one training session and retest"; implementation still proceeds only through the single Task in the active plan that Diandian has explicitly authorized.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md). This contract expands on the complete Coach loop, long-term training plan and retest goals already defined in the PRD; it does not change the product phase or data boundaries.
> Related contracts: [`2026-07-20-complete-coach-analysis-context-design.md`](2026-07-20-complete-coach-analysis-context-design.md), [`2026-07-13-coach-product-commands-explanations-provider-design.md`](2026-07-13-coach-product-commands-explanations-provider-design.md), [`2026-07-14-versioned-coach-knowledge-registry-design.md`](2026-07-14-versioned-coach-knowledge-registry-design.md).

## 1. Goals and Success Semantics

Coach's primary teaching unit is not a report or a static playlist, but a small verifiable loop:

```text
Understand goals and current constraints
  -> Observe a repeatable pattern
  -> Propose one primary candidate explanation and at most two alternatives
  -> Teach one mental model and one cue
  -> If the user accepts normally, practice directly; clarify only once when an explicit question or misunderstanding arises
  -> Complete one single-variable practice block
  -> User confirms completed volume, feel and discomfort
  -> matched retest
  -> Retain, lower or reject the candidate explanation
  -> Schedule the delayed / near-transfer next step
```

A successful loop must let the user know:

- What Coach observed;
- Why a given cause is currently treated only as a candidate hypothesis;
- What this set changes and nothing else;
- What results would support or overturn the current explanation;
- What the next step is after completion.

"Giving training advice", "generating a training plan" or "the user replying 'got it'" does not, on its own, constitute completed teaching.

## 2. v1 Scope and Non-Goals

### 2.1 v1 Scope

- Reuse the current Coach conversation, analysis context, Knowledge Registry, Training Plan, execution and retest store;
- Use a separate, owner/thread-scoped `TeachingSession` to store the restricted process state of the current lesson, and generate an immutable `TeachingTurnContract` for each turn;
- Let Coach prepare plan item, execution and retest writes through the existing owner-scoped product-command bridge;
- Reuse the existing structured confirmation UI; user facts must never be persisted to the database without confirmation;
- Enforce single-question follow-ups, a single cue, single-variable practice and retest updates within the current session; do not treat restating the cue as a gate to starting training;
- Keep matched immediate retest, delayed matched retest and near-transfer retest distinct in meaning in both wording and records;
- Without a Provider, do not pretend to be Coach; the existing deterministic Analysis, History and local suggestions remain unchanged.

### 2.2 Non-Goals

- No handcam, arbitrary file attachments, main-game VOD analysis or player movement telemetry in v1;
- No peripheral product catalog, purchase links, affiliate recommendations or brand rankings;
- Do not turn body, vision, cognition, grip, posture, tension or pain into deterministic measurements;
- Do not require new frontend pages, complex cards, form-style intake or new confirmation interactions;
- Do not use prompts as a substitute for existing grounding, owner scope, reachable refs, idempotency or confirmation validation.

## 3. Conversational Teaching Protocol

### 3.1 Orient / Intake

- Coach prioritizes reusing the current Analysis, profile, active plan, historical comparisons and user-confirmed information; it must never re-ask for facts already available.
- When information that would change the current training branch is missing, ask only one question at a time — the one that best distinguishes between candidate causes.
- The first batch of high-value questions is limited to: training goal, available time, current subjective experience, fatigue/discomfort, and distinguishable feedback of "didn't see the change / saw it but the movement didn't keep up / movement too large".
- Intake is not a one-time long form. Without analysis context, low-risk general direction may be given, but pseudo-precise doses or bodily attributions must never be generated.

### 3.2 Observe / Hypothesize

- Coach first states the most stable, repeatable observation, then proposes one primary candidate explanation and at most two alternatives.
- Reading, speed matching, tension, sensitivity, friction, fatigue and equipment may only serve as a candidate hypothesis within the corresponding evidence boundaries.
- The same jitter or repeated corrections must never be automatically attributed to tension; without a user report, handcam, force/EMG or a single-variable retest, never say "tension detected".
- Each candidate explanation must carry an actionable discriminator: a follow-up question, a conditional comparison or a matched retest.

### 3.3 Teach / Clarify when needed

- Each turn teaches only one mental model and one cue that can be executed in the current task.
- A cue should preferably describe the target/task effect, e.g. "when you see the target slow down, start slowing your own movement too", rather than directly demanding unmeasured muscle control.
- After Coach explains a cue, it proceeds directly to practice preparation by default; the user saying "OK", "got it" or "let's start" no longer triggers a comprehension check.
- Only when the user explicitly asks a question, restates the cue as a different movement requirement or reveals an obvious misunderstanding does Coach clarify once around the original cue; after clarifying, continue practicing without requiring another restatement and without adding a second cue.
- When the user explicitly only wants a report or explanation, Coach may answer first, but must never pass off a long report as completed teaching.

### 3.4 Practice / Check-in

- A block changes only one primary variable: one of cue, target speed, change density, target size, distance/layout or exposure duration.
- Coach must state the source of the planned dose; without a user schedule, baseline or knowledge support, it must never generate precise numbers.
- After completion, Coach collects only the minimum necessary user facts: actual completed volume, completed/partial/skipped and subjective experience. It responds to physical discomfort only when the user proactively reports it, and does not proactively ask about or prompt a symptom checklist in ordinary training turns.
- Coach may prefill the execution write, but must display the facts to be recorded and wait for structured confirmation; it must never infer completion from silence, scores or chat tone.
- When the user proactively reports pain, numbness, tingling, weakness or persistent discomfort, the current training advice stops; the user-visible reply need only naturally say "skip this set for now, take a rest, don't push through it", without making a medical judgment and without triggering product recommendations.

### 3.5 Retest / Revise

- An immediate matched retest only judges whether the cue changed current performance; it is not called learning or long-term improvement.
- A delayed matched retest uses the same scenario, settings, metric/version and key conditions to verify retention; near-transfer changes only one key task dimension.
- Coach may prefill the retest write, but comparability, results and user feedback must be provided by deterministic Analysis or the user's structured confirmation.
- After a retest, Coach must explicitly choose one of `retain / lower / reject` for the current candidate explanation and state the basis; when no comparable result exists, it remains unresolved.
- `training_plan.retest.record` initiated by a new TeachingSession reuses the existing `result` field, but only allows writing the versioned result `coach_retest_outcome.v1:improved | unchanged | worsened | mixed_or_inconclusive`. Historical free text remains readable but must never be retroactively interpreted as one of these four results.
- Only the retest fact precisely referenced by this confirmation's idempotency result may advance the teaching state; never read the "latest entry" for the same item in place of this confirmation. `comparable + improved -> retain`, `comparable + unchanged/mixed_or_inconclusive -> lower`, `comparable + worsened -> reject`; `not_comparable / unavailable / unrecognized legacy result` remain unresolved and produce no adjustment decision.
- Immediate, delayed and near-transfer decisions each answer only their own scope: immediate is not called learned, only delayed discusses retention, and near-transfer is not extrapolated to the main game. `retain / lower / reject` first updates the teaching hypothesis; this contract does not disguise it as the Training Plan item having already been modified.
- When a retest references two Analyses ordered as `[baseline, current]`, the backend must first reuse the existing `compare_analysis_results()` to determine whether both runs used the same scenario, settings, metric/version, units, calibration and quality conditions. Comparability and "whether the change is large enough" are two separate things: without a versioned metric-change policy, a non-zero delta may only be recorded as `mixed_or_inconclusive`, and must never be called improvement/regression based solely on its sign or a uniform percentage; identical values only mean no change was observed this time. A single Analysis or the user's subjective facts continue through structured confirmation and are not disguised as a deterministic comparison.
- The retest decision must actually update the existing Training Plan item: after a confirmed `completed / partial` execution, the item becomes `active`; `skipped` or a user-reported discomfort does not activate the item; `retain` keeps it `active` and carries over the item's saved review date, matched and near-transfer retest; `lower` returns the item to `planned`, so the next turn prioritizes checking other explanations; `reject` sets the item to `cancelled`. `mixed_or_inconclusive` caused by a missing metric-change policy remains unresolved and must never lower the item. Creating a replacement item still requires a complete, grounded prescription and goes through the existing `training_plan.item.add` confirmation; without a complete alternative, the Provider must never improvise one.
- Main-game performance serves only as independent transfer evidence. In v1, without main-game input, aim-trainer improvement must never be described as improved in-game ability.

### 3.6 Numeric Display and Teaching Output

- A ratio may be displayed in a mathematically equivalent form that preserves its original meaning; e.g. a ratio with an explicit source and unit may be shown as a percentage. This conversion is not a teaching error and does not by itself trigger repair;
- Coach must never extend numeric format conversion into unprovided occurrence frequencies, comparative conclusions, good/bad judgments or mechanistic causation. Without a baseline, target band, comparable control or knowledge/user evidence, a number cannot be called "better", "high" or proof of some physical/cognitive mechanism;
- `TeachingTurnContract` determines the observation, candidate, cue, retest intent, user question and product command allowed in this turn. The Provider may phrase this content naturally, but must never add a second question, an unapproved dose, cause or state transition;
- The local teaching output validator must verify that Provider output remains within the contract. On violation, use the user-readable renderer/fallback of the same contract, rather than continuing to ask the Provider to self-repair.

## 4. Product Commands and Confirmation Boundaries

The backend currently already has the following explicit-user-fact commands; v1 adds them to the Pi Coach product-command allowlist:

- `training_plan.item.add`;
- `training_plan.execution.record`;
- `training_plan.retest.record`.

Rules:

- All three are write commands and use a stable turn-local idempotency key;
- A Coach call only creates `needs_confirmation`, and must not carry `authorization`, `confirmation_ref`, owner, risk, or any other trusted field;
- Only the existing UI/backend confirmation decision can execute; after rejection or expiry, never silently retry;
- A fact explicitly stated by the user still does not mean the model may write to the database directly; Coach should prefill and let the user confirm, rather than asking the user to re-enter it in a separate form;
- The confirmation projection must generate a concrete fact summary from the saved parameters of this canonical command. Item, execution, and retest respectively describe the drill about to be added, what was actually completed, the retest scope/result, and the plan change after confirmation; it must not display internal result tokens, object refs, paths, or secrets, nor substitute a generic "Execute Coach action" for the facts.
- This contract freezes the confirmation content and boundaries, not the verbatim wording. The Provider is not responsible for generating the confirmation message; the frontend continues to display the backend-projected `impact.message`.
- On tool failure, keep the conversation and draft, state clearly that no record was completed, and do not fabricate success.

## 5. TeachingSession and the Deterministic Teacher

v1 chooses the minimal vertical slice of "persistent teaching state + existing formal training facts":

- `TeachingSession` is owned by the owner / primary Coach thread and stores the lesson's phase, version, active run, pending confirmation, restricted lesson state, and pause reason; it is not a new profile and does not replace the Training Plan;
- `TeachingTurnContract` is generated in the local planner from the session, the current user input, bounded context, and confirmed facts, and is saved as an immutable snapshot for that Agent run;
- The default phases of a new lesson are `intake -> hypothesize -> teach -> practice_ready -> await_execution_confirmation -> retest_ready -> await_retest_confirmation -> revise -> follow_up`. `await_teach_back` / `teach_back_repair` are retained only for replaying old contracts and are no longer generated by the new planner; when the user explicitly asks a question or reveals a misunderstanding in `practice_ready`, temporarily return to `teach` to clarify once. Any phase can enter `paused`, and when the user proactively reports discomfort, enter `stopped_for_discomfort`;
- The renderer is responsible for phase questions, confirmation prompts, and the no-evidence and non-comparable-retest fallbacks. The validator is responsible for rejecting follow-up questions, attributions, doses, state claims, and internal jargon outside the contract; the Provider's role is limited to expressing approved observations/candidates/cues;
- Training Plan item, execution, and retest remain existing persistent facts. Before the next turn, the planner reconciles confirmed results from the existing confirmation / fact store; rejected, expired, or non-comparable results do not advance silently and remain paused / unresolved respectively;
- Message history continues to provide conversational context but is not the source of truth for the phase; retries replay the original `TeachingTurnContract`, and concurrent runs must fail closed via the session version / active-run guard.
- `TeachingTurnContract.allowed_command` only constrains the three teaching fact writes. Analysis, History, navigation, queries, and other existing product commands continue to follow their own permission/confirmation contracts, but do not advance or rewrite the TeachingSession phase; introducing the teaching state machine must not cause Coach to lose existing product operation capabilities.

## 6. Acceptance and Failure Semantics

Automation must cover at least:

- The three explicit-user-fact commands exist in both the TypeScript and Python command sets;
- All three generate idempotency keys as write commands, and reject model-provided authority, confirmation, paths, secrets, or raw payloads;
- Coach-inferred writes can only return `needs_confirmation`; confirm/reject/expired/duplicate keep their existing semantics;
- The prompt explicitly requires observation, alternatives, single-variable practice, on-demand clarification, check-in, matched/near-transfer, and hypothesis revision;
- Session/planner tests prove that only one action and one question for the current phase are allowed; Provider output outside the contract falls back to the local renderer;
- Pseudo-precise doses remain forbidden when there is no analysis/knowledge/user schedule;
- A simulated turn can complete "explanation -> direct practice -> execution confirmation -> retest confirmation -> revision", and proves that ordinary acceptance does not trigger a comprehension test and that an explicit misunderstanding is clarified only once;
- The real Provider focused matrix covers at least four paths: no context, with Analysis, user rejects recording, and insufficient evidence.

On failure:

- No usable analysis: degrade to intake or generic low-risk guidance;
- Knowledge/query unavailable: stop mechanism attribution and state the evidence needed for the next step;
- Confirmation unavailable: keep the pending-confirmation state and do not claim it has been recorded;
- Retest not comparable: record as not comparable/unavailable and do not adjust formal profile metrics;
- User proactively reports discomfort: naturally stop the current training recommendation, without proactively expanding into a symptom checklist or medical explanation.
