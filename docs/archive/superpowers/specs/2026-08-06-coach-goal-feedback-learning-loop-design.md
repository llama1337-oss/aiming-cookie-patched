# Coach Goal And Feedback Learning Loop Design

> **Status: active.** Diandian confirmed this contract and authorized implementation on 2026-08-06.

## 1. Purpose

Coach must first understand what the user wants to improve this time, and only then decide which issue in the existing Analysis is most worth addressing. The user's post-training feelings, execution status and retest results must flow back into the same TeachingSession and Training Plan chain, forming a traceable basis for adjustments.

This contract only supplements the existing `Problem compiler -> TeachingSession -> Training Plan -> execution -> retest`. It adds no second set of session, feedback, plan, Registry or mouse catalog, and does not modify Analysis computation, DTOs, historical results or page presentation.

## 2. Learner Context

`TeachingSession` stores an optional `learner_context`:

- `player_problem`: the problem as described by the user in their own words;
- `desired_outcome`: the observable result the user hopes to see;
- `practice_intent`: `warm_up | practice | benchmark | main_game_transfer | unspecified`;
- `constraints`: time, physical discomfort, equipment or other limitations explicitly stated by the user.

These fields may only come from explicit user statements or user confirmation; they must never be inferred on their own from Analysis, traces, Registry or the Provider. When an old session lacks the fields, it is normalized to an empty context and remains readable and writable.

The user's goal only changes Coach's issue prioritization, explanations and retest selection; it does not change Analysis issues, metrics, evidence or historical data. The same Analysis may have different Coach priorities under different goals; with no goal, the existing deterministic ordering is kept.

## 3. Typed Evidence

Coach's internal evidence distinguishes `measured`, `self_reported`, `observed`, `inferred` and `external`. Each piece of evidence retains user-facing short text and bounded refs. The type only constrains how Coach phrases things; it does not upgrade the strength of the source. Registry experience must never pose as a measurement of this user; the Analysis projection does not consume these new fields.

## 4. Learner Response

The structured `learner_response` after an execution reuses the existing execution `user_feedback` facts; no new table is created. At minimum it can express whether the cue was easy to understand, whether the movement was easier to control, whether it felt stiffer/harder to do/uncomfortable, whether there was fatigue or pain, whether the user is willing to continue, and any supplementary notes from the user.

User-visible questions use natural language, for example: "When practicing this way, was the movement easier to control, or did your hand feel stiffer, harder to do, or uncomfortable?" Internal field names or phrasing like "will the cue make you tenser" must never be shown.

Legacy free-text `user_feedback` remains valid input. Structured information may only come from explicit user feedback; pain, numbness, weakness or persistent discomfort enter the existing stop path.

## 5. Living Plan Adjustment

Plan adjustments must reuse the existing `training_plan.adjust`, version history, owner scope, confirmation, evidence refs and verification targets. A saved plan must never be overwritten directly, and the plan must never be switched automatically based on a single low score or a vague feeling.

Coach may adjust only when there is an active/saved plan, the user explicitly accepts the adjustment direction, feedback or a comparable retest provides a concrete reason, the new version includes evidence and verification targets, and product confirmation passes. Matched retest, near-transfer and main-game transfer are recorded separately; aim trainer improvement must never be written as "already transferred to all FPS games".

## 6. Viscose Community Knowledge

The new Registry version retains author, source, date, scope of applicability and counterexamples, and absorbs the following community experience:

- Efficiency framework: balance among the necessary amount of movement, movement continuity and realistically controllable speed; it is not an absolute score, and exceptions exist in contexts such as linear clicking;
- Tension budget: release after bursts, with arm/wrist/fingertips sharing the load; this is a community teaching model and may only be used for explanations, user self-report candidates and reversible experiments;
- Practice intent: warm-up, long-term practice and benchmark/test are not the same thing; avoid aimless autopilot, choose tasks around observed weaknesses and retest;
- Difficulty: easy tasks are for reducing interference and polishing movement, hard tasks are for stress testing; a short-term score drop does not automatically mean the practice method failed.

Experience such as "undershoot is better than overshoot" retains its applicable conditions and is not promoted to a product rule for all tasks. For peripherals, only characteristic experience such as comfort, friction, latency and input consistency is retained; specific models do not enter the Registry. Existing mouse data and the deferred peripheral entry point continue to be reused; Coach must never recommend purchases unless it has received the user's own peripheral intent.

## 7. Compatibility And Presentation

- `analysis_result.v2`, Analysis Workspace, Analysis Data/family DTO, History and `current_training.v1` fields remain unchanged;
- Old TeachingSession, old TeachingTurn, old execution rows and Registry v1-v5 remain readable;
- User complaints, community experience and peripheral candidates appear only in Coach and are not shown as deterministic Analysis conclusions;
- When old goals or main-game evidence are missing, an evidence gap is shown; historical Analysis is not backfilled or reinterpreted;
- The Provider cannot add user goals, physical facts, evidence or plan adjustment reasons.

## 8. Verification

- Python/TypeScript are compatible with both new and old TeachingSession and TeachingTurn;
- Without learner context, problem compiler ordering matches the current implementation; with an explicit goal, only Coach priority or retest explanations change;
- Legacy free-text feedback, skipped, discomfort stop and non-comparable retest paths are preserved;
- `training_plan.adjust` still requires confirmation and only produces immutable new versions;
- Registry v6 Python/Node parity, v5 history reading, sources and claim ceiling pass;
- Analysis/History/Analysis Data/current training fixed DTO regressions are unchanged.
