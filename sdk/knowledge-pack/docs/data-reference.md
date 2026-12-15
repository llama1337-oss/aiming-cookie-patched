# Aiming Cookie Data Reference (Knowledge Base Author Edition)

> Version: 2026-09-20 · Audience: knowledge base pack authors (coaches / content creators / top players)
> Purpose: explains, for every category of data your pack consumes, "where it comes from, how it is captured, what it reflects, and how the analysis pipeline uses it." Only once you understand the data can you tell whether each rule and each explanation you write actually holds up.
> **Data boundary statement (red line)**: this document describes **local data only** — all capture, parsing and analysis happen on the user's own computer. This document contains no outbound/upload data path, and none exists in the product; Coach's LLM requests carry only the projection-layer summaries described in Section 8 and never carry any raw data itself.
> Fact-verification baseline: the `kovaak_tracker/` analysis pipeline code, `docs/PRD.md` §5.7, `docs/ARCHITECTURE.md`.

---

## 0. The data journey of one practice session (overview)

After the player finishes a run in KovaaK's, Aiming Cookie turns the data into knowledge in the following order:

```text
While the game is running (inside the KovaaK process gate)          After the game ends
├─ Raw Input mouse input stream (1)              ├─ Stats CSV arrives (2) → scenario identity + outcome
├─ MP4 replay buffer rolling recording (4)              ├─ Performance .perf arrives (3) → event stream + UTC anchor
                                          ├─ Time alignment: all three anchored to the same "challenge window"
                                          ├─ Visual preprocessing (5, optional): MP4 → target/crosshair numeric evidence
                                          ├─ External telemetry import (6, optional): supplementary target-trajectory-side evidence
                                          ▼
                              Derived metric computation (7): input kinematics / family metrics
                                          ▼
                              Analysis projection L1-L3 (8): overview / metrics / events / evidence
                                          ▼
                              Signals and observations (9): mapping rule matching + registry knowledge annotation
                                          ▼
                              Coach explanation / diagnosis / training recommendations
```

The numbers in parentheses correspond to the nine data categories below.

---

## 1. Raw Input trace (raw mouse input stream)

- **Source**: the Windows Raw Input API, captured by the desktop app's native layer.
- **How it is captured**: captured only while KovaaK is running in the foreground (process gate) and the user has explicitly enabled the feature; only relative displacement `dx/dy`, timestamps `timestamp_ms` and mouse buttons `buttons` are recorded — **no keyboard capture, no absolute desktop coordinates**. Raw Input is off by default; when first enabled, the user must be clearly told the capture scope, purpose and how to turn it off.
- **Normalization convention (ACRI v2, frozen 2026-08-04)**: regardless of the polling rate at which the mouse hardware reports, the canonical motion time granularity is fixed at 1 ms, up to 1000 Hz — `dx/dy` within the same millisecond are each summed into at most one motion record, and no zero-filled records are generated; mouse button press/release edges are not subject to this cap and keep their order. This normalization preserves the net X/Y displacement per millisecond and **intentionally does not preserve sub-millisecond path shape**; the product does not describe it as a hardware polling rate measurement or as sub-millisecond motion evidence.
- **What it reflects**: the single source of truth for the player's hand movement — input kinematics. It is the raw denominator for all input-side metrics such as velocity, acceleration, deceleration fraction (decel_frac), smoothness (SPARC) and path efficiency.
- **How the pipeline uses it**: during analysis, the challenge window is sliced out as the half-open interval `[start_ms, end_ms)` (`kovaak_tracker/time_alignment.py`), and trace points within the window are replayed one by one; each analyzer (e.g. `kovaak_tracker/native_flicking_analysis.py`) segments individual flicks on the trace and computes kinematic metrics. Runs without Raw Input take the degraded path (see the evidence tiers in Section 10) and cannot produce input-side conclusions.

## 2. KovaaK Stats CSV (outcome statistics)

