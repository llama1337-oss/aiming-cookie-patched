# Coach Architecture Simplification — Handoff

> **Context summary for Codex, so the next conversation can go straight into frontend/backend E2E work.**

## Authorization Statement

All of the following changes were explicitly authorized by the repository owner, Diandian:
- Delete the Python → Node HTTP tool bridge (security fence, bearer token, cursor system)
- Move all product commands to Node with direct SQLite + filesystem access
- Frontend Coach requests connect directly to the Node sidecar (no longer routed through Python)
- Delete the security-theater layers such as FORBIDDEN_KEYS / containsForbidden / redact_secrets

Do not roll back. If in doubt, ask Diandian.

---

## What Was Done

### Overview (8 commits, 21 files, +8745 -159 lines)

```
4c7e085  fix: review-found bugs — schema, column names, timestamps, fallback paths
370af4f  feat: port remaining commands — eloshapes, KovaaK API, analysis file ops, teaching lessons
b3ecc3e  feat: complete Phase 5 TODOs — enrichment, teaching, recovery, streaming
8ee4e0b  feat(phase5): frontend direct sidecar — eliminate Python middleman for Coach
ceb1c51  feat: native write commands with idempotency and audit
314b38f  feat: native evidence commands, eliminate bridge for all reads
86fbc90  feat: native SQLite reads, remove FORBIDDEN_KEYS security layer
6edce90  feat: add SQLite direct access infrastructure
```

### Architecture Changes

```

Before: Frontend → Python → Node sidecar → Provider
                         ← HTTP bridge ← tool calls

Now: Frontend → Node sidecar → Provider
                │
                ▼ direct SQLite + filesystem
```

**The Node sidecar now**: opens SQLite directly (WAL mode, read-write), reads the filesystem directly, and calls external APIs directly. The Python bridge serves only as a browser/dev fallback — it is not called in desktop mode.

### New Files (under coach-runtime/src/)

| File | Responsibility |
|---|---|
| `db.ts` | better-sqlite3 singleton, WAL mode, nullable fallback |
| `product-commands-native.ts` | Native implementations of 13 read commands |
| `product-commands-write.ts` | Native implementations of 19 write commands + idempotency + auditing |
| `evidence-native.ts` | Native implementations of 13 evidence commands + field catalog port |
| `evidence-catalogs.ts` | processed event table builder + EvidenceKeyRegistry |
| `eloshapes-native.ts` | EloShape queries (reads artifact JSON) |
| `kovaak-scores-native.ts` | KovaaK API calls |
| `task-manager.ts` | Background async task management (AbortController) |
| `agent-runs.ts` | Agent run lifecycle (create/stop/retry/poll/confirm) |
| `sidecar-coach-data.ts` | Sidecar HTTP endpoint data layer (sessions, primary, contexts) |

### Modified Files (Frontend + Rust)

| File | Change |
|---|---|
| `src-tauri/runtime.rs` | Added `sidecar_url` field to `RuntimeConnection`; `start_coach_sidecar` receives `DATABASE_URL` + `DATA_ROOT` |
| `lib/desktop.ts` | Added `sidecarUrl` to `DesktopRuntimeConnection` |
| `lib/api.ts` | Added `apiFetchSidecar()`; Coach endpoints routed to the sidecar |
| `sidecar-server.ts` | Added ~10 endpoints such as `/v1/agent-runs`, `/v1/sessions`, `/v1/context` |

### Security Code Removed

| File | Removed |
|---|---|
| `product-command-tools.ts` | `FORBIDDEN_KEYS` / `containsForbidden` / `containsUnsafeResult` / `PATH_OR_URL_TEXT` (~60 lines) |
| `turn.ts` | `ToolComplianceError` / `restrictTurnTools` / `scoreIntentExclusions` / `attachedAnalysisRefs` |
| `turn.ts` | Security clauses in `MANDATORY_POLICY` (bridge tokens, paths, URLs, credentials) |
| `evidence-native.ts` | 4 dead `next_cursor: null` fields |

### Python Backend Left Untouched

- Analysis pipeline (`kovaak_tracker/`, `queue.py`, `evidence_store.py`) — zero changes
- All browser/dev fallback paths retained — nothing deleted

---

## Test Status

