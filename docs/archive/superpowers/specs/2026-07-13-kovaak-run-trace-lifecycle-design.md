# KovaaK Run / Raw Input Lifecycle — Design Contract

> Status: active
> Purpose: freeze the semantics of KovaaK Stats/Performance discovery, Raw Input buffer, Run persistence, trace attach and recovery.
> Upstream: [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`../assessments/2026-07-13-reflek-capability-adoption.md`](../assessments/2026-07-13-reflek-capability-adoption.md)
> For automatic screen recording, after-the-fact Run splitting, pre-analysis selection and user manual storage management, see [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md). This document remains responsible for the low-level buffer/trace contract of Raw Input.

## 1. Scope

This spec defines only:

- Stats / Performance file discovery and pairing;
- Raw Input capture, buffering and snapshot;
- Run/trace writing, retry and reconciliation;
- source availability and trace quality;
- the stable reference boundary of the local API.

It does not define:

- input-native metric algorithms;
- AnalysisResult schema;
- History layout;
- Coach context;
- benchmark, cloud sync or deletion UI.

## 2. Core entities

```text
KovaaKRun
  id
  owner/local_profile
  source_key
  discovery_state
  stats_source
  performance_source
  trace_artifact?
  pairing
  capture_quality?
  source_availability
  created_at / updated_at
```

### SourceRef

```text
id                      stable local source id
kind                    stats | performance
path                    DB-internal only
basename                user-visible
fingerprint             sha256 + size + mtime_ns for the observed revision
parser_version
availability            available | missing | invalid | unreadable
observed_at
```

### TraceArtifact

```text
id                      stable artifact id
format_version
path                    DB-internal only
window_start_ms
window_end_ms
point_count
dropped_event_count
button_transition_count
clock_source
capture_backend
quality_status          complete | partial | invalid | unavailable
warnings[]
local_only = true
owner_type = kovaak_run
owner_id = run_id
```

## 3. Discovery / ingestion state machine

```text
discovered
  → stabilizing
  → ready
  → parsing
  → sources_persisted
  → trace_pending
  → complete | partial

Any retryable failure:
  → retry_wait → ready

Unparseable/identity conflict:
  → invalid
```

Rules:

1. The watcher may mark a source as processed only after the callback/ingestion has committed successfully;
2. A failed callback future must revoke or not write emitted/seen;
3. Stats and Performance may arrive in either order, but every completion must re-verify source identity;
4. Two conflicting files must never be silently joined based on stem alone; conflicts go to `pairing_conflict`;
5. After a source file is moved, deleted or modified, the Run is retained, but availability is updated;
6. The Desktop automatic watcher considers, for each Stats / Performance source directory, only the latest 50 supported files sorted by
   `(mtime_ns DESC, filename casefold ASC)`; this is a
   technical-preview discovery bound, not user source file retention, and it does not delete or rewrite files outside the window;
7. Newly created or modified files enter the window by virtue of a new revision; already ingested Runs are retained. Bulk backfill of history outside the window,
   import/export and user-adjustable retention are not in the current contract and must not be silently implemented through a full scan at startup.

## 4. Raw Input lifecycle

### 4.1 Authorization and process gate

- Off by default;
- Windows supported only;
- User authorization, capture enabled, KovaaK process present and runtime healthy are distinct states;
- Never capture keyboard input, absolute desktop coordinates or input from non-KovaaK scenarios;
- Process exit only stops new events from coming in; it does not clear not-yet-associated data.

### 4.2 Buffer retention

- Process exit must not clear the buffer or overwrite it with an empty snapshot;
- The current default rolling retention is 10 minutes; unless modified by a later retention spec, do not extend or shorten it on your own;
- Process exit does not trigger clearing; data is retained until the corresponding Run attaches, it naturally exceeds 10 minutes, or the user explicitly performs "Clear unassociated buffer";
- Disable stops new capture, but does not mistake process-exit for a user clear;
- Clearing the unassociated buffer must record the clearing reason and the number of discarded points;
- Orphan traces go into quarantine by default and are not deleted automatically; recovery or deletion must be decided explicitly by a later lifecycle operation.

### 4.3 Capture thread

- The `WM_INPUT` thread only does necessary parsing and non-blocking enqueue;
- Never synchronously write the full rolling snapshot in the capture thread;
- Snapshot/serialization/disk I/O happens in a separate worker;
- The queue has an explicit capacity; when full, record the drop count;
- Snapshot/write/replace errors go into runtime status and diagnostics;
- At high polling rates, full per-second rewrites must not cause sustained write amplification that grows linearly with buffer length.

### 4.4 Time

- Canonical events store Unix epoch milliseconds;
- Multiple events within the same millisecond preserve their order by trace record order;
- `Performance.challenge_start_utc` is the required anchor for v1 trace pairing;
- The canonical window is the half-open interval `[start_ms, end_ms)`; `end_ms` is resolved by TimeAlignment v2 according to timescale, pause and termination events;
- Without a valid Performance anchor, a native trace must not be attached;
- The raw epoch → challenge-relative conversion is done by `TimeAlignment v2`; ACRI v1 record bytes remain compatible;
- Wall-clock rollback, non-monotonic timestamps and oversized gaps produce quality warnings;
- Alignment must record `clock_source`, `anchor_source`, `offset_ms`, `coverage_ratio` and `status`; closed-interval slicing by itself must not be treated as proof of precision.

