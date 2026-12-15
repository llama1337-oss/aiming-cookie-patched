# Generic CV Pipeline for Static Clicking (Spike Measurements + Design Proposal)

- Date: 2026-08-16
- Status: research output, not implemented; does not constitute a work authorization
- Material: real run 54006 (Valorant Small Flicks, captured 2026-08-16 13:12, 60s, 130 kill / 7 miss, 1920x1080@60fps MP4 + 1ms Raw trace + Stats/Performance)
- Spike artifact directory: `E:\DevCache\temp\cv-spike\` (outside the worktree, not in git; real data was read-only throughout)

## 0. One-Sentence Conclusion

**Feasible.** Cheap CV based on "color hypothesis set + three-shape contour classification + static-target tracks" (no training, no templates) can produce target-relative measurements for static clicking scenarios outside the whitelist. The spike validated this on three real-run videos: on the primary material (Valorant Small Flicks, cyan sphere targets), detection achieves 98.6% frame coverage, the median offset between target center and screen center (crosshair) at kill time is only (-4.4, +2.1)px, and detection + decoding takes 18.7ms/frame (67s for the full 60s video, within budget and with clear room for optimization); a cross-scenario color-agnostic prototype also passed on humanoid targets (99.7%) and dark sphere targets (100%). The main engineering risk is not in detection but in **time alignment (the MP4 contains capture preroll) and multi-target identity ambiguity (26.5% of frames contain neighboring target pairs <60px apart)**; both have clear fail-closed handling paths.

## 1. Current State and Gaps (Code Facts)

| Component | Current state | Location |
|---|---|---|
| Visual preprocessing | Only 3 exact reviewed producers: whj_smooth_strafe_sphere_easy (tracking), pasu_small_reload (dynamic), beants_larger (switching), matched exactly by scenario_hash + 1920x1080 | `webapp/backend/worker_visual_producers.py:13-330` |
| Scenarios outside the whitelist | `_resolve_reviewed_visual_producer` raises `VisualPreprocessingUnavailable`; the static clicking baseline skips vision entirely (`worker.py:2749` guard + `worker.py:2812` baseline branch; the MP4 is only attached as replayable evidence) | `webapp/backend/worker_visual_producers.py:333`, `webapp/backend/worker.py:2715-2827` |
| static clicking output | Input-side kinematic metrics (flick shape, SPARC, submovement, etc.) + fixed limitations: `target_relative_facts_unavailable`, `exact_visual_profile_unavailable`, `outcome_association_unavailable`, `scenario_prescription_unavailable` | `kovaak_tracker/native_flicking_analysis.py:209`, real analyses/5/overview.json |
| Existing CV foundation | `detect_color_observations_v2` (HSV + morphology + circularity + merged-target ambiguity rejection + exclusion zones), `preprocess_visual_video_v1` (frame-by-frame decoding + PTS + immediate image disposal), episode extraction (beants-style kill boundaries), temporal bridge | `kovaak_tracker/vision.py`, `kovaak_tracker/visual_signals.py:1288,1488` |
| Hit association | `associate_one_shot_kills_v1` is fully implemented (click↔kill↔track spatiotemporal + geometric uniqueness determination, fail-closed), but the rule registry is empty and bound to exact profile refs; not in production | `kovaak_tracker/outcome_association.py:157`, `knowledge/scenarios/outcome-association-rules.v1.json` (entries=[]) |
| Time alignment | The MP4 is a "run-owned exact canonical clip" (`visual_video_time_mapping.v1`: pts_origin=0 ↔ canonical_origin=window.start). **However, the capture receipt contains decodePreroll (121.97ms in this run), so PTS 0 actually precedes the start of the canonical window**; the existing mapping structure does not carry this field | `webapp/backend/worker_visual_producers.py:396-442`, run 54006 meta.json video_receipt |

Implication: this is not building CV from scratch, but relaxing the "exact profile gate" into a generic producer of "scenario family + generic detector + quality Gate", reusing the existing three-stage machinery of detection/episode/association.

## 2. Spike Measurements (Real Video)

### 2.1 Material Characteristics (Numerical Characterization, Not Visually Inspected)

- Targets: cyan (HSV H≈170-179, S≈200-226, V≈205-215), static, all located in a horizontal band at y≈540 (p5=534 / p95=551, only 0.6% outside the band), x distributed across the full range (3..1916px), radius 3.6-87px (perspective depth).
- Background: low-saturation gray-green (H≈101, S≈51, V≈208), extremely well separated from the target color.
- Multiple concurrent targets: median of 4 blobs per frame (1-8); 93% of frames have ≥2 targets.
- Frame rate/resolution: constant 60.0002fps, 1920x1080, PTS step strictly 16.667ms.

### 2.2 Detector and Performance

Detector: HSV mask (H160-179∨0-10, S≥100, V∈[140,245]) → opening/closing morphology → contour filtering (area 40..5% of frame, aspect ratio 0.5-2) — same family as `detect_color_observations_v2` but looser.

| Metric | Value |
|---|---|
| Frame coverage (≥1 blob) | 3549/3600 = **98.6%** |
| Detection time (1080p full frame, unoptimized) | **13.9 ms/frame** (median circularity 0.664) |
| Decode time | 4.8 ms/frame |
| Full 60s clip end-to-end | **67.3s** (vs. architecture budget ~160s/run; visual worker hard timeout 600s) |
| Room for optimization | 99.4% of targets are within the y∈[480,600] band → cropping to the row band reduces detected pixel volume to ~11%; expected detection <4ms/frame, ~30s for the full clip |

### 2.3 Hit Association Validation (Core)

Method: 137 flick events (`segmentation_basis=left_button_press`, end_ms is the click time, matching the Stats kill row times, e.g. flick:1 end=641ms ↔ kill#1 canonical 641ms) × target positions in video frames × the crosshair = screen center assumption.

**Validation 1 (crosshair = center):** Of 130 real kill rows (evidence.json `stats.kill.kill_index`), 71 matched a "dying-target track" (static-target tracking, target disappears at the kill frame); the dying target's offset relative to screen center: **median dx -4.4px, median dy +2.1px**. The crosshair-at-screen-center assumption holds; kill ≈ target dies under the crosshair holds.

**Validation 2 (time alignment):** An offset sweep confirmed that the direction and magnitude of the receipt's decodePreroll are correct: canonical_ms = window.start_ms + pts_ms + 121.97ms (this run). The histogram of kill time vs. target-disappearance frame peaks at 0/+17ms (1 frame); a secondary peak also appears around -150ms (death-animation remnants; the target blob only fully disappears after ~9 frames).

**Validation 3 (hit/miss discrimination):** Judging a hit as "a target blob covers the center (with 10px margin) within ≤4 frames before the click", 90/137 were judged hits at the optimal offset (expected 130 hit / 7 miss). For the reasons for the shortfall, see failure modes.

### 2.4 Failure Modes (Reported As-Is)

1. **Motion blur from fast flicks**: in the final stretch, near-frame targets get smeared, the HSV mask fragments or the radius shrinks abruptly → strict margin=0 judgment leaves only 6-9 hits. Handling: geometric judgment must use the blob bounding box (w/2) rather than the equivalent-circle radius, and take the best frame within a "2-4 frames before click" window rather than a fixed frame.
2. **Death-animation remnants**: after a kill, the target persists as fragments for ~150ms, and the NN tracker treats the remnants as a new track → 59/130 kills failed to cleanly match a dying-target track. Handling: segment by Stats kill boundaries (the beants episode producer already uses this pattern), recognize only the "last stable position before the kill" within a segment, and do not track after death.
3. **Multi-target identity ambiguity**: 26.5% of frames contain target pairs <60px apart; naive NN tracking merges/mismatches tracks. Handling: hit association does not need persistent identity — it only needs "the unique blob covering the center" (exactly the semantics of the geometric uniqueness determination in `associate_one_shot_kills_v1`); persistent identity is only needed in later target-switching analysis, and then it should be reconstructed via "static targets + spawn/death events" rather than per-frame NN.
4. **Self-calibration/overshoot demonstration did not succeed**: calibrating counts/px by regressing flick displacement against target angular offset had too few samples (n=3 single-target frames) and too much noise. Non-blocking: the calibration chain already has a deterministic data source (Stats config: FOV=103, DPI=1600, cm_per_360=54.43 → 0.0536°/px, 0.0105°/count); video regression serves only as cross-validation.

### 2.4b Cross-Scenario Generalization Check (Color-Agnostic Prototype, Three-Shape Prior Validation)

A prototype using "automatic hue-peak discovery + the same detector" (without any scenario-specific hand tuning) was validated on two other real-run videos:

| Scenario | Auto-discovered target color | Frame coverage | Blobs per frame | Shape signature | Conclusion |
|---|---|---|---|---|---|
| 53993 Humanoid Strafe (humanoid) | hue=5 (red), dominance 74.6% | 299/300 = **99.7%** | 1.9 | circ=0.52, includes tall contours with aspect<0.7, 2D scatter over y∈[280,650] | Humanoid targets pass: automatic color discovery + humanoid shape signature match |
| 54004 1wall 6targets small (dark sphere) | Saturation peak=85 points to the **green background** (99.9%) → saturated hypothesis 0% detection; **dark hypothesis (V≤80)** 200/200 = **100%** | 3.7 | aspect=1.25, circ=0.70 | Dark spheres pass, but this exposes the real failure mode that "a saturated-color hypothesis alone is not enough" |
| 54006 Valorant Small Flicks (cyan sphere) | hue=175 | 98.6% | 4 | See 2.1/2.2 | Primary material, full-chain validation |

(54004 detection time 24.4ms/frame, 53993 27.6ms/frame, including amortized decoding from sampling every 3 frames; same order of magnitude as the primary material.) Vertical capsule targets did not appear in any of the three existing videos and are **pending validation** — their shape signature falls between spheres and humanoids (aspect 0.35-0.75, high rectangularity); the classifier reserves a range based on the prior, and P0/P1 will add validation using a measured run of a scenario containing capsule targets (e.g. a typical pasu variant or vertical scenario).

### 2.5 Spike Artifact List (`E:\DevCache\temp\cv-spike\`)

- `run54006.mp4` (copy of the real video); `frame_*.png`, `annot_*.png` (sample frames annotated with detection boxes + crosshair cross)
- `detections.json` (full detections for 3600 frames: pts/ms/blob list); `association.json` (judgments for 137 clicks)
- Scripts: `probe.py`, `color_analysis.py`, `detect.py`, `associate.py`, `scan_offset.py`, `tracks.py`, `kills_assoc.py`, `generic_check.py` (cross-scenario color-agnostic prototype, 53993/54004)

## 3. Generic Pipeline Design (Proposal)

### 3.1.0 Detection Target Definition (Three-Shape Prior)

Domain prior provided by Diandian (2026-08-16): KovaaK's targets come in **only three shapes**, and all variations boil down to these:

1. **Sphere targets** (various colors)
2. **Vertical capsule targets** (various colors, upright pill shape)
3. **Humanoid targets**

Implication: the detector's target space is a **closed set** (3 shape templates × color channels); the robustness concerns are color variation and size/distance variation, not shape openness — so no general-purpose object detector (YOLO-style) is needed; contour-feature classification suffices. Measured shape signatures from three real scenarios:

| Scenario | Target type | Measured signature (median) |
|---|---|---|
| Valorant Small Flicks (54006) | Sphere/oblate sphere | aspect(w/h)=1.31, fill=0.66, circ=0.66; consistent between static and moving frames (not caused by blur; KovaaK sphere targets are rendered slightly oblate) |
| Humanoid Strafe (53993) | Humanoid | aspect=1.30 (p5=0.56 includes tall humanoids), fill=0.70, circ=**0.52** (significantly lower than spheres), positions 2D-scattered over y∈[280,650] (not a horizontal band) |
| 1wall 6targets small (54004) | Sphere (dark) | aspect=1.25, fill=0.61, circ=0.70, dark (V≤80) |

Shape classifier (closed discrimination, no training required):

```
Sphere   : aspect ∈ [0.7, 1.6], circ ≥ 0.60, fill ≥ 0.55
Vertical capsule : aspect ∈ [0.35, 0.75], circ ≥ 0.55, fill ≥ 0.65 (higher rectangularity than spheres)
Humanoid   : circ < 0.60 or aspect < 0.7 (tall) and a higher minimum area (humanoid targets are usually larger)
```

Thresholds start from the measured distributions of the three scenarios and will be locked in with real fixtures in P0; the classification result itself feeds into the quality Gate (if a run matches none of the three shapes → fail-closed degradation).

### 3.1 Pipeline Stages

```
MP4 → [1 Decode] → [2 Target detection (adaptive color)] → [3 Pixel→angle calibration] → [4 Static-target track reconstruction]
    → [5 Alignment with Raw trace] → [6 target-relative metrics] → [7 Quality Gate] → [8 Merge into analyzer]
