# Coach Skills Architecture — Design Spec

> **Status: active.** This document freezes the local design contract for Coach encapsulating the coaching flow into modular skills, defining three skill categories, the state-management decision (Route A), the direction for system prompt updates, and the design of the `teaching_session.update` command.
> **Upstream:** [`PRD.md`](PRD.md) §5.5 (the resident Coach is the Agent operation layer), [`ARCHITECTURE.md`](ARCHITECTURE.md) §4.3 (Coach data ownership), §5.1 (product command authority).
> **Related contracts:** [`archive/superpowers/specs/2026-07-27-coach-guided-teaching-loop-design.md`](archive/superpowers/specs/2026-07-27-coach-guided-teaching-loop-design.md) (teaching loop), [`archive/superpowers/specs/2026-08-06-coach-problem-hypothesis-diagnosis-design.md`](archive/superpowers/specs/2026-08-06-coach-problem-hypothesis-diagnosis-design.md) (problem compilation).

## 1. Goals

The old hardcoded state machine and regex rules have been removed. The new direction is to encapsulate the coaching flow into modular skills that the Coach AI activates based on its own understanding. Skills are not new code modules or registry entries — they are soft-guidance concepts in the system prompt that help Coach judge "what to do now" during the conversation. Actual execution still goes through the existing product command bridge and TeachingSession; explicit user instructions are executed directly by Coach, with no code-level confirmation gate (signed off 2026-09-13), and write discipline is constrained by the teaching phase contract and the prompt.

### Success Semantics

- Coach does not need an external dispatcher or rules engine to select a skill; it judges on its own from context (with/without Analysis, user intent, TeachingSession state).
- Each skill has clear trigger conditions, execution steps and required tools.
- The TeachingSession state machine is retained as a lightweight record that does not block the conversation; staleness is tolerable.
- A new `teaching_session.update` command lets Coach explicitly update state at conversation transitions.

### Non-Goals

- Do not build a skill registry, skill dispatcher or runtime skill selection engine.
- Do not turn skills into standalone code modules; they are prompt-layer concepts + existing tools.
- Do not change the authorization, confirmation, owner scope or audit boundaries of product commands.
- Do not change the data contracts of Analysis, Training Plan or retest.

## 2. Three Skill Categories

### I. Guidance

| Skill | Trigger | What Coach does |
|---|---|---|
| Onboarding | First-time user, no Analysis | Explain Coach's value, guide the user to connect KovaaK and run an analysis |
| Data interpretation guidance | User has an Analysis but asks vaguely ("How am I doing?", "Take a look for me") | Help the user find the single problem most worth looking at |
| Capability introduction | User asks what Coach can do | Introduce currently available capabilities in natural language |

### II. Operations

| Skill | Trigger | What Coach does |
|---|---|---|
| Delete analysis | User wants to delete | Call `analysis.delete`, push a confirmation card |
| Adjust training plan | User accepts adjustment + comparable retest exists | Call `training_plan.adjust`, push a confirmation card |
| Look up scores | User pastes `steam_profile:N` | Call `kovaak_scores.lookup` |
| Refresh scores | User requests a refresh | Call `kovaak_scores.refresh_connected` |

### III. Teaching/Review

| Skill | Trigger | What Coach does |
|---|---|---|
| Problem identification | User has an Analysis and wants to know what to practice | Compile one primary problem and explain it in plain language |
| Guided practice | Problem identified, user is ready | Give one cue + one mental model, changing only one variable |
| Retest verification | User has practiced and wants to know whether they improved | Arrange a same-condition retest, compare, decide retain/lower/reject |
| Progress review | User has multiple Analyses / retests | Review progress, decide whether to continue the current direction or switch |

## 3. State-Management Decision (Route A)

### Decision

The TeachingSession state machine is retained as a lightweight record and does not act as a hard gate on the conversation.

| Aspect | Decision |
|---|---|
| State update method | Updated only through explicit Coach tool calls (product command) |
| System prompt role | Provides soft guidance: tells Coach "when it is appropriate to update state", but does not enforce it syntactically |
| Status of State | Supplementary context, not a precondition for the conversation |
| Staleness tolerance | Tolerable. If state and conversation disagree, conversation facts take precedence |

### Rationale

1. **Avoid regressing to hardcoding**. The old state machine forced phase advancement via regex and if-else and proved rigid. Route A lets Coach judge phase transitions autonomously; state only records and does not gate.
2. **Consistent with the existing TeachingTurnContract**. The Contract already freezes an immutable snapshot each turn (phase, cue, question, etc.), which guarantees safety and consistency within a single turn. Route A only relaxes the cross-turn state synchronization requirement.
3. **Safe degradation**. Stale state does not block the conversation; the user can ask a new question at any time, and Coach does not need to "fix the state first before answering".

