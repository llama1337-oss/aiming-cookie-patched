# Analysis Evidence and Coach Context — Design Contract

> Status: active
> Purpose: freeze how KovaaK Run, Raw Input, Performance, Stats and MP4 enter AnalysisResult and Coach.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`../assessments/2026-07-13-reflek-capability-adoption.md`](../assessments/2026-07-13-reflek-capability-adoption.md)
> For capture, windowing and storage ownership of automatic Run-owned MP4, see [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md).

## 1. Analysis modes

| input_mode | Stats | Performance | Raw trace | MP4 | Result boundary |
|---|---|---|---|---|---|
| `input_native` | required for scenario/events | required for v1 trace pairing | required | absent/optional | Input kinematics, event alignment, non-visual diagnosis; if any required source is missing, native is unavailable |
| `multimodal` | required | required for native pairing | required | required | The native result is the primary kinematic fact; MP4 provides intuitive playback, issue localization and verifiable visual evidence; on visual failure, native is retained |
| `video_fallback` | required | optional | not used | required | compatibility fallback: reuses the existing CV kinematics and video evidence; must not generate Raw Input provenance, and is not a long-term primary analysis direction |

`Stats` provides scenario/config/kill facts; in v1, `Performance` provides the Raw Input pairing anchor and performance event facts; a Raw trace without a valid Performance anchor cannot be marked as paired.

Rules:

- multimodal must not let MP4 silently override Raw Input measurement;
- when visual alignment fails, retain the valid native result and mark a warning;
- the presence of MP4 must not be a precondition for successful input-native diagnosis; video processing failure only affects playback/visual evidence availability;
- input-native must not generate target-relative visual measurement;
- video-fallback must not fabricate Raw Input provenance.

## 2. AnalysisRequest v1

```text
schema_version = analysis_request.v1
analysis_type
input_mode
owner/local_profile
kovaak_run_id?
source_snapshot
  stats
  performance
  raw_input_trace
  video
calibration
  cm_per_360
  fov
requested_at
```

The source snapshot is frozen at submission; retries must not silently change the meaning of the analysis because the user's source files were subsequently modified.
If a frozen source is missing, unreadable or has a mismatched fingerprint before the worker consumes it, Analysis must fail with a stable
`input_validation / source_unavailable`, be marked as not retryable against the same snapshot, and prompt the user to re-
submit to establish a new snapshot; error objects and ordinary logs must not contain absolute source file paths or underlying exception text.

When a manual fallback path-based Analysis request carries `video`, the create command must first freeze the user source MP4's
SHA-256 / size / mtime revision, then copy it into the Analysis managed workspace, and before entering the queued
state verify that the managed copy exactly matches that revision. If during copying the source file is missing, unreadable, replaced,
has changed content or mtime, is partially copied, or the target checksum mismatches, it fails closed; subsequent visual processing only
consumes this verified managed copy. `source_snapshot.video` and the artifact manifest retain
fingerprint/checksum, but no public projection, idempotency audit or error message may contain the user source absolute path.

When a run-based Analysis request references an automatically recorded MP4, `source_snapshot.video` must freeze
the Run-owned artifact's stable id, revision/fingerprint and ownership, and must not copy or rewrite it into
an Analysis-owned user source copy; before consumption, that revision must still be verified under the same fail-closed principle.

### Calibration provenance

```text
calibration
  cm_per_360
    value?
    unit = cm_per_360
    provenance = user_input | stats_config | profile_default | unknown
    availability = available | missing | conflicting | invalid
  fov
    value?
    unit = degrees
    provenance = user_input | stats_config | profile_default | unknown
    availability = available | missing | conflicting | invalid
```

Rules:

- raw count path length may be output without calibration, but the unit must be `raw_counts` and must not be written as pixels or physical distance;
- angular metrics must have valid FOV/calibration;
- throughput must have both a reliable target-size source and valid calibration;
- on conflict or absence, output `unavailable` + limitation code; do not silently adopt default values.

API/UI use stable source/artifact references; absolute paths are only allowed to exist in the controlled local storage layer.

## 3. AnalysisResult v2

```text
schema_version = analysis_result.v2
analysis_version
analysis_id
analysis_type
input_mode
owner/local_profile
kovaak_run_ref?
created_at / completed_at
status
input_snapshot
evidence
  sources[]
  alignment
  coverage
  warnings[]
deterministic
  summary
  metrics[]
  diagnosis
  timeline[]
  figures
narration
artifact_manifest
warnings[]
errors[]
normalization_issues[]
```

