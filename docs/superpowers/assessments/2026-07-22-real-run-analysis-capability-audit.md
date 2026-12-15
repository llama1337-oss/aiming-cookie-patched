# Real Run Analysis Capability Audit

> Status: assessment completed on 2026-07-22. This document centrally records the existing real-machine data, the capture rules that have already been productized, and the Analysis Gate these evidence items can support. It is not a capture implementation plan, nor does it authorize re-capturing the normal/timescale/restart evidence that already exists.

## 1. Conclusion

Complete Coach Task 6 can no longer use "missing real Runs" or "capture receipt does not carry the complete `observed_visual_domain`" as a blocking reason. The current machine already retains three accepted canonical four-file sets and one pause negative case:

- static normal: `1wall 6targets small`;
- dynamic/timescale: `1wall5targets_pasu`;
- static post-Restart: `1wall 6targets small`;
- pause diagnostic: `1wall 6targets small`, explicitly not to be used as a canonical positive case.

The real data is sufficient to begin the visual producer audit for static/dynamic clicking. What is genuinely still open is: manual annotation, the center/radius/identity/re-entry error of the current detector on real frames, producer review, and a quantified quality profile. No complete four-file set from the same family has yet been found for tracking and target switching; these must remain as their own analyzer/release Gates, and clicking data must not be allowed to impersonate them.

## 2. Real-Machine Dataset Index

| Evidence ref | Location | Scenario / family | Status and purpose |
|---|---|---|---|
| `field:task4-normal@2026-07-19` | `E:\DevCache\temp\aiming-cookie-task4-normal-20260719-130214` | `1wall 6targets small` / static clicking | accepted canonical positive case; MP4, Raw, Stats, Performance complete |
| `field:task4-timescale@2026-07-19` | `E:\DevCache\temp\aiming-cookie-task4-timescale-20260719-131856` | `1wall5targets_pasu` / dynamic clicking | accepted canonical positive case; `timescale ~= 0.7`, 85.694-second four-file set complete |
| `field:task4-restart@2026-07-19` | `E:\DevCache\temp\aiming-cookie-task4-restart-20260719-145546` | `1wall 6targets small` / static clicking | accepted post-Restart positive case; contains only the completed post-restart Challenge |
| `field:task4-pause@2026-07-19` | `E:\DevCache\temp\aiming-cookie-task4-pause-20260719-133540` | `1wall 6targets small` / pause negative | diagnostic-only; no accepted canonical Raw/MP4, must not be used to train detector/profile |
| `field:run-52096@2026-07-20` | AppData Run `52096` + `E:\DevCache\temp\aiming-cookie-task9-field-20260720-021334` | `1wall 6targets small` / product path | current best real product-chain positive case; 60-second MP4, 41,363 Raw points, Stats/Performance fingerprints and receipt/window consistent |
| `field:run-52060@2026-07-20` | AppData Run `52060` + Task 7 repair evidence | static / Raw-tail negative | managed Raw is 6,722 ms from canonical end; cannot serve as a complete Raw positive case |
| `field:run-52058@2026-07-20` | SQLite Run `52058` + Task 7 repair evidence | static / pause negative | `pause_unsupported`, `video_pause_unsupported`, no canonical window, no normal Analysis mode |
| `field:run-52136@2026-07-20` | AppData Run `52136` + Task 7 interrupt evidence | static / recovery | idempotent same-Run recovery after interrupted finalization; used for lifecycle, not for detector quality |

The external real-machine directories are local field evidence, not distributable test fixtures. CI must not depend on these absolute paths; if small fixtures are extracted later, distributability must first be confirmed, the source hash and annotation protocol recorded, and the original field evidence ref retained.

## 3. Traceability Matrix of Established Rules