| Test | Result |
|---|---|
| coach-runtime TS (168 items) | 165 pass, 1 env fail (PI_SOURCE_DIR), 2 skip |
| Python Coach-related (324+ items) | All green, 0 regressions |
| Real Provider conversation | Passed (opencode-go / deepseek-v4-flash) |
| Evidence commands | Code paths correct, graceful degradation correct |

---

## Key Information for E2E Testing

### Provider Configuration

This section originally recorded the specific Provider/credential state of a local dev DB at one point in time. That state is volatile local-field evidence, not an architecture contract, and must not serve as an implicit input to automated E2E. Real Provider verification must configure the current isolated profile through the product UI and be reported separately in the current run.

### Missing Evidence Artifacts

The only completed analysis for `desktop-local` (id=223) is in video_fallback mode, has no associated KovaaK run, and **has no evidence artifact**. Other users (57 records such as owner-evidence-commands) have artifact records in the DB, but the artifact files were wiped from the temporary DATA_ROOT.

**Full E2E testing of evidence commands requires**: starting the Python analysis pipeline to analyze a four-source (Stats + Performance + Raw Input + MP4) KovaaK run and generate an evidence artifact. The analysis pipeline has not been touched and works normally.

### How to Start the Sidecar

```bash
set DATABASE_URL=sqlite+aiosqlite:///<repo>/aiming_cookie_dev.db
set DATA_ROOT=<repo>
cd webapp/coach-runtime && npx tsx src/start-sidecar.ts
```

The port is set via `COACH_SIDECAR_PORT` (default 8765), or set it to `0` for a random port. The ready signal is printed to stderr: `coach sidecar listening on http://127.0.0.1:{port}`.

### Frontend Key Functions (api.ts)

| Function | Routing | Target |
|---|---|---|
| `getCoachAgentRun` | `apiFetchSidecar` | Sidecar `/v1/agent-runs/{ref}` |
| `create/stop/retryCoachAgentRun` | `apiFetchSidecar` | Sidecar |
| `list/create/update/deleteCoachSession` | `apiFetchSidecar` | Sidecar |
| `getCoachPrimary` | `apiFetchSidecar` | Sidecar |
| `getCoachContexts` | `apiFetchSidecar` | Sidecar |
| `attachCoachContext` | `apiFetchSidecar` | Sidecar |
| `decideCoachConfirmation` | `apiFetchSidecar` | Sidecar |
| `getCoachRuntimeStatus` | `apiFetch` | Python |
| `attachCoachPrimaryAnalysis` | `apiFetch` | Python |

`startCoachAnalysisSoftStart` was later confirmed to have no product callers and has been removed from the frontend adapter; the Python route is kept only for compatibility. The desktop Coach's session, context and Agent Run adapters connect directly to Node; Python continues to own the regular Analysis API, ingestion and worker.

### Browser/dev fallback

`apiFetchSidecar()` automatically degrades outside Tauri desktop mode: `path.replace(/^\/v1\//, "/api/coach/")`, going through Python routes. So browser mode still uses the old Python → Node path.

### E2E Verification Checklist

- [ ] Does the frontend load normally (Next.js or Tauri)
- [ ] Can the Settings page show the configured Provider (opencode-go/deepseek-v4-flash)
- [ ] Coach can converse normally ("Hi, take a look at my recent training")
- [ ] Can tool call events be seen in the conversation (tool_events appear in the agent-run response)
- [ ] Can create/switch Coach sessions
- [ ] Can view analysis history
- [ ] Can navigate to Settings / History
- [ ] Delete confirmation flow works (create analysis → delete in conversation → confirmation card appears → actually deleted after confirming)
- [ ] Evidence commands are usable (requires running an analysis first to generate an artifact)
- [ ] Video playback and evidence jumps work normally

---

## Constraints

- Do not reset/checkout/commit (unless verification is confirmed passing and Diandian authorizes it)
- Do not touch `third_party/pi/`
- The Python analysis pipeline has not been touched; do not suspect it of bugs
- This file only records the historical handoff snapshot of 2026-08-12; any worktree state must be re-checked on the spot.
- Follow the Agent Contract in `CLAUDE.md` (address the user as Diandian, ask about ambiguities, minimal changes, etc.)
