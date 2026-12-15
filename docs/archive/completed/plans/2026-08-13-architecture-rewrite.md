# 2026-08-13 Architecture Rewrite Authorization and Plan

> **Status: completed and archived.** The current system contract is defined by [`ARCHITECTURE.md`](../../../ARCHITECTURE.md). The original 2026-08-13 authorization text is preserved below and does not constitute a work authorization.

## 1. Authorization Background

The current architecture (Python backend + Node sidecar + SQLite) is a legacy of the web-app era and contains a great deal of over-engineering: the context attach mechanism, cloud-service-grade security constraints, 50+ API endpoints, and ~20 DB CRUD modules. These intermediate layers severely obstruct core functionality — Coach cannot directly read the user's analysis data, which leaves the conversation feature completely blocked.

Diandian has authorized a thorough architectural simplification, with the goal: **Coach reads and writes files directly, the backend does only irreplaceable computation (MP4/Raw Input processing), and all unnecessary relaying is eliminated.**

## 2. New Architecture

```text
Tauri (Rust) — retains Raw Input, WGC window recording, Capture Coordinator, Media Protocol
  │
  ├─ Python backend (slimmed down)
  │   ├─ KovaaK file discovery (Stats/Performance watcher) — stays in Python
  │   ├─ Analysis computation (kovaak_tracker: Raw Input + MP4 → numeric evidence) — irreplaceable core
  │   ├─ Analysis results output as progressive-disclosure JSON documents to app-data/analyses/
  │   └─ Complex authentication flows such as Provider OAuth
  │
  └─ Node Coach (Pi AgentHarness + file system)
      ├─ read/write/ls tools read and write app-data/ directly
      ├─ JSONL conversation persistence (Pi-native JsonlSessionRepo)
      ├─ User profile, training plan, etc. → JSON file reads/writes
      └─ Talks directly to the user, zero relaying
```

## 3. File System Structure

```text
app-data/
  runs/
    {id}/
      meta.json           ← KovaaKRun metadata (written by Python)
      trace-{uuid}.bin    ← Run-owned mouse trace (Raw window extract)
    _counter.json         ← run id counter
    _evidence_tombstones.json   ← Run evidence deletion tombstone
    _incomplete_tombstones.json ← incomplete capture deletion tombstone
  sessions/
    {id}.json             ← Analysis Session/job (written by Python)
    {id}/                 ← managed workspace (uploaded input copies, video alias, etc.)
    _counter.json         ← session id counter
    _deletion_tombstones.json   ← Analysis deletion tombstone
  analyses/{id}/
    overview.json       ← diagnostic overview (Coach reads this day-to-day, ≤32KB)
    metrics.json        ← full metric distributions
    events.json         ← event-level data (every flick/click)
    evidence.json       ← full evidence artifact (deep dive on demand)
    stats.txt           ← copy of the original Stats CSV (Coach can read directly)
    video.mp4           ← managed replay video (played by the frontend, not read by Coach)
  profile.json          ← user profile
  training/
    plan.json           ← current training plan
    scores.json         ← KovaaK benchmark records
  conversations/
    {id}.jsonl          ← conversation record (Pi JSONL format)
  config/
    provider.json       ← Provider config + API key (plaintext, local-first)
    onboarding.json     ← first-launch onboarding state
    settings.json       ← app settings
  raw-input/
    buffer.bin          ← Raw Input capture buffer (written by Rust)
```

**Coach file system permissions:**
- Read: `analyses/`, `profile.json`, `training/`, `conversations/`, `config/`, `runs/`, `sessions/`
- Write: `profile.json`, `training/`, `conversations/`
- Cannot write: `analyses/` (written by the Python backend), `raw-input/` (written by Rust)
- Cannot delete user files (enforced by the system prompt)

## 4. Deprecation List

