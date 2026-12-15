# Analysis Deletion and Workspace Reconciliation — Design Contract

> Status: active
> Purpose: freeze the semantics of SQLite deletion of terminal Analyses, Coach retention, managed workspace cleanup and crash recovery.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`2026-07-13-kovaak-run-trace-lifecycle-design.md`](2026-07-13-kovaak-run-trace-lifecycle-design.md), [`2026-07-13-analysis-evidence-coach-context-design.md`](2026-07-13-analysis-evidence-coach-context-design.md)

## 1. Scope

This spec only defines:

- the deletion transaction for `done | failed` Analyses;
- migration of session-bound legacy Coach messages and invalidation of Analysis refs;
- idempotent cleanup of the Analysis-owned managed workspace;
- the transient tombstone between the SQLite commit and filesystem cleanup;
- reconciliation of incomplete cleanups at Desktop startup;
- stable semantics for the logical deletion and file cleanup results in the delete response.

Not defined:

- Run/source deletion, Run tombstones, Run-owned Raw Input trace / automatic MP4 retention;
- deletion of user Stats/Performance/original MP4s;
- Raw Input rolling buffer, quarantine or orphan trace policy;
- recovery of uploading/importing partial workspaces;
- TTL, quota, batch cleanup, export/import or a formal frontend deletion UI.

## 2. Stable invariants

1. Only `done | failed` Analyses can be deleted; non-terminal states such as queued/running are rejected.
2. Deletion only affects the Analysis row, the legacy session chat rows and that Analysis's managed workspace.
3. Coach messages, context and long-term relationships are retained; the active Analysis ref permanently becomes `deleted`, projected on the wire as `unavailable`.
4. KovaaK Runs, Run-owned Raw Input traces, Run-owned automatic MP4s, user Stats/Performance and user source MP4s are never cascade-deleted.
5. On a SQLite failure or transaction rollback before the Phase A commit, the session, Coach refs/messages and workspace must remain in their pre-deletion state.
6. Once the SQLite deletion transaction commits, the Analysis is deleted in product semantics; a workspace cleanup failure must not resurrect the Analysis.
7. A nonexistent workspace counts as successful cleanup; partial deletion and repeated reconciliation must converge.
8. The tombstone does not store absolute paths; the workspace can only be derived from the decimal `analysis_session_id` via the managed helper.

## 3. Transient tombstone

Use the complete DDL below; no state index is created, because reconciliation processes all transient rows and there is currently no
query need for paging by state or long-term retention:

```sql
CREATE TABLE IF NOT EXISTS analysis_deletion_tombstones (
    analysis_session_id INTEGER PRIMARY KEY CHECK(analysis_session_id > 0),
    owner_id TEXT NOT NULL CHECK(TRIM(owner_id) <> ''),
    cleanup_state TEXT NOT NULL DEFAULT 'pending'
        CHECK(cleanup_state IN ('pending', 'failed')),
    cleanup_attempts INTEGER NOT NULL DEFAULT 0 CHECK(cleanup_attempts >= 0),
    last_error_code TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK(
        (cleanup_state = 'pending' AND cleanup_attempts = 0
            AND last_error_code IS NULL)
        OR
        (cleanup_state = 'failed' AND cleanup_attempts >= 1
            AND last_error_code IS NOT NULL
            AND last_error_code = 'workspace_cleanup_failed')
    )
);
```

Constraints:

- presence means workspace cleanup has not yet been confirmed complete;
- only `pending | failed` are allowed; no `complete` row is stored;
- the tombstone is deleted after successful cleanup; no long-term deletion history or retention default is established;
- `last_error_code` only allows stable classifications, e.g. `workspace_cleanup_failed`; exception text or paths must not be stored;
- the table has no foreign key to `sessions`, because the same transaction deletes the session row.

This is not a general-purpose operation journal. It must not be expanded in this Task into batch deletion, audit history or an arbitrary artifact queue.

## 4. Deletion order

### Phase A — SQLite logical delete

```text
BEGIN IMMEDIATE
  1. Read owner/status by session id
  2. Validate owner and terminal status
  3. Idempotently migrate legacy chat_messages into the owner's primary Coach thread
  4. Mark active coach_analysis_refs as deleted
  5. INSERT tombstone(cleanup_state = pending)
  6. DELETE legacy chat_messages
  7. DELETE sessions row
COMMIT
```

Any step failing causes a rollback. Phase A does not read, move or delete the workspace.

### Phase B — Managed workspace cleanup

