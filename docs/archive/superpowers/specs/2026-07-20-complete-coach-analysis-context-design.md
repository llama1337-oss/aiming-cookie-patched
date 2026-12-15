# Complete Coach Analysis and Evidence Context - Design Contract

> Status: active. This document freezes the local design contract for the complete Coach; implementation still proceeds only through the single Task in the active plan that Diandian has explicitly authorized.
> Purpose: freeze how static/dynamic clicking, tracking and target switching are preprocessed, analyzed, explained, queried, persisted and fed into the training loop once data capture is complete.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md). On 2026-07-20, the complete Coach launch goal, the L0-L3 boundaries and the current/future video capability boundaries confirmed by Diandian were synced to the upstream sources of truth.
> Related contracts: [`2026-07-13-analysis-evidence-coach-context-design.md`](2026-07-13-analysis-evidence-coach-context-design.md), [`2026-07-14-versioned-coach-knowledge-registry-design.md`](2026-07-14-versioned-coach-knowledge-registry-design.md), [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md).

## 1. Goals, Assumptions and Non-Goals

### 1.1 Launch Goals

The product should turn one or more KovaaK Runs into a traceable coaching loop:

```text
Run-owned sources
  -> canonical time/scenario
  -> private signals/events
  -> family-specific analyzers
  -> complete processed event tables + metrics/evidence segments
  -> deterministic candidate observations
  -> bounded Coach context/tools
  -> explanation/prescription
  -> profile/plan/retest
```

The first complete Coach target covers:

- static clicking;
- dynamic clicking;
- continuous tracking, including predictable, reactive and control/smoothness conditions;
- target switching;
- movement aiming provides only outcome-only observations when player movement telemetry is missing, and does not generate movement-mechanics diagnoses.

### 1.2 Fact Boundaries

- Raw Input is a fact about mouse input kinematics, not a fact about target-relative error.
- Stats / Performance are scenario conditions, outcomes and time anchors; they are not per-frame target trajectories.
- MP4 can be converted by a local deterministic preprocessor into target, crosshair, error, events and confidence; CV results are still visual measurements with quality bounds, not unconditional ground truth.
- Coach's data boundary is determined by "whether the model can reliably consume it" and "whether this turn's budget allows it", not by a blanket rule of "whether the data comes from a raw source". Original file carriers and private parser objects are not provided; versioned, typed, field-allow-listed complete Stats/Performance Run facts may be provided.
- After the user enables Coach and selects a Provider, L1-L3 bounded context/tool results may be sent to that Provider as ordinary Coach turn data, without per-Run re-confirmation or an extra privacy Gate. L0 currently not being sent is an engineering boundary of volume, cost and the model consumption contract, not a classification of aim data as highly sensitive data.
- Coach is responsible for the final teaching synthesis: combining complete action-level processed data, supporting evidence, counterexamples, history and knowledge, it re-ranks, retains or rejects the rule layer's candidate observations, and proposes verifiable hypotheses and training plans. Coach must never recompute formal metrics, rewrite measured facts or pass off chat inferences as deterministic results.
- A single Run can surface problems, but physical, visual, cognitive or control mechanisms may only be stated as a plausible mechanism and must not be disguised as measured causation.

### 1.3 Non-Goals

- Do not modify the capture implementation or Run-owned lifecycle of Raw, MP4, Stats or Performance.
- Do not directly mark the old tracking module as a production capability.
- Do not guess the aim family from the scenario name and then produce formal diagnoses.
- Do not give Coach arbitrary SQL, Python, filesystem, artifact path, raw CSV, Raw trace or arbitrary time-range read capabilities.
- Do not automatically generate sensitivity, hardware, physical or medical conclusions from a single analysis.
- Do not freeze the formal frontend layout in this document; local video playback of EvidenceSegment is consumed by the formal frontend plan.

## 2. Current Capabilities and Implementation Gaps

| Layer | Currently available facts | Current gaps |
|---|---|---|
| Raw Input | Millisecond timestamps, `dx/dy`, button state, record order; input velocity, acceleration, path, reversals, submovements and SPARC can be derived | High-polling data may share millisecond timestamps; target, error, lag or hit cause cannot be obtained on its own |
| Stats | scenario/config, shots/hits/misses/kills and run summary; can provide the precise Challenge Start | The precise Stats start has not yet been passed to the current worker analyzer as the canonical window |
| Performance | scenario hash/name, Challenge anchor/profile, sparse changed-metric events and cross-validation of results; officially described as currently ~1 Hz, actual cadence is measured per Run | Not continuous coordinate telemetry; must never be treated as a per-target/per-frame trajectory |
| MP4 | Local 60 FPS window recording, usable for playback and visual preprocessing | The formal worker has no unified target/crosshair signal producer; quality, occlusion and coordinate calibration contracts are not frozen |
| static flicking | The formal worker already has a click-anchored input-native producer, distributions, outliers and deterministic diagnosis | Still needs migration to the unified time, scenario, MetricRecord and EvidenceSegment contracts |
| tracking | Old CV metrics, `advice_tracking.py` and Registry candidate knowledge exist | No formal Run producer, versioned signal/metric contract or production Coach path |
| switching | Some discrete mouse-movement metrics are reusable | No target identity, event model, producer, diagnosis or knowledge/prescription contract |
| Coach | allow-list context, Knowledge Registry, owner-scoped product-command bridge, Training Plan store | Every static flick is already saved as a complete processed event, but the default context has no table catalog, queries lack exact/rank/filter/aggregate/co-occurrence/sequence, and segment comparisons may still reuse whole-run MetricRecords; Coach therefore easily degenerates into a relayer of candidate diagnoses |

