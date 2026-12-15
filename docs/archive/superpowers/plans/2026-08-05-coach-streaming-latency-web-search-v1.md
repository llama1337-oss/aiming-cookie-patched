# Coach Streaming, Latency, And DeepSeek Web Search v1 Implementation Plan

> **Status: active for Task 1 only.** Diandian explicitly approved on 2026-08-05 to first fix streaming output
> and latency measurement. Task 2 and Task 3 remain unauthorized and must not be implemented.

**Goal:** Make ordinary Coach answers visible as soon as possible after safe text is generated, use segmented timing free of sensitive information
to distinguish local from Provider time, and establish a reviewable boundary for explicitly triggered DeepSeek online search.

**Current evidence:** Real Coach turns take 6-34 seconds in total, and the existing Provider connection test takes about
1.3-1.8 seconds; but there is currently no Provider TTFT, model round, tool round or repair timing, so the
full turn duration cannot be attributed to the Provider. Pi already produces text deltas, but the sidecar and Python still wait for the whole-turn JSON,
and `partial_text` is only written at the terminal state. DeepSeek `/responses` and forced `web_search` have both actually returned
success; the latter had a TTFT of about 18 seconds and a total duration of about 22 seconds this time, and returned no reliable structured citations.

## Frozen decisions

- Phase 1 uses an NDJSON response stream from sidecar -> Python; the frontend continues to reuse the existing 400/700 ms
  Run polling and `partial_text` display, with no new SSE endpoint, DB migration or second event store.
- Every text revision is a complete replacement snapshot that has passed secret redaction, egress and grounding validation,
  not a raw token delta. Thinking, tool arguments, raw tool results and Provider search events must never be projected.
- A `partial_text` update and its corresponding run-local event must be committed in the same SQLite transaction; the terminal
  state has exactly one winner, and after terminal, new partial, tool and status events are rejected.
- An interruption after the first stream frame is received keeps the last safe text and fails explicitly, without silently rerunning the Provider;
  only connection failures before the first frame may keep the existing subprocess fallback.
- The raw JSON envelope of TeachingSession must never be streamed to the UI. Task 1 only publishes fully validated Teaching
  text; true progressive Teaching text requires Task 2 to first change the local contract and be validated separately.
- Timing uses monotonic durations and records only stage names, millisecond values, Provider round count, tool round count and
  the repair flag; it never records prompts, replies, URLs, refs, credentials, tokens, paths or raw payloads.
- Web Search is off by default and is enabled only when the user explicitly asks this turn for online access, the latest information or sources; search results serve only as
  `online_reference` and cannot trigger or upgrade formal diagnosis, Knowledge Registry, Training Plan,
  peripheral recommendations or local measurement facts.
- Current Coach egress forbids URLs, and this DeepSeek test did not provide reliable structured citations. Task 3
  must not turn model-generated URLs into clickable links before the source identity and safe projection contract is approved.

## Task 1 - Safe ordinary-turn revisions and latency trace

### Allowed files

- `docs/PROGRESS.md`
- `docs/superpowers/plans/README.md`
- this plan
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/src/sidecar-server.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`
- `webapp/coach-runtime/test/sidecar-server.test.ts`
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_engine.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_agent_runs.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_coach_agent_runs.py`
- `webapp/tests/test_task6_backend_contracts.py`

### Tests first

1. A fake ordinary turn emits two safe cumulative text revisions before its final response; secret,
   internal, ungrounded, old-round, thinking and tool payload content never reaches the callback.
2. `/v1/turn` returns bounded NDJSON partial frames followed by exactly one final frame; malformed,
   oversized or truncated frames fail closed. A frame after terminal is rejected.
3. Python consumes frames incrementally and invokes `on_partial` before final. A connection failure
   before the first frame may fallback; EOF or transport failure after any frame must not rerun.
4. A single atomic writer updates `partial_text` and inserts the matching replace-revision event with
   monotonic sequence. Stop/completion/late-partial races preserve one terminal winner.
5. Timing tests distinguish local preparation, sidecar transport, each Provider round, first safe text,
   tool time, repair time and persistence without storing request/response content or secrets.
6. TeachingSession never exposes incremental JSON and only publishes a revision after the existing
   draft and grounding validators accept the complete user-visible text.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