```text
remove {DATA_ROOT}/sessions/{analysis_session_id}
  success or already absent:
    DELETE tombstone
  OSError / partial removal:
    UPDATE tombstone
      cleanup_state = failed
      cleanup_attempts += 1
      last_error_code = workspace_cleanup_failed
```

Phase B may only run after the Phase A commit and does not hold Phase A's SQLite write transaction.

## 5. Crash and failure matrix

| Crash/failure point | SQLite | workspace | Convergence |
|---|---|---|---|
| Before Phase A commit | rollback, Analysis/Coach unchanged | untouched | user can retry deletion |
| After Phase A commit, before cleanup | Analysis deleted, tombstone pending | retained | startup reconciliation |
| Partial cleanup failure | Analysis deleted, tombstone failed | possibly partial | idempotent retry of rmtree |
| After cleanup success, before tombstone deletion | Analysis deleted, tombstone pending/failed | already absent | reconciliation treats absent as success and deletes the tombstone |
| Failure updating failed state | original pending tombstone still present | retained/partial | next reconciliation retries |
| Crash before HTTP response | the persistent state above is authoritative | the persistent state above is authoritative | the response does not determine the facts |

Never handle any failure by "deleting the workspace first, then claiming not deleted when SQLite fails".

## 6. Reconciliation

- The Desktop runtime processes all pending/failed tombstones before emitting `ready` to the shell;
- each tombstone is processed independently; one Windows locked-file failure does not block other records from converging;
- a cleanup failure does not block app startup, but the tombstone must be retained and an aggregate failed count returned; the next
  startup or an explicit reconciliation retries; this spec does not introduce a resident scheduler;
- logs only record stable Analysis ref/count/error code, never the workspace path or underlying exception text;
- reconciliation does not scan unknown directories without a tombstone and does not derive an uploading/importing orphan policy;
- repeated delete/reconciliation must not migrate Coach messages twice or restore a deleted ref to active.

## 7. API semantics

`DELETE /api/sessions/{id}` keeps the existing response envelope:

```text
deleted = true
id
files_removed[]
cleanup_failed[]
```

- Phase A not committed: return a stable error; `deleted` must not be true;
- Phase A committed and cleanup succeeded: `deleted=true`, `files_removed=[workspace]` (if the original directory existed), `cleanup_failed=[]`;
- Phase A committed and cleanup failed: still `deleted=true`, `cleanup_failed=[workspace]`; the Analysis is no longer readable, and the tombstone is retained until the next startup or explicit reconciliation;
- wrong owner and non-terminal behavior keep the existing forbidden/active semantics;
- the response, logs and tombstone must never return absolute paths.

This spec does not promise long-term idempotency replay after deletion completes; completed tombstones are not retained.

## 8. Migration

- SQLite schema goes from v12 to v13;
- the v13 DDL is not added to the canonical `SCHEMA` script executed before the transaction; both fresh install and v12→v13 upgrade
  must call the same v13 helper within the outer migration transaction of `init_schema()`;
- the migration helper must respect the caller transaction; no table may remain after rollback;
- when the full v12→v13 `init_schema()` fails after the helper creates the table but before the user_version commit,
  `user_version` is still 12 and the table does not exist; do not test only the helper rollback and miss the outer ordering;
- a newer `user_version` continues to fail closed, with no downgrade;
- existing terminal sessions do not automatically get tombstones; only user deletion requests produce them.

## 9. Acceptance criteria

- Any injected failure in Phase A leaves the session, workspace and Coach message/ref unchanged;
- after the Phase A commit, even if the process exits, the tombstone can complete cleanup on restart;
- after a Windows locked-file/partial rmtree, failed is recorded, and after unlocking reconciliation converges;
- when the workspace is already absent, both deletion and reconciliation succeed;
- legacy Coach messages are migrated exactly once, and the Analysis ref becomes deleted exactly once;
- Run, Run-owned trace, Run-owned automatic MP4 and user source fixtures are byte-identical before and after deletion;
- startup reconciliation runs before Desktop `ready`;
- no absolute paths or underlying exceptions leak through the API, logs or tombstone.

## 10. Stop rules

Stop immediately and escalate to Sol/Diandian for a ruling if the implementation requires:

- deleting or modifying user sources, Run metadata, Run-owned traces, Run-owned automatic MP4s or the Raw Input buffer;
- defining TTL, quota, automatic deletion of unknown orphan workspaces or tombstone retention;
- changing the PRD's terminal-only deletion or Coach message retention;
- accepting arbitrary workspace paths from the DB/API/frontend;
- letting the frontend decide the recovery order;
- convergence cannot be verified with Windows locked file, SQLite rollback and restart fixtures.
