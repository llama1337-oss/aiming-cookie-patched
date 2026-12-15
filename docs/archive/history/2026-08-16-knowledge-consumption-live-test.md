# 2026-08-16 Knowledge Consumption Surface Live Test (Real LLM Coach × registry v8)

> Nature: a live test executed personally by the main session (Diandian specified not to dispatch a subagent). Environment identical to the 2026-08-15 deep test: worktree (feat @ d4b2aa5, including all changes from batches one, two and three) + data copy (copied from %APPDATA%) + standalone three processes (FastAPI 8000 / Coach sidecar 8765 / worker, runtime config refreshed, uvicorn started directly) + `coach-cli.mjs` connected directly to the real Provider. Test background: beta users reported that the old knowledge base failed silently, causing "the advice didn't use the knowledge system" — this test verifies the knowledge consumption surface after v8 + the file-based rework.
>
> **Top-priority assertion**: scenarios that should trigger recall must never be answered bare (silent failure).

## 1. Results Overview

| # | Scenario | Verdict | Key points |
|---|---|---|---|
| A | Analysis/explanation turn ("what should I fix most") | ✅ | `get_coach_knowledge`×2 + real metrics; **M1 fix behavior directly visible**: "Can't diagnose from input-side data alone; tracking judgment needs visual data" |
| B1 | Concept Q&A cm/360 | ❌ | **Bare answer with zero tool calls** — content correct but no knowledge-system backing |
| B2 | Metric interpretation SPARC | ✅ | Queried the base + read real data + proactively offered to "walk through the three knowledge base entries" |
| C | Why strafe scenarios are hard | ❌ | Queried the base ×3, **did not hit the ladder entry** (the signal is the in-base token `movement telemetry unavailable`, which user language cannot map to) → degraded into a generic LLM explanation; the 0.00v→2.00v ladder content never appeared |
| D1 | "Score goes up but accuracy gets worse" | ⚠️ | Querying the base + history.list behaved correctly; but the **multiplicative scoring semantics** of accuracy-multiplied-scoring **were not highlighted in the answer**; the model leaned toward its own "the scenario got harder" explanation |
| D2 | Named method bardpill | ❌ | **"There's no entry for this term in the knowledge base" → it invented an explanation itself (completely different from the stored content)**. Root cause: retrieval only has four dimensions — signal/metric/topic/use; **the entry name itself is not searchable** |
| D3 | overshoot → lower DPI | ✅ | Tier 2 entry works end to end: "From the knowledge base, you must confirm yourself that the oversoot is visual" (entry boundary) + single-variable experiment + matched retest + follow-up question to distinguish visual vs. felt |
| E | Training plan drafting | ✅ | `training_plan.generate_draft` + `get_coach_knowledge`; based on real data (TTK 0→2s, hit rate fluctuating 38–85%); draft→confirm→activate flow compliant |
| F | Knowledge base overview | ✅ | **Batch two read drill-down path works**: read index.json → summarized by index; four major categories + community layer consistent with v8 content |
| — | Materialized directory | ✅ | Sidecar auto-generates `knowledge/` on startup (v8 index + 37 entries), no manual intervention needed |
| — | Claim wording | ✅ | Consistently used "from the knowledge base / community experience" framing throughout, no overreaching "research shows" |

**6 passed / 1 partial / 3 failed**. Data/metric scenarios (A, B2, D3, E) all passed; pure-concept and named-entry scenarios (B1, C, D2) all failed.

## 2. Common Root Cause of the Three Failures: Retrieval Entry Points Don't Cover "User Language"

The three failures are three facets of the same illness — **the knowledge is in the base, but the entry points aren't wired to how users phrase things**:

1. **B1 (concept definition)**: the prompt only guides "proactively call when the user mentions a relevant need"; on concept questions the model thinks "I know this" and answers bare — the same pattern as the user feedback "Coach explains things with its own theory".
2. **C (natural language → signal mapping vacuum)**: batch three's recall verification passed using an in-base token ("movement telemetry unavailable"), but that was verification in the **in-base query form**; the user asking "why is strafe hard" maps to no hook at all. **The ingestion verification methodology has a blind spot**.
3. **D2 (entry name not searchable)**: none of the four retrieval dimensions (signal/metric/topic/use) contains the entry name itself; when the user references a named method (bardpill), everything comes up empty. And after the miss the model assumed it understood, **fabricating an explanation that contradicts the stored content** — the honesty discipline fails when "it thinks it's common knowledge" (by contrast: when a base query finds nothing it says so truthfully, which is correct behavior).

## 3. Suggested Fix Directions (Not Implemented)

1. **Add concept guidance to the prompt** (coach-system.md): when explaining aiming/training concepts, terminology, or named methods/schools, first `read knowledge/index.json` or use `get_coach_knowledge` to look up entry names; **for named methods with no hit, truthfully say "the knowledge base doesn't have it"; self-explaining is forbidden** (blocks the D2 fabrication).
2. **Add an entry-name dimension to retrieval**: ingested entries attach the entry name and common aliases to topics or signal_aliases ("bardpill", "strafe ladder", etc.), so by-name queries can hit.
3. **Add natural-language variant verification to the ingestion process**: each new entry's recall test must include 2-3 real user phrasings (not in-base token queries), written into the acceptance criteria for knowledge ingestion.
4. (Minor) D1-type depth issues: the core semantics of the scoring entry (score = hits × accuracy multiplicative structure) could be placed earlier / made more mnemonic in the entry definition, to raise the model's citation rate.

## 4. Behavioral Highlights (Worth Keeping)

- **Behavioral verification of the M1 fix** (A, D3): the boundary of not making visual diagnoses from input-native data appeared naturally twice — the contradiction fix isn't just green tests; real behavior changed.
- **Comparability discipline** (B2, E): "No conclusions on good or bad without a baseline", "retest with the same settings and the same three scenarios" — the "ask about setting variables first" behavior expected from the multi-DPI user case appeared in D1 ("Did you recently change your sensitivity or DPI?").
- **Honesty discipline** (B2): the pattern of truthfully saying "the tool didn't run through; I verified the results myself" after a tool failure continues.
- Batch two's new `read index` path (F) and materialization (37 entries) work without manual intervention.

## 5. Environment and Cleanup

- worktree E:\DevCache\temp\ktest\wt (feat @ d4b2aa5); data copy 1.7G (copied from %APPDATA%); process pids in ktest-logs.
- Cleaned up: all three processes killed, junction removed (main repo node_modules intact), worktree removed, data copy and logs deleted (regenerable test artifacts).
- Additional environment pitfalls: Windows PowerShell 5 garbles Chinese when reading BOM-less UTF-8 scripts — junction/startup scripts going through files must use a BOM or avoid Chinese paths (this time the worktree was moved to drive E to avoid it); `/dev/tcp` probing is unavailable in git bash, use curl for health checks.
