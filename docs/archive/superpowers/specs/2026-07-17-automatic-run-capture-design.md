# Automatic KovaaK Run Capture — Design Contract

> Status: active
> Purpose: Freeze the product/system contract for Desktop automatic capture, post-hoc Run splitting, pre-analysis selection, manual fallback, and local storage management.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md)
> Related contracts: [`2026-07-13-kovaak-run-trace-lifecycle-design.md`](2026-07-13-kovaak-run-trace-lifecycle-design.md), [`2026-07-13-analysis-evidence-coach-context-design.md`](2026-07-13-analysis-evidence-coach-context-design.md)

## 1. Scope and Factual Premises

This spec defines only:

- The unified main path for Windows Desktop automatic capture of Raw Input and a hardware-encoded replay buffer of the KovaaK window;
- Post-hoc Challenge windowing and independent Run finalization after Stats / Performance arrive;
- Product states for single-run, multi-run, and unselected Runs;
- Readiness and evidence selection before Analysis creation;
- The independent manual `MP4 + Stats CSV` fallback;
- Storage usage of Run-owned evidence and the boundaries of user manual management.

This spec does not define:

- Real-time KovaaK Challenge start/end hooks;
- Exact database schema, migration, API payload, or file codec;
- Specific vendor SDK, codec/profile, bitrate, GOP, muxer, or pixel-level overlay design;
- Automatic quota, TTL, oldest-first cleanup, remote backup, or cloud sync;
- Implementation Tasks, Allowed files, or work authorization.

The current factual premise is: Aiming Cookie can detect the KovaaK process and watch Stats / Performance files, but has no reliable real-time Challenge start/end events; the countdown can be disabled by the user and cannot be a source of correctness either. Stats / Performance arrive after the Challenge ends and provide the source records needed to construct the canonical wall window; the Stats time-of-day on its own is only an observation and cannot fabricate UTC or form a `CanonicalTimeWindow` by itself. Therefore automatic capture must adopt "continuous Raw + hardware-encoded replay buffer within the process gate, post-hoc windowing after files arrive", and must not misrepresent process presence or visual cues as a Challenge being in progress.

## 2. Product Main Path and Minimum Analysis Conditions

The official Desktop main path is:

```text
User enables automatic capture
  → KovaaK process appears
  → Simultaneously capture Raw Input + a bounded hardware-encoded replay buffer of the KovaaK window only
  → Stats / Performance arrive
  → Generate one independent Run per Challenge time window
  → User switches back to Aiming Cookie
  → Single run: confirm / multiple runs: select one Run
  → Click "Start Analysis"
```

The goal of automatic capture is to obtain `Stats + Performance + Raw + MP4` for every Run whenever possible, but the unified minimum condition for Analysis is frozen as:

```text
Stats AND (MP4 OR (Raw + Performance))
```

Where:

- `Stats` provides shot, hit, kill, scenario, and result events, and is a required source for all modes;
- `Performance` provides the Challenge time window and automatic pairing anchor;
- `Raw` provides real `dx/dy`, timestamps, and mouse buttons, supporting both movement traces and click information;
- `MP4` provides visual traces, playback, time localization, and intuitive Coach explanations, but does not contain reliable real click events;
- Automatically captured MP4 must already be split and aligned to the same Run; in manual fallback, the MP4 is explicitly selected by the user as the recording of that Challenge.

### Current Coach Run analysis gate

The new Coach Run path accepts only the `multimodal` contract and requires all
of `Stats + Performance (.perf) + Raw Input + managed MP4 + canonical window`
before enqueue. The source validator returns stable missing-source codes and a
bounded public summary without paths or raw evidence. Missing sources leave a
retained pending/incomplete Run and do not trigger either legacy fallback.

The following mode table is retained for historical records and compatibility
reading; it is not a mode selector for newly created Coach Run Analysis.

The three Analysis modes remain unchanged:

| Mode | Evidence | Computation and explanation boundaries |
|---|---|---|
| input-native Preview / Experimental | Stats + Performance + Raw | Kinematics and click facts come from Raw; analysis is still possible without MP4, but there is no visual playback or timestamped explanation |
| multimodal | Stats + Performance + Raw + MP4 | Input kinematics are computed only from Raw; MP4 is used only for playback, visual localization, and intuitive Coach explanations, and timelines must be aligned |
| video-fallback | Stats + MP4 | Uses the existing video trace + Stats click/hit information; does not pretend to have Raw provenance |

If Stats is missing, or neither Raw nor MP4 is available, the Run cannot create an Analysis. It can still be retained as a partial capture record showing the specific missing reasons.