- **Source**: the stats file exported by KovaaK's itself; the product discovers it automatically and also supports manual import.
- **How it is captured**: file watching; after KovaaK writes it out, the product parses it (`kovaak_tracker/csv_parser.py`).
- **Content structure**: a single CSV containing four blocks —
  1. **Kill table**: one kill per row, fixed 13 columns (Kill #, Timestamp, Bot, Weapon, TTK, Shots, Hits, Accuracy, Damage Done/Possible, Efficiency, OverShots, Cheated);
  2. **Weapon summary rows**: per-weapon aggregates of shots/hits/damage over the whole run;
  3. **Summary block**: `Key:Value` whole-run aggregates (Kills, Deaths, Avg TTK, Total Overshots, etc.), in which **Challenge Start is the wall-clock anchor** — converting the kill table's `HH:MM:SS.mmm` timestamps into in-scenario relative seconds depends entirely on it;
  4. **Input configuration block**: FOV, DPI, Sens, resolution, etc.
- **What it reflects**: outcome-layer facts — the result of every shot (whether it killed, how many seconds it took, accuracy, overshots), plus scenario identity and player settings.
- **How the pipeline uses it**: the kill table provides TTK distribution, accuracy, overshots and other outcome metrics and time series; the summary block's Challenge Start participates in time alignment; the input configuration enters the settings context (e.g. `cm_per_360` in the `settings` channel). Bot/Weapon names are untrusted text and are used only for grouped display, never for diagnosis.

## 3. KovaaK Performance (.perf event stream)

- **Source**: the `.perf` performance file exported by KovaaK's; discovered automatically just like Stats.
- **How it is captured**: file watching; the product's built-in parser (`kovaak_tracker/performance_parser.py`) reads the binary protobuf directly (field mapping adapted from RefleK's GPL-3.0 implementation), and unknown fields are skipped to ensure forward compatibility.
- **What it reflects**: event-layer facts — a chronological stream of shots / hits / kills / score increments, plus the scenario name, scenario hash and **`challenge_start_utc`** (the UTC anchor of the canonical time window).
- **How the pipeline uses it**: it cross-validates with Stats' Challenge Start, and together they align Raw Input, video and events to the same challenge window; the event stream is the source of per-event evidence such as "which shot missed, when the target changed," and is also the backbone of the per-row evidence tables in family analyses (dynamic clicking / tracking / target switching).

## 4. Run-owned MP4 (managed replay video)

- **Source**: Windows Graphics Capture, capturing only the KovaaK window.
- **How it is captured**: recorded continuously within the process gate (GPU hardware encoding path, with a three-tier degradation contract), maintaining a **bounded buffer of the most recent 300 seconds** — not unlimited screen recording; after Stats / Performance arrive, the video is **windowed after the fact** according to the time alignment result, keeping only the segment corresponding to the challenge window. A permanent MP4 is generated only for runs with `Pause Count = 0` (the timeline of a paused run is untrustworthy and does not enter the evidence chain).
- **What it reflects**: what actually happened on screen — intuitive replay and visual evidence for locating problems.
- **How the pipeline uses it**: two purposes. First, the user can click to replay and locate a specific miss; second, it serves as input to the Category 5 local visual preprocessing. Video is **auxiliary** evidence: basic kinematics use Raw Input as the source of truth, and video does not participate in input kinematics computation.

## 5. Local deterministic visual signals (CV preprocessing)