### Existing Implementation

`teaching_session_store.py` already implements:
- `get_or_create_primary_session`: one active session per owner/thread
- `validate_state`: bounded v1 state schema (phase, observation, primary_candidate, cue, retest, etc.)
- `claim_active_run` / `release_active_run`: optimistic locking + contract immutability
- `replace_state`: directly replaces state (called by the backend planner)

These remain unchanged. What is new is the `teaching_session.update` command.

## 4. Detailed Design per Skill

### 4.1 Onboarding

| | |
|---|---|
| **Trigger** | `product.readiness.get` returns no Analysis and no pending Run; or the user enters Coach for the first time |
| **What Coach does** | Explain what Coach can do (one sentence); explain that KovaaK data is needed; guide the user back to the capture flow or History |
| **Tools/State** | `product.readiness.get`, `navigation.open` (target=history) |
| **Existing support** | `product.readiness.get` is already implemented in Python `_QUERY_COMMANDS` |
| **Missing** | `product.readiness.get` is not in TS `PRODUCT_COMMAND_NAMES`, so Coach tools cannot call it directly. The prompt has no onboarding section. |

### 4.2 Data Interpretation Guidance

| | |
|---|---|
| **Trigger** | User has a completed Analysis, but the message is vague ("Take a look for me", "How am I doing?", "Which problem is biggest?") |
| **What Coach does** | Use `analysis.evidence.list` + `analysis.events.aggregate` to find the single problem most worth looking at first; explain in plain language why to look at this one first |
| **Tools/State** | Analysis evidence query tools; problem compiler contract (problem_id, evidence_strength) |
| **Existing support** | All evidence query tools are implemented. The problem compilation contract is already supported in `validate_contract` in `teaching_session_store.py`. The prompt already has the rule "check whole-run aggregates, supporting events and counterexamples". |
| **Missing** | The prompt does not explicitly define "vague question → do one problem identification first" as a skill path. |

### 4.3 Capability Introduction

| | |
|---|---|
| **Trigger** | User asks "What can you do?", "What can you help me with?", "What are you?" |
| **What Coach does** | Introduce currently available capabilities in natural language: analysis diagnosis, guided teaching practice, retest verification, progress review, deleting analyses, looking up scores |
| **Tools/State** | No tool calls; plain-text reply |
| **Existing support** | None. |
| **Missing** | The prompt has no capability introduction section. A short section needs to be added to the system prompt telling Coach how to respond when the user asks about capabilities. |

### 4.4 Delete Analysis

| | |
|---|---|
| **Trigger** | User explicitly requests deletion of a specific Analysis ("delete analysis:3") |
| **What Coach does** | Call `analysis.delete` via `run_product_command` with parameters `{"analysis_ref":"analysis:N"}` |
| **Tools/State** | `analysis.delete` (write command; explicit user instructions are executed directly, no confirmation gate) |
| **Existing support** | **Fully supported.** The prompt has explicit deletion rules; the command handler implements direct execute + tombstone (no confirmation gate, signed off 2026-09-13). |
| **Missing** | None. |

### 4.5 Adjust Training Plan

| | |
|---|---|
| **Trigger** | User explicitly accepts the adjustment, and there is concrete feedback/a comparable retest, evidence references and a next verification target |
| **What Coach does** | Call `training_plan.adjust` (plan_ref + plan_payload + adjustment_reason + evidence_refs + verification_targets) |
| **Tools/State** | `training_plan.adjust` (write command; explicit user instructions are executed directly, no confirmation gate) |
| **Existing support** | **Fully supported.** Rule at line 47 of the prompt; command handler is implemented. |
| **Missing** | None. |

### 4.6 Look Up Scores

| | |
|---|---|
| **Trigger** | User provides `steam_profile:N` in the current turn's message |
| **What Coach does** | Call `kovaak_scores.lookup`, passing `{"profile_ref":"steam_profile:N"}` |
| **Tools/State** | `kovaak_scores.lookup` (bridge-only, not recorded in audit/ui_event) |
| **Existing support** | **Fully supported.** Line 21 of the prompt; TS + Python parameter validation is implemented. |
| **Missing** | None. |

### 4.7 Refresh Scores