```

1. **Decode**: reuse the frame-by-frame mode of `preprocess_visual_video_v1`; keep frame-budget/resolution checks, but change resolution handling to "record and scale" instead of a hard 1920x1080 gate.
2. **Target detection (adaptive color hypotheses + three-shape classification)**: no longer depends on manually reviewed HSV ranges. Subsample the first N frames (25 frames suffice for this run) to enumerate a **color hypothesis set**: {dominant saturated hue peak, dark cluster (V≤80), bright cluster (V≥200, low saturation)}; run mask detection once per hypothesis and pick the best hypothesis by scoring "plausible blob count/size + three-shape classification hits + spatiotemporal stability". **The saturated-peak hypothesis points to the wrong thing in dark-target scenarios** (measured on 54004: the green background took 99.9% of the saturated peak, the real targets are black spheres, and only the dark hypothesis detected 100%); if no hypothesis meets the bar → fail-closed degradation. KovaaK target color is determined by the skin but is constant within a single run.
3. **Pixel→angle**: horizontal deg/px = FOV/width (Stats config FOV; Valorant/Horiz FOVScale 103). counts→deg uses DPI+cm_per_360. Video-side target angular offset and input-side integrated angular offset can be regressed against each other for cross-checking (self-check Gate).
4. **Static-target tracks**: organized by "appear/disappear events" (spawn frame, death frame, median position over lifetime), without per-frame identity; death events are paired with Stats kill rows by time window.
5. **Alignment**: canonical_ms = window.start + pts_ms + decodePreroll_ms (**preroll must be written into video_time_mapping, bumping the version to v2** — this is the only necessary extension this proposal makes to the frozen contract).
6. **target-relative metrics (newly unlocked)**:
   - Per flick: target angular offset (deg, x/y components), actual integrated displacement (deg), overshoot ratio (signed), landing error vector (deg), initial approach angle.
   - Per miss: target-relative-to-crosshair vector at click time = miss distance/direction (deg) — the spike can already measure this directly.
   - Per kill: residual precision (target center-crosshair distance; spike measured median ~16px ≈ 0.85°).
   - Session level: overshoot distribution, directional bias distribution, miss spatial map (left/right/up/down systematic bias).
7. **Quality Gate (each run produces a `generic_visual_quality` summary)**: target color confidence, frame coverage (spike baseline 98.6%), kill pairing rate, angle calibration regression residual. If any falls short → the run falls back to the existing input-only baseline, with limitations labeled truthfully (fail-closed, consistent with the existing `visual_quality_profile` philosophy, but without exact-hash pre-review).
8. **Integrate into analyzer**: as an enhancement layer on top of the static_clicking baseline, replacing the `target_relative_facts_unavailable` limitation (only when the Gate passes).

### 3.1.1 Capsule target real-world test addendum (main session 2026-08-16, run 54008 VSS GP9; Diandian provided the footage and target color "black" on site)

- Footage: VSS GP9, black vertical capsule, white-background scenario (median S=0). All four naive hypotheses failed: the saturated hue peak was ruined by the white background; the V≤80 dark cluster + 5×5 morphological opening ground the target to pieces (anti-aliased edge V falls in 80-90), leaving only the HUD horizontal bar
- How it was cracked: inter-frame differencing located a tall vertical blob in the center → dissected the blob's real HSV → corrected to **V≤90, S<60, no opening** → the vertical capsule emerged
- Final detection (720 sampled frames): **all 62 detections fall within the vertical capsule signature** (aspect median 0.47, range 0.38-0.79; height 63-134px, median 107px), count matches the order of magnitude of the switching kill cadence; the 8.6% frame coverage reflects the scenario's nature of single targets with short lifetimes, not a detection defect
- **Design revision**: add a fourth hypothesis to the color hypothesis set: "low-saturation dark cluster (V≤90, S<60, no opening)"; HUD exclusion = shape range + coordinate window of the central active area; white-background black-target scenarios are covered by this hypothesis
- Status of the three target types: sphere ✅ (54006/54004), humanoid ✅ (53993), vertical capsule ✅ (54008, this section). The risk table item "vertical capsule target not tested on real footage" can be closed. Spike script `E:\DevCache	emp\cv-spike\capsule_final.py`

### 3.2 Selection rationale

- **Color segmentation vs template matching**: target shape varies with distance/blur and perspective scaling spans 3.6-87px, so templates would need a multi-scale pyramid, which is costly and brittle against skin variants; color segmentation is insensitive to shape, runs at 13.9ms/frame (can be cropped to <4ms), and the repo already has a mature implementation with ambiguity handling. Choose color segmentation.
- **Color segmentation vs general-purpose detectors (YOLO-like)**: the three-shape prior locks the target space into 3 templates — a closed set can be discriminated with contour features, no open-set detector needed; moreover, neural networks violate the constraints of local determinism + no heavy model distribution (model files, cross-platform, and determinism all become problems), and the background is clean enough not to need one. The two-stage discrimination of color hypothesis set × three-shape classification has been validated on three classes of real footage: sphere/humanoid/dark sphere (2.4b). Revisit only if a skin appears where "none of the three shapes match".
- **Crosshair trajectory: Raw reconstruction vs video detection**: use Raw. The KovaaK crosshair is always at the screen center (spike verified dx/dy median <5px), so detecting the crosshair in video gains nothing and introduces occlusion/color conflicts; Raw's 1ms sampling far exceeds 60fps, and all flick morphology metrics are already produced by the native pipeline. Video is responsible only for "where the target is", input is responsible for "how the crosshair moves" — the two are stitched together on the canonical timeline.
- **Hit association**: reuse the decision semantics of `associate_one_shot_kills_v1` (unique time window + unique geometry + fail-closed), but go through a new generic rule binding (no exact scenario profile ref required), with output labeled `association_kind=generic_visual`, confidence<1.0, tiered in product semantics from the reviewed path.

### 3.3 Architecture integration points

| Layer | Integration |
|---|---|
| worker stage | `worker.py` multimodal branch: static_clicking no longer skips vision directly (`worker.py:2749`); add a generic producer resolution path (resolution failure still degrades quietly, behavior unchanged) |
| Isolated process | Reuse `visual_worker_process` + 600s timeout; measured 67s is within budget |
| producer registration | `worker_visual_producers.py` adds `_build_generic_static_clicking_producer()`: selector matches by aim_family=static_clicking + resolution (no scenario_hash), quality profile status uses `limited` (as distinct from exact reviewed's `accepted`) |
| evidence layer | signal_bundles (target trajectories)/event_bundles (spawn/death/association events) of `analysis_evidence_artifact.v1` + new metric_records; reuse the existing schema, no breaking changes |
| Metrics layer | Add an enhanced `static_clicking.generic_visual.v1` alongside `STATIC_CLICKING_BASELINE_ANALYSIS_VERSION` |
| Coach-side unlock | overshoot direction/magnitude, miss vector distribution, landing-point residuals — exactly the missing other half of the evidence noted in [[peripheral-analysis-patterns]] and the knowledge base: "the input side can only see motion morphology, not landing points" |

### 3.4 Phased effort

| Phase | Scope | Estimate |
|---|---|---|
| **P0 minimum viable** | Color hypothesis set (saturated peak/dark cluster/bright cluster) + three-shape classification + static target spawn/death + kill pairing + hit/miss association + miss vector and kill residual metrics + quality Gate + preroll into mapping v2 + tests (real run 54006 as fixture) | 3-5 working days |
| **P1** | Flick-level target-relative full metrics (overshoot ratio, landing error, first-approach angle) + angular calibration regression self-check + per-flick video/input joint timeline + frontend DataView display | 3-4 working days |
| **P2** | Multi-color/multi-class targets (robustness to skin changes), non-horizontal-band scenarios (vertical/2D grid targets), generic-ization of the dynamic/target_switching families, spawn position distribution (spawn preference analysis) | Evaluate as needed |

### 3.5 Risks and alternative routes

| Risk | Impact | Mitigation |
|---|---|---|
| Target color close to background/dark skin | Saturated hue peak points to the background (measured on 54004) | Color hypothesis set must include dark cluster/bright cluster hypotheses; arbitrate between hypotheses by shape signature + spatiotemporal stability scoring; still not unique → fail-closed |
| Dark target × dark background (both low V) | Dark hypothesis mask blows up | Area cap + shape classification as fallback; all three hypotheses fail → degrade and record limitation |
| ~~Vertical capsule target not tested on real footage~~ | Tested (2026-08-16 run 54008, see 3.1.1): all 62 detections fall within the shape signature | Closed; low-saturation dark cluster added to the hypothesis set |
| Death animation afterimage | Kill pairing rate drops (spike: 59/130 not cleanly matched) | Segment at kill boundaries + last stable position within the segment; animation length learned automatically from frame statistics |
| Motion blur | Missed detections in near frames | Bounding box radius + look-back window to pick the best frame; if needed, interpolate target position from adjacent frames (static targets have constant positions, naturally blur-resistant) |
| Multi-target ambiguity | Identity mismatch | Hit decision only needs "unique center coverage"; identity-type analysis deferred to P2 |
| Missing/drifting preroll | Time misalignment → everything wrong | Carried explicitly in mapping v2; without a receipt preroll, auto-estimate the offset via kill-disappearance correlation and label the uncertainty |
| Resolution/FOV variants | Angular calibration error | Read everything from the Stats config per run, never hardcode; resolution scaling factor goes into detector config |
| Performance (1080p60×300s) | Over budget | Measured 67s/60s; with cropped band + optional half resolution ~30s/60s, a 300s run ~150s, still within 160s; if still insufficient, subsample (static targets only need full frame rate around spawn/death) |

**Alternative route (if the color route fails completely on some skin family)**: frame differencing (static background + moving target spawn/death naturally produce a difference signal) as the detection fallback, at a cost likewise on the order of traditional CV; still no neural networks introduced.

## 4. Verification checklist for this spike (rerunnable)

```text
1. detect.py       → detection rate 98.6%, 13.9ms/frame          [Passed]
2. kills_assoc.py  → kill↔dying target 71/130, dx/dy≈0      [Mechanism holds, tracker pending segmentation]
3. scan_offset.py  → preroll +122ms direction/magnitude confirmed      [Passed]
4. associate.py    → hit decisions 90/137 (expected 130)        [Partial: blur/afterimage cause missed decisions, improvement path clear]
5. Self-calibration regression       → insufficient samples                          [Not achieved, switched to deterministic calibration from Stats config]
6. generic_check   → 53993 humanoid 99.7%, 54004 dark sphere     [Passed; exposed blind spot of the saturated peak hypothesis,
                                                      dark hypothesis fills it 100%; capsule target pending verification]
```

Environment: repo `.venv` (cv2 5.0.0 / numpy 2.4.6 already present; requirements.txt / product code / git working tree not modified).
