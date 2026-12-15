# Pi Assessment Decision — 2026-07-11

> **Decided by**: Diandian (product) + this session's architecture reconciliation  
> **Upstream evidence**: `docs/superpowers/assessments/2026-07-11-pi-agent-coach-runtime-assessment.md`  
> **Spike evidence**: `spikes/pi-coach-runtime/` (21 tests passed)

## 1. Decision

**CONDITIONAL GO — accepted.**

- Direction confirmed: the Coach runtime takes full Pi source takeover as its default baseline; the agent loop will not be rewritten.
- This is **not** authorization to vendor `third_party/pi/` right now.
- This is **not** a production GO.
- The Spike protocols (`coach_runtime_event.v0` / `fake_llm_proxy.v0` / fixture stdio) **must not** be promoted directly to product v1.

## 2. Split frozen to break the planning deadlock

Assessment §N requires "one formal takeover plan that resolves all blockers" before schema changes are allowed. This would tie **product P0 (deleting an analysis does not wipe the conversation)** to **runtime engineering (vendor Pi + sidecar)**, causing a permanent stall.

**This decision explicitly splits the work into two parallel construction lines:**

| Line | Goal | Blocks internal preview P0 deletion semantics? | Status |
|---|---|---|---|
| **A. Persistent Coach data ownership** | SQLite canonical relations/messages/analysis references; deletion semantics; `/coach` entry point; legacy chat migration | **Yes, P0 blocker** | completed ([`2026-07-11-persistent-coach-data-ownership.md`](../../archive/completed/plans/2026-07-11-persistent-coach-data-ownership.md)) |
| **B. Pi runtime takeover** | `third_party/pi/` import, removing/modifying the coding surface, sidecar, event bridge, proxy | No (preview can use the existing Python `chat_with_coach` first) | **Thin slice completed** ([`2026-07-12-pi-coach-runtime-integration.md`](../../archive/completed/plans/2026-07-12-pi-coach-runtime-integration.md) Task 1–5: vendored Pi, `webapp/coach-runtime`, subprocess bridge, `/coach` defaulting to `COACH_RUNTIME=pi` + Python fallback; daemon / cloud billing / Desktop sandbox still pending follow-up plans) |

The Architecture already states: canonical Coach conversations are owned by the Aiming Cookie domain layer; Pi JSONL is only a runtime transcript. Therefore **Line A does not depend on vendoring Pi**.

## 3. Line A frozen decisions (data layer)

1. Canonical store = local SQLite (the existing webapp DB), not Pi JSONL.
2. During preview, the Coach **conversation runtime** still uses Python `chat_with_coach`; Line A does not introduce a Node sidecar.
3. One primary Coach thread per user (no multi-thread UI).
4. Analyses are 0..N references; deleting a `done/failed` analysis deletes only the session + inputs/artifacts, messages are retained, and references are marked `deleted`.
5. `queued/running` cannot be deleted.
6. Legacy `chat_messages` are migrated once into the primary thread; the `chat_messages` table is kept until the compatibility window ends, and new writes no longer rely on it as the source of truth.
7. `/coach` is the final entry point; `/sessions/{id}/coach` and `/sessions/{id}/chat` are compatibility-only.

## 4. Line B must be frozen in a separate plan (must not be mixed into Line A Tasks)

See assessment §M: source layout, removal manifest, sidecar lifecycle, product event contract, cloud proxy, domain-tool IPC, sandbox, SBOM/legal, preview gate.

## 5. Immediate actions

1. Close the assessment Spike as **completed (decision recorded)**.
2. The Line A implementation plan has been completed and archived: [`../../archive/completed/plans/2026-07-11-persistent-coach-data-ownership.md`](../../archive/completed/plans/2026-07-11-persistent-coach-data-ownership.md).
3. After reconciling the workspace, persist the baseline to disk in commit batches, then execute Task by Task.