Terminal persistence must not only verify envelope self-consistency; it must also bind the result to the currently claimed Analysis request:

- `analysis_id = analysis:{session_id}`, and `artifact_manifest.analysis_id` and the unique `analysis_result` owned output use the same reference;
- owner/local profile, `analysis_type`, `input_mode` must match the session request;
- when the session references a Run, `kovaak_run_ref = run:{kovaak_run_id}`; when no Run is referenced, the result must not carry any other Run;
- any binding mismatch must fail closed before writing `done` / result; a structurally valid result from another request must never be attached to the current Analysis.

### Metric provenance

Each key metric contains at least:

```text
key
value
unit
availability
provenance.kind       measured | derived | fused | inferred
provenance.sources[]
metric_version
sample_count?
coverage?
limitations[]
```

`inferred` by default cannot drive formal severity, Coach prescriptions or History comparisons. SPARC must normalize both the magnitude spectrum and the frequency axis of the selected band; using Hz spacing directly would write the sampling timescale into the result. The formula corrections use `native_flicking.sparc.v2` and `flicking_fair_summary.sparc.v2` respectively; old and corrected versions must not enter the same History trend/baseline; before calibration on real product data, v2 must not apply the legacy `-5.0` or draft `-0.5` absolute thresholds.

## 4. Evidence source

```text
source
  raw_input | performance | stats | mp4 | fused
availability
  available | missing | unsupported | unavailable | invalid
role
  kinematics | event_anchor | scenario_config | visual_evidence | cross_validation
artifact_ref?
parser_or_format_version?
alignment
  not_required | aligned | partial | failed | unavailable
warnings[]
```

## 5. TimeAlignment and Timeline

```text
timebase_version = time_alignment.v2
raw_clock_source = system_wall_clock_epoch_ms
anchor_source = performance.challenge_start_utc
offset_ms
guard_before_ms = 0
guard_after_ms = 0
ordered_sequence_key = record_order
coverage_ratio
status = aligned | partial | failed | unavailable
warnings[]
```

- the formula for raw epoch → challenge-relative is `relative_ms = raw_epoch_ms - challenge_start_utc`;
- the canonical timeline is based on challenge-relative milliseconds;
- `frame` is optional only when MP4 exists;
- events indicate their source;
- the input-native timeline does not depend on fps;
- multimodal may add a video anchor, but the original event time is not rewritten;
- the usable metric range for `partial` / `failed` must be explicitly expressed by evidence/metric limitations and must not be guessed by the caller.

### Evidence reference

```text
evidence_reference
  id
  source
  artifact_id?
  challenge_time_range_ms?
  alignment_status
  availability
  local_only
  metric_keys[]?
```

Coach and UI may only reference such stable references, not absolute paths or raw samples.

## 6. Deterministic / experimental boundary

### May enter formal results

- Stats/Performance source facts;
- total kills/shots/hits/accuracy;
- event timeline, valid inter-kill gaps;
- trace point count, duration, coverage, button transitions;
- versioned and validated cumulative trajectory, path length, straightness, velocity, acceleration, movement timing;
- SPARC, linearity, reverse/submovement, deceleration metrics defined in the PRD and validated; currently `submovement_overlap` is only a versioned trough-depth ratio proxy, must carry a non-temporal-overlap limitation, and must not be described as a completed temporal overlap decomposition;
- throughput when the target-size source is reliable.

### Must not enter formal results as facts

- RefleK targetInference;
- overshoot/undershoot distances using the kill endpoint in place of the true target center;
- raw counts named as pixels;
- uncalibrated confidence;
- unvalidated numeric sensitivity recommendations;
- defaulting to `optimal` because no rule matched.

If experimental results are retained, they must:

- have `classification = experimental` or a separate experiment envelope;
- not enter the Coach default context;
- not participate in formal trends and comparisons;
- be explicitly described in the UI as speculation rather than measurement.

## 7. Artifact Manifest v2

```text
schema_version = artifact_manifest.v2
analysis_id
external_inputs[]
owned_outputs[]
```

Each artifact:

