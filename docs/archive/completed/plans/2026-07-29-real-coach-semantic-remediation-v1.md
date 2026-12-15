# Real Coach Semantic Remediation Implementation Plan

> **Status: Task 1 completed and field-verified on 2026-07-29.** This plan fixes the Coach product-path issues reproduced in the 2026-07-29 full review; it reuses the existing Provider runtime, TeachingSession, Knowledge Registry, Training Plan and confirmation flow, and does not build a second routing, state, knowledge or storage system.

**Goal:** Route ordinary Coach Q&A, limited Analysis-based explanations and in-progress guided training flows each through the correct existing path, and make candidate explanations and Provider expression both natural and within evidence boundaries.

**Implementation boundary:** Python only decides whether the current turn needs the existing TeachingTurn, and extracts teachable candidates from existing issues; TypeScript continues to treat the Provider as a constrained expression layer. Without a grounded issue, no problem is fabricated; without a TeachingTurn, the existing ordinary Provider Coach continues to be used.

**Tech stack:** Python 3.9 / pytest, TypeScript / Node test runner, existing Pi Coach runtime.

## Task 1 - Fix real Coach semantics and routing

### Allowed files

- `docs/superpowers/plans/2026-07-29-real-coach-semantic-remediation-v1.md`
- `docs/superpowers/plans/README.md`
- `webapp/backend/coach_agent_runs.py`
- `webapp/coach-runtime/src/teaching-policy.ts`
- `webapp/coach-runtime/src/turn.ts`, only if the existing optional TeachingTurn path needs minimal wiring
- `webapp/tests/test_coach_agent_runs.py`
- `webapp/coach-runtime/test/teaching-policy.test.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`

Must not modify DB/schema/routes, the TeachingSession store, the Training Plan/confirmation/command store, Knowledge/Scenario Registry, any analyzer, Switching, worker, frontend, `PROGRESS.md`, real Run/media, Provider credentials or the field DB.

### Tests first

1. Use the issue shape of the real Static `Analysis 22` to prove that neither `physical` limitation statements nor `symptom` become teaching candidates; only explicitly verifiable `training` / `hypothesis` candidates may enter a TeachingTurn.
2. Prove that an ordinary question with zero context and an idle TeachingSession carries no TeachingTurn and still goes through the existing Provider Coach; when an Analysis is attached but has no grounded issue, a limited explanation is returned; a TeachingSession that has already started continues its original state machine even if no Analysis is re-attached this turn.
3. Prove that when the user negates the current candidate, uses a synonymous description, or mentions multiple directions at once, the system does not silently keep the original direction and advance into teaching; reordering is allowed only for a uniquely identified existing candidate.
4. Prove that the Provider may rewrite the observation, candidate, cue and discriminator question in natural Chinese, but must not omit required semantics, change numbers/units, or add causes, doses, questions, internal fields or completion claims.
5. Prove that with multiple Analyses, explicit issue selection still takes priority; without an explicit selection, a stable choice is made using only verifiable priority from the existing projection, Registry/scenario executability and context order, never ranking by text keywords or Provider judgment.

### Minimal implementation

1. Add a local `TeachingTurn | None` decision: attach the existing TeachingTurn only when there is in-progress teaching state, or when the current context has a grounded lesson/no-lesson Analysis; for genuinely zero-context idle ordinary Q&A, pass `None` to the existing runtime and do not claim a TeachingSession.
2. Change candidate extraction to an explicit allowlist; do not turn limitation statements such as "this cannot prove a physical cause" into causes for the user to choose from.
3. Candidate resolution only accepts a unique, non-negated existing candidate. When the current direction is negated but cannot be uniquely mapped to another existing candidate, stay in `hypothesize` and let the next turn clarify naturally; never advance the old direction.
4. Replace whole-sentence `includes()` with local, constrained, per-field semantic normalization validation. Numbers, units, causality, dose, commands, question count and phase keep the existing strict checks; do not introduce secondary model judgment or new translation/knowledge tables.
5. Change issue selection to collect once then sort stably, keeping explicit `target_ref` at highest priority; do not derive new issues from a single tiny delta, and do not duplicate the analyzer's meaningful-change rules.

### Frozen decisions