| Rule | Product contract | Implementation and tests | Real-machine/SQLite result | Analysis implication |
|---|---|---|---|---|
| normal, `Pause Count = 0` | PRD 7.1, Architecture 2/3, Roadmap Gate | `time_alignment.v2`, Run Finalizer, capture/finalization tests | Task 4 normal, Run 52096 pass | Can produce a canonical Run; still requires each analyzer/quality Gate |
| timescale-only, `Pause Count = 0` | Same as above | timer/performance window tests | `1wall5targets_pasu` 85.694 seconds pass | Can serve as real dynamic clicking input |
| `Pause Count > 0` | Explicitly fail closed | `time_alignment.py` pause guard, `video_pause_unsupported` finalizer tests | Run 52058: alignment unavailable, no canonical window/MP4/Raw claim | Does not enter normal automatic Analysis; used only as negative/diagnostic evidence |
| Restart | Automatic finalization contract | source revision/finalization tests | Task 4 restart retains only the completed post-Restart run | previous attempt must not be mixed into analysis |
| encoded-video coverage gap | Architecture/lifecycle contract | commit-first invalidation, tombstone tests | field evidence triggered `video_coverage_gap` | Must not retain a falsely complete MP4/Raw claim |
| Raw canonical tail coverage | Raw barrier contract | barrier/coverage tests | Run 52060 negative case, Run 52096 fixed positive case | incomplete Raw must not enter input-native/multimodal readiness |
| interrupted finalization | recovery contract | startup reconciliation tests | Run 52136 idempotent same-Run recovery | Does not duplicate Run/export, does not change evidence identity |

These rules have already been implemented separately in PRD/Architecture, code, tests and SQLite Run state. What is missing is a centralized index, not the rules themselves.

## 4. What the Four Input Types Actually Provide Today

### MP4

- decoded resolution, frame PTS, fully visible pixels;
- aim point at the fixed viewport center;
- observable appearance of target/background/HUD;
- can locally generate target center, visible radius, track, occlusion and scene-state candidates.

MP4 does not directly provide semantic labels. Target identity, appearance class, background class and outcome events must be established by a reviewed producer, annotation or other formal source, and must not be guessed from field names.

### Stats

All four existing field Stats sets contain:

- scenario, hash, Challenge Start, Pause Count/Duration;
- resolution `1920x1080`, FOV `103.0`, Resolution Scale `100.0`;
- crosshair asset presence, scale `0.7`, color `000101FF`;
- sensitivity, DPI, kill rows, weapon/outcome aggregates.

The Stats `Resolution Scale` must not be silently renamed to UI scale; the crosshair asset basename must also not enter Coach.

### Performance

- scenario/hash, map name/scale, time limit, timescale, team/bot profile;
- roughly 1 Hz metric-change records, including available fields such as shots/hits/misses/kills/damage/score/targetSize/targetSpeed;
- pause evidence and canonical alignment assistance.

Performance cannot by itself provide per-frame, per-shot-target or target identity ground truth.

### Raw Input

- capture-clock aligned `dx/dy/buttons/timestamp`;
- input kinematics and click anchors;
- does not provide absolute crosshair, targets, FOV, theme or target appearance.

## 5. Task 6 Contract Correction

### 5.1 Rejected Approach

**Receipt-centric seven-field gate**: requires capture receipt v2 to report resolution/UI scale/theme/map-background/target appearance/capture transform/FOV, and blocks all visual analysis whenever a field is missing.

Reasons for rejection: resolution/FOV/crosshair are already in Stats or MP4; theme/background/target appearance are inherently local video observation/producer validation problems; UI scale has not been proven to be a necessary input for all metrics; capture transform should be proven by the existing receipt/window, decoded resolution and versioned mapping. Pushing all of them onto capture would duplicate development and wrongly shift detector responsibility to capture.

### 5.2 Adopted Approach

**Evidence-led, per-metric compatibility gate**:

1. the worker consumes only the frozen existing Run inputs, does not re-read user source paths, and does not require a new capture receipt;
2. the runtime selector uses the exact scenario hash, decoded resolution, canonical video mapping version, and Stats FOV when the profile explicitly depends on it;
3. background/target/HUD semantics belong to annotation/profile review metadata, and labels are not guessed from video; the producer only generates numeric quality summaries such as candidate morphology/coverage, and these summaries must not be used to circularly self-certify detector correctness;
4. the visual quality profile declares, for each metric family, the selector keys it actually needs to match, annotation refs, error thresholds and forbidden uses;
5. compatibility and runtime quality are `accepted | limited | rejected` per metric family; unknown fields that are irrelevant to a given metric must not blanket-block all families;
6. observed context and quality results are written to a local visual artifact; Coach receives only the safe summary/limitations and evidence refs.

### 5.3 Counter-Evidence from Existing Real Frames Against the Current Detector

The targets in Task 4 normal/timescale are dark spheres in a white scenario, whereas the current synthetic test/producer only proves fixed HSV red circular targets. Applying a simple dark circular detector to real final frames detects both the targets and bottom HUD/text candidates; this shows the current implementation lacks a reviewed HUD mask, real appearance configuration and annotation error, and it must not be registered as a production producer.

This proves that the real blocker for Task 6 is detector/profile validation, not missing capture fields.

## 6. Usage Boundaries for Tasks 6-9

- Task 6: must first consume the normal/timescale/restart positive cases and pause/coverage negative cases to complete the real audit of the shared visual producer;
- Task 7 dynamic clicking: may use `1wall5targets_pasu` as the first real family Run;
- Task 8 tracking: still requires a complete real Run of the tracking family and manual annotation;
- Task 9 switching: still requires a complete real Run of the switching family and target identity/outcome chain annotation;
- Task 12 release Gate: each launch family still requires at least one real Run; clicking data must not substitute across families.

The Task 10 knowledge contract should not be blocked by "re-capturing existing clicking evidence"; however, without corresponding analyzer facts, a knowledge entry must not masquerade as an implemented diagnosis.

## 7. Next Gates

1. Build a sparse, reviewable annotation ledger for the normal and timescale MP4s;
2. Quantify center/radius, false positives, identity continuity, re-entry and coverage on real frames;
3. Make runtime compatibility consume only existing source-derived facts and producer-observed summaries;
4. Remove the worker's hard dependency on the upstream `observed_visual_domain` snapshot;
5. Turn normal/timescale/restart/pause into positive/positive/identity/negative regressions respectively;
6. Leave the missing tracking/switching evidence to their respective Tasks, without re-capturing static/dynamic clicking.

Until the above Gates are completed, keeping the production visual producer registry empty is the correct fail-closed behavior.

## 8. 2026-07-22 candidate field audit (does not constitute production review)

In this round, 6 frames were extracted from the existing normal canonical MP4 and 9 frames from the timescale/dynamic canonical MP4, producing a contact sheet and detector overlays. The audit materials are stored locally at `E:\DevCache\temp\aiming-cookie-task6-annotation-candidate-20260722` and do not enter the repository or the Provider.

A direct dark round-blob detector consistently treats the top timer text, the bottom scenario text and the center crosshair as candidates. After the candidate `visual_target_detector.v2` applied versioned normalized exclusion regions, no obvious HUD false positives or obviously missed visible dark spheres were observed in the overlays of these 15 frames; this only indicates that the configuration merits independent annotation review, and does not prove that center/radius/identity/re-entry meet the bar.

The code has added an annotation-vs-prediction evaluator that deterministically computes center median/p95, radius error, false-positive rate, coverage, identity-switch rate and occlusion re-entry accuracy. When no re-entry is observed, the result is `None + occlusion_reentry_not_observed` and must not be auto-filled as a pass; the quality profile now also binds the detector config ref, HUD mask version and review environment/target labels, and the worker rejects registrations where the detector config does not match the profile calibration ref.

This overlay check is not an independent manual annotation ledger, and has no second reviewer, continuous identity truth, occlusion/re-entry truth, restart/pause detector replay or distributable fixture. Therefore the production registry remains empty and Task 6 is still incomplete; the results in this section must not be used to start Task 10 or activate any launch family.
