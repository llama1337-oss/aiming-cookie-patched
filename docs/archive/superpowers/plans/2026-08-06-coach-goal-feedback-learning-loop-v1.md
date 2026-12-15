# Coach Goal And Feedback Learning Loop v1 Implementation Plan

> **Status: active for Task 1.** Diandian explicitly authorized the creation and continuous execution of this plan on 2026-08-06.

**Goal:** Without changing Analysis data or its presentation, let the existing Coach organize problems around the user's goals, distinguish evidence sources, record how training felt, and adjust the Training Plan through the existing confirmation path; at the same time, absorb Viscose community experience.

## Frozen Decisions

- Reuse the existing TeachingSession, Training Plan, execution/retest facts, confirmation, Registry and mouse data.
- Do not add any new store, state machine, mouse catalog or Analysis field.
- User goals and feedback may only come from explicit user statements or confirmation.
- Community body and peripheral content may only serve as experience, candidates and reversible experiments; never recommend specific models.
- Keep matched, near-transfer and main-game transfer separate; do not promise transfer to all FPS games.

## Task 1 - Goal, Feedback, Plan Adjustment, And Registry v6

### Allowed files

- `docs/README.md`, `docs/PROGRESS.md`, `docs/superpowers/specs/README.md`, `docs/superpowers/plans/README.md` and this plan/spec
- `knowledge/coach/registry.v6.json`
- `kovaak_tracker/coach/knowledge_registry.py`
- `webapp/backend/teaching_session_store.py`, `coach_problem_compiler.py`, `coach_agent_runs.py`, `coach_commands.py`, `training_plan_store.py`
- `webapp/coach-runtime/src/contracts.ts`, `knowledge-registry.ts`, `teaching-policy.ts`, `turn.ts`
- `webapp/coach-runtime/prompts/coach-system.md`
- corresponding Registry, TeachingSession, compiler, agent run, plan, command and Analysis compatibility tests under `tests/coach`, `webapp/tests` and `webapp/coach-runtime/test`

### Tests first

1. Old TeachingSession/TeachingTurn/execution/Registry v5 continue to be readable; new fields are constrained by length, enums, refs and owner/CAS.
2. When the learner context is empty, compiler ordering is unchanged; an explicit goal acts only as a relevance tie-break and does not generate or rewrite Analysis issues.
3. Typed evidence preserves source type and refs; the Provider must not upgrade the type or fabricate user facts.
4. Free-text feedback, structured learner response, skipped/discomfort and non-comparable retest paths are all reproducible.
5. Adjustments must reuse `training_plan.adjust`, confirmation, version history, evidence refs and verification targets.
6. Registry v6 only adds community explanation/experiment experience; v1-v5 remain readable, Python/Node parity passes, and there are no model recommendations.
7. Analysis Workspace, Analysis Data/family, History and the fixed `current_training.v1` DTO remain unchanged.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak-goal-feedback"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_teaching_session_store.py webapp/tests/test_coach_problem_compiler.py webapp/tests/test_coach_agent_runs.py webapp/tests/test_training_plan_store.py webapp/tests/test_coach_commands.py tests/coach/test_knowledge_registry.py webapp/tests/test_capability_contracts.py -q
$env:PI_SOURCE_DIR = (Resolve-Path third_party\pi).Path
$env:TSX_TSCONFIG_PATH = (Resolve-Path third_party\pi\tsconfig.json).Path
$env:PYTHON_BIN = (Resolve-Path .venv\Scripts\python.exe).Path
$loader = (Resolve-Path third_party\pi\node_modules\tsx\dist\loader.mjs).Path
$loaderUrl = & node -e "const { pathToFileURL } = require('node:url'); process.stdout.write(pathToFileURL(process.argv[1]).href)" $loader
$coachTests = (Get-ChildItem webapp\coach-runtime\test -Filter *.test.ts | Sort-Object Name).FullName
node "--import=$loaderUrl" --test --test-name-pattern="knowledge|teaching|goal|feedback|adjust" @coachTests
git diff --check
```

### Stop Rule

If the implementation requires adding a new session/feedback/plan/mouse store, changing the Analysis/History/current-training DTOs, inferring user goals or physical state from Provider text, modifying the plan while bypassing product confirmation, or promoting Viscose community experience into unconditional product causal rules, stop immediately and return to contract review.