- **Source**: the Run-owned MP4, preprocessed by local deterministic algorithms.
- **How it is captured**: the local CV pipeline (`kovaak_tracker/vision.py`, `kovaak_tracker/visual_signals.py`) — **model-free, deterministic algorithms**: target detection, crosshair detection, target-to-crosshair relative error, and event quantification. Every step has a quality Gate: low confidence, occlusion, missing frames and similar situations are explicitly annotated (corresponding to limitation tokens in the vocabulary such as `low_confidence_or_occluded`, `target_occlusion`, `target_identity_unresolved`) rather than forcing a number out.
- **What it reflects**: target relative geometry (how many pixels of error), hit association, target identity and velocity — "on-screen" facts that input data cannot provide.
- **How the pipeline uses it**: fully enabled only on **exactly reviewed scenarios** (exact reviewed hash entries in the scenario registry); other scenarios stay on the degraded tier with quality limitations attached. Note for authors: the many visual tokens in the vocabulary's `limitation_tokens` (e.g. `click_geometry_visible_radius_conditioned`) are this pipeline's honest annotations — family rules' `blocking_limitations` often use them as a gate of "don't draw a conclusion if evidence quality is insufficient."

## 6. ExternalTelemetryRun (external telemetry import, optional channel)

- **Source**: data produced by an external RPM (ReadProcessMemory) sampling pipeline that the user runs themselves.
- **How it is captured**: after the user actively configures a local watch root directory, the product **imports read-only** the cleaned artifacts (`cleaned/round_NN.jsonl`); the product performs round segmentation and track reconstruction, and the imported artifacts are in `external_run.v1` format (contract in `docs/EXTERNAL_TELEMETRY_IMPORT.md`, cleaner in `telemetry_capture/cleaner.py`). This channel is unconfigured by default and does not affect the main pipeline.
- **What it reflects**: supplementary evidence on the target-trajectory side — T2K (target-to-crosshair) distribution, target spawns/deaths/timeouts, etc.
- **How the pipeline uses it**: supplements tracking/target switching scenarios with measurements of "what the target is doing"; its scenario labels are only proposals and do not directly enter the reviewed scenario registry. Without this channel, related conclusions are treated as unavailable and annotated as such.

## 7. Derived metrics (analyzer output vocabulary)

- **Source**: the raw data of Categories 1-6 above, computed by the deterministic Python pipelines of each family analyzer (`static_clicking` / `continuous_tracking` family / `target_switching` / `dynamic_clicking`).
- **How it is captured**: not captured independently, but a computed product. Each metric carries `metric_version` (algorithm version), provenance (source chain), `availability` (whether usable) and `limitations` (limitation annotations).
- **What it reflects**: intermediate-layer measured facts. Main family vocabularies:
  - `static_clicking.*`: decel_frac, SPARC, path_efficiency, reverse_ratio, peak_position_pct, submovement_overlap, etc. (flick kinematics);
  - `continuous_tracking.*`: phase_lag_ms, loss_count, reacquisition_latency_ms, sparc, time_in_radius_ratio, etc. (tracking);
  - `target_switching.*`: transition_time_ms, settle_duration_ms, terminal_correction_ratio, etc. (target switching);
  - `dynamic_clicking.*`: normalized_click_error, acquisition_time_ms, relative_velocity, etc. (dynamic clicking).
  The complete list is the `metric_keys` of the official vocabulary (`knowledge/mapping/vocabulary.v1.json`).
- **How the pipeline uses it**: this layer is your pack's **input**. The `summary` channel of static rules looks like `{metric_name: {med: median, metric_version: version}}`; the `metrics` / `baseline_metrics` compared by family rules also come from this layer. Metrics' Chinese display names and neutral descriptions are provided by `kovaak_tracker/metric_definitions.py` — it is a **pure display dictionary** with no good/bad direction; declarations of good/bad direction always belong to your knowledge entries (with claim_level).

## 8. L1-L3 projections (Coach-visible layer)

- **Source**: analysis products of all the data above.
- **How it is captured**: after analysis completes, the product writes the results into versioned, field-allowlisted, budget-limited projection files (`webapp/backend/analysis_output.py`): under `analyses/<id>/`, `overview.json` (diagnostic overview, including signals and knowledge references), `metrics.json` (metric summary), `events.json` (events), and `evidence.json` (evidence locations).
- **What it reflects**: the **conclusions and evidence index** of the analysis, not the raw data itself.
- **How the pipeline uses it**: Coach (LLM) and the frontend consume only this projection layer. **L0 (Raw trace originals, raw CSV/protobuf, MP4 bytes, file paths) never enters Provider requests**. What this means from an author's perspective: the signals your mapping rules match and the way your registry entries are cited all happen at the projection layer; the only pack content that enters the Coach context is entry body text and indexes, never any raw data.