```text
id
kind
source
availability
ownership = analysis | kovaak_run | user_source
managed
local_only
status
format/parser version
checksum?
derived_from[]
```

Rules:

- Raw Input trace may only appear in `external_inputs[]`, with `ownership = kovaak_run`;
- automatically recorded MP4 may only appear in `external_inputs[]`, with `ownership = kovaak_run`;
- Analysis must not delete the Run-owned trace or automatic MP4;
- Analysis-owned outputs go into `owned_outputs[]` and are handled per the Analysis lifecycle when a terminal Analysis is deleted;
- user source is owned by the user; Aiming Cookie does not delete it;
- Raw Input trace must be `local_only = true`, with no public URL and no absolute path provided.

SQLite/workspace atomicity and recovery ordering for terminal Analysis are frozen by the active
[`2026-07-16-analysis-deletion-reconciliation-design.md`](2026-07-16-analysis-deletion-reconciliation-design.md)
spec; this spec does not redefine the tombstone or reconciliation state machine.

## 8. Coach Diagnostic Context v1

Coach obtains only the following via an allow-list projection:

```text
schema_version = coach_diagnostic_context.v1
analysis_ref
  analysis_id
  analysis_result_version
  analysis_type
  input_mode
diagnosis
  profile
  issues
  summary
  comparison
  meta
evidence_summary
warnings[]
```

Allowed:

- deterministic diagnosis already seen by the user;
- metric summary + unit + provenance;
- input mode;
- evidence availability, coverage, limitations;
- comparable same-type History trend;
- stable evidence/time-range references.
- complete but field-allow-listed `CanonicalRunFacts`;
- normalized outcome timeline and events paginated via a cursor constrained by the current owner/Analysis/query;
- L2 evidence composed only of allow-listed derived channels and limited by explicit record/byte budgets.

Forbidden:

- raw trace, dx/dy samples, timestamp samples;
- mouse trace path, Stats/Performance absolute path;
- complete raw CSV/performance payload;
- targetInference;
- unvalidated heuristics;
- arbitrary filesystem/shell/network access.

The implementation must be a field allow-list, not passing the complete result first and then deleting sensitive fields.

The exact schema, budgets and cursor contract for the above richer projection are centrally defined by the active
[`2026-07-20-complete-coach-analysis-context-design.md`](2026-07-20-complete-coach-analysis-context-design.md)
spec; this item only removes the prohibitive reading of v1 regarding these typed projections and does not constitute implementation authorization.

### Coach error / limitation shape

```text
warning_or_error
  code
  domain
  retryable
  user_message_key
  evidence_ref?
```

### Comparability predicate

History may compute trends or baselines only when all of the following fields are satisfied:

```text
analysis_type
scenario_identity_version
input_mode
metric_key
metric_version
unit
calibration_compatibility
minimum_evidence_quality
classification = deterministic
```

Otherwise, only "not directly comparable" and the reason may be shown; no fabricated PB, trend or percentage difference is displayed.

## 9. Coach behavior

- Coach may explain deterministic results, compare comparable records and locate evidence;
- Coach must not rewrite the deterministic result;
- when there is no MP4, Coach must know that visual evidence is unavailable;
- when alignment is partial/failed, Coach must narrow the scope of its conclusions;
- once Provider/model/auth/runtime has been selected by the user and is ready, the above safe projection is ordinary Coach context and does not require per-Run consent; if the original Raw trace ever needs to enter the context in the future, a new user confirmation and evidence contract must still be created; this spec does not authorize it.

## 10. Compatibility

- newly written results use `analysis_result.v2`;
- `analysis_result.v1` and legacy remain readable;
- unknown version fails closed;
- v1 reads must not fabricate input mode/provenance and may only mark legacy/unknown;
- the existing video-fallback path must keep regression tests.
- retaining video-fallback is a compatibility requirement and does not mean new features continue to use MP4 as the primary kinematic fact source.

## 11. Required tests

- request/result matrix for the three input modes;
- v1/legacy read compatibility;
- missing/partial/alignment-failed evidence;
- input-native result does not require video/frame;
- multimodal visual failure retains the native summary;
- video-fallback does not produce raw provenance;
- Coach sentinel: raw trace characteristic values do not appear in the Pi payload, Python Agent payload, tool response, stored message or API response;
- no absolute path in result/Coach context;
- inferred/experimental metrics do not participate in formal diagnosis/trend.