cd webapp\coach-runtime
npm.cmd test -- --test-name-pattern="stream|partial|latency|teaching"
cd ..\..
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_coach_runtime.py webapp/tests/test_coach_agent_runs.py webapp/tests/test_task6_backend_contracts.py -q
git diff --check
```

After automation, run at least three no-tool and three analysis-attached turns against the selected
DeepSeek profile. Record POST-to-first-safe-text, POST-to-terminal, Provider rounds, repair use and UI
first-visible time. Do not put the API key or request/response bodies in the artifact.

### Stop rule

Stop if a revision can be observed before all existing redaction/egress/grounding checks pass; if
Teaching JSON, thinking or tool payload reaches the UI; if a partial can overwrite terminal state; if
any post-first-frame failure retries the whole turn; or if implementation requires a DB migration,
frontend protocol change or files outside Allowed files.

## Task 2 - TeachingSession progressive text contract

### Allowed files

- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- `docs/superpowers/plans/README.md`
- this plan
- `webapp/coach-runtime/src/teaching-policy.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/prompts/coach-system.md`
- `webapp/coach-runtime/test/teaching-policy.test.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`
- `webapp/backend/teaching_session_store.py`
- `webapp/backend/coach_agent_runs.py`
- `webapp/tests/test_teaching_session_store.py`
- `webapp/tests/test_coach_agent_runs.py`

### Tests first

1. The provider-facing Teaching contract separates progressively displayable text from local state
   transition data; no partial can advance phase, create a fact, invoke a command or satisfy confirmation.
2. Every visible cumulative Teaching revision independently passes a conservative teaching-text validator
   for evidence, question count, dose, stop rule, matched retest, cause and unsupported numbers.
3. A final contract failure replaces the preview with a safe local response, holds state, and records no
   execution/retest fact. Already displayed text must never have contained the rejected claim.
4. Direct explanation/correction interruptions remain direct answers and do not fall back to a scripted
   question while preserving the existing TeachingSession state machine.

### Verification

```powershell
cd webapp\coach-runtime
npm.cmd test -- --test-name-pattern="teaching|stream|partial"
cd ..\..
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_teaching_session_store.py webapp/tests/test_coach_agent_runs.py -q
git diff --check
```

Then run a real DeepSeek teaching conversation containing explanation, correction, practice direction,
dose, stop condition and retest questions. Verify that useful text becomes visible before terminal and
that no rejected draft is ever shown.

### Stop rule

Stop if the only implementation is incremental parsing of the existing raw JSON string; if a partial can
advance state or trigger a product command; if a later validation failure means the user already saw an
unsafe claim; or if the change weakens current grounding, confirmation or fact boundaries.

## Task 3 - Explicit DeepSeek Responses Web Search

### Allowed files

- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/PROGRESS.md`
- `docs/superpowers/plans/README.md`
- this plan
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/deepseek-responses-research.ts`
- `webapp/coach-runtime/src/provider-models.ts`
- `webapp/coach-runtime/src/sidecar-server.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/test/deepseek-responses-research.test.ts`
- `webapp/coach-runtime/test/provider-models.test.ts`
- `webapp/coach-runtime/test/sidecar-server.test.ts`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`

### Tests first

1. A project-side research wrapper can make an isolated DeepSeek `deepseek-v4-flash` Responses request
   without modifying pinned Pi, normal Coach turns, or unrelated built-in/custom Provider profiles.
   The wrapper receives only the current explicit research question and reuses the selected credential
   without exposing it; it receives no Analysis, TeachingSession, history, product tool or bridge data.
2. A deterministic local intent gate enables `web_search` only for an explicit current-turn request for
   online/latest/source information; model preference, attached Analysis or prompt text cannot enable it.
3. Search lifecycle and source data are bounded and safely projected. Search query, raw result payload,
   arbitrary URL and page content never enter Coach run events, local facts or product commands.
4. Search-derived prose is visibly labeled `online_reference`, cannot support formal diagnosis or training
   prescription, and fails closed when source identity cannot be verified from structured provider output.
5. Search timeout/incomplete/unsupported behavior returns an explicit recoverable state without retrying a
   side-effecting turn or disabling local Analysis/History.

### Verification

```powershell
cd webapp\coach-runtime
npm.cmd test -- --test-name-pattern="responses|web search|deepseek|egress"
cd ..\..
git diff --check
```

Run one ordinary and one explicitly search-triggered real DeepSeek turn. Record TTFT, total duration,
search call count and source projection; do not persist API keys, queries, raw pages or response bodies.

### Stop rule

Stop if DeepSeek still returns no trustworthy structured source identity; if the implementation must trust
or render model-generated URL text; if search can run without explicit user intent; if online content can
alter diagnosis/Registry/Training Plan/product commands; or if using the feature requires modifying pinned
Pi or changing normal Provider profile semantics.