## 5. Trace codec

- Rust/Python use the same versioned format;
- There must be tests in which both sides read the same golden fixture;
- The header contains at least magic, version, record count and the necessary metadata reference;
- The reader has limits on maximum file size, maximum point count and maximum time span;
- Validate timestamp order, button bitmask and record length;
- The canonical point is `timestamp_ms / dx / dy / buttons`;
- Cumulative x/y is not written back to the canonical raw trace; it belongs to a derived artifact.

## 6. Run + trace persistence

Files and SQLite cannot form a single transaction, so explicit state and reconciliation are used:

```text
1. Run/source transaction writes trace_state = pending
2. trace is written to a temporary file and passes an integrity check
3. atomic rename to the managed artifact path
4. DB transaction attaches artifact id + metadata, state = attached
5. startup reconciliation scans:
   - pending DB + file exists → validate and attach
   - pending DB + no file → retry/unavailable
   - orphan file + no DB ref → quarantine/recover/delete by explicit policy
```

Forbidden:

- Marking the Run complete first and then writing the trace best-effort;
- Keeping a stale `mouse_trace_path` after a trace write failure;
- Using absolute paths as API business identifiers.

## 7. Ownership / recovery / deletion boundary

### Artifact ownership

- The Raw Input trace is a `KovaaKRun`-owned managed artifact;
- Analysis may reference it only via `external_inputs[]`;
- Deleting a terminal Analysis must not delete the Run-owned trace;
- After Run/source deletion or trace corruption, historical Analyses are retained, but the evidence state becomes `unavailable`;
- User source Stats/Performance files are never deleted by Aiming Cookie.

### Default recovery policy

| State/operation | Run | trace | Analysis reference | Default behavior |
|---|---|---|---|---|
| terminal Analysis deleted | Retained | Retained | That Analysis deleted | No cascade |
| source moved/deleted | Retained | Retained | evidence `source_unavailable` | Can be rediscovered |
| trace lost/corrupt | Retained | unavailable | native evidence unavailable | Retryable/degraded |
| orphan trace | Unchanged | quarantine | No reference | Not auto-deleted |
| process exit | Unchanged | Retained until attach/retention | Unchanged | Must not clear |
| disable capture | Unchanged | Unassociated data retained until retention | Unchanged | Discarded only on explicit clear |

Full deletion of Run metadata, tombstones and long-term retention changes are not implemented in this Task. The product boundary for user manual storage management of Run-owned Raw traces has been frozen by [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md); the exact deletion transaction and recovery must still be authorized by a later active implementation plan.

### TimeAlignment v2

```text
timebase_version = time_alignment.v2
raw_clock_source = utc_epoch_ms+qpc | utc_epoch_ms+monotonic_fallback
capture_clock = {utc_epoch_ms, monotonic_elapsed_ns, clock_source, timebase_version}
capture_clock_scope = raw_session_start_sidecar
anchor_source = stats_challenge_start | performance.challenge_start_utc
offset_ms = raw_event_ts - anchor_ts
window_semantics = [start_ms, end_ms)
end_source = stats_event | performance_event | timer_profile
ordered_sequence_key = record_order
coverage_ratio = covered_duration_ms / expected_duration_ms
status = aligned | partial | failed | unavailable
warnings[]
```

Raw Input status exposes the session-start sidecar anchor via the new `captureClock` field; the anchor is re-established each time capture is enabled. It only describes Raw capture clock provenance, does not change ACRI v1 record bytes, and does not replace the challenge-relative anchor provided by Stats/Performance. All Analysis/Coach evidence ranges use challenge-relative milliseconds; raw epoch/QPC is kept only in the local trace or validation bundle.

## 8. API boundary

Visible to UI:

- `run_id`;
- basename / scenario / time;
- source availability;
- trace availability/quality;
- stable artifact id;
- pairing/alignment status;
- warnings.

Not visible to UI:

- any absolute source path;
- raw snapshot path;
- Data root;
- path tokens that the frontend could send back for arbitrary file reads.

## 9. Minimal error taxonomy

- `source_unstable`
- `source_unreadable`
- `source_parse_failed`
- `pairing_conflict`
- `trace_capture_unavailable`
- `trace_snapshot_failed`
- `trace_quality_insufficient`
- `trace_attach_failed`
- `trace_orphan_recovered`
- `alignment_partial`
- `alignment_failed`

## 10. Acceptance criteria

- After KovaaK exits, a delayed Performance can still obtain its trace;
- Transient ingestion failures are retried automatically;
- Source identity conflicts are not silently merged;
- All Run/trace crash points can be converged by reconciliation;
- The high-rate capture path does not perform synchronous whole-buffer disk writes;
- Snapshot failures are observable;
- Rust/Python codec golden tests pass;
- The API does not return absolute paths.