| | |
|---|---|
| **Trigger** | User requests a refresh of their own connected KovaaK scores |
| **What Coach does** | Call the parameterless `kovaak_scores.refresh_connected`; if no account is connected, say so directly |
| **Tools/State** | `kovaak_scores.refresh_connected` (bridge-only) |
| **Existing support** | **Fully supported.** Line 22 of the prompt; command is implemented. |
| **Missing** | None. |

### 4.8 Problem Identification

| | |
|---|---|
| **Trigger** | User has a completed Analysis and asks "What should I practice?", "What is my biggest problem?" |
| **What Coach does** | 1. Use evidence query tools to check whole-run aggregates and counterexamples; 2. Compile one primary problem (problem_id, evidence_strength, supporting_evidence, counterevidence); 3. Explain the problem in plain language, stating the uncertainty; 4. Ask one discriminating question |
| **Tools/State** | `analysis.evidence.list`, `analysis.events.aggregate`, `analysis.events.rank`, etc.; TeachingSession phase advances to `hypothesize`; TeachingTurnContract carries diagnostic fields |
| **Existing support** | **Mostly supported.** Evidence query tools are complete. The problem compilation contract is implemented in `validate_contract` (problem_id, problem_label, evidence_strength, supporting_evidence, counterevidence, discriminator). The prompt has rules related to "problem identification". |
| **Missing** | The prompt does not explicitly define "user asks what to practice → enter the problem identification skill" as a path. Coach needs to know that it should advance the TeachingSession after compiling the problem. |

### 4.9 Guided Practice

| | |
|---|---|
| **Trigger** | Problem identified, and the user says "Let's start", "OK", "Got it", or proactively asks to practice |
| **What Coach does** | Give one cue + one mental model; state that this set changes only one variable; advance to `practice_ready` or go directly into practice |
| **Tools/State** | TeachingSession phase: `teach` → `practice_ready`; `training_plan.item.add` (if there is a prepared item); `training_plan.execution.record` |
| **Existing support** | **Fully supported.** The teaching loop design is frozen and implemented. The prompt has detailed guided teaching practice rules (lines 27-49). TeachingTurnContract constrains each turn to a single action. |
| **Missing** | No core gaps. The `teaching_session.update` command will make phase advancement more explicit. |

### 4.10 Retest Verification

| | |
|---|---|
| **Trigger** | User says they have practiced and wants to know whether they improved |
| **What Coach does** | Arrange a same-condition retest; use `analysis.compare` to compare before and after; decide retain/lower/reject |
| **Tools/State** | `analysis.compare`, `training_plan.retest.record`; TeachingSession phase: `retest_ready` → `await_retest_confirmation` → `revise` |
| **Existing support** | **Fully supported.** Retest recording includes automatic comparability determination (`coach_retest_decision.decide_two_analysis_retest`). The prompt has retest verification rules. |
| **Missing** | None. |

### 4.11 Progress Review

| | |
|---|---|
| **Trigger** | The user has multiple Analyses or multiple retests and asks "my progress" or "how effective has this period been" |
| **What Coach does** | Reviews with `history.list` + `history.trend`; builds a comprehensive profile with `profile.aiming.snapshot`; decides whether to continue the current direction or change direction |
| **Tools/state** | `history.list`, `history.trend`, `profile.aiming.snapshot`, `training_plan.review` |
| **Existing support** | **Tools complete.** The History trend, profile snapshot and plan review commands are all implemented. |
| **Missing** | The prompt has no explicit guidance for progress review. Coach needs to know it should synthesize multiple sources rather than just restate trend numbers. |

## 5. System Prompt Update Direction

### Current State

`coach-system.md` is a pure list of rules with no skill concept. Coach infers "what to do now" from implicit relationships between rules. This works, but it is easy to miss things when adding new Coach capabilities.

### Update Principles

- Skills are a **soft-guidance concept** at the prompt layer, not hard-coded branches. The prompt uses natural language to describe "when you observe X, you should usually do Y".
- Do not add a skill registry, skill parameters or a skill schema. Skills exist only in the prompt text.
- Existing rules (measured facts, teaching loop, etc.) remain unchanged.
- The prompt update should add a short skill overview (no more than 15 lines) telling Coach the rough division of labor and trigger intuitions for the three skill categories, then use the existing per-item rules to provide details.

### Proposed Additions (concept draft; final text to be decided by the prompt maintainer)

At the beginning of the prompt or before the "teaching practice" section, add content similar to the following:

```text
Skill intuition (soft guidance, not hard branches):
- Guidance: when the user has no Analysis or doesn't know where to start, first help the user clarify the next step.
- Execution: when the user explicitly asks to delete, look up scores, refresh or adjust the plan, directly use the corresponding product command.
- Teaching: when the user has an Analysis and wants to improve, proceed in the order problem identification → guided practice → retest verification → progress review.
These categories help you judge the current focus of the conversation; they do not limit you from responding to any specific question from the user.
```

This section changes no behavioral constraints; it only gives Coach a framework for organizing its thinking.

## 6. `teaching_session.update` Command Design

### Purpose

Let Coach explicitly update the TeachingSession state at conversation transitions, instead of relying on implicit advancement by the backend planner.

### Parameters

```json
{
  "command_name": "teaching_session.update",
  "parameters": {
    "session_ref": "teaching_session:<hex>",
    "expected_version": 0,
    "next_phase": "hypothesize",
    "updates": {
      "observation": { "summary": "...", "source_refs": ["analysis:3"] },
      "primary_candidate": { "label": "...", "source_refs": [...] },
      "cue": "...",
      "changed_variable": "...",
      "retest_intent": "none",
      "pause_reason": null
    }
  }
}
```

### Constraints

| Aspect | Design |
|---|---|
| Classification | Write command (requires idempotency_key) |
| Authorization | `coach_inferred` (Coach advances proactively); explicit user instructions execute directly, no `needs_confirmation` code gate (signed off 2026-09-13) |
| Validation | Reuses `validate_state`; parameters may only update a subset of state, and may not set reserved fields such as `schema_version` |
| Version check | `expected_version` optimistic lock; returns conflict on mismatch |
| Side effects | Updates `teaching_sessions.state_json`, `version += 1`, clears `active_run_ref` (if there is no active run) |
| Atomicity | Executed within a `BEGIN IMMEDIATE` transaction |

### Safety Boundaries

- Setting `active_run_ref` through this command is not allowed (it is still managed by `claim_active_run`).
- Setting reserved fields such as `schema_version` is not allowed.
- Bypassing any of the existing constraints of `validate_state` (phase allowlist, text length, forbidden text, source_refs format) is not allowed.
- `updates` in the parameters is a partial merge into the current state; fields not provided keep their current values.

### Consistency with Route A

This command is the implementation of "state is only updated through explicit Coach tool calls" in Route A. It does not gate the conversation — Coach may choose not to call it, and the state stays stale while the conversation continues.

## 7. Implementation Priorities

| Priority | Work | Rationale |
|---|---|---|
| P0 | Add `product.readiness.get` to TS `PRODUCT_COMMAND_NAMES` | Prerequisite for onboarding and all readiness judgments |
| P0 | Add a skill overview section to the system prompt | Gives Coach skill intuition; all subsequent skills depend on this cognitive framework |
| P0 | Add capability-introduction guidance to the system prompt | Pure text change, no code changes |
| P1 | Implement the `teaching_session.update` command | Makes state advancement explicit; tests verifying partial merge, version conflicts and boundaries must be written first |
| P1 | Add data-interpretation guidance and progress-review guidance to the system prompt | The tools for these two skills are complete; only prompt guidance is missing |
| P2 | Refine the problem-identification skill path in the system prompt | Tools and contract already exist; a more explicit path description of "user asks what to practice → compile problem → advance session" is needed |

### Not in the Priority List

- Delete analysis, look up scores, refresh scores, adjust training plan, guided practice, retest verification: **fully supported**, no changes needed.
- Skill registry/dispatcher: **explicitly not doing**. Skills are a prompt concept.

## 8. Relationship to Existing Contracts

| Existing contract | Relationship to this document |
|---|---|
| [`PRD.md`](PRD.md) §5.5 Resident Coach is the Agent operation layer | Skills are operational encapsulations of Coach's autonomous judgment and do not change the positioning of the Agent operation layer |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) §4.3 Coach data ownership | TeachingSession still belongs to the Coach layer and does not replace the Training Plan |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) §5.1 product command authority | `teaching_session.update` follows the existing authorization, confirmation and audit boundaries |
| [`2026-07-27-coach-guided-teaching-loop-design.md`](archive/superpowers/specs/2026-07-27-coach-guided-teaching-loop-design.md) | The guided-practice skill is a skill-level encapsulation of this contract and does not change the teaching loop contract |
| [`2026-08-06-coach-problem-hypothesis-diagnosis-design.md`](archive/superpowers/specs/2026-08-06-coach-problem-hypothesis-diagnosis-design.md) | The problem-identification skill is a skill-level encapsulation of this contract and does not change the problem compilation contract |
