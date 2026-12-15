# Coach Field Regression Repair - Implementation Plan

> **Status: Task 1 implementation complete (2026-07-27); awaiting workspace batching.** Diandian has authorized all Task 1 fixes; this plan does not commit, does not push, and does not modify the PRD / Architecture.

**Goal:** Fix the issues exposed during real Provider retesting: ungrounded metrics, stale replies bleeding through after a stop, Analysis deletion lacking structured confirmation, unusable Evidence query parameters, and falsely precise prescriptions without context.

**Architecture:** Perform deterministic grounding and turn correlation validation at the Pi sidecar output boundary; when the first draft fails, perform at most one text-only grounding repair, and if the second draft still fails, fail-closed; the prompt serves only as a second layer of constraint. Add `analysis.delete` through the existing owner-scoped product command journal, reusing the existing pending confirmation, idempotent reservation and `queue.delete_session()`; Evidence queries remain fail-closed, only adding an exact-parameter workflow the model can execute, without relaxing reachable-ref.

**Tech Stack:** TypeScript / pinned Pi / Node test runner; FastAPI / SQLite / pytest.

---

## Task 1 - Repair grounded Coach turns and consequential commands

### Allowed files

- `docs/superpowers/plans/2026-07-27-coach-field-regression-repair.md`
- `docs/superpowers/plans/README.md`
- `webapp/coach-runtime/prompts/coach-system.md`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/product-command-tools.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/test/product-command-tools.test.ts`
- `webapp/coach-runtime/test/sidecar-server.test.ts`
- `webapp/coach-runtime/test/system-prompt-and-tools.test.ts`
- `webapp/coach-runtime/test/turn-fake-stream.test.ts`
- `webapp/backend/coach_commands.py`
- `webapp/backend/coach_agent_runs.py`
- `webapp/backend/coach_runtime.py`
- `webapp/tests/test_coach_commands.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_task6_backend_contracts.py`

### Tests first

1. A comparison reply that cites a metric unavailable in one attached Analysis is rejected as `grounding_violation`; the invalid assistant reply is not persisted.
2. A no-context reply that invents an exact quantitative dose is rejected unless the value appears in the user request or a current-turn bounded tool result.
3. A stopped turn may return only text generated after the current prompt; prior assistant history cannot become `partial_reply`. Sidecar responses carry the request `run_id`, and Python rejects a mismatched response.
4. `analysis.delete` is in the TypeScript and Python write allowlists, accepts only `analysis_ref`, returns `needs_confirmation` for Coach-inferred use, deletes only after the existing confirmation decision, remains owner-scoped and idempotent, and never deletes Run-owned evidence.
5. The product tool description documents the exact Evidence chain: start from `analysis:N`; call `analysis.evidence.list` first; call `analysis.evidence.signal_window` only with a returned `segment_ref` and returned `available_channels`. Guessed artifact/segment refs remain rejected.
6. Limitations remain non-causal: missing or unsupported signals cannot be presented as measured player deficits. Prompt guidance and grounding checks must agree.
7. After a first-draft grounding failure, rewrite at most once; the rewrite only reuses the context and tool results already present in the current turn and does not require repeating side effects. A valid rewrite returns successfully; if the second attempt still fails, return a retryable `grounding_violation` and persist neither invalid draft.

### Verification

1. Run focused Node tests for turn, sidecar, product commands and prompt.
2. Run focused Python tests for runtime correlation, product command confirmation/deletion, agent-run persistence and Evidence reachability.
3. Run the complete Coach Node suite and Coach/backend Python contract suites with `KOVAAK_INSTALL_DIR` set to a nonexistent path.
4. Reuse the existing isolated Task 12 field DB and configured Provider for 0/1/N context, stop/retry, Evidence and delete-confirmation tests. Do not recapture KovaaK data and do not expose credentials or local paths.

### Frozen decisions

- Grounding is enforced at a deterministic boundary; prompt wording alone is not accepted as the fix.
- Coach still receives only bounded L1-L3 projections and registered tool results. Raw trace, paths, original CSV/protobuf, video frames, secrets and arbitrary payloads remain unavailable.
- `analysis.delete` always requires the existing explicit confirmation flow. A prose request or prose confirmation is never sufficient.
- Evidence descendants become reachable only after a successful bounded query returns them; the model cannot guess refs.
- No new dependency, migration, frontend page, product default or release claim is introduced.

### Stop rule

- A fix requires changing PRD / Architecture, weakening owner/ref validation, exposing full tool payloads in persisted traces, adding a dependency or migration, or changing Analysis deletion semantics.
- The real Provider still produces an unsupported claim after the deterministic guard should have rejected it, or confirmation can execute without a canonical pending record.

## Closeout checkpoint (2026-07-27)

- Coach egress now removes headings, emphasis, inline code, numbered-list prefixes and bullet prefixes without consuming the bounded grounding repair.
- Runtime failure DTOs retain their machine codes and retryability while exposing stable Chinese user messages instead of internal exception text.
- Point-in-time validation: focused turn tests `49/49`, complete Coach Node suite `113/113`, Coach/Python contracts `225/225`, and full pytest `1311 passed, 5 skipped`.
- The isolated real Provider matrix passed 0/1/N context, Evidence, delete-confirmation rejection and stop. Analysis 3 remained `done`; replies contained no Markdown list prefixes or internal error messages; no credential pattern, traceback or SQLite error appeared in the captured logs.
- Per Diandian's decision, Chinese-form prescription quantities and model-rendered unit conversions were not expanded in this final repair slice. The deterministic fail-closed behavior remains unchanged.