Automatic capture and post-processing uniformly use `time_alignment.v2`: Stats `Challenge Start` provides a Challenge-relative millisecond anchor, and Performance provides second-level date identity; only when a trusted mapping holds for both is a `CanonicalTimeWindow` formed for Raw/MP4 alignment. When Stats time-of-day exists alone it must not be written as UTC; in this case source observations and partial/unavailable diagnostics may still be retained, but cross-source canonical alignment must not be claimed. The window is `[start_ms, end_ms)`; timed windows use `time_limit / timescale + pause_duration`, with trusted termination events taking precedence. The Raw ACRI v1 byte format remains compatible; QPC/UTC-related metadata serves only as capture-boundary provenance and cannot replace the product timeline.

v1 automatic capture only guarantees complete evidence for `challenge_wall_elapsed_ms <= 300_000`, and applies only to normal/timescale-only Challenges with `Pause Count = 0`. When `Pause Count > 0` is detected, the paused run fails closed: no permanent MP4 is generated, Raw/Performance during the pause are not marked as canonical aligned, and the Run can only enter an explicit partial / unavailable state while retaining diagnosable evidence. Stats `Pause Duration` may still serve as a diagnostic field, but without a proven millisecond-level pause wall duration source it cannot restore the canonical end. Exceeding 300 seconds, long interruptions, minimization, or any buffer coverage gap must never be papered over by frame interpolation, guessing, or adjacent segments to fabricate complete Raw / MP4. Visual countdowns, HUD, and results screens can only help diagnose or optimize; they cannot determine retention boundaries.

Each automatic capture source must save its own `capture_clock` sidecar metadata at session start: `utc_epoch_ms`, `monotonic_elapsed_ns`, `clock_source`, and `timebase_version`. The new `captureClock` in the Raw Input status provides this metadata for the Raw source; the subsequent WGC/MP4 boundary must save the corresponding capture clock and MP4 PTS. The Raw/WGC/MP4 validation bundle must retain all of this metadata in order to compute offset, drift, monotonicity, and frame-drop impact; without bundle evidence, cross-source alignment must not be claimed.

### 2.1 Raw Input 1000 Hz canonical normalization

- Aiming Cookie does not change or configure the mouse hardware polling rate; the Windows native layer still receives the Raw Input reports actually produced by the device;
- The canonical motion time granularity is fixed at integer milliseconds. Within the same `timestamp_ms`, `dx` and `dy` of all motion reports are summed separately, and at most one motion record is output only when the net delta is non-zero; therefore the motion sequence is at most 1000 Hz and no zero-filled samples are generated;
- Press and release edges of the left/right/middle buttons are not subject to the motion cap. Edges are retained in receive order as state records with `dx = 0, dy = 0`; motion records and button records in the same millisecond jointly only promise millisecond-level timing and do not claim sub-millisecond ordering;
- Normalization preserves per-millisecond X/Y net displacement and button edges, but intentionally discards sub-millisecond path shape; therefore the normalized trace must never be used as evidence of hardware polling rate, sub-millisecond jitter, or sub-millisecond direction reversals;
- New snapshots use `ACRI v2`; `ACRI v1` remains read-only compatible. Before continuing to use an existing rolling v1 snapshot, it must be deterministically migrated under the same rules and atomically written as v2, preserving per-millisecond X/Y net displacement, button edges, and edge order; mixing in unlabeled semantics is forbidden;
- 1 ms aggregation must sit before the bounded queue; barrier, KovaaK process gate closure, and orderly shutdown must first flush the current incomplete time bucket. Real queue overflow is still recorded as coverage loss and the finalizer fails closed; intentional 1 ms normalization must not be counted as dropped points;
- Displacement summation must use checked intermediate integers and fail closed when exceeding the ACRI `i32` range; it must never wrap or saturate and then masquerade as a complete record.

## 3. Capture Coordinator

Capture Coordinator is a Desktop local capability, not an Analysis job. It expresses at least the following states:

```text
disabled | waiting_for_kovaak | capturing | finalizing | ready | degraded | error
```

Rules:

1. Automatic capture must be explicitly enabled by the user; Raw Input continues to adhere to Windows-only, relative input, local storage, and the KovaaK process gate;
2. After the process appears, continuous Raw capture begins, and a bounded encoded-video replay buffer covering the most recent 300 seconds of wall time is maintained; new data overwrites the oldest transient data; after the process exits, new data stops being received and finalization begins; it must not claim to know Challenge start/end in real time;
3. Screen recording may only capture the KovaaK application window, never the full desktop, other application windows, or notifications;
4. WGC surface, color conversion, and encoding must preferably stay on the same GPU adapter; when hardware encoding is unavailable or mismatched, video degrades independently, and a sustained CPU fallback must never be silently used in a way that affects Raw Input;
5. Raw and encoded-video packets use an alignable time base and retain enough timing information to verify, after the fact, coverage of the entire canonical Challenge window;
6. Stats / Performance may arrive late; the finalizer must wait for stable files and complete the Run idempotently, and saving the Run-owned MP4 must not stop or clear the replay buffer that is serving the next run;
7. Capture Coordinator does not automatically create Analysis tasks. Only after the user explicitly clicks "Start Analysis" does the selected Run enter Tasks;
8. A low-distraction tray/overlay status may be provided, expressing at least standby, capturing, processing, done, and failed; by default it must not steal focus, and the user can turn off the status overlay in Settings;
9. A capture error affects only the corresponding evidence. If Raw fails but MP4 + Stats are available, video-fallback is still possible; if recording fails but Raw + Performance + Stats are available, input-native is still possible.

## 4. Run Finalizer and Consecutive Runs

The Run Finalizer uses stable Stats / Performance source identity and the canonical Challenge window formed through a trusted mapping to split the continuous capture stream into independent Runs:

```text
One Performance Challenge window
  → one KovaaKRun
  → corresponding Stats / Performance refs
  → Raw trace within the corresponding time window (if any)
  → MP4 within the corresponding time window (if any)
```

Rules:

- Five consecutive runs must produce five independent Runs; they must not be merged into one training session, nor may the user be required to split video manually;
- Repeated observation of the same source revision by the watcher must be idempotent, never creating duplicate Runs or Run-owned evidence;
- When Stats / Performance arrive later, a partial Run may be completed to ready; before completion, it must not be silently paired using guessed filenames or adjacent times;
- Stats time-of-day alone cannot fill in or rewrite the canonical window; without a trusted mapping, source observations and partial/unavailable evidence are retained, and Raw/MP4 are not marked as canonical aligned;
- Automatic MP4 and Raw are both aligned to the same Challenge-relative timeline; if alignment fails for any source, cross-source conclusions are forbidden, but independently valid evidence is retained;
- The finalizer must first prove that the replay buffer / Raw snapshot fully covers `[start_ms, end_ms)`; only normal/timescale-only Challenges with `Pause Count = 0` may produce a permanent Run-owned MP4; paused runs with `Pause Count > 0` fail closed directly, retaining partial/unavailable evidence without claiming canonical Raw/Performance alignment; when exceeding 300 seconds or when a coverage gap exists, Run-owned evidence claiming completeness must likewise not be generated;
- After finalization completes, the Run's analysis state defaults to `pending_analysis`, not queued/running;
- Runs that do not meet the minimum analysis conditions use `incomplete_evidence` or an equivalent explainable state, and do not enter Tasks.

## 5. Selection Rules Before Analysis

After the user switches back from KovaaK to Aiming Cookie, they confirm this Run in the "Pending analysis" area of New Analysis or History:

- Only one analyzable Run was produced this time: that Run is selected by default, but the user must still click "Start analysis" to confirm;
- Two or more analyzable Runs were produced this time: the user must explicitly select one before starting analysis; the first version creates only one Analysis task at a time;
- The other unselected Runs remain `pending_analysis` and go into "Pending analysis" at the top of History;
- Unselected Runs do not enter Tasks, are not automatically analyzed, not automatically merged, and not automatically deleted;
- The user can later select any still-analyzable Run from History; the same Run can have zero to many Analyses, and re-analysis must never silently overwrite old results.

History's fixed organization order is:

1. **Pending analysis**: Runs that meet the minimum conditions and have not yet had an Analysis created;
2. **Training records**: other Run statuses and evidence details;
3. **Analysis records**: queued, running, done, failed and retry attempt.

## 6. Manual fallback

Manual import is a standalone fallback interface and is not mixed with the automatic capture main flow into one complex evidence form.

Rules:

- The user explicitly selects one Challenge MP4 and its corresponding Stats CSV;
- Aiming Cookie must never guess which Stats / Performance file corresponds to a user-selected MP4 based on the MP4 alone;
- Manual fallback does not pretend to have Raw Input, and does not promise to automatically obtain the corresponding Stats / Performance;
- Once `MP4 + Stats` is satisfied, a video-fallback Analysis can be created; Performance can serve as an additional source but is not a required input for this mode;
- The original files of manual sources still belong to the user; if a managed copy is created for an Analysis, it continues to follow the Analysis-owned lifecycle.

## 7. Ownership, Storage Usage and Manual Management

