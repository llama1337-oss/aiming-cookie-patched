# Versioned Coach Knowledge Registry — Implementation Plan

> **Status: completed (2026-07-14).** Tasks 1–6 are complete; the formal frontend, Coach productization Task 6, commits and pushes are all outside the scope of this plan.
>
> **Completion evidence:** canonical Registry, Python/TypeScript parity, Pi bounded retrieval, bridge decoupling, safe trace and the real Analysis → Knowledge → SQLite E2E have all passed; see [`../../../PROGRESS.md`](../../../PROGRESS.md) for the final verification record.
>
> **Design contract:** [`../../../superpowers/specs/2026-07-14-versioned-coach-knowledge-registry-design.md`](../../../superpowers/specs/2026-07-14-versioned-coach-knowledge-registry-design.md)

## Task 1 — Registry contract and migration inventory

### Allowed files

- active Knowledge Registry spec/plan;
- Knowledge data ownership and dependency boundaries in `docs/ARCHITECTURE.md`;
- specs/plans indexes;
- `docs/ROADMAP.md`, `docs/PROGRESS.md` links/summaries only.

### Tests first / Gate

- Single source of truth, entry/version, source/claim/limitation, signal alias, historical references and deterministic retrieval order are clearly defined;
- Freeze an item-by-item migration audit of the 37 Python chunks + 19 legacy signals + 11 TS seeds;
- Explicitly: no system-prompt knowledge, no Markdown runtime read, no vector DB, no arbitrary filesystem tool.

### Stop rule

- Conflict with upstream product scope, or frontend/online knowledge service required.

## Task 2 — Canonical assets, Python loader and validator

### Allowed files

- `knowledge/coach/schema.v1.json` (new)
- `knowledge/coach/registry.v1.json` (new, may start with a minimal fixture)
- `knowledge/coach/migration-audit.v1.json` (new)
- `kovaak_tracker/coach/knowledge_registry.py` (new)
- `tests/coach/test_knowledge_registry.py` (new)

### Tests first / Gate

- schema/version/size/duplicate/status/source-claim/limitation/alias/path-secret-raw-payload fail closed;
- stable refs, query scoring, at most 3 results, and zero hits with no full-library fallback;
- body/tension/settings experimental matrix.

### Stop rule

- New dependencies required, or dual-writing body text into SQLite.

## Task 3 — Full migration: Flicking, Tracking, body/tension, settings and verification

### Allowed files

- `knowledge/coach/registry.v1.json`
- `knowledge/coach/migration-audit.v1.json`
- focused Registry tests

### Tests first / Gate

- 37 + 19 + 11 audit coverage exact;
- All 19 legacy signals covered; Tracking, body/tension, settings, practice and verification all have active entries;
- Old thresholds, fixed sensitivity, body root causes and overly strong training-dosage wording are rewrite/experimental/reject;
- All non-reject audit targets exist.

### Stop rule

- Source cannot be located, claim cannot be honestly downgraded, or medical advice is required.

## Task 4 — Python compatibility adapters and single runtime truth

### Allowed files

- `kovaak_tracker/coach/knowledge.py`
- `kovaak_tracker/coach/agent_kb.py`
- `kovaak_tracker/coach/agent_tools.py`
- `kovaak_tracker/coach/agent.py` only when tool guidance needs adjustment
- `webapp/backend/coach_context.py` source-level contract only
- focused Python Coach tests

### Tests first / Gate

- legacy tool names/response shape compatibility;
- `knowledge.py` / `agent_kb.py` only generate adapters from the Registry, with no independent body text;
- source-specific/topic/signal queries switch to the same deterministic retrieval;
- Existing diagnosis/progress/plan Coach regressions pass.

### Stop rule

- Changes to deterministic diagnosis or the Training Plan lifecycle required.

## Task 5 — TypeScript Registry loader, Pi tool and bridge decoupling

### Allowed files

- `webapp/coach-runtime/src/knowledge-registry.ts` (new)
- `webapp/coach-runtime/src/knowledge-tools.ts`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/test/**` focused

### Tests first / Gate

- TS validation parity with Python;
- v1 without bridge: registry is exactly analysis + knowledge; with bridge, add product command; v0 legacy analysis only;
- tool result bounded; event stores registry/entry/version/source/max-claim refs;
- TS keeps no second copy of knowledge body text and gets no arbitrary fs/coding-agent tool.

### Stop rule

- Python/TS query results cannot be made consistent, or the packaging path can only rely on arbitrary directory scanning.

## Task 6 — Trace safety, real Analysis E2E and final verification

### Allowed files

- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_engine.py`
- `webapp/backend/coach_service.py`
- focused Coach trace/E2E tests
- `docs/PROGRESS.md`, `docs/ROADMAP.md`, active plan status

### Tests first / Gate

- Python safe-event validator accepts new version refs and rejects body text/path/secret/raw payload;
- Real Analysis issue signal/metric → Registry retrieval → Pi tool result/event → persisted trace;
- full Python, Pi runtime, strict TS, migration/parity/sentinel, diff/link checks;
- Final report: changed files, verification, deviations, risks and git status; stop, do not proceed to the frontend.

### Stop rule

- E2E requires faking product success, expanding frontend scope or skipping trace redaction.