## 9. Signal and observation vocabulary (the product's stable contract)

- **Source**: defined by the product, exported frozen along with the code (`knowledge/mapping/vocabulary.v1.json`).
- **Contents**: `signals` (phenomenon names such as "decel_frac high", "sparc low"), `metric_keys` (metric keys), `observation_refs` (observation objects such as "metric.terminal_control", "event.switch_chain") — for authors, these three sets are **add-only: never modified, never removed** (hard contract); `limitation_tokens`, `row_fields`, etc. (owned by the product; renaming counts as breaking).
- **What it reflects**: the **matching language** between the measurement side and the knowledge side. The signals emitted by mapping rules, the signals/metric_refs declared by registry entries, and the observation_ref written in diagnostic annotations can only line up because they all use the same vocabulary.
- **How the pipeline uses it**: import validation forces your pack to stay within this vocabulary (SPEC section 5, rule 4); at runtime, "measured phenomena" are connected to "knowledge entry explanations" by signal/metric/observation. Read through the vocabulary once before writing your pack, and you will basically know what the product "can see".

---

## 10. Evidence tier semantics (what each tier can/cannot claim)

Each analysis automatically selects its path based on the **highest available** evidence tier; the user does not choose manually. The tier determines **which conclusions that analysis is entitled to claim**:

| Tier | Data composition | Can claim | Cannot claim |
|---|---|---|---|
| `multimodal` | Stats + Performance + Raw Input + managed MP4 + canonical window | Input kinematics conclusions + visual evidence + full Coach consumption | — (highest tier) |
| `input_native` | Stats + Performance + Raw Input + canonical window (no video) | All input-side conclusions | Any visual evidence: must not claim target-relative error, visual reaction moments, or video evidence |
| `video_fallback` | Stats + managed MP4 (no Raw Input; includes imported historical KovaaK data) | Outcome-layer observations, visual replay | Any input kinematics conclusions |

Baseline rule: **lower-tier paths may only claim conclusions actually supported by their sources**; no tier is allowed to fabricate target-relative error, visual reaction moments, or video evidence. This is why the vocabulary's `limitation_tokens` exist — every downgrade and every quality gap is explicitly annotated, and your family rules can reference these annotations via `blocking_limitations`, turning "insufficient evidence" into "this rule does not fire".

## 11. "Thresholds not calibrated by the product" disclaimer (required reading for authors)

The product's honest position on the static click threshold family (THRESHOLDS, e.g. `decel_frac > 0.65`, `sparc < -5.0`, `cm_per_360 < 25`) is: **these numbers come from heuristics in early research drafts, not health ranges calibrated against product data** (see the THRESHOLDS comments in `kovaak_tracker/advice.py` and `_finalize_uncalibrated_findings`).

Three practical implications for authors:

1. **Do not assume absolute health ranges**. All official rules carry the `threshold_requires_product_calibration` limitation; any absolute statement like "below X means not up to standard" does not hold. Thresholds should be framed as "hypotheses that trigger a controlled experiment".
2. **The current runtime uniformly finalizes static signals**. Regardless of the severity / claim_level declared, static rule evaluation results are currently all rewritten to `severity=info`, `claim_level=experimental`, `limitations=[threshold_requires_product_calibration]` (SPEC 6.7, item 3). Write your threshold declarations truthfully and keep the limitation — they will only take effect once calibration is unlocked.
3. **Official rules and your pack go through the same engine and the same finalization**. Follow the style of the official pack `knowledge/mapping/official.v1.json`: state clearly in the diagnostic sentence that "this threshold still requires calibration with real product data", and leave absolute judgments to retesting.
