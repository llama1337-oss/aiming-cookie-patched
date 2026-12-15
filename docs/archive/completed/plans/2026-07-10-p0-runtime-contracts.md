# P0 Runtime Contracts — Executable Work Plan

> Status: completed (integration acceptance passed and archived on 2026-07-11). Tasks 1–5 must not be re-executed.  
> Subsequent changes: the `max_attempts=1` / no-recovery decisions originally frozen in this plan have been formally superseded by the subsequently approved and completed `2026-07-10-p0-worker-recovery.md`; the current runtime baseline follows that later plan.  
> Audience: Composer 2.5 Fast or an execution model of equivalent tier  
> Upstream sources of truth: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`  
> Execution rule: **Execute only one Task at a time; when done, stop and submit evidence. Never proceed automatically to the next Task.**

## 1. Goal

Without refactoring the Domain Core, without splitting the `sessions`/`jobs` tables, and without implementing History or full worker recovery, establish the first persistable contracts for the current Web Runtime:

1. `AnalysisResult v1`: versioned, strict JSON, able to read legacy results;
2. `Error v1`: stable machine codes and user-safe copy;
3. `JobState v1 foundation`: add attempts/worker/timestamp fields and minimal state semantics;
4. `ArtifactManifest v1`: results do not expose absolute machine paths;
5. Python / DB / API / TypeScript / consumers agree on the same contract.

After this plan is complete, subsequent History, retry/recovery and the Desktop sidecar can depend on explicit contracts instead of continuing to rely on an accidentally formed `dict` shape.

## 2. Why now

The current actual pipeline is:

```text
CoachReport dataclass
→ dataclasses.asdict()
→ worker injects timeline
→ queue.mark_done(json.dumps)
→ sessions.result TEXT
→ queue.get_session(json.loads)
→ FastAPI Optional[dict]
→ TypeScript hand-written CoachReport mirror
```

Verified risks:

- `result` has no schema/analysis version;
- Python `json.dumps` allows `NaN`/`Infinity` by default;
- The error in DB, API and TypeScript is still an arbitrary string;
- `running` has no attempt, worker identity or timestamps;
- The frontend and the Coach API read the old `result.diagnosis` / `result.figures` directly;
- File paths live inside DB/runtime, and the result contract has no artifact manifest;
- Legacy rows have no explicit read strategy.

## 3. Preconditions

Before executing any Task, you must:

1. Read `AGENTS.md`, `CLAUDE.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md` and this file;
2. Run `git status --short` and record the user's pre-existing changes;
3. Execute only the single Task explicitly designated by Diandian or the architecture owner;
4. Do not modify `output/`, design mockups, theory documents, or any file not listed in this Task's Allowed files;
5. Do not install dependencies, do not commit, do not push, and do not start the next Task.

### 3.1 Fast model pre-start echo

Before modifying any files, the execution model must first list the following information verbatim in its reply, and only then may it start the Task:

```text
Task: <exact number and title>
Allowed files: <list each one>
Tests first: <list each exact test name>
Frozen decisions: no architecture/schema/migration/default decisions may be made
Stop rule: any mismatch or scope expansion stops execution
```

If the user's instruction does not explicitly specify a Task number, or the echoed content cannot be uniquely determined from this document, you must stop; never pick the "next task" from the Roadmap on your own.

## 4. Verified current state

| Area | Current source | Current fact |
|---|---|---|
| Domain report | `kovaak_tracker/coach/diagnosis.py::CoachReport` | `diagnosis`, `figures`, `narration`, `notes`; no version envelope |
| Report routing | `kovaak_tracker/coach/report.py::build_report` | tracking can be identified explicitly/heuristically; the Web main line does not explicitly pass `summary_type` |
| Worker | `webapp/backend/worker.py::process_one` | Main line is flicking; on completion writes the old report dict and injects timeline |
| Persistence | `webapp/backend/queue.py` | `result`/`error` use TEXT; plain `json.dumps`; legacy string error |
| DB | `webapp/backend/db.py::SCHEMA` | `sessions` serves as both session and job; no lease/attempt/worker/timestamps |
| API | `webapp/backend/schemas.py::SessionStatus` | `result: Optional[dict]`, `error: Optional[str]` |
| Backend consumers | `webapp/backend/routes.py` | chat/timeline read the old report shape directly |
| Frontend contract | `webapp/frontend/lib/types.ts` | Hand-written `CoachReport`; `SessionStatus.result` points directly to it |
| Frontend consumers | report/coach/processing routes | Read the old result and string error directly |
| Artifact access | `webapp/backend/routes.py::get_session_video` | Still reads from the DB-internal `video_path`; this plan does not change that endpoint |

If any of these facts has changed at execution time, **stop and report the discrepancy**; never rewrite this plan on your own to fit.

## 5. Architecture decisions — already decided, must not be re-chosen

### 5.1 Domain Core stays unchanged

This plan must not modify:

- the `CoachReport` / `CoachDiagnosis` dataclasses;
- the metrics, diagnosis, prescription or narration algorithms of `build_report()`;
- flicking/tracking theory and the product's open scope.

Versioning happens at the **Local Analysis Runtime boundary**, not inside the Domain Core.

### 5.2 New contract module locations

Add:

```text
webapp/backend/contracts.py
webapp/frontend/lib/contracts.ts
```

- The Python module is responsible for models, normalization, the legacy adapter and serialization;
- The TypeScript module is only responsible for wire type mapping and the deterministic conversion from envelope → the existing `CoachReport` view model;
- Do not introduce a schema generator or new dependencies; generative toolchains are deferred.

### 5.3 The API always returns a v1 envelope

The `result` of `GET /api/sessions/{id}`:

- New row: returns a native `AnalysisResult v1`;
- Legacy row: wrapped as `AnalysisResult v1` at read time, without writing back to the DB;
- The API must not sometimes return legacy and sometimes return v1;
- The frontend keeps no dual-shape branches.

### 5.4 DB compatibility strategy

- `sessions.result TEXT` continues to store JSON; do not add `result_json`;
- New writes must be `AnalysisResult v1`;
- Legacy results only get a read-time adapter, with no bulk write-back;
- `sessions.error TEXT` continues to be reused: new failures store Error v1 JSON, and old non-JSON strings are wrapped by the read-time adapter; **never add `error_json`**;
- The SQLite schema is managed with `PRAGMA user_version`; this plan establishes version `1` and does not introduce an external migration framework;
- This plan does not split out a `jobs` table.

### 5.5 Version constants

The following exact values must be used:

```text
analysis result schema_version = "analysis_result.v1"
analysis_version = "flicking_fair_summary.v1"
summary_type = "flicking"
legacy analysis_version = "legacy_unversioned"
artifact manifest schema_version = "artifact_manifest.v1"
error schema_version = "error.v1"
SQLite PRAGMA user_version = 1
```

These strings each identify a different contract; never unify them into `"1.0"`, and never change them to numbers, dates, camelCase or other enums. The JobState foundation is a SQLite state-machine contract managed by `PRAGMA user_version`; this plan **does not add** a JobState JSON envelope or a `job_state_schema_version` API field.

### 5.6 Time format

All non-null times in the wire contract:

```text
YYYY-MM-DDTHH:MM:SSZ
```

- Always UTC;
- SQLite `CURRENT_TIMESTAMP` values in `YYYY-MM-DD HH:MM:SS` are treated as UTC and converted to the format above;
- Newly generated times use UTC; second precision is sufficient;
- Missing legacy times use `null`; never fabricate the current time.

## 6. Exact contracts

### 6.1 AnalysisResult v1

All keys use snake_case. Full wire shape:

```json
{
  "schema_version": "analysis_result.v1",
  "analysis_version": "flicking_fair_summary.v1",
  "summary_type": "flicking",
  "created_at": "2026-07-10T12:00:00Z",
  "completed_at": "2026-07-10T12:01:00Z",
  "input": {
    "cm_per_360": 34.5,
    "fov": 103.0
  },
  "deterministic": {
    "diagnosis": {},
    "figures": {},
    "timeline": []
  },
  "narration": {
    "status": "not_requested",
    "text": null,
    "provider": null,
    "model": null,
    "usage": null
  },
  "artifact_manifest": {
    "schema_version": "artifact_manifest.v1",
    "inputs": [],
    "outputs": []
  },
  "notes": [],
  "normalization_issues": []
}
```

Field rules:

| Field | Required | Rule |
|---|---:|---|
| `schema_version` | yes | Only `"analysis_result.v1"` is accepted |
| `analysis_version` | yes | New results are fixed to `"flicking_fair_summary.v1"`; legacy is fixed to `"legacy_unversioned"` |
| `summary_type` | yes | Fixed to `"flicking"` for this Web main line |
| `created_at` | yes | `string | null`; must be non-null for new results, may be null for legacy |
| `completed_at` | yes | `string | null`; must be non-null for done new results, may be null for legacy |
| `input.cm_per_360` | yes | `number | null` |
| `input.fov` | yes | `number | null` |
| `deterministic.diagnosis` | yes | Serialized dict of the existing `CoachDiagnosis` |
| `deterministic.figures` | yes | Existing Plotly `to_dict()` output |
| `deterministic.timeline` | yes | Existing timeline event array |
| `narration.status` | yes | `available | unavailable | not_requested` |
| `narration.text` | yes | `string | null`; must be a non-empty string only when `available` |
| provider/model/usage | yes | No trustworthy metadata exists currently, so must be written as `null`; never guess or refactor the provider layer |
| `artifact_manifest` | yes | Exact structure in §6.4; must not degrade into a bare array |
| `notes` | yes | `string[]`, from the existing `CoachReport.notes` |
| `normalization_issues` | yes | Recorded when non-finite numbers are replaced; empty array when there are no issues |

### 6.2 Strict JSON normalization

Recursively process dict/list/tuple and scalars:

- Normal finite `int` / `float` are kept;
- `NaN` → `null`;
- `+Infinity` → `null`;
- `-Infinity` → `null`;
- Each replacement appends one issue:

```json
{
  "path": "$.deterministic.diagnosis.summary.sparc.med",
  "code": "non_finite_number",
  "original": "nan"
}
```

`original` only allows: `"nan" | "+infinity" | "-infinity"`.

Final persistence must call:

```python
json.dumps(value, ensure_ascii=False, allow_nan=False)
```

If the value is still not serializable after normalization, raise an explicit exception; never fall back to `str(value)`.

### 6.3 Narration metadata v1

```json
{
  "status": "not_requested",
  "text": null,
  "provider": null,
  "model": null,
  "usage": null
}
```

The status must be passed in explicitly by the worker and must not be guessed by the adapter:

- `available`: the backend is non-null and the final narration is a non-empty string;
- `unavailable`: the product path wanted to generate narration, but the backend failed to load, the provider failed, or no text was ultimately produced;
- `not_requested`: the budget check explicitly skipped the LLM, or a legacy result cannot prove the LLM was ever requested;
- When `available`, `text` must be non-empty; in other states `text` must be null;
- provider/model/usage are fixed to null in this plan; LLM cost is still carried by the existing `llm_cost_cny` field, and usage capture is not rewritten.

### 6.4 ArtifactManifest v1

Full manifest:

```json
{
  "schema_version": "artifact_manifest.v1",
  "inputs": [
    {
      "id": "input-video",
      "kind": "input_video",
      "media_type": "video/mp4",
      "size_bytes": 123456,
      "checksum_sha256": null,
      "status": "available",
      "created_at": "2026-07-10T12:00:00Z"
    }
  ],
  "outputs": []
}
```

Exact entry rules:

- `id`: inputs only allow `"input-video"` or `"input-stats-csv"`;
- `kind`: inputs only allow `"input_video"` or `"input_stats_csv"`;
- `media_type`: video uses `"video/mp4"`, CSV uses `"text/csv"`;
- `size_bytes`: `os.path.getsize` when the file exists and is readable, otherwise `null`;
- `checksum_sha256`: fixed to `null` in this plan; never read an entire large video for this;
- `status`: `available | missing | deleted`; on creation this plan only writes `available` or `missing`; never guess a retention policy;
- `created_at`: session creation time; the rules for allowing null are the same as AnalysisResult `created_at`;
- **Forbidden**: `path`, `video_path`, `csv_path`, or any absolute-path field.

Construction rules:

- When a source path is non-empty, the corresponding input entry must be created; `available` if the file exists and is readable, otherwise `missing`;
- When a source path is empty, that entry is not created;
- The current timeline/figures are embedded data within AnalysisResult, not independently addressable files, so `outputs` is fixed to an empty array;
- The `/video` endpoint continues to use the DB-internal `video_path` and is not changed to look up via the manifest.

### 6.5 Error v1

```json
{
  "schema_version": "error.v1",
  "category": "internal_unknown",
  "code": "analysis_failed",
  "message": "Analysis failed, please retry; if it keeps failing, please contact the maintainer.",
  "retryable": false,
  "trace_id": "uuid-string",
  "details": null
}
```

Rules:

- category enum: `input_validation | local_cv_runtime | llm_provider | network_cloud | storage_disk | internal_unknown`;
- This plan only changes the worker's top-level unknown exception: `category="internal_unknown"`, `code="analysis_failed"`, `retryable=false`;
- The `trace_id` of a new Error v1 uses a UUID4 string; the worker log must include the same trace id and the full exception/traceback;
- `details` is currently fixed to `null`;
- The exception string and traceback never go into the API message/details;
- New failures are strictly JSON-serialized and written into the existing `sessions.error TEXT`; never add a parallel error column;
- A legacy non-JSON string in `sessions.error` is wrapped at read time as:
  - schema_version `error.v1`
  - category `internal_unknown`
  - code `legacy_error`
  - message fixed to `"Analysis failed, please retry; if it keeps failing, please contact the maintainer."`; never expose the old exception string to the client
  - retryable `false`
  - trace_id `null`
  - details `null`
- If `sessions.error` parses as an object with an unknown `schema_version`, it must be explicitly rejected; only plain non-JSON strings go through the legacy adapter;
- HTTP validation/404/409/429 errors are out of scope for this plan; do not unify FastAPI's global error shape.

### 6.6 JobState v1 foundation

The status enum remains:

```text
queued | running | done | failed
```

Add to `sessions`:

```text
attempts INTEGER NOT NULL DEFAULT 0
max_attempts INTEGER NOT NULL DEFAULT 1
worker_id TEXT
lease_expires_at TEXT
heartbeat_at TEXT
started_at TEXT
finished_at TEXT
```

Exact semantics:

- enqueue: `attempts=0`, `max_attempts=1`; the default `1` preserves the current real behavior of "no automatic retry"; never pre-fill the not-yet-implemented 3 retries;
- claim: only select the oldest row with `status='queued' AND attempts < max_attempts`; within the same atomic transaction, `queued → running`, `attempts = attempts + 1`, write `worker_id`, and on first claim write `started_at=CURRENT_TIMESTAMP`;
- mark done/failed: write `finished_at=CURRENT_TIMESTAMP`;
- In this plan, `lease_expires_at` and `heartbeat_at` stay null;
- Implementing stale recovery, a heartbeat loop, automatic retry or an explicit retry endpoint is not allowed in this plan;
- The worker id uses the in-process constant `f"{socket.gethostname()}:{os.getpid()}"`;
- Legacy row migration defaults: attempts `0`, max_attempts `1`, other new columns null; never guess historical attempts/timestamps;
- Migration must go `0 → 1` via `PRAGMA user_version`: in one transaction, add `cm_per_360`, `fov` and the columns added in this section, and only after all succeed execute `PRAGMA user_version = 1` and commit; when the version is higher than `1`, fail safely and never silently downgrade.

The API `SessionStatus` keeps the top-level `status`, and adds and always returns the following fields; do not change them into a nested JobState envelope on your own:

```text
created_at: string
attempts: int
max_attempts: int
worker_id: string | null
started_at: string | null
finished_at: string | null
```

`lease_expires_at` / `heartbeat_at` are not exposed to the frontend for now; they are left for the worker recovery plan.

## 7. Compatibility matrix

| Stored row | DB read | API result/error | DB rewrite |
|---|---|---|---|
| v1 result + Error v1 JSON in `sessions.error` | validate named versions | v1 | no |
| legacy report dict | wrap as AnalysisResult v1 | v1 | no |
| unknown `schema_version` | raise `UnsupportedContractVersion` | request fails clearly; log version | no |
| legacy string error | wrap as Error v1 | Error v1 | no |
| null result/error | keep null | null | no |
| malformed JSON text | keep the existing safe degradation to null, and record a warning log | null | no |

Legacy report shape:

```json
{
  "diagnosis": {},
  "figures": {},
  "narration": null,
  "notes": [],
  "timeline": []
}
```

Legacy adapter:

- diagnosis/figures/timeline go into `deterministic`;
- When narration is a non-empty string it goes into `narration.text` with status=`available`; otherwise text=null, status=`not_requested`; never guess historical provider failures;
- notes are kept;
- `artifact_manifest` uses `artifact_manifest.v1` + empty inputs/outputs (legacy does not reverse-derive a long-term contract from absolute paths);
- Input parameters are read from the session row's `cm_per_360` / `fov`;
- created/completed are converted from the row's `created_at` / `updated_at`; null if missing;
- `schema_version="analysis_result.v1"`;
- `analysis_version="legacy_unversioned"`;
- `summary_type="flicking"`.

## 8. Consumer adapter — pages are not allowed to interpret the envelope on their own

### Python

`webapp/backend/contracts.py` provides a single helper:

```python
analysis_result_to_coach_report(result_v1) -> dict
```

Returns the existing internal shape:

```json
{
  "diagnosis": {},
  "figures": {},
  "narration": null,
  "notes": [],
  "timeline": []
}
```

The chat/timeline in `routes.py` first call this helper, then continue with the existing internal logic.

### TypeScript

`webapp/frontend/lib/contracts.ts` provides:

```ts
analysisResultToCoachReport(result: AnalysisResultV1): CoachReport
```

- diagnosis/figures come from `deterministic`;
- narration comes from `narration.text`;
- notes come from the top level;
- pages must not duplicate this mapping.

## 9. Out of scope — implementing these along the way is forbidden

- Full lease / heartbeat / stale recovery / retry;
- Splitting `jobs` and `sessions` into separate tables;
- History list, details, trends, deletion;
- Full JSONL → SQLite import;
- `sessions/<id>/` workspace file migration;
- Retention default days, orphan scan, quota, low-disk protection;
- auth, JWT, SSO, VPN, trusted proxies;
- Desktop shell/sidecar, cloud sync;
- Real capture of provider/model/usage;
- Schema-generated TypeScript toolchain;
- Domain Core metrics, diagnosis, profile, prescription refactoring;
- Opening up tracking in the product;
- Manifest-ification of `/video`;
- Global HTTP error protocol;
- New third-party dependencies;
- UI visual redesign.

## 10. Task 1 — Python contract module + contract tests

### Goal

First establish the pure contract and adapter, without wiring up worker/DB/API.

### Allowed files

- Create: `webapp/backend/contracts.py`
- Create: `webapp/tests/test_contracts.py`

### Tests first

You must first create the following exact test names and confirm that at least one fails due to the missing implementation:

```text
test_build_analysis_result_v1_exact_shape
test_non_finite_numbers_become_null_with_issue_paths
test_dump_contract_json_rejects_remaining_non_json_values
test_legacy_report_is_wrapped_without_db_rewrite
test_unknown_schema_version_is_rejected
test_analysis_result_to_coach_report_restores_internal_shape
test_build_artifact_manifest_does_not_expose_paths
test_build_artifact_manifest_marks_missing_input
test_narration_status_must_match_text
test_legacy_error_is_wrapped_as_safe_error_v1
```

### Required public API

`contracts.py` must export the following constants and public API; a single ambiguous `SCHEMA_VERSION` must not be used in place of multiple named versions:

```python
ANALYSIS_RESULT_SCHEMA_VERSION = "analysis_result.v1"
ANALYSIS_VERSION = "flicking_fair_summary.v1"
LEGACY_ANALYSIS_VERSION = "legacy_unversioned"
SUMMARY_TYPE = "flicking"
ARTIFACT_MANIFEST_SCHEMA_VERSION = "artifact_manifest.v1"
ERROR_SCHEMA_VERSION = "error.v1"