| Object | Ownership | Deletion boundary |
|---|---|---|
| User Stats / Performance source files | Owned by the user | Aiming Cookie does not move, rewrite or delete them |
| Automatic Raw trace | Run-owned managed evidence | Not deleted when an Analysis is deleted; the user can remove it independently in Storage, and Run/Analysis references become unavailable |
| Automatically recorded and cut MP4 | Run-owned managed evidence | Not deleted when an Analysis is deleted; the user can remove it independently in Storage, and video playback and visual references become unavailable |
| User source files of manually imported MP4/Stats | Owned by the user | The app only removes references or its own managed copy, and does not delete the user's original files |
| Analysis inputs/outputs | Analysis-owned | Cleaned up only with the terminal Analysis lifecycle; never spreads to Run-owned evidence |
| Incomplete/unpaired capture data | app-managed recovery data | Must be counted in Storage and the user must be allowed to explicitly discard it; must never be disguised as completed Run evidence |

The first version of Storage in Settings must:

- Display Aiming Cookie's total storage usage;
- Separately display the usage of Run recordings, Raw trace, Analysis artifacts and incomplete capture data;
- Support viewing the size and reference impact of automatic recordings and Raw trace per Run;
- Allow the user to separately manually delete Run-owned MP4, Run-owned Raw trace or incomplete capture data;
- Before deletion, explain which future Analysis modes, playback and Coach/Analysis references will become unavailable;
- After deletion, retain Run metadata, existing Analysis records and the user's source Stats / Performance;
- Not provide silent automatic cleanup, automatic TTL, automatic deletion of the oldest Run, or a vague "clear all data with one click".

The low-level capture buffer continues to follow the bounded transient contract: the encoded-video replay buffer retains the most recent 300 seconds of wall time; Raw's physical retention can be longer, but the integrity guarantee for v1 automatic Runs likewise only covers 300 seconds. These are not Run evidence the user has already obtained, and the oldest transient data may be overwritten. Anything already finalized as Run-owned evidence, or incomplete capture data still marked as recoverable, must never be silently deleted without a user action and an explicit contract.

The precise DB/file atomic ordering, tombstones, failure recovery and concurrent deletion must be frozen tests-first by a subsequent active implementation plan; this spec does not authorize the executor to improvise an implementation.

## 8. Failures and Partial Evidence

Distinguish at least:

- KovaaK process detection unavailable;
- window capture permission / window unavailable;
- Raw Input permission denied / runtime error;
- Stats missing / invalid;
- Performance missing / invalid;
- source pairing conflict;
- Raw / MP4 cut failed;
- hardware encoder unavailable / adapter mismatch;
- capture window exceeded 300 seconds;
- Raw / encoded-video buffer coverage gap;
- timeline alignment partial / failed;
- disk low / capture write failed;
- finalization interrupted / recoverable data present.

Failure presentation must explain: what was retained, what is missing, whether analysis is currently possible, which mode can be used, and what the user's next step is. Raw failure, recording failure, file delay and whole-Analysis failure must never be merged into a single "capture failed".

## 9. Acceptance Criteria

1. With automatic capture enabled, both Raw and a hardware-encoded replay buffer of only the KovaaK window are obtained while the KovaaK process is running;
2. Without relying on a real-time Challenge hook, multiple consecutive runs can be cut into independent Runs after the fact via Stats / Performance;
3. Normal 60-second and timescale-extended `Pause Count = 0` samples are fully covered within 300 seconds and Raw / MP4 are cut on the same wall timeline; paused samples with `Pause Count > 0` must fail closed, generating no permanent MP4 and claiming no canonical Raw/Performance alignment; exceeding 300 seconds or a coverage gap must likewise fail closed;
4. A single run is selected by default and awaits confirmation; multiple runs require selecting one; the remaining Runs are kept as `pending_analysis`;
5. Unselected Runs do not enter Tasks, are not merged, and are not automatically deleted;
6. Analysis readiness strictly follows `Stats AND (MP4 OR (Raw + Performance))`;
7. multimodal uses only Raw to compute input kinematics; MP4 only provides playback, visual localization and intuitive Coach explanations;
8. The manual `MP4 + Stats` fallback is reachable in a standalone interface and does not automatically guess the corresponding CSV;
9. Pending-analysis Runs can be found at the top of History, and any retained Run can still be revisited later;
10. Storage displays categorized usage and is managed manually by the user, with no silent automatic cleanup of Run-owned evidence;
11. Deleting a terminal Analysis does not delete automatic Raw, automatic MP4, Run metadata or user source files;
12. The status overlay does not steal focus and can be closed;
13. The API/UI does not leak absolute paths, raw Raw samples or the content of other application windows.