Official KovaaK documentation confirms that `.perf` is a performance file generated together with Stats after a Challenge completes, providing the scenario hash, start UTC, profile snapshot and changed metrics, rather than coordinate telemetry; future schemas may add fields, and parsing must fail closed by version. See [Performance Files](https://wiki.kovaaks.com/en/home/KovaaK%27s/PerformanceFiles). Although the scenario editor has information such as aim type, it must not be assumed that these fields already appear in `.perf`; see [Edit Scenario](https://wiki.kovaaks.com/en/home/KovaaK%27s/ScenarioCreation/EditScenario).

## 3. Chosen Architecture

### 3.1 High-Level Data Flow

```text
Stats + Performance + Raw + optional MP4
                    |
                    v
          CanonicalTimeWindow
          ScenarioProfile
                    |
       +------------+-------------------------+
       |                                      |
       v                                      v
CanonicalRunFacts / OutcomeTimeline   private SignalBundle/EventBundle
       |                                      |
       |                                      v
       |                         family-specific analyzer
       |                                      |
       |                  complete ProcessedEventTable
       |                         MetricRecord / EvidenceSegment
       |                                      |
       |                  deterministic candidate diagnosis
       |                                      |
       +-------------------+------------------+
                           v
          default Coach projection + bounded evidence broker
                      v
          Coach explanation and plan
                      |
          profile/history/retest loop
```

### 3.2 Decisions and Trade-offs

| Option | Verdict | Reason |
|---|---|---|
| Compress the complete results into one large summary | Rejected | Low cost, but Coach cannot verify distributions, segments and alternative explanations, and easily degenerates into a mouthpiece |
| Let Coach freely query original carriers, untyped payloads or video | Rejected for v1 | High granularity, but token, parsing reliability, privacy, latency, injection surface and misuse risks are uncontrollable |
| Provide complete normalized Stats/Performance facts within budget | Adopted | These facts are usually limited in volume and semantically clear; preserves information density so Coach can discover conditions and temporal patterns not preset by deterministic summaries |
| Unified evidence contract + specialized analyzers + bounded evidence broker | Adopted | Retains sufficient detail while the deterministic layer controls facts, scope, budget and provenance |
| One generic analyzer handles all aim families | Rejected | clicking, tracking and switching differ in event semantics, applicable metrics and failure modes |

### 3.3 Coach Data Layers

| Layer | Content | Coach permission |
|---|---|---|
| L0 OriginalCarrier | `.perf` protobuf bytes, raw CSV bytes/text, Raw trace, MP4, absolute paths, private parser objects, unknown future fields | Not provided in v1 |
| L1 CanonicalSourceFacts | scenario/config, source quality, outcome totals, Stats events and Performance changed-metric events normalized by versioned parsers | Provided by default or on demand; complete normalized projection allowed |
| L2 DerivedEvidence | Complete ProcessedEventTable, MetricRecord, distributions, EvidenceSegment, SignalWindow, comparisons | Complete table catalog and complete compact index within budget provided by default; all rows reachable via fixed query operations |
| L3 Diagnosis/Plan | candidate issue, mechanism boundary, knowledge, prescription, profile, plan, retest | Provided by default or per task; candidate issues are not unchallengeable measured facts |

"Complete normalized" means all known, safe, allow-listed fields under the current schema/version are retained, with completeness/provenance; it does not mean passing the raw file to Coach in full and then deleting fields, nor does it mean automatically exposing future unknown fields.

Whether L1-L3 enter third-party networks is determined by the Provider/runtime the user has selected; this contract adds no per-Analysis consent state machine. Without a Provider, these structures remain local, and deterministic Analysis/History works normally.

## 4. CanonicalTimeWindow

All sources and analyzers must consume the same time window, which they may not recompute on their own:

```text
canonical_time_window.v1
  run_ref
  canonical_zero = challenge_relative_ms
  start_utc_ms?              # only when a trusted epoch mapping exists
  end_utc_ms?                # exclusive, same availability as start_utc_ms
  duration_ms
  anchor_sources[]
    source_ref
    clock_domain = utc_epoch | local_time_of_day | capture_relative | challenge_relative
    observed_value
    observed_end_value?
    precision_ms
    mapping_ref?
    role = primary | corroborating
  selected_anchor_source
  alignment_version
  coverage_by_source
  status = aligned | partial | failed
  warnings[]
```

Rules:

- Challenge-relative time is uniformly `[0, duration_ms)`; all intervals use half-open intervals.
- The Stats `Challenge Start` is a `HH:MM:SS.mmm` local time-of-day observation with no date or time zone, and cannot generate UTC on its own. Its sub-second precision must be preserved; it may participate in epoch anchor refinement only via Performance UTC, the capture clock or another versioned mapping.
- Performance `challenge_start_utc` is a UTC epoch observation; Stats/Performance identity, date/midnight-crossing and offset conflicts must first pass the mapping/quality Gate, and the time-of-day value must never be directly subtracted from the epoch.
- Without a trusted epoch mapping, Stats kill rows are unwrapped over 24 hours by source order only in the challenge-relative clock; crossing midnight yields a positive relative time but still cannot supply a date, time zone or UTC. Mapping to the Performance epoch requires a separate explicit, versioned local-to-UTC mapping.
- Performance event timestamps must be finite, non-negative source-native float32 seconds. `canonical_time_ms = floor(float32_seconds * 1000 + 0.5)`; the original float32 value and precision are retained together. After quantization only `[0, duration_ms)` is accepted; NaN/Infinity, negative values, values equal to end or out-of-window records go to an explicit error/partial policy and must not be clamped to the boundary.
- Raw, video, Stats events and Performance events are all projected by the same window; no analyzer may maintain its own offset.
- When source coverage is insufficient, retain partial coverage and an explicit limitation; never fake completeness by deleting leading or trailing events.
- A change in the time alignment version invalidates segment, metric and History comparability, and must create a new version of results.

## 5. ScenarioProfile

The scenario name is for display only; stable identity and formal classification are based on the scenario hash and the reviewed Registry:

```text
scenario_profile.v1
  scenario_identity
    scenario_hash
    display_name
    registry_version
    classification_ref
  taxonomy_source = reviewed_registry | official_metadata | unknown
  status = active | superseded | retired
  reviewed_at?
  source_refs[]
  supersedes[]
  aim_family
    = static_clicking
    | dynamic_clicking
    | continuous_tracking
    | target_switching
    | movement_aiming
    | unknown
  subdomains[]
    = precision | speed | smooth | reactive | predictable | control | mixed
  target_motion
    model = static | predictable | reactive | mixed | unknown
    target_count_model = single | sequential | concurrent | unknown
  mechanics
    weapon_model?
    hit_rule?
    target_size_source?
  allowed_analyzers[]
  allowed_metric_families[]
  classification_confidence = confirmed | candidate | unknown
  limitations[]
```

Rules:

- `scenario_hash` is the primary identity for exact same-scenario trends; name variants cannot override hash conflicts.
- The reviewed Registry may be built from official/editor metadata and manual review; name heuristics may only generate candidates pending review.
- When unknown or the hash is unreviewed, Stats outcomes and generic input kinematics may still be produced, but family-specific severity/prescriptions must not be run.
- `classification_ref` must resolve to the registry entry/version, review source and supersession chain in effect at the time; Registry updates do not rewrite historical Analysis.
- The same `scenario_hash` may belong to only one stable `entry_id`; the same entry may retain historical versions, but at most one version may be `active`. Reusing a hash across entries, multiple active versions for the same hash, or duplicate `(entry_id, entry_version)` all fail closed.
- The scenario profile determines "which metrics are meaningful" and cannot be bypassed by Coach or an analyzer.
- Exact scenario trends are kept separate from the cross-scenario skill profile; the latter may only use validated normalized metric families.
- AnalysisRequests already frozen as `analysis_type=flicking` before migration may use the versioned `legacy_static_compatibility`: it retains only the current input-only static metrics/diagnosis, with a classification limitation attached, and cannot generate target-relative or other family claims. Newly created unknown Runs must not automatically take this compatibility path; Task 2 must first cover the hash manifest that the launch explicitly claims to support. A user explicitly declaring "this is static" unlocks at most the input-kinematics description of `user_declared_static_descriptive`, and cannot bypass hash review to produce formal severity, prescriptions, profile contributions, plans or cross-scenario trends.
- `user_declared_static_descriptive` is fixed to `classification_source=user_declaration`, `claim_ceiling=descriptive_only`, `family_analyzer_dispatch=none`; it is not a ScenarioProfile Registry entry and cannot be upgraded by Coach or the worker.

Each entry of the initial-release `launch_scenario_manifest.v1` must contain at least `scenario_hash`, `scenario_profile_ref`, `fixture_ref`, `review_source_ref`, `reviewed_at`, `family_gate_refs[]` and `status = pending_gate | active | retired`, and may connect to the Registry only via hash. `pending_gate` cannot drive a formal analyzer or an external support claim; each initial-release family (static/dynamic/tracking/switching) must have at least one `active` entry that passes the analyzer, knowledge, fixture and any necessary visual-quality Gate before it can be released. Otherwise, the corresponding family can only be `unavailable/outcome_only` in the UI/Coach.

Task 2 allows the production Registry and launch manifest to be empty while there are not yet distributable exact-hash fixtures, review sources and family Gates; an empty set means "no support is claimed for any scenario", not a hash/name fallback. Task 2 must first block new unknown/pending/retired Runs from entering the legacy flicking or any other family analyzer, and may return an explicit transitional `outcome_only` result containing no family metrics, severity or prescriptions; the full Stats outcome, generic input metrics and normalized timeline are taken over by Task 3's unified evidence contract. Real exact-hash assets may only be added after the capture session has been delivered and reviewed.

Run snapshots newly created in Task 2 use `analysis_input_snapshot.v3` and must freeze a complete `scenario_resolution.v1`; a v3 snapshot missing this block is treated as corrupted and fails closed. Only v1/v2 snapshots already persisted before the migration may enter `legacy_static_compatibility` when the resolution is missing, so "missing field" by itself cannot serve indefinitely as a legacy marker.

The semantic boundary of `user_declared_static_descriptive` remains in effect, but its real product input entry point is not to be faked within Task 2; it must be wired in by a later task whose Allowed files include request/route/UI. Until the entry point exists, the worker must not infer a user declaration from `analysis_type`, display name or any other existing field.

## 6. Private SignalBundle and EventBundle

### 6.1 SignalBundle

```text
signal_bundle.v1
  analysis_ref
  canonical_time_window_ref
  visual_quality_profile_ref?
  observed_visual_domain?          # signal_bundle.v1 compatibility slot;
                                   # when visual data exists, stores visual_runtime_selector.v1
  channels[]
    channel_key
    source_refs[]
    coordinate_space
    unit
    sample_rate_semantics
    samples_ref              # local derived artifact, not inline
    coverage
    confidence_summary
    transform_version
    limitations[]
```

Initial channel allow-list:

- `mouse.delta_x/y`, `mouse.position_x/y`, `mouse.speed`, `mouse.acceleration`;
- `crosshair.position_x/y`, `crosshair.velocity_x/y`;
- `target.<track_id>.position_x/y`, velocity, acceleration, visible radius/hitbox;
- `aim_error.x/y/radial`, `aim_error.normalized_radius`;
- `target_relative.crosshair_velocity_projection`;
- `outcome.score_rate`, `outcome.damage_rate`, only when the source actually provides them.

Full samples exist only in Analysis-owned, local-only derived artifacts. They do not enter AnalysisResult JSON, the default Coach context, messages, logs or ordinary APIs; the public boundary exposes only artifact/segment refs and safe summaries.

A visual producer's `confidence` cannot be an uncalibrated free scalar. Each producer/version must be bound to an auditable quality profile; compatibility conditions are declared per source and metric family, and cannot be assumed to all be reported by the capture receipt:

```text
visual_quality_profile.v2
  producer_id / producer_version
  annotation_set_ref / annotation_protocol_version
  coordinate_space
  runtime_selector
    scenario_hash / decoded_resolution
    canonical_video_mapping_version
    stats_fov?                    # only when this profile declares it relevant
  calibration_context
    detector_config_ref / hud_mask_version?
    annotated_map/background/target labels?  # review metadata, not capture facts
  required_selector_keys_by_metric_family
  compatibility_predicate_version
  acceptance_thresholds
    center_error_median / center_error_p95
    radius_or_hitbox_error
    false_positive_rate
    identity_switch_rate
    occlusion_reentry_accuracy
    minimum_coverage
  validated_metric_families[]
  status = accepted | limited | rejected
  limitations[]
```

The runtime selector is constructed from frozen existing Run facts and the local decoder: exact scenario hash, decoded resolution, canonical video mapping version, and the Stats FOV when the profile explicitly declares it relevant. Background, target appearance and HUD labels belong to annotation/profile review metadata; without an independently verifiable classifier, a semantic category must not be guessed from the video. A producer may write numeric quality summaries such as candidate morphology and coverage into the local visual artifact, but must not circularly use them as "the detector proving itself correct". Coach is not required to read this content, and it must not be used to back-derive new capture receipt fields.

A family can be driven only when the compatibility predicate passes for the required keys declared for that metric family and the channel meets the corresponding quality profile. Unknown or mismatched conditions affect only the metric families that truly depend on them; all visual analysis must not be blanket-blocked because of unproven, unnecessary UI/theme labels, nor may the accepted status of another scenario/appearance/profile be carried over. `limited/rejected` can only produce descriptive/experimental or outcome-only results and cannot enter severity, AimingProfile or the training plan. Existing field evidence, rules and usable boundaries are in [`../assessments/2026-07-22-real-run-analysis-capability-audit.md`](../assessments/2026-07-22-real-run-analysis-capability-audit.md).

### 6.2 EventBundle

```text
event_bundle.v1
  events[]
    event_id
    event_kind
    start_ms
    end_ms
    actor_refs[]
    source_refs[]
    confidence
    attributes              # event-kind allow-list only
    limitations[]
  outcome_associations[]
    association_id
    shot_event_ref
    outcome_event_ref?
    target_track_ref?
    weapon_temporal_model = hitscan | projectile | unknown
    association_kind = directly_observed | validated_aligned | inferred
    source_refs[]
    confidence
    availability
    limitations[]
```

`event_bundle.v1` remains read-only compatible for history: although the enum reserves `validated_aligned`,
v1 has no persistable rule binding or per-association validation record, so the validator continues to allow only
`directly_observed` or fail-closed `inferred` states, and `validated_aligned` must not be unlocked by stuffing
an opaque rule ref into `source_refs`.

When Stats outcome, Raw clicks and visual target tracks need to be fused, write a new
`analysis_evidence_artifact.v2`. The published `analysis_evidence_artifact.v1` permanently accepts only
`event_bundle.v1`, and its validator semantics must not be modified to accommodate a new child version. The v2 artifact
keeps v1's top-level fields and can carry both the unmodified visual `event_bundle.v1` and a separate outcome
association `event_bundle.v2`; the store, AnalysisResult contract and Coach evidence broker
dual-read by the outer `schema_version`, and historical artifacts are not migrated.

`event_bundle.v2` keeps v1's event envelope and adds
`outcome_association_rule_bindings[]`. Each binding is a complete copy of the immutable
rule actually used in that computation, with `rule_sha256` computed over the canonical JSON excluding itself; it cannot store only a registry
locator. Each OutcomeAssociation adds a required `validation`: for `directly_observed` /
`inferred` it is `null`; for `validated_aligned` it must be the following exact, replayable object:

```text
outcome_association_validation.v1
  rule_ref                      # versioned immutable rule
  rule_sha256
  scenario_profile_ref
  canonical_time_window_ref
  raw_input_source_ref
  stats_source_ref
  visual_source_ref
  visual_quality_profile_ref
  click_time_ms
  outcome_time_ms
  click_to_outcome_ms
  temporal_candidate_count
  geometric_candidate_count
  stats_kill
    kill_index
    shots
    hits
    overshots
  track_check
    identity_status
    sample_gap_ms
    sample_confidence
    center_distance_px
    effective_radius_px
```

The rule binding's track predicate must store the annotation/quality-profile-calibrated
`hitbox_inset_px`; `effective_radius_px = observed_radius_px - hitbox_inset_px`; the margin must not be
guessed at runtime, nor may the visible radius be treated directly as an error-free hitbox.
The initial rule also fixes `minimum_sample_confidence = 1.0`; validation stores the selected sample's
confidence, and the artifact also requires the confidence summary of the relevant target channels to be 1.0.
Thresholds below 1.0 require a future contract that stores and replays per-sample confidence; the whole-track
average cannot be used in place of the confidence at the click moment.

The `event_bundle.v2` validator must both recompute the persisted binding digest and verify the
rule/scenario/window/source/profile, predicate, candidate counts, time difference and geometric checks in validation. The external
registry determines which active rules new computations may select; historical reads rely on the binding inside the artifact,
and later registry updates or retirements cannot silently rewrite already committed evidence.

The rule registry must bind the exact scenario profile, hitscan temporal model, reviewed
visual-quality profile, allowed timing/sample-gap, target binding predicate, fixture,
annotation and quantified precision/recall/coverage Gate. The only target binding allowed first in v1 is
`one_shot_kill + unique_fixed_aim_overlap + stable_identity`: for the same outcome, the temporal
click candidates and the center-overlapping target candidates must both be exactly 1, and the Stats kill row must explicitly have
`Shots = 1` and `Hits = 1`. Any unmet condition produces an unavailable/inferred association;
nearest target, final accuracy or target disappearance must not be used for disambiguation.

A Stats kill can only establish a `kill` outcome; it cannot be renamed to `hit`, `first_damage` or a per-shot
miss. Switching may use validated kill associations to establish previous/next target identity and the
transition chain, but `first_damage` is available only when the source provides it directly or an independent rule explicitly validates that event.

Allowed core events:

- shared: `shot`, `hit`, `miss`, `kill`, `movement_start/end`, `low_confidence`;
- clicking: `target_available`, `acquire`, `settle`, `click_anchor`;
- tracking: `tracking_episode`, `off_target_start/end`, `reacquired`, `target_change_point`;
- switching: `leave_previous`, `candidate_visible`, `target_selected`, `transition`, `next_target_acquired`, `first_damage`.

When target identity cannot be reliably determined, `target_selected` or a selection error must not be generated; only `unclassified_discrete_acquisition` may be kept.

`shot/hit/miss` may be generated only when the source provides direct records or a versioned, validated association exists. `Shots/Hits` in a Stats kill row are aggregate fields for that kill and cannot be upgraded into per-shot/hit/miss events with fake timestamps.

`.perf` provides sparse metric-change records; the official current description is about 1 Hz, but the actual cadence must be measured per Run and carried with source quality, and the parser must not assume a fixed frequency. These records cannot by themselves establish per-shot, per-damage or per-target associations, and a projectile's fired/hit may not be in the same record. Only `directly_observed` associations or `validated_aligned` associations validated by versioned fixtures/rules can drive target-conditioned claims consistent with their outcome kind; `previous outcome` may consume a validated kill, while `first_damage` still requires first-damage evidence. `inferred`/unavailable can only serve as experimental candidates. Nearest-target guess matching must not be upgraded to a formal association.

#### 6.2.1 ProcessedEventTable

`ProcessedEventTable` is a Coach-ready read-only projection of the EventBundle, not a second independent computation result, nor a Raw sample array. Each analyzer must generate one row per complete analysis unit:

- static clicking: each flick/click;
- dynamic clicking: each acquisition/flick/click together with observable target motion/outcome conditions;
- tracking: each episode, change response, loss/reacquisition, and fixed-length analysis windows declared by the analyzer;
- target switching: each `leave_previous -> transition -> acquire -> settle/fire/first_damage` chain.

```text
processed_event_table.v1
  table_ref
  analysis_ref
  analyzer_ref
  family
  event_kind
  row_count
  completeness = complete | partial | unavailable
  field_catalog[]
    field_key
    role = identity | timing | condition | metric | outcome | quality
    value_type
    unit?
    metric_key?
    metric_version?
    expected_direction?
    limitations[]
  index_fields[]                 # at most 8, for the compact global index; not the only queryable fields
  rows_ref                       # bridge-reachable safe ref, not an arbitrary artifact id
  limitations[]
```

Each row reuses the allow-listed event envelope: `event_id/event_kind/start_ms/end_ms/source_refs/confidence/attributes/limitations`. `attributes` may only contain the typed fields registered for that event kind; field meanings, units and metric versions come from `field_catalog`, and Coach must not be left to guess. In static v1, each flick row keeps at least movement/peak/accel/decel/settle, path/displacement/efficiency/straightness, reverse/correction/submovement, SPARC, quality/confidence/limitations; without visual target facts, target error, overshoot/undershoot or reading causality must not appear.

Information completeness rules:

- The table must cover all units the analyzer actually included in the analysis; it cannot keep only best/typical/worst or only the rows supporting the current issue. When the producer cannot cover them due to quality or capacity, it marks `partial/unavailable` and gives included/excluded counts and limitations; silently sampling and then marking complete is forbidden;
- An EvidenceSegment is an anchor for explanation, signal windows and user video playback, and does not replace the full table. The limit on the number of representative segments does not limit Coach's queries of other processed rows;
- Table rows are an interpreted semantic compression: high-frequency Raw samples are deterministically converted into movement phases, conditions and versioned metrics, but the distribution, order, co-occurrence and counterexample information across movements is still preserved;
- The default context must tell Coach which tables, fields, row counts, completeness and available queries exist. When the budget allows, the full columnar compact index may be inlined; when it does not fit, return the table ref and the full field catalog, and never inline only a few representative rows while claiming the whole run is visible;
- All queries read only registered fields and return provenance/coverage/limitations. Coach must not recompute formal metrics, but may use fixed server-side operations to compare, aggregate and test rule-layer candidate observations.

### 6.3 CanonicalRunFacts and NormalizedOutcomeTimeline

The L1 projection of Stats/Performance uses an independent contract that can be provided to Coach in full:

```text
canonical_run_facts.v1
  analysis_ref
  scenario_profile_ref
  canonical_time_window_ref
  field_registry_version
  source_contracts[]
    source_kind
    source_ref
    parser_version
    source_schema_version?
    recognized_schema_status = recognized | forward_compatible | unrecognized | not_versioned
    unknown_field_observability = none_detected | detected | not_observable
  sections[]
    section_key
    facts
    present_field_keys[]
    source_absent_field_keys[]
    omitted_known_fields[]
      field_key
      reason
    completeness = complete_allowlisted | partial
  outcome_record_sets
    stats_kill_rows_ref?
    performance_metric_changes_ref?
  completeness = complete_allowlisted | partial
  unknown_field_policy = excluded
  limitations[]
```

```text
normalized_outcome_timeline.v1
  analysis_ref
  scope = whole_run | evidence_segment
  segment_ref?
  canonical_time_window_ref
  mode = overview | exact_page
  resolution = deterministic_binned | source_native
  selected_series[]
  overview_series[]?
    metric_key / unit / points[] / source_refs[]
  records[]?
    canonical_time_ms
    source_time
      clock_domain
      value
      unit
      precision
    source_priority
    source_event_index
    values[]
      metric_key
      value
      value_semantics
      unit
    source_refs[]
  event_refs[]
  completeness = complete | paged | downsampled | partial
  next_cursor?
  limitations[]
```

#### 6.3.1 Source Field Registry v1

`source_field_registry.v1` is the single field inventory for L1 completeness. CanonicalRunFacts stores non-repeated Run facts and exact record-set refs; NormalizedOutcomeTimeline / normalized events store repeated records. Together the three cover all safe fields in the Registry, and facts must not be marked as lost just because records are paged separately.

Stats summary (26 currently known fields):

```text
Kills -> outcome_totals.kills : int/count
Deaths -> outcome_totals.deaths : int/count
Fight Time -> outcome_totals.fight_time_s : float/seconds
Time Remaining -> outcome_totals.time_remaining_s : float/seconds
Avg TTK -> outcome_totals.avg_ttk_s : float/seconds
Damage Done -> outcome_totals.damage_done : float/source_damage_unit
Total Overshots -> outcome_totals.overshots : int/count
Damage Taken -> outcome_totals.damage_taken : float/source_damage_unit
Hit Count -> outcome_totals.hits : int/count
Miss Count -> outcome_totals.misses : int/count
Midairs -> outcome_totals.midairs : int/count
Midaired -> outcome_totals.midaired : int/count
Directs -> outcome_totals.directs : int/count
Directed -> outcome_totals.directed : int/count
Reloads -> outcome_totals.reloads : int/count
Distance Traveled -> outcome_totals.distance_traveled : float/source_native
MBS Points -> outcome_totals.mbs_points : float/points
Score -> outcome_totals.score : float/points
Scenario -> scenario.stats_display_name : bounded untrusted string
Hash -> scenario.stats_scenario_hash : validated bounded string
Game Version -> scenario.game_version : bounded untrusted string
Challenge Start -> source_quality.stats_start_time_of_day_ms : int/milliseconds since local midnight
Pause Count -> outcome_totals.pause_count : int/count
Pause Duration -> outcome_totals.pause_duration_s : float/seconds
Avg Target Scale -> challenge_configuration.avg_target_scale : float/source_scale
Avg Time Dilation -> challenge_configuration.avg_time_dilation : float/source_scale
```

Stats input/config (16 currently known fields):

```text
Input Lag -> input_and_calibration.input_lag : float/source_native_unknown_unit
Max FPS (config) -> input_and_calibration.max_fps : float/fps
Sens Scale -> input_and_calibration.sensitivity_scale : bounded untrusted string
Sens Increment -> input_and_calibration.sensitivity_increment : float/source_scale
Horiz Sens -> input_and_calibration.horizontal_sensitivity : float/source_scale
Vert Sens -> input_and_calibration.vertical_sensitivity : float/source_scale
DPI -> input_and_calibration.dpi : int/counts_per_inch
FOV -> input_and_calibration.fov_source_value : float/source_scale
FOVScale -> input_and_calibration.fov_scale : bounded untrusted string
Hide Gun -> challenge_configuration.hide_gun : bool
Crosshair -> challenge_configuration.crosshair_asset_configured : bool/presence_only
Crosshair Scale -> challenge_configuration.crosshair_scale : float/source_scale
Crosshair Color -> challenge_configuration.crosshair_color_rgba : validated 8-digit hex
Resolution -> input_and_calibration.resolution_width/height : parsed positive ints/pixels
Avg FPS -> input_and_calibration.avg_fps : float/fps
Resolution Scale -> input_and_calibration.resolution_scale_pct : float/percent
```

The source value of `Crosshair` may be an asset basename/path-like token; L1 only keeps whether it is configured; the basename itself does not enter Coach. `Input Lag`, sensitivity and FOV can only produce unified physical quantities when the source scale/unit is parseable; otherwise keep the source-native value and a limitation.

Stats kill row (13 currently known fields, one kill record per row):

```text
Kill # -> kill_index : int
Timestamp -> source_time_of_day_ms + mapped canonical_time_ms : millisecond precision
Bot -> bot_name : bounded untrusted string
Weapon -> weapon_name : bounded untrusted string
TTK -> ttk_s : float/seconds
Shots -> shots : int/count aggregated within this kill row
Hits -> hits : int/count aggregated within this kill row
Accuracy -> accuracy : float/ratio
Damage Done -> damage_done : float/source_damage_unit
Damage Possible -> damage_possible : float/source_damage_unit
Efficiency -> efficiency : float/ratio
Cheated -> cheated : bool
OverShots -> overshots : int/count
```

Stats per-weapon aggregate (5 populated fields in the current fixture):

```text
Weapon -> weapon_name : bounded untrusted string
Shots -> shots : int/count
Hits -> hits : int/count
Damage Done -> damage_done : float/source_damage_unit
Damage Possible -> damage_possible : float/source_damage_unit
```

Labels in the weapon header that sit after the empty separator column but have no corresponding value in the current aggregate row must not be copied from the header as weapon facts; they may only be added in a new Registry version after the parser proves the row value exists.

Performance header (4 fields) and profile (12 fields):

```text
scenario_name -> scenario.performance_display_name : bounded untrusted string
scenario_hash -> scenario.performance_scenario_hash : validated bounded string
challenge_start_utc -> source_quality.performance_start_utc_ms : int/Unix epoch milliseconds UTC
schema_version -> source_quality.performance_schema_version : uint
time_limit -> challenge_configuration.time_limit_s : float/seconds
player_profile -> challenge_configuration.player_profile : bounded untrusted string
added_bots -> challenge_configuration.added_bots[] : bounded untrusted strings
player_max_lives -> challenge_configuration.player_max_lives : int/count; 0 means unlimited
bot_max_lives -> challenge_configuration.bot_max_lives[] : int/count, index-aligned to added_bots
player_team -> challenge_configuration.player_team : int/source_team_id
bot_teams -> challenge_configuration.bot_teams[] : int/source_team_id, index-aligned to added_bots
map_name -> challenge_configuration.map_name : bounded untrusted string
map_scale -> challenge_configuration.map_scale : float/source_scale
timescale -> challenge_configuration.timescale : float/source_scale
end_challenge_after_kills -> challenge_configuration.end_after_kills : float/source condition; 0 disabled
end_challenge_after_damage -> challenge_configuration.end_after_damage : float/source damage unit; 0 disabled
```

Meanings such as `0 = unlimited/disabled` in Profile come from KovaaK's official [Performance Files schema](https://wiki.kovaaks.com/en/home/KovaaK%27s/PerformanceFiles); the parser is only responsible for decoding by wire field and must not extend source semantics on its own. Scale/source values whose units are not defined by the official schema still keep the `source_*` unit and a limitation.

Performance metric-change payload (17 kinds; the timestamp always keeps the source-native float32 seconds and the mapped canonical time; the behavioral semantics of count/delta/value come from the official schema contract, not from parser guessing):

```text
count/per-tick increment: shotsFired, shotsHit, shotsMissed, kills, deaths,
                          overshots, reloads, pauseCount
delta/per-tick increment: damageDone, damagePossible, score, playerDamageTaken,
                          distanceTraveled, mbsPoints
value/instantaneous:      targetSize, targetSpeed, randomSensScale
```

The payload of a valid protobuf event is a `oneof`. v1 rejects as malformed any input where the same event has multiple known payloads, is missing a timestamp, or has neither a known nor an unknown payload; it must not keep a lossy "last one overwrites the previous" result, nor split it into multiple events on its own without a source contract. A future event with only an unknown payload does not enter L1 records, but its top-level `source_event_index` slot must be preserved, marked `unknown_field_observability=detected`, and the normalized timeline/events marked `partial` + extension limitation; known records remain usable. Unknown fields of future schemas still belong to L0; when the parser can only silently skip unknown fields, `unknown_field_observability = not_observable`, and it must not claim to have confirmed there are no unknown fields.

#### 6.3.2 Completeness, ordering and pagination rules

- `field_registry_version` must be precisely bound to the above source key, canonical key, type/unit, projection policy and required/optional status; Registry changes create a new version and do not rewrite historical facts.
- `complete_allowlisted` means that under the recognized source contract every Registry field is recorded as present or source-absent, with no parse failures, invalid values, safety deletions or budget truncation. When a known field cannot be parsed/validated, was deleted, or its disposition cannot be accounted for, it must be `partial` and listed in `omitted_known_fields[]`; default values must not be used to fake complete.
- The parser must preserve presence metadata for every known header/profile/event field; a dataclass's `0`, `0.0`, empty string or empty array cannot simultaneously represent both "source missing" and "source explicitly wrote a zero/empty value". When they cannot be distinguished, that source contract can only be `partial`.
- Stats determines the source contract by a version-controlled header/field signature; Performance by `schema_version`. Future Performance schemas may be marked `forward_compatible` per its append-only promise, but only fields known to this Registry are projected, and unknown-field observability is explicitly preserved.
- Parser paths, basenames, file bytes/text, protobuf unknown fields, internal objects, checksum implementation details and exception text do not enter the L1 Coach projection; source/provenance use stable refs.
- All source-derived strings are untrusted data: enforce schema length, type, control character and path/URL/secret sentinel validation, and pass them as structured fields; system/tool policy explicitly forbids interpreting scenario/config text as instructions.
- The default context carries the full CanonicalRunFacts directly when its serialization is no more than 8 KiB; when exceeded, it carries section summaries/refs for Coach to read on demand.
- A timeline can cover the whole Run or one existing EvidenceSegment; Coach cannot submit an arbitrary start/end. An exact page holds at most 120 records and 8 selected series per page, also constrained by the 24 KiB response and the turn byte ledger; multiple records with the same timestamp are counted separately, and "120 timestamps" cannot be used to bypass the budget.
- Exact records are always sorted by `(canonical_time_ms, source_priority, source_event_index)`; `source_priority` is a versioned Registry value, and `source_event_index` is the immutable top-level source record order including unknown-only slots. Canonical times that become identical after quantization must not change source-native precision or order.
- When exact timeline/events exceed a single page, return an opaque `next_cursor` bound to bridge/owner/analysis/immutable-evidence-revision/query-digest/sort/contract-version; Coach may only echo back server-issued cursors within the current bridge lifetime, and cannot construct offsets or time ranges, modify the query, or reuse it across owner/analysis/turn.
- The overview may bin deterministically, but must be marked `downsampled` with resolution and limitations; an exact page must not silently drop events/fields.
- Stats exact events are only kill-row records; Performance changed-metric events keep their respective source/time precision and count/delta/value semantics. Per-shot associations must not be fabricated to form a unified timeline.
- Coach may identify conditions and temporal patterns from L1 facts/timeline, propose explanations or request further evidence; arithmetic it performs itself cannot be written back into formal MetricRecord, severity, History baseline or AimingProfile.

## 7. MetricRecord, EvidenceSegment and SignalWindow

### 7.1 MetricRecord

```text
metric_record.v1
  metric_key
  metric_version
  value?
  unit
  availability
  classification = deterministic | experimental
  provenance
    kind = measured | derived | fused | inferred
    source_refs[]
  population
    sample_count
    valid_count
    excluded_count
  distribution?
    min | p10 | p25 | median | p75 | p90 | max
    histogram_bins[]?
  condition_refs[]
  event_refs[]
  evidence_segment_refs[]
  coverage
  confidence
  limitations[]
```

`provenance.kind = inferred` or `classification = experimental` cannot drive formal severity, plan targets or cross-Run skill profiles. Uncalibrated metrics may report distributions, individual baselines and same-condition changes, but must not apply generic health thresholds.

### 7.2 EvidenceSegment

```text
evidence_segment.v1
  segment_id
  analysis_ref
  segment_kind
  start_ms
  end_ms
  focus_start_ms
  focus_end_ms
  title_key
  rank_reason
  issue_refs[]
  metric_refs[]
  event_refs[]
  available_channels[]
  source_coverage
  confidence
  video_playback
    availability
    artifact_ref?
    start_ms?
    end_ms?
  limitations[]
```

Rules:

- Segments can only be generated by versioned deterministic analyzers; Coach cannot create arbitrary time ranges.
- The default playable clip target is 0.5-20 seconds; longer tracking episodes should be split into focus segments.
- Each user question references 1 primary segment by default, and at most 2 supplementary segments.
- The UI uses the local `video_playback` reference to play the same time span; Coach currently does not receive video content.
- Segment rank must explain whether it is typical, worst, improved, control or low-confidence; picking only the worst frames to manufacture conclusions is not allowed.

### 7.3 Bounded SignalWindow

What Coach can view are allowlisted derived curves within already existing segments, not raw samples:

```text
signal_window.v1
  segment_ref
  focus_range_ms
  channels[]
    channel_key
    unit
    points[]                 # deterministic downsampled
    source_coverage
    confidence
  downsample_version
  limitations[]
```

v1 hard budget:

- A single query can select only 1 existing segment;
- The focus window is at most 12 seconds;
- At most 4 allow-listed derived channels;
- At most 600 points per channel, deterministically downsampled by the server with extrema preserved;
- At most 6 evidence queries per Coach turn, with all SignalWindows totaling at most 2400 points;
- The default context is at most 32 KiB after serialization; a single evidence response is at most 24 KiB; evidence responses per turn total at most 64 KiB, of which SignalWindows total at most 32 KiB, and the remaining budget must be reserved for list/compare;
- Histograms have at most 16 bins, each object has at most 8 bounded limitations, and all strings have schema length limits;
- When the bridge creates a turn it establishes an owner/thread/message-scoped atomic budget ledger recording calls/serialized bytes/signal points, and uses a per-bridge lock to serialize authorization, reading, serialization and deduction; it must not rely only on the prompt or single-handler limits;
- Every valid or invalid attempt consumes one call; only schema-valid responses actually returned to the Provider consume byte/point budget, by canonical JSON UTF-8 byte length and actual points. Validation failures, owner rejections or over-limit errors must not fabricate response usage;
- The server may deterministically reduce SignalWindow sample points based on remaining byte/point budget, and return `truncated`, `budget_used`, `budget_remaining`; CanonicalRunFacts and exact timeline/events must not drop fields and then be marked complete; when they don't fit, they must switch to section/page refs or explicit unavailable; the provider/runtime may impose a lower budget but cannot exceed the product hard limits;
- Over-budget, low confidence, owner mismatch or unavailable all fail closed.

### 7.4 MotionPredictabilityEvidence

```text
motion_predictability_evidence.v1
  evidence_id
  segment_ref
  kind = known_script | periodicity | repeatability | model_fit
  model_id / model_version
  fit_metric_key / fit_metric_version
  fit_value
  acceptance_threshold_ref
  source_refs[]
  availability
  confidence
  limitations[]
```

A formal `predictive_lead` MetricRecord must reference an accepted MotionPredictabilityEvidence in `condition_refs[]`; the EvidenceSegment also exposes that safe ref. When it is missing, unavailable, low-confidence, or the threshold/version cannot be resolved, the validator may only accept a descriptive relative lag/lead and must not accept a predictive-control mechanism claim.

## 8. Aim-family analyzer contract

### 8.1 Shared output

Every analyzer must return:

```text
analyzer_result.v1
  analyzer_id / analyzer_version
  scenario_profile_ref
  support_status = supported | partial | outcome_only | unsupported
  quality_gate
  metrics[]
  events[]
  processed_event_tables[]
  evidence_segments[]
  candidate_diagnosis_inputs[]
  limitations[]
```

An analyzer may only consume the allowed Signal/Event channels. unsupported must not fall back to another family's thresholds.

### 8.2 Static clicking

Reuse and migrate the current click-anchored input-native metrics: movement timing, peak/time-to-peak, accel/decel/settle, path efficiency/straightness, reverse/correction/submovement, SPARC, and distribution/outlier refs. Every valid flick enters the complete ProcessedEventTable; typical/worst/improved are used only for EvidenceSegment ranking and replay and must not become the only movement record.

When a reliable target track is available, normalized click error, initial acquisition and terminal correction may be appended; without target facts, keep input-only semantics and do not use overshoot/undershoot naming.

### 8.3 Dynamic clicking

Formal target-relative diagnosis requires at minimum: a reliable target track, click/hit events, unified coordinates and canonical time. Allowed metrics:

- normalized click error and miss vector distribution;
- target speed/acceleration/change-state conditioned accuracy;
- acquisition time, terminal correction, click timing;
- crosshair-target relative velocity, lead/lag descriptor;
- static-matched vs. dynamic-condition differences.

Every acquisition/flick/click enters the complete ProcessedEventTable and retains the target speed/acceleration/change-state, relative motion, outcome association quality and limitation observable at that moment; it must not store only failed clicks.

Predictive lead may be discussed only when the scenario profile marks the scenario as predictable and segment quality is sufficient; otherwise only say "error increases under this speed/direction-change condition".

ScenarioProfile's `predictable` is only a scenario-level applicability label and is not sufficient to prove that an individual segment used predictive control. A formal `predictive_lead` must additionally reference the segment-level MotionPredictabilityEvidence from Section 7.4; when it is missing, report only the relative lag/lead descriptor and do not interpret it as a cognitive prediction mechanism.

### 8.4 Continuous tracking

Formal target-relative tracking requires at minimum target/crosshair trajectory, hitbox/radius, unified coordinates, time alignment and confidence. Allowed metrics:

- median/p90 error, time in hitbox / within radius;
- loss count/duration, reacquisition latency;
- lag and lag-compensated velocity gain;
- target change-point response;
- speed/acceleration mismatch;
- correction burden, SPARC/smoothness;
- coherence/phase/gain computed only for sufficiently long, approximately stationary segments.

Every episode/change response/loss/reacquisition and every fixed analysis window declared by the analyzer enters the complete ProcessedEventTable. Episodes and windows must use different event kind/field catalogs, to avoid treating overlapping units as independent samples.

Predictable and reactive must be evaluated separately. Manual tracking may contain intermittent corrections, so "has corrections" does not equal "not smooth"; see [Parker et al. 2020](https://doi.org/10.1007/s00221-020-05962-0) and [Miall et al. 1993](https://doi.org/10.1080/00222895.1993.9941639). SPARC's version, window, filtering and numeric direction must be fixed; see [Balasubramanian et al. 2012](https://doi.org/10.1109/TBME.2011.2179545).

### 8.5 Target switching

Minimal event chain:

```text
previous outcome
  -> leave previous
  -> candidate/selection (only when observable)
  -> transition
  -> next acquire
  -> settle/fire/damage
```

Allowed metrics: inter-target transition time, distance-conditioned path efficiency, next-target pre-alignment, first-shot error, acquire/settle duration, carry-over overshoot, selection error (only when the expected selection semantics are observable).

Every observable switching chain enters the complete ProcessedEventTable; when target identity or outcome association is incomplete, keep the partial row and limitation, and never just delete failed chains or guess-fill selection.

Switching must not be reduced to multiple consecutive flicks: multi-target competition and selection may run in parallel with motor specification; see [sensorimotor decision review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6107066/) and [continuous tracking switch experiment](https://pmc.ncbi.nlm.nih.gov/articles/PMC7099481/).

### 8.6 Movement aiming

Without joint player movement/view/target telemetry, report only Stats outcomes and input kinematics, and do not attribute errors to counter-strafe, movement sync or movement reading. Formal mechanism diagnosis requires a new data contract and is not guessed by this document.

## 9. Deterministic candidate diagnosis, knowledge and prescriptions

Every rule-layer candidate issue must form a closed loop:

```text
observation
  -> scope/conditions
  -> plausible mechanisms + alternatives
  -> knowledge refs + claim levels
  -> prescribed drill condition/cue
  -> target metric/direction
  -> delayed matched + transfer retest
```

Rules:

- Rule-layer priority/severity may only come from versioned rules and metrics/events of sufficient quality, not from the LLM; it represents the initial ranking of the candidate observation in the rule layer and does not mean the mechanistic causation has been established.
- Coach must be able to view a candidate issue's supporting rows and counterexample rows, and may accept, downgrade or reject that candidate explanation in its answer. This synthesized conclusion belongs to the Coach session/hypothesis state and must not overwrite the original candidate issue, formal metrics or event facts.
- Absolute thresholds must have a calibration dataset/version; otherwise use the user's own baseline, matched-condition difference or descriptive rank.
- The Knowledge Registry needs added entries for dynamic clicking, predictable/reactive/control tracking, switching, failure modes, feedback and transfer/retest.
- Academic sources anchor mechanisms and validation; community taxonomy/scenario/drill may be used for coverage and expression, but must not masquerade as proof of training transfer.
- An immediate score belongs to performance and does not automatically equal learning; a training plan must include a delayed retest and at least one matched/near-transfer condition. See [Kantak & Winstein 2012](https://doi.org/10.1016/j.bbr.2011.11.028).

### 9.1 Launch knowledge coverage matrix

At launch, "having a tracking document" does not count as coverage. Each family must map every observation the analyzer can output to an explainable quality prerequisite, good/bad direction, alternative explanations, improvement cue and retest condition:

| Family / condition | Observations that must be covered | How "good/bad" may be judged | Improvement and validation boundary |
|---|---|---|---|
| static clicking | movement timing, peak placement, terminal control, path/correction, click timing, distribution/outlier | Direction relative to exact scenario/self baseline or with a calibration ref; without a target track, use only input-only language | Cue must point to the acquisition/terminal/click phase; matched static retest + one size/distance near-transfer |
| dynamic clicking | normalized error, relative velocity, target-state conditioned outcome, lead/lag descriptor | Compare by target speed/change condition only when visual quality and OutcomeAssociation pass; predictive claims additionally require MotionPredictabilityEvidence | Practice acquisition, velocity matching and click timing separately; matched motion condition + an unseen speed/change condition |
| predictable tracking | error/time-in-radius, lag, gain, loss, correction/smoothness | Interpret phase/gain only when sufficiently long, approximately stationary and alignment is separable; the presence of corrections is not bad in itself | Cue focuses on speed matching, stable following and small corrections; matched script + phase/speed-variation near-transfer |
| reactive tracking | change response, loss/reacquisition, overshoot/under-response, post-change stability | Judge using validated change-points and self/matched distribution; never treat capture offset as reaction time | Cue focuses on confirming direction changes, reacquisition and re-stabilizing; matched random condition + unseen change sequence |
| control/smoothness tracking | correction burden, SPARC, joint changes in error and coverage | Smoothness must not be optimized in isolation from accuracy/error; window, filtering, SPARC direction and version are fixed | Training goals must also keep error/coverage guardrails; matched smooth condition + different target size/speed |
| target switching | previous outcome, leave/transition/acquire/settle, first shot/damage, observable selection | Transition, terminal and selection can be distinguished only when the target identity/outcome chain is complete; otherwise describe only discrete acquisition | Cue separates transition efficiency from arrival control; matched target layout + distance/direction/target-count near-transfer |
| movement aiming | outcome totals, generic input kinematics | Without player movement telemetry, do not judge counter-strafe, movement sync or movement reading | Give only outcome observations; do not enter mechanism prescriptions, profile or plan |

Every active knowledge entry contains at least `definition`, `scope`, `quality prerequisites`, `expected direction`, `limitations`, `counterevidence/alternatives`, `cue`, `dose guardrail`, `matched retest` and `near-transfer retest`. If any item is missing, the corresponding formal issue must not enter the Coach prescription chain; community scenarios/drills may only serve as replaceable catalog entries.

`expected_direction` may only be `lower_better | higher_better | target_band | descriptive_only | comparison_only`; correction, SPARC, lag/gain and others that require joint conditional interpretation must not be compressed into unconditional one-directional scores. For movement outcome-only, `cue/dose/retest` is fixed to `not_applicable`, and it cannot generate an issue, prescription, profile contribution or plan item.

The cross-family launch uses `coach_knowledge_registry.v2` to carry the complete structure above; the published `coach_knowledge_registry.v1` remains immutable and is used only for historical refs/trace and the compatibility adapter. Active retrieval reads only one canonical v2 asset; historical resolution must use `registry_version + entry_ref` and must never guess the version from the entry ref alone.

Claim-bearing sections such as definition, mechanism, direction, cue, dose and retest each store a section ref, claim level and source refs. Materials from community coaches themselves or community organizations may provide taxonomy, observation vocabulary and cues, but a single source tops out at `community_practice`; it cannot jointly upgrade academic mechanisms, product metric contracts or unobserved physical/cognitive root causes. A community source additionally stores the author/organization, title, publication date (if available), access date, locator, applicable scenarios and the sections it actually supports.

## 10. Coach permissions and context budget

### 10.1 Default context

`coach_diagnostic_context.v2` is the compatibility contract already implemented in Task 4, and by default projects only:

- analysis/scenario/analyzer refs;
- complete CanonicalRunFacts (<= 8 KiB serialized) or bounded section summaries/refs;
- source availability, alignment, coverage and confidence;
- at most 24 core MetricRecord summaries;
- at most 6 ranked issues;
- primary/supplementary EvidenceSegment refs for each issue;
- at most 4 comparable History trend summaries;
- the active Training Plan, the most recent retest results and known limitations.

The wire shape of `coach_diagnostic_context.v2` is frozen to the exact top-level structure below; v2 does not reuse
v1's schema name, and consumers are not allowed to guess missing fields:

```text
coach_diagnostic_context.v2
  schema_version = coach_diagnostic_context.v2
  analysis_ref
    analysis_id
    analysis_result_version
    analysis_type
    input_mode
  scenario
    scenario_profile_ref?
    analyzer_refs[]
    support_status = supported | partial | outcome_only | unsupported | unavailable
    limitations[]
  run_facts
    mode = inline | section_refs | unavailable
    field_registry_version?
    facts?                       # when mode=inline, the complete canonical_run_facts.v1
    section_summaries[]          # present when mode=section_refs
      section_key
      section_ref
      completeness
      present_field_count
      source_absent_field_count
      omitted_known_field_count
    limitations[]
  diagnosis                     # reuses v1's allow-listed diagnosis shape
  evidence_summary
    availability
    alignment
    coverage?
    confidence?
    artifact_ref?
    evidence_revision?
    segment_refs[]
  trends[]                      # at most 4 bounded comparable summaries
  training
    active_plan_ref?
    recent_retest_ref?
  limitations[]
```

`run_facts.facts` must not exceed 8 KiB after canonical JSON serialization; when it exceeds this, it always uses
`section_refs`, and each `section_ref` may only point to one
allow-listed facts section within the same Analysis/evidence revision. `diagnosis.summary` has at most 24 metric summaries,
and `diagnosis.issues` at most 6; the entire v2 context must not exceed 32 KiB as canonical JSON UTF-8.
`section_ref` and artifact/segment/metric/event refs only establish reachability; they do not grant reading of arbitrary artifacts
or time ranges. When the profile/plan/retest store is missing, the corresponding field is `null` or an empty list; objects are never fabricated.

From Task 5A onward, newly completed Analyses that have a ProcessedEventTable use `coach_diagnostic_context.v3`. v3 keeps all v2 fields and adds:

```text
coach_diagnostic_context.v3
  ...v2 fields
  processed_events
    mode = inline | table_refs | unavailable
    tables[]
      table_ref
      analyzer_ref
      family
      event_kind
      row_count
      completeness
      field_catalog[]
      index_fields[]
      compact_columns[]?        # mode=inline; fixed envelope + index_fields
      compact_rows[][]?         # must cover all rows of the table
      limitations[]
    query_capabilities[]
    limitations[]
```

Inline is allowed when a single table's complete compact index is no larger than 12 KiB serialized; when any table does not fit, that whole table uses `table_refs`, and it is forbidden to inline some representative rows and then mark it complete. The field catalog, row count, completeness and query capabilities must be provided regardless of mode. The entire v3 context still must not exceed 32 KiB; the complete information of table rows is reached through the fixed queries in Section 10.2 and is not subject to the replay reference limit of "1 primary + 2 supplementary EvidenceSegments per issue".

Historical `coach_diagnostic_context.v1/v2` remain readable/displayable as-is and keep their original granularity; they must not be upgraded to v3 out of thin air. store/coerce/runtime/route must accept v1/v2/v3 in parallel; unsupported versions are explicitly unavailable, and historical contexts must never be read as `None` and then silently lost.

### 10.2 Restricted query commands

Reuse the existing owner-scoped product-command bridge and add read-only commands:

```text
analysis.metrics.distribution
analysis.evidence.list
analysis.evidence.signal_window
analysis.evidence.compare
analysis.run_facts.get
analysis.outcomes.timeline
analysis.events.list
analysis.events.get
analysis.events.rank
analysis.events.filter
analysis.events.aggregate
analysis.events.co_occurrence
analysis.events.sequence
profile.aiming.snapshot
```

| Command | Input boundary | Output boundary |
|---|---|---|
| metric distribution | bridge-reachable completed analysis ref + at most 8 metric keys | whole-run summary/distribution/condition/event/segment refs; do not re-inline the whole processed table into this result |
| evidence list | bridge-reachable completed analysis ref + allow-listed kind/issue filters + limit <= 20 | segment metadata, rank, confidence, refs |
| signal window | 1 existing segment ref + at most 4 allow-listed channels | the bounded derived points from Section 7.3 |
| evidence compare | 2-4 event/segment/run refs + at most 8 metric keys | events use that row's values, segments aggregate only rows within their range, runs use the whole-run MetricRecord; returns matched conditions, delta, comparability/limitations, does not concatenate raw sequences, and passing off the whole-run median as a segment value is forbidden |
| run facts | bridge-reachable completed analysis ref + `all` or allow-listed sections | complete allow-listed CanonicalRunFacts; when exceeding the single-response budget, explicitly return section refs instead of silently truncating |
| outcome timeline | bridge-reachable completed analysis ref + `whole_run`/1 segment ref + overview/exact-page + at most 8 series, or a cursor issued by the current bridge | exact page at most 120 records and subject to a 24 KiB limit; overview is explicitly downsampled |
| normalized events | bridge-reachable completed analysis ref + whole-run/segment scope + allow-listed event kinds + limit <= 20, or a cursor issued by the current bridge | typed Stats kill rows, Performance metric changes or safe EventBundle facts, preserving source/time precision, value semantics and association limitations |
| event get | 1 bridge-reachable table ref + 1 event ref previously returned by that table | the event's complete allow-listed row + field catalog refs, quality, provenance and limitations; must verify the event is a member of that ProcessedEventTable; normalized Stats/Performance events or events from another table fail closed |
| event rank | 1 table ref + 1 registered numeric field + `asc/desc` + at most 4 typed predicates + limit <= 20 | evaluated/included/excluded counts, ranked rows, ties, coverage/limitations; values come directly from rows |
| event filter | 1 table ref + at most 4 registered typed predicates + limit <= 20 or cursor | full match count, paginated rows and completeness; operators allowed are only `eq/lt/lte/gt/gte/between/available/unavailable`, no regex/expression |
| event aggregate | 1 table ref + at most 8 registered fields + optional single `run_phase/event_kind/quality/registered_condition` group | count/valid/excluded/min/p10/p25/median/p75/p90/max/mean and group limitations; does not execute model-supplied formulas |
| event co-occurrence | 1 table ref + two registered predicates + relation=`same_event` | both/either/neither counts, conditional rates, supporting and counterexample refs; makes no causal claims |
| event sequence | 1 table ref + at most 4 fields + `run_decile/early_middle_late/adjacent` | fixed chronological group distributions, adjacent deltas, supporting/counterexample refs; does not accept arbitrary time ranges or custom change-point algorithms |
| aiming profile | the owner's current profile | bounded dimensions, trend, confidence, last assessed, plan/retest refs |

`profile.aiming.snapshot` is only available after the AimingProfile store is complete and the capability is registered; before that, an empty object must not be used to pretend a profile exists. It should return a stable `unavailable/profile_not_built` or not register the capability at all.

When the bridge initializes, it places the analysis/run/table/segment refs from the default context and the event refs from the inline compact index into the reachable set; after that, only new safe refs returned by handlers may be used. Historical analysis ids or event ids of the same owner guessed by the model must also be rejected. The first page of timeline/events/filter uses the full query; subsequent pages may only use the opaque cursor returned by the current bridge; a cursor cannot be interchanged with a facts section ref, another command or another query. rank/filter/aggregate/co-occurrence/sequence must explicitly specify a table ref and must not guess the row kind in a multi-table Analysis; only fields registered in that table's field catalog and fixed operators/groups/relations are accepted. event get also verifies table membership; all refs in compare must be reachable, and run, segment and processed event each execute their own versioned comparability predicate; an ordinary normalized event cannot masquerade as a processed event.

The backend bridge state must store an unforgeable `bridge_id/turn_id`, and the cursor registry is bound to that id; bridge revoke/expiry also clears cursors. A new bridge of the same owner, a revoked bridge, cross-command-kind or expired cursors are all rejected; cursor values never enter SQLite, the safe-parameters summary, tool events or traces.

### 10.3 Prohibitions and Auditing

Coach must not submit or obtain:

- Arbitrary start/end time, frame range, SQL, Python, regex, path, URL or artifact id enumeration;
- Raw `dx/dy/timestamp/buttons`, the full private SignalBundle, or internal EventBundles that have not passed the event-kind/field-catalog allow-list; the full ProcessedEventTable is not covered by this prohibition;
- Raw Stats CSV bytes/text, `.perf` protobuf bytes, absolute paths, private parser objects, unknown future fields or source payloads that have not passed the field allow-list;
- MP4, frames, thumbnails, video bytes or externally accessible media URLs;
- Another owner's, queued/running/deleted analyses, or evidence not owned by the user;
- Channels/metrics not allow-listed in the ScenarioProfile/segment.

The full tool result is returned to the current Provider transcript only via the HTTP response of the current loopback bridge transport, and constitutes Coach context authorized for this turn. Apart from that bridge response, the SQLite command journal, tool events, message traces, ordinary API responses and logs store only the audit projection: command, owner/thread/message, analysis/segment refs, requested metric/channel keys, query digest, budget used/remaining, result refs and status; they do not store facts, events, points, body text, paths, cursor contents, tokens or raw payloads. The existing `coach_product_commands.result_json` must receive the audit projection for these evidence commands and must not persist the full result seen by the Provider. Full evidence must not be returned before the audit projection is successfully persisted; on write failure, only a body-less `unavailable/audit_unavailable` is returned, and it must not fall back to storing or returning an unaudited full result.

What this section prohibits are L0 raw carriers and untyped internal payloads; it does not prohibit the full ProcessedEventTable of Section 6.2.1, the full CanonicalRunFacts of Section 6.3, the paginated exact outcome timeline or normalized events. L1/L2 output must still be constructed directly through the field allow-list, and must not first serialize the full parser/analyzer object and then perform string deletion.

## 11. Current and Future Boundaries for Video

### 11.1 v1

- MP4 is read only by the local deterministic preprocessor, which produces versioned numerical signals/events/confidence.
- Coach first analyzes based on this numerical evidence, then cites EvidenceSegments; the user plays the corresponding local time range in the UI.
- When video preprocessing fails, available Raw/Stats/Performance results are kept and the support status is downgraded, without fabricating target-relative facts.
- Whether the current Provider supports vision does not affect v1 analysis capability; the Coach runtime does not upload video.

### 11.2 Future Optional Vision Models

"Coach currently does not read video" is not a permanent product ban. If a vision model is introduced in the future, a new versioned `coach_vision_evidence` contract must be created, and all of the following must be satisfied:

- The user explicitly enables it, with clear display of the provider, clip duration, estimated cost, upload/local processing and privacy impact;
- It may only read clips bounded by EvidenceSegments already generated by the deterministic layer, and cannot browse full Runs or arbitrary files;
- Clip count, duration, resolution and call budget have hard caps;
- Output is labeled with provider/model/version, segment refs, cost, retention and `model_inferred`;
- It cannot override deterministic metrics, alter source artifacts or silently enter the History baseline;
- When the provider does not support it, the user has not authorized it or the budget is insufficient, it fully falls back to the v1 numerical pipeline.

## 12. History, Profile and Training Plan

### 12.1 AimingProfile

```text
aiming_profile.v1
  owner_ref
  dimensions[]
    dimension_key
    current_level_descriptor
    supporting_metric_refs[]
    scenario_profile_refs[]
    trend_direction
    confidence
    last_assessed_at
    limitations[]
  recurring_patterns[]
  resolved_patterns[]
  active_plan_ref?
  next_retest_refs[]
```

The profile is an updatable evidence-backed assessment, not a permanent personality label. A single low-quality Run must not override a multi-run high-quality trend; conflicting evidence must be preserved.

Profile aggregation uses an append-only `profile_contribution.v1` that is idempotent per Analysis. After the Analysis terminal commit, the contribution for the same `analysis_ref` is created or replaced; retries do not accumulate duplicates. On Analysis deletion, the contribution is invalidated first, then the affected dimensions are deterministically rebuilt from the remaining valid contributions; deleted evidence keeps only a tombstone and can no longer support the current profile. Completion, retry, deletion and startup reconciliation must share this contract.

### 12.2 Training Plan

Each `plan_item` has a stable ref, owner, plan revision and status, and references at least: diagnosis, knowledge, scenario profile, baseline metric, target direction, practice conditions, cue, dose cap, matched retest, near-transfer retest and review date. Community scenario names are replaceable catalog entries, not the sole basis for a prescription's scientific validity.

The user's actual training is written to an append-only `plan_execution.v1`: plan/item revision, scenario/run refs, planned/completed dose, completion status, user feedback and time; retests are written to `retest.v1`: matched/near-transfer type, expected metric/direction, Analysis refs, comparability, result and limitations. Plan adjustments may only reference these stable facts and must not guess completion from chat text. plan execution/retest follow the local owner and the existing Training Plan retention/deletion contract; this document adds no silent automatic deletion.

Plan adjustments may only be based on: new comparable evidence, execution records, user feedback or explicit constraints. Coach may draft and explain; saving, activating, pausing, adjusting and reviewing continue to use the existing confirmation/audit contract.

## 13. Security, Performance and Failure Semantics

- local-first: raw and derived artifacts stay in the app-owned workspace by default.
- owner scope: all evidence/profile/plan queries are re-authorized inside the handler; Coach payloads are not trusted.
- deterministic replay: identical source revisions + versions + config produce identical structured results.
- bounded cost: video preprocessing, derived artifact size, Coach context and evidence queries each have an independent budget; they must not block Raw capture.
- fail-closed: unknown schema/metric/channel/scenario/analyzer versions do not enter formal diagnosis.
- graceful degradation: visual failure does not delete native facts; native failure does not let video automatically masquerade as input-native; unknown scenarios degrade to outcome-only.
- privacy sentinel: paths, secrets, raw markers and video/frame payloads must not appear in Coach payloads, tool traces, stored messages, logs or the public API.
- information preservation: CanonicalRunFacts, ProcessedEventTable and exact outcome pages must declare completeness; when the budget is insufficient, use sections/pagination or explicit unavailable, and never silently drop fields/rows while still marking complete. Representative EvidenceSegments must not masquerade as full action coverage.
- deletion: Analysis-owned signal/evidence artifacts follow terminal Analysis deletion/reconciliation; Run-owned sources are not deleted by an Analysis.

## 14. Release Gates

### Gate A - canonical correctness

- Stats time-of-day observations, after trusted mapping, use the same CanonicalTimeWindow as the Performance anchor, Raw and MP4; when Stats exists alone, UTC is not fabricated;
- shots/hits/misses, click events, coverage and segment times are consistent for the same real/golden Run;
- high-polling same-ms records are handled correctly via record order/versioned resampling.

### Gate B - contracts and privacy

- ScenarioProfile, Signal/EventBundle, ProcessedEventTable, CanonicalRunFacts, NormalizedOutcomeTimeline, MetricRecord, EvidenceSegment and SignalWindow schemas/validators are complete;
- raw/path/secret/video/frame sentinels cover Python, Pi, tool traces, stored messages and the API;
- The full allow-listed Stats/Performance facts of the current schema can enter Coach, while raw CSV/protobuf/private parsers/unknown fields cannot;
- The source field Registry is auditable for known/present/source-absent/omitted/unknown-observability across the current Stats/Performance schema;
- Oversized Run facts are explicitly sectioned; the processed event table provides a full catalog and inlines the full compact index or uses table refs; exact timeline/events/filter paginate with bridge/owner/revision/query-bound cursors, with no silent truncation and no cross-owner/query/bridge cursor replay;
- query budget, owner scope and deleted/nonterminal/unknown refs are all fail-closed.
- Only the current loopback bridge transport response/Provider transcript receives the full evidence result, and only in the current turn; the SQLite journal, tool events, message traces and ordinary API responses/logs persist only the audit projection.

### Gate C - analyzer validity

- No regression in existing static clicking metrics/candidate diagnosis, and every valid flick enters the full ProcessedEventTable;
- In the launch manifest, each of the static/dynamic/tracking/switching families has at least one exact-hash-bound distributable fixture, reviewed source, ScenarioProfile, analyzer/knowledge Gate and any required visual-quality profile; families without a qualifying entry may only show unavailable/outcome-only;
- dynamic clicking, tracking and switching each have synthetic golden fixtures, manually annotated video clips and validation on at least one set of real Runs;
- Each visual producer/version has an auditable annotation protocol, validated runtime selectors and a quantified quality profile; runtime selector compatibility, center/radius error, identity continuity, occlusion reentry and coverage meet their declared metric-family thresholds; when not met, they only degrade and severity/profile/plan are not allowed;
- target-conditioned accuracy and the switching outcome chain have per-event OutcomeAssociation; when missing, the related metrics/claims are correctly unavailable;
- tracking lag/gain/change response can distinguish systematic alignment error from the human's conditional response;
- switching does not generate selection claims when target identity is unobservable;
- unknown/movement aiming correctly degrades to outcome-only.

### Gate D - Coach usefulness

- By default, Coach knows the fields, row counts, completeness and query capabilities of all processed event tables; it can use exact/rank/filter/aggregate/co-occurrence/sequence to examine patterns, supporting evidence and counterexamples across all actions in the entire run, and drill down from summaries to full normalized Run facts, timeline, signal windows and user-playable clips;
- event/segment comparison uses the real values of the corresponding row or rows within the range, and must not reuse whole-run MetricRecords to masquerade as local values;
- Coach can accept, downgrade or reject deterministic candidate issues, and explain the supporting evidence, counterexamples and limitations it relied on; acceptance answers cannot merely rephrase rule-layer issues;
- All metric/knowledge/evidence refs cited in answers can be resolved;
- Prescriptions include the goal, mechanism boundaries, cue, matched retest and near-transfer retest;
- The profile and plan can be updated when new evidence arrives, while preserving conflicts and uncertainty.

### Gate E - operational release

- Preprocessing latency, CPU, peak memory, artifact size and Coach token budget are within release benchmarks;
- Worker crash/retry produces no half-written artifacts or duplicate profile updates;
- Without a Provider, deterministic analysis, evidence, History and rule-based hints remain fully available;
- The frontend can play the corresponding local video segment from an EvidenceSegment, but never hands media to Coach.