class UnsupportedContractVersion(ValueError): ...

def normalize_json_value(value, *, path: str = "$") -> tuple[object, list[dict]]: ...

def build_artifact_manifest_v1(
    *, video_path: str | None, csv_path: str | None, created_at: str | None,
) -> dict: ...

def build_analysis_result_v1(
    *, report: dict, timeline: list[dict], narration_status: str,
    cm_per_360: float | None, fov: float | None,
    artifact_manifest: dict, created_at: str, completed_at: str,
) -> dict: ...

def coerce_analysis_result_v1(
    stored_result: dict | None, *, cm_per_360: float | None = None,
    fov: float | None = None, created_at: str | None = None,
    updated_at: str | None = None,
) -> dict | None: ...

def dump_contract_json(value: object) -> str: ...
def analysis_result_to_coach_report(result_v1: dict) -> dict: ...

def build_error_v1(
    *, category: str, code: str, message: str, retryable: bool,
    trace_id: str | None, details: object | None = None,
) -> dict: ...

def coerce_error_v1(stored_error: str | dict | None) -> dict | None: ...
```

Private helpers used only within the module may be added; public parameters and return semantics must not be changed unilaterally. If the Python version does not support the above annotation syntax, stop and report; do not silently change the contract.

### Verification

```bash
.venv/bin/python -m pytest webapp/tests/test_contracts.py -q
```

### Acceptance checklist

- [ ] exact shape fully matches §6;
- [ ] all NaN/Infinity are converted to null with the exact path recorded;
- [ ] `allow_nan=False`;
- [ ] legacy adapter does not write to the DB;
- [ ] unknown version is explicitly rejected;
- [ ] artifacts have no path;
- [ ] only Allowed files are modified.

### Stop conditions

- The project's Pydantic/stdlib capabilities are insufficient and a new dependency is required;
- The current stored result is found not to be the §7 legacy shape;
- It cannot be implemented without modifying Domain Core;
- Test requirements conflict with the current Python version.

If any of these occurs: stop and report; do not expand the file scope.

## 11. Task 2 — Worker writes AnalysisResult v1

### Depends on

Task 1 has passed and been approved in review.

### Allowed files

- Modify: `webapp/backend/worker.py`
- Modify: `webapp/backend/queue.py`
- Modify: `webapp/tests/test_worker.py`
- Modify: `webapp/tests/test_queue.py`

### Tests first

Add/update tests, precisely covering:

```text
test_process_one_happy_path_writes_analysis_result_v1
test_process_one_over_budget_keeps_v1_narration_null
test_process_one_normalizes_non_finite_values_before_persisting
test_mark_done_uses_strict_json_serialization
```

### Implementation steps

1. `run_report()` still returns the old internal CoachReport dict; Domain Core is not modified;
2. After `process_one()` builds the timeline, it calls the Task 1 helper to create the v1 envelope;
3. `summary_type` is explicitly fixed to `flicking` and must not rely on the `build_report` heuristic;
4. created_at/input/path are taken from the claimed session row; completed_at is generated upon completion;
5. The worker explicitly computes narration status per §6.3: budget skipped = `not_requested`, backend load/generation failure = `unavailable`, non-empty text = `available`;
6. The artifact manifest is built per §6.4;
7. `queue.mark_done()` uses `dump_contract_json()` or an equivalent strict path;
8. Do not change budget behavior, LLM degradation behavior, or post-success file retention behavior.

### Verification

```bash
.venv/bin/python -m pytest webapp/tests/test_contracts.py webapp/tests/test_worker.py webapp/tests/test_queue.py -q
```

### Acceptance checklist

- [ ] newly written results are always v1;
- [ ] narration status is consistent with the budget/backend/text paths, and provider/model/usage are not guessed;
- [ ] timeline is located under deterministic;
- [ ] DB JSON contains no NaN/Infinity tokens;
- [ ] the two input artifacts contain no path;
- [ ] only Allowed files are modified.

### Stop conditions

- Modifying `kovaak_tracker/` is required;
- Changing report fields or analysis algorithms is required;
- Reading the full video to compute a checksum for artifacts is required;
- Implementing a file move/delete policy is required.

## 12. Task 3 — DB JobState foundation + Error v1

### Depends on

Task 1 and Task 2 have passed and been approved in review. Must not modify `queue.py` / `worker.py` in parallel with Task 2.

### Allowed files

- Modify: `webapp/backend/db.py`
- Modify: `webapp/backend/queue.py`
- Modify: `webapp/backend/worker.py`
- Modify: `webapp/tests/test_db.py`
- Modify: `webapp/tests/test_queue.py`
- Modify: `webapp/tests/test_worker.py`

### Tests first

```text
test_init_schema_migrates_v0_to_v1_transactionally
test_init_schema_rejects_newer_user_version
test_enqueue_initializes_attempt_defaults
test_claim_next_increments_attempt_and_records_worker
test_claim_next_skips_exhausted_job
test_mark_done_records_finished_at
test_mark_failed_writes_error_v1_without_exception_details
test_get_session_wraps_legacy_string_error
```

### Implementation steps

1. Add the §6.6 columns to the fresh schema;
2. Fold the existing additive helpers into an explicit `0 → 1` migration: in the same transaction, backfill `cm_per_360`, `fov` and the §6.6 columns, and only set `PRAGMA user_version = 1` after all succeed; do not introduce an external framework;
3. When `PRAGMA user_version > 1`, raise an explicit error; repeated `init_schema()` calls no longer re-run the migration;
4. `claim_next(worker_id)` updates attempt/worker/start within the existing `BEGIN IMMEDIATE` transaction and skips exhausted rows;
5. The worker defines a single process-level `WORKER_ID` and passes it in;
6. The worker's top-level exception produces an Error v1; the log records the full exception using the same trace id;
7. `mark_failed()` writes the existing `sessions.error` using strict JSON; do not add `error_json`;
8. `get_session()` performs read-time coerce on Error v1 JSON / legacy strings;
9. Do not implement lease, heartbeat or retry.

### Verification

```bash
.venv/bin/python -m pytest webapp/tests/test_db.py webapp/tests/test_queue.py webapp/tests/test_worker.py -q
```

### Acceptance checklist

- [ ] migration `0 → 1` is transactional, init is repeatable, and future versions are rejected;
- [ ] claim remains oldest queued + atomic;
- [ ] attempt is incremented only on claim;
- [ ] worker id format is fixed;
- [ ] API-safe message does not contain the original exception;
- [ ] legacy errors are readable;
- [ ] lease/heartbeat remain empty;
- [ ] only Allowed files are modified.

### Stop conditions

- The existing DB contains same-named columns/different semantics not covered by this plan;
- The SQLite migration requires destructively rebuilding tables;
- Atomic claim cannot be preserved within the existing transaction;
- Tests can only pass if retry/recovery is implemented.

## 13. Task 4 — API, backend consumers and legacy read path

### Depends on

Tasks 1–3 have passed and been approved in review.

### Allowed files

- Modify: `webapp/backend/schemas.py`
- Modify: `webapp/backend/routes.py`
- Modify: `webapp/backend/queue.py`
- Modify: `webapp/tests/test_routes.py`
- Modify: `webapp/tests/test_routes_chat.py`
- Modify: `webapp/tests/test_routes_coach.py`
- Modify: `webapp/tests/test_e2e.py`

### Tests first

```text
test_get_session_returns_v1_result_for_new_row
test_get_session_wraps_legacy_result_as_v1
test_get_session_returns_error_v1
test_chat_accepts_v1_result_via_contract_adapter
test_timeline_accepts_v1_result_via_contract_adapter
test_session_status_exposes_job_state_foundation_fields
```

### Implementation steps

1. Pydantic schemas explicitly describe AnalysisResult/Error, no longer using bare `dict`/`str`;
2. `queue.get_session()` hands the parsed row to contract coerce;
3. `/sessions/{id}` always returns v1 result/error;
4. chat and timeline call the single Python adapter to obtain the old internal view;
5. Do not modify the chat agent, timeline event schema or video endpoint;
6. Legacy row tests must verify by directly inserting legacy JSON; mocking only the adapter is not allowed.

### Verification

```bash
.venv/bin/python -m pytest webapp/tests -q
```

### Acceptance checklist

- [ ] API does not return dual shapes;
- [ ] legacy DB rows are usable without write-back;
- [ ] chat/timeline do not parse v1 fields directly;
- [ ] unknown schema version fails clearly and is logged;
- [ ] `created_at` and attempt/worker/start/finish fields are always present, with times converted to wire UTC format;
- [ ] video endpoint behavior is unchanged;
- [ ] only Allowed files are modified.

### Stop conditions

- There are still unlisted direct reads of result by API consumers;
- Modifying chat/domain algorithms is required;
- Bulk migration of user data is required;
- Pydantic response validation conflicts with the exact contract and cannot be resolved within Allowed files.

## 14. Task 5 — TypeScript contract + frontend consumers

### Depends on

The Task 4 API shape has been fixed and passed tests.

### Allowed files

- Modify: `webapp/frontend/lib/types.ts`
- Modify: `webapp/frontend/lib/api.ts`
- Create: `webapp/frontend/lib/contracts.ts`
- Modify: `webapp/frontend/app/sessions/[id]/report/page.tsx`
- Modify: `webapp/frontend/app/sessions/[id]/coach/page.tsx`
- Modify: `webapp/frontend/app/sessions/[id]/page.tsx`

If the repo already has a frontend test baseline before execution, a corresponding `lib/contracts.test.ts` may be added with approval from the architecture owner; without approval, do not install dependencies or modify `package.json`.

### Exact TypeScript types

Must add:

```ts
export type AnalysisSchemaVersion = "analysis_result.v1";
export type AnalysisVersion = "flicking_fair_summary.v1" | "legacy_unversioned";
export type AnalysisSummaryType = "flicking";
export type ArtifactManifestSchemaVersion = "artifact_manifest.v1";
export type ErrorSchemaVersion = "error.v1";
export type ErrorCategory =
  | "input_validation"
  | "local_cv_runtime"
  | "llm_provider"
  | "network_cloud"
  | "storage_disk"
  | "internal_unknown";