- `TeachingSession`, the TeachingTurn contract, Registry, Training Plan store and Provider runtime remain the single source of truth.
- Ordinary Q&A is not a separate Coach; it is simply the existing runtime's established path when there is no TeachingTurn.
- When an Analysis attachment exists but has no grounded issue, the Coach may explain existing results and available next actions, but must not fabricate candidates or prescriptions from free text.
- The user's natural language may only reorder existing candidates; it cannot add or confirm causality.
- Peripheral advice appears only when the user asks proactively, or when existing evidence supports a peripheral-related experiment; wording uses natural Chinese, e.g. "no need to change your mouse right now", and unrelated peripheral conclusions are never inserted proactively.
- Community coaching material such as MattyOW and Viscose is used only for cues, experiments and lesson-adjustment language; it is not upgraded into local deterministic diagnosis or external exact scenario identity.
- Whether a single tiny delta forms an analyzer issue belongs to the analysis source of truth; this Task does not duplicate thresholds in the Coach layer. That item must be handled in a separate Task modifying the original analyzer/association rules after the concurrent analysis pipeline is complete.

### Stop rule

- The fix requires a new phase/schema/store/route/tool, a second knowledge/scenario table, Provider-authored state or text-keyword diagnosis.
- Ordinary Q&A bypasses the existing owner, stop/retry, message persistence or product-command safety boundaries.
- Natural-rewrite validation cannot preserve numbers, units, causality, dose and the single-question boundary under deterministic local rules.
- Safe implementation requires modifying concurrently changing Analysis, Switching, Scenario, worker, real Run/media, field DB or `PROGRESS.md` files.
- Regression in existing CAS, idempotency, confirmation, prepared-item exact equality, privacy projection or the full Coach test suite.

### Verification

1. Run focused Python red/green tests, recording the original failures and final passes.
2. Run focused Node red/green tests and the full Coach Node suite.
3. Run the affected Python Coach/backend suite.
4. Use a `%TEMP%` copy of the field DB to verify Static 22, Dynamic 23, Tracking 24 and Switching 25 read-only/in isolation; real Provider network success is not required to judge local semantics correct.
5. Run Python compile, TypeScript check (if an existing command is available) and scoped `git diff --check`.

### Task 1 closeout

- Idle, zero-Analysis ordinary questions now keep the existing optional `teaching_turn` as `None` and continue through the established Provider Coach; "continue explaining" is no longer misjudged as guided training just because it contains "continue". An explicit "start guided training", an attached Analysis or an existing non-`intake` TeachingSession still goes through the original state machine; stop/retry/message/tool paths did not fork.
- Issue candidates only accept explicit `training` / `hypothesis`. The three `physical` limitation statements in Static field `Analysis 22` no longer enter candidates; the actual projection selects "single braking + fluid correction". Dynamic `23`, Tracking `24` and Switching `25` still have 0 issues, and no candidates, cues or plan items are fabricated.
- Reordering happens only when the user uniquely and non-negatively points to an existing candidate. On negation, mentioning multiple directions at once, or synonymous expressions that cannot be uniquely mapped, the existing candidates are kept and the flow returns to a single discriminator clarification, without starting teaching directly along the old direction.
- With multiple Analyses, explicit issue selection is kept first; without an explicit selection, issues are collected once and stably sorted by exact Registry/scenario executability, Registry explainability, issue priority and original context order, without using the Provider or text keywords to decide the problem.
- Provider expression no longer requires verbatim whole-sentence copying. The deterministic validator checks, per field, candidate core terms, non-overlapping semantic anchors and the options in the original discriminator; negation conflicts, reversed cues, omitted candidates, changed doses, or added causality/questions/completion claims or internal information still fall back to the local safe expression.
- The MattyOW / Viscose research only affects experiment and phrasing boundaries: verify only one cue/variable per turn; keep immediate same-condition, delayed same-condition, near transfer and main-game transfer separate; peripherals come in only when the user raises them or there is an explicit constraint. Community terminology, external scenarios or generic durations were not written as deterministic diagnoses.
- Focused red/green ended at Python `111 passed`, TypeScript policy `25 passed`. Broader Python Coach/TeachingSession/Training Plan/Knowledge is `490 passed`; full Coach Node is `160 passed`. The final Terra read-only cross-review found no new blocking regressions.
- Field verification only read the `%TEMP%` copy and sent it to the Recycle Bin afterwards; the real database, Run/media and Provider credentials were not written. Subsequent read-only acceptance on 2026-07-29 used the saved `deepseek-v4-flash` profile and an isolated loopback sidecar: profile status and the explicit connection test were both `ready`, a real tool-less Coach turn returned exactly `CONNECTION_OK`, with 0 tool events; the earlier HTTP 502/timeout is no longer a current Provider network E2E blocker.
- Analyzer, Switching, Scenario Registry/Manifest, worker, DB/schema/routes, Training Plan store, frontend and `PROGRESS.md` were not modified. The meaningful-change/repeated-evidence policy for a single tiny delta still belongs to the concurrent Analysis source of truth, and thresholds are not duplicated in the Coach layer.