### Python backend deprecations (~15 modules)
- `coach_runtime.py` (1755-line proxy layer)
- `coach_service.py`, `coach_store.py`, `coach_agent_runs.py`
- `coach_context_refs.py`, `coach_confirmations.py`, `coach_commands.py`
- `coach_context.py`, `coach_guidance.py`, `coach_problem_compiler.py`
- `coach_evidence_bridge.py`, `coach_engine.py`
- `coach_steam_profiles.py`, `coach_retest_decision.py`

### Node sidecar deprecations
- `analysis-summary-tool.ts` (~1380 lines)
- `skill-loader.ts`
- context attach logic (the attach/detach/cards portions of `sidecar-coach-data.ts`)
- read commands and evidence commands in product command (replaced by Coach reading files directly)

### Frontend deprecations
- Batch analysis orchestration in CoachPanel.tsx (~150 lines)
- context attach/detach UI
- Backend derivation of evidence cards
- Large numbers of legacy API functions

### Fully deprecated
- SQLite database (wiped and restarted during the internal testing phase; historical data is not migrated)

## 5. Progressive-Disclosure Document Format

After analysis completes, the Python worker outputs 4 layers of JSON documents:

| File | Contents | Coach usage |
|---|---|---|
| `overview.json` | Diagnostic issues, key metric summary, scenario info, evidence availability | This layer is sufficient for day-to-day conversation |
| `metrics.json` | Full metric distributions (median/p25/p75/p90/mean/std/min/max) | Read when discussing metrics in depth |
| `events.json` | Kinematic details for each event (flick/click/episode) | Read when pinpointing specific problems |
| `evidence.json` | Full evidence artifact (migrated from the existing format) | Read for complex queries |

`stats.txt` is a plain-text copy of the Stats CSV; Coach can read it directly to understand fields such as scenario name, kills/hits, FOV/DPI/Sensitivity.

## 6. Phased Plan

### Phase 1 — Node sidecar overhaul (core)
1. Migrate to AgentHarness + NodeExecutionEnv(cwd=app-data)
2. Register Pi file system tools (read/write/ls)
3. JSONL conversation persistence (JsonlSessionRepo replaces SQLite)
4. Rewrite the system prompt (remove restrictions, instruct Coach to read files directly)
5. Delete analysis-summary-tool, skill-loader, and context attach logic

### Phase 2 — Python backend slimming
1. After the worker completes, output progressive-disclosure JSON documents to the file system
2. Retain KovaaK ingestion, analysis worker, Provider auth
3. Delete the Coach proxy layer

### Phase 3 — Frontend simplification
1. Slim down CoachPanel (remove batch analysis, context attach)
2. Timestamp links (parse `@3.4s` markers in Coach messages → clickable jump in the video)
3. Simplify SessionRail

### Phase 4 — Cleanup
1. Wipe SQLite and start fresh
2. Deprecate DB-related code
3. Update all documentation

## 7. Key Decision Log

| Decision | Choice | Rationale |
|---|---|---|
| Historical data | Wipe and restart | Internal testing phase; not worth writing migration scripts |
| Timestamp link format | `@3.4s` | Concise; parsed by frontend regex |
| KovaaK watcher | Stays in Python | Kept together with the analysis worker to minimize changes |
| SQLite | Fully deprecated | A local single-user app does not need a DB |
| Coach permissions | Read/write all files (except deleting user files) | Local app, no security risk |
| Provider API key | Plaintext JSON file | local-first, the user's own machine |

## 8. Upstream Documentation Sync Requirements

After this rewrite is complete, the following must be updated:
- `docs/PRD.md` — remove product descriptions such as context attach and evidence card derivation
- `docs/ARCHITECTURE.md` — fully rewrite for the new architecture
- `docs/ROADMAP.md` — replace the rewrite priorities with Phase 1-4
- `docs/DEVELOPMENT.md` — update startup and development workflow
- `CLAUDE.md` / `AGENTS.md` — update architecture description