export type NarrationStatus = "available" | "unavailable" | "not_requested";
export type ArtifactStatus = "available" | "missing" | "deleted";
```

And define the following named interfaces for all objects in §6: `NarrationMetadataV1`, `ArtifactEntryV1`, `ArtifactManifestV1`, `NormalizationIssueV1`, `AnalysisResultV1`, `ErrorV1`. Do not change `artifact_manifest` back to an array.

`SessionStatus` keeps the existing `id/status/llm_cost_cny`, and is changed exactly to:

```ts
result: AnalysisResultV1 | null;
error: ErrorV1 | null;
created_at: string;
attempts: number;
max_attempts: number;
worker_id: string | null;
started_at: string | null;
finished_at: string | null;
```

### Implementation steps

1. Keep the existing `CoachReport` as the UI view model, not disguised as the wire model;
2. Convert AnalysisResult v1 to CoachReport in the single adapter;
3. The report/coach pages only call the adapter;
4. The processing/report error UI displays `status.error?.message`;
5. Update the old CoachReport comment in `lib/api.ts` to make clear that `result` is AnalysisResult v1; do not change the `apiError()` behavior for FastAPI non-2xx responses;
6. Do not modify the visual hierarchy, or interactions or navigation beyond copy;
7. Do not add a TypeScript union for the legacy shape; legacy is already unified by the API.

### Verification

```bash
cd webapp/frontend && npm run build
```

If the repo already has a test script that requires no dependency installation, also run the corresponding tests; otherwise report "Frontend unit tests not run: the current Task forbids adding test dependencies".

### Acceptance checklist

- [ ] wire model and UI model are clearly separated;
- [ ] pages do not duplicate the mapping;
- [ ] error reads `.message`;
- [ ] no legacy union/any fallback;
- [ ] build passes;
- [ ] only Allowed files are modified.

### Stop conditions

- The current API's actual response is inconsistent with Task 4;
- Modifying `package.json` or installing dependencies is required;
- More frontend result/error consumers are discovered;
- A visual refactor is required to adapt.

## 15. Task 6 — Contract integration gate

### Depends on

Tasks 1–5 are all complete and each reviewed.

### Allowed files

By default, do not modify business code. Only fixes for omissions directly caused by this plan's contract migration, and explicitly approved by the architecture owner, are allowed.

### Required checks

```bash
.venv/bin/python -m pytest webapp/tests -q
.venv/bin/python -m pytest tests -q
cd webapp/frontend && npm run build
```

Then run static searches:

```bash
rg -n 'result\.diagnosis|result\.figures|result\.narration|result\.timeline' webapp/backend webapp/frontend
rg -n 'error: Optional\[str\]|error: string \| null' webapp/backend webapp/frontend
rg -n 'json\.dumps\(' webapp/backend/queue.py webapp/backend/contracts.py
rg -n 'error_json|schema_version = "1.0"|max_attempts.*DEFAULT 3' webapp docs/superpowers/plans/2026-07-10-p0-runtime-contracts.md
```

Expected:

- The first must not find any old wire-shape reads that bypass the adapter;
- The second must not find the old SessionStatus string error;
- For the third, all result/error contract persistence paths can be proven to use `allow_nan=False`;
- The fourth must not find the parallel error column, generic version string or fake 3-retry default that this plan has forbidden.

### Acceptance checklist

- [x] backend tests all green: 102 passed, 1 skipped;
- [x] core tests all green: 116 passed;
- [x] frontend build all green;
- [x] legacy result/error integration tests exist and pass;
- [x] this acceptance did not modify `output/`; pre-existing tracked output changes in the working tree were preserved;
- [x] `git diff --check -- CLAUDE.md docs` passes; the full working-tree check only hits the trailing blank line at `webapp/tests/test_queue.py:377` that existed before acceptance; no out-of-scope modifications were made this time.

> Acceptance note: legacy wire-shape reads hit only the single frontend adapter; strict JSON writes use `allow_nan=False`. The `max_attempts DEFAULT 3` hit by static search comes from the worker recovery plan that was approved and completed afterward, and is not an omission of this contract migration.

## 16. Rollback

This plan does no bulk DB write-back, so the rollback principles are:

- After a code rollback, the old code cannot understand v1 results; therefore, before any deployment rollback, a read adapter supporting v1 must be retained, or new rows that exist only in the development environment must be explicitly discarded;
- Never flatten a v1 envelope into a legacy report via manual SQL;
- Newly added columns may remain in SQLite, and old code will ignore them; do not DROP COLUMN;
- If a Task has not yet been merged, roll back only that Task's own changes, and do not overwrite the user's existing modifications.

## 17. Required completion report for every Task

After completing a single Task, the executing model must stop and return a report in the following format:

```markdown
## Task completed
- Task: <number + name>
- Changed files: <exact list>
- Contract decisions made: none / <must be none unless plan explicitly allowed>

## Verification
- `<command>`: PASS/FAIL
- `<command not run>`: NOT RUN — <reason>

## Acceptance checklist
- [x] ...
- [ ] ... — <why>

## Deviations / risks
- none / <exact mismatch>

## Workspace
- Pre-existing changes preserved: yes/no
- `git status --short`: <paste relevant output>
```

It is forbidden to use "also finished the next Task along the way", "made some improvements", or "mostly works" as a completion report.

## 18. Global stop conditions

If any of the following occurs, you must stop and request a ruling from a stronger model:

- This document is inconsistent with the facts of the current code;
- Files outside Allowed files need to be modified;
- New schema fields, enums, default values, or migration semantics need to be chosen;
- A third stored result/error shape needs to be supported;
- Existing data needs to be deleted, renamed, or bulk-migrated;
- Getting tests to pass requires expanding product scope or changing the Domain Core;
- A security, privacy, or data-loss risk is discovered;
- Changes in the user's workspace conflict with the Task;
- A specified verification command cannot be run.

When stopping, report only: the factual discrepancy, the affected Task, and at most two alternative options with their costs. Never make the choice yourself.
