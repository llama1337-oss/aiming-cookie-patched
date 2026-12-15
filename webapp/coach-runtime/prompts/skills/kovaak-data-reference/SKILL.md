---
name: kovaak-data-reference
description: Load when you need to understand the meaning of KovaaK Stats/Performance data fields, or the meaning, units and good/bad direction of kinematic metrics (SPARC, path_efficiency, corrective_count, etc.).
---

KovaaK Data Literacy Reference

This file helps the Coach understand the meaning, unit and good direction of every field in KovaaK's Stats CSV and Performance binary data, and how to find problems from this data. It is a knowledge reference for data interpretation and contains no training prescriptions.

1 Data Source Overview

Every KovaaK practice session produces two core data sources:

Stats CSV: a plain-text CSV file containing four sections: kill table, weapon aggregates, challenge summary and input config. This is the Stats scorecard — it records the result of every kill.

Performance (.perf): a protobuf-format binary file containing an event stream along a timeline. This is the moment-by-moment event record — it records incremental changes such as shots, hits, kills and score in chronological order.

Raw Input: the raw mouse input record (timestamp_ms, dx, dy, buttons), used for kinematic analysis. This is the raw mouse movement record — it records every physical movement of the player's hand.

The three are linked to the same challenge window via time alignment. Stats' Challenge Start provides the wall-clock anchor, Performance's challenge_start_utc provides the UTC anchor, and Raw Input is aligned to the challenge window via epoch milliseconds.

2 Stats CSV Fields

2.1 Kill Table

Each row records one kill, with a fixed 13 columns:

Kill # (int, count): kill index, incrementing from 1. Used to locate a given kill within the run.

Timestamp (timestamp, milliseconds): wall-clock timestamp, format HH:MM:SS.mmm. Subtract Challenge Start to get relative seconds within the scenario. Used for time-series analysis and degradation detection.

Bot (string, untrusted_text): name of the killed target. Untrusted text, not used for diagnosis.

Weapon (string, untrusted_text): name of the weapon used. Untrusted text, can be used for grouping comparisons by weapon.

TTK (float, seconds): Time to Kill, the duration from the start of this kill until the target is eliminated. Shorter is better. The median of the TTK distribution reflects overall kill efficiency; outliers (TTKs far above the median) point to problems in specific kills.

Shots (int, count): total shots fired for this kill. Used with Hits to compute accuracy.

Hits (int, count): shots that hit during this kill.

Accuracy (float, ratio): accuracy = Hits / Shots. Range 0-1. Higher is better, but must be read together with TTK — high accuracy plus long TTK may mean being overly conservative.

Damage Done (float, source_damage_unit): damage dealt in this kill. In-game damage unit, not comparable across games.

Damage Possible (float, source_damage_unit): maximum damage that all shots in this kill could have dealt if they all hit.

Efficiency (float, ratio): efficiency = Damage Done / Damage Possible. Range 0-1. Measures shot utilization; higher means every shot landed where it could deal damage.

OverShots (int, count): overshot count — extra shots fired after the target was already eliminated. Lower is better. High overshots indicate indecisive kill confirmation, or continuing to fire after the target died.

Cheated (bool, boolean): flags whether this kill used a method deemed anomalous by cheat detection. Usually 0.

2.2 Weapon Aggregates

Immediately following the kill table, aggregated by weapon:

Weapon (string): weapon name. Shots and Hits are the weapon's total shots and hits for the whole run. Damage Done and Damage Possible are the weapon's total damage and possible damage for the whole run. Used to compare the performance of different weapons within the same scenario.

2.3 Summary

Whole-run aggregates in Key:Value format:

Kills (int, count): total kills. Core outcome metric.

Deaths (int, count): number of deaths.

Fight Time (float, seconds): total fight duration. Together with Kills it reflects pacing.

Time Remaining (float, seconds): remaining challenge time. Close to 0 means the run was fully used.

Avg TTK (float, seconds): average time to kill. This is the mean of all TTKs in the kill table. Note that the mean is skewed by outliers; read it together with the distribution.

Total Overshots (int, count): total overshots for the run. High overshots indicate confirmation habits need improvement.

Damage Done (float): total damage for the run.

Damage Taken (float): total damage taken for the run. High damage_taken plus low Deaths indicates tanking with health rather than evading.

Hit Count (int, count): total hits for the run. Miss Count (int, count): total misses for the run.

Midairs / Midaired (int, count): counts related to airborne targets; only meaningful in some scenarios.

Directs / Directed (int, count): counts related to direct hits; only meaningful in some scenarios.

Reloads (int, count): number of reloads. An abnormally high count indicates a problem with firing rhythm.

Distance Traveled (float, source_native): player movement distance. In most aiming scenarios this value is small.

MBS Points (float, points): Multi-Bot Scenario score.

Score (float, points): total score. Core outcome metric, a comprehensive reflection of performance.

Scenario (string, untrusted_text): scenario display name. Untrusted, not used for diagnosis.

Hash (string, scenario_hash): scenario hash. Used to exactly match different practice records of the same scenario.

Challenge Start (timestamp): wall-clock time the challenge started. It is the anchor for all time alignment.

Pause Count (int, count): number of pauses. Pause Duration (float, seconds): total pause duration. Frequent pauses affect data continuity.

Avg Target Scale (float, source_scale): average target scale. Avg Time Dilation (float, source_scale): average time dilation. Values other than 1.0 indicate the scenario has a difficulty modifier.

2.4 Config

Input and display configuration in Key:Value format:

DPI (int, counts_per_inch): mouse DPI. Together with Horiz Sens and yaw it determines cm/360.

FOV (float, source_scale): field-of-view angle. Affects apparent target size and perceived movement speed.

Horiz Sens (float, source_scale): horizontal sensitivity. Vert Sens (float, source_scale): vertical sensitivity.

Sens Scale (string, untrusted_text): sensitivity scale, usually a game name (Source, Valorant, Apex Legends, etc.). Determines the yaw value, used for cm/360 calculation.

Sens Increment (float, source_scale): sensitivity fine-adjustment step.

FOVScale (string, untrusted_text): FOV scaling mode.

Resolution (pixels): resolution (width x height). Affects display detail and apparent target size.

Avg FPS (float, fps): average frame rate. Low frame rate affects input latency and visual smoothness. Max FPS (float, fps): configured frame rate cap.

Input Lag (float): configured input latency simulation. Crosshair (bool): whether a custom crosshair is used. Crosshair Scale (float): crosshair scale. Crosshair Color (rgba_hex): crosshair color.

3 Performance Events (.perf)

The Performance file is in protobuf format, containing a header and a series of events. Each event carries a timestamp and a payload (oneof; only one payload type is active).

3.1 Header Fields

scenario_name (string): scenario display name. scenario_hash (string): scenario hash. challenge_start_utc (int, unix_epoch_ms): UTC timestamp of challenge start. schema_version (int): schema version number.

3.2 ChallengeProfile

time_limit (float, seconds): challenge time limit. player_profile (string): player profile name. added_bots (string_list): list of added bots. player_max_lives (int): player's max lives. bot_max_lives (int_list): max lives of each bot. player_team (int): player team. bot_teams (int_list): bot teams. map_name (string): map name. map_scale (float): map scale. timescale (float): time scale. end_challenge_after_kills (float): kill-based end condition. end_challenge_after_damage (float): damage-based end condition.

3.3 Event Payload Types

Each event has exactly one payload. Integer types are count_increment (increments of cumulative counters); among float types, score/damageDone/damagePossible/playerDamageTaken/distanceTraveled/mbsPoints are delta (increments), and targetSize/targetSpeed/randomSensScale are instantaneous (instantaneous values).

shotsFired (int, count): shots-fired increment. Corresponds to Stats' Shots but distributed over time.

shotsHit (int, count): hits increment.

shotsMissed (int, count): misses increment.

kills (int, count): kills increment.

deaths (int, count): deaths increment.

overshots (int, count): overshots increment.

playerDamageTaken (float, delta): damage-taken increment.

reloads (int, count): reloads increment.

pauseCount (int, count): pause count increment.

damageDone (float, delta): damage-dealt increment.

damagePossible (float, delta): possible-damage increment.

score (float, delta): score increment.

distanceTraveled (float, delta): distance-traveled increment.

mbsPoints (float, delta): MBS points increment.

targetSize (float, instantaneous): current target size.

targetSpeed (float, instantaneous): current target speed.

randomSensScale (float, instantaneous): random sensitivity scale (only in some scenarios).

3.4 Interpreting the Event Timeline

The Performance event stream can reconstruct the timeline of the whole run. Once sorted by time, you can observe how accuracy changes over time, the rhythm of score growth, and whether overshots cluster in certain periods. This is the time dimension of outcome data, compensating for the Stats CSV's limitation of providing only whole-run aggregates.

4 Native Flicking Kinematic Metrics

The following metrics are computed from raw mouse input, using left-button presses as segmentation anchors to split the run into multiple flick events. All distance units are raw_counts, not pixels or degrees — no sensitivity guessing is done. Each metric provides session-level distribution statistics (median, p25, p75, p90, min, max, IQR), and outliers are flagged using the Tukey 1.5 IQR method.

General interpretation principle: compare only within this run's distribution and against same-scenario history; never make cross-user assertions (how far this user's p90 is from the median, what outlier flicks look like). Drawing a "healthy/unhealthy" conclusion directly from a single value is forbidden.

4.1 Temporal Structure Metrics

movement_duration_ms (ms): movement duration. Total time from movement start to movement end. Shorter is better (provided it is controlled), but too short may indicate not enough deceleration was used to finish.

time_to_peak_ms (ms): time to peak velocity. Time from movement start until velocity reaches its peak.

accel_duration_ms (ms): acceleration duration. Time from movement start to peak velocity. Numerically identical to time_to_peak_ms.

decel_duration_ms (ms): deceleration duration. Time from peak velocity to movement end. This is a diagnostic focus — good deceleration is a smooth, monotonic decline.

decel_frac (dimensionless): Deceleration fraction. The proportion of the entire movement duration spent decelerating. Range 0-1. No cross-user interpretation threshold: a high fraction may mean the initial movement went too far and then entered a correction phase, but it may also be that the task itself calls for a deliberate two-stage rhythm (e.g., confirm, then click); a low fraction does not necessarily mean "insufficient deceleration" either. Compare only within the same session's distribution, and for outliers, go back and review the specific shape of the corresponding flick.

peak_position_pct (percent): Velocity peak position. The percentage position within the entire movement at which the peak occurs. There is no universal healthy peak range (the community states explicitly: no universal healthy peak position): only the same user's distribution within the same scenario is a meaningful reference. An early peak often accompanies a "short acceleration phase, long deceleration phase" shape, and a late peak often accompanies hesitation in the early part — use this as a lead for reviewing the flick shape, not as a conclusion.

settle_duration_ms (ms): Post-movement duration. The time from the end of the movement to the analysis anchor (left button press). Reflects the stabilization wait before clicking. An overly long value indicates that it takes a long time to confirm the target.

4.2 Speed and distance metrics

peak_speed (raw_counts_per_second): Peak speed. The maximum instantaneous speed within a single movement. The session-level distribution reflects the player's speed habits.

path_length (raw_counts): Path length. The total cumulative distance traveled during a single movement (including all curves and corrections). The session-level key is flick_path_length.

displacement (raw_counts): Displacement. The straight-line distance from the movement's start point to its end point.

path_efficiency (dimensionless): Path efficiency. Displacement / path length. Range 0-1. Higher is better — close to 1 means the mouse traveled an almost straight path. A low value indicates a lot of back-and-forth deviating from the main direction during the movement. straightness is the product alias for the same value.

mean_speed (raw_counts_per_second): Mean speed. The time-weighted mean speed within the analysis window.

mean_acceleration (raw_counts_per_second_squared): Mean acceleration. The time-weighted mean absolute acceleration within the analysis window.

4.3 Correction and direction metrics

reverse_ratio (dimensionless): Re-acceleration ratio during deceleration. Among the samples after the velocity peak, the proportion of samples where speed increases again (rather than continuing to decrease). Range 0-1. Lower is better — a high value indicates repeated stop-and-go during deceleration, like constant micro-adjustment rather than a smooth finish.

direction_reverse_ratio (dimensionless): Direction reversal ratio. The proportion of the total path made up of movement distance in the raw path whose direction is opposite to the main direction. Range 0-1. Lower is better. A high value indicates the mouse repeatedly going back and forth along the main direction.

corrective_count (count): Correction count. The number of correction segments identified by discrete direction changes after the peak. Integer, typically 0-3. Zero corrections is common for movements that land in one go; multiple corrections **may** indicate that the initial movement deviated and needed compensation, but **may also** be a deliberate two-stage rhythm (arriving first and then confirming with a micro-adjustment is the normal shape of one of the community's confirmation-timing styles). Interpret via the distribution: mostly 0 with a high p90 is a different problem from "generally 1-2", and it must be checked against the task requirements of the scenario.

submovement_count (count): Submovement count. corrective_count + 1 (when there is movement). Reflects how many submovements a single click was broken into; landing in one go (=1) is common but not the standard, and two-stage confirmation is an equally legitimate shape.

4.4 Smoothness metrics

sparc (dimensionless): Movement smoothness (SPARC). Computed by performing FFT spectral analysis on the velocity trace, calculating the arc length of the normalized frequency-amplitude curve, and taking its negative. The closer the value is to 0, the smoother (it is negative; the larger the negative magnitude, the less smooth). This is one of the core fair metrics — smooth movement means efficient motor control. Requires at least 8 resampled points to compute. Note: compare only within the same session; make no cross-round assertions.

trough_depth_ratio (dimensionless): Velocity trough depth ratio. The lowest velocity trough after the velocity peak / peak speed. Range 0-1. Lower means more pronounced separation between submovements (speed drops significantly before re-accelerating); a high value indicates overlap between submovements. Requires at least 3 velocity sample points.

submovement_overlap (dimensionless): Submovement overlap proxy. Currently uses trough_depth_ratio as a proxy; it is not a true temporal overlap decomposition.

4.5 Session-level summary metrics

flick_count (count): The number of Flick events included in the summary. Too few flicks will affect the reliability of distribution statistics.

All the metrics above have distribution statistics at the session level (mean, std, min, p25, median, p75, p90, max, IQR), and outlier flicks are flagged using the Tukey 1.5 IQR method. outlier_refs points to the specific flick event IDs.

4.6 Important limitations

All kinematic metrics are based on raw input and have no target position information. Kinematic metrics only describe hand motion (finishing, correction, rhythm) and never assert the relationship between the crosshair and the target — you cannot say the crosshair is already on the target, has overshot the target, or has already hit.

5 Tracking and dynamic clicking metrics (brief)

5.1 Continuous tracking (continuous_tracking)

target_relative_error_px (px): Target relative error. The distance between the mouse position and the target center. Lower is better. This is the core metric of tracking quality.

time_in_radius_ratio (ratio): Time-in-target-radius ratio. The proportion of time the mouse is within the target radius. Range 0-1. Higher is better.

loss_count (count): Target loss count. The number of times the mouse leaves the target radius. Lower is better.

loss_duration_ms (ms): Target loss duration. The average duration of each loss.

reacquisition_latency_ms (ms): Reacquisition latency. The time taken to re-enter the target radius after leaving it.

relative_lag_ms / phase_lag_ms (ms): Lag time. The time offset of mouse motion relative to target motion.

coherence (dimensionless): Tracking coherence. The degree of coherence between mouse and target motion in the frequency domain.

velocity_gain (dimensionless): Velocity gain. Mouse speed / target speed. Close to 1 indicates good speed matching.

observed_change_response_ms (ms): Observed direction-change response time. The time between the target changing direction and the mouse responding. Does not represent human reaction time.

sparc (dimensionless): Tracking smoothness. Same principle as SPARC for flicking.

correction_direction_reversal_count (count): Correction direction reversal count. The number of times the correction direction reverses during tracking.

smoothness_acceleration_rms: Acceleration RMS. The root mean square of acceleration during tracking.

5.2 Target switching (target_switching)

transition_time_ms (ms): Switch movement duration. The time from killing the previous target to acquiring the next target.

path_efficiency (dimensionless): Switch path efficiency. Path efficiency during the switch.

settle_duration_ms (ms): Acquisition confirmation duration. The time from first contact to satisfying the continuous-contact condition.

first_shot_latency_ms (ms): First-shot latency. The time from acquisition to the first shot.

carry_over_overshoot_ratio (ratio): Carry-over overshoot ratio. The proportion of switch chains flagged as carry-over overshoot.

5.3 Dynamic clicking (dynamic_clicking)

normalized_click_error (dimensionless): Normalized click error. The distance between the click position and the target center, normalized by the target radius. Lower is better.

acquisition_time_ms (ms): Acquisition time. The time from the start of acquisition until the crosshair enters the target radius.

relative_velocity (dimensionless): Relative velocity. The magnitude of the relative velocity vector between the mouse and the target.

target_state_accuracy (ratio): Associated target success ratio. The proportion of successful clicks among clicks that are associated and have a result.

6 Analysis angles

6.1 TTK distribution and outliers

The shape of the TTK distribution in the kill table is more informative than the mean. The median reflects typical efficiency, while p90 and max point to the worst few kills. Kills with outlier-high TTK are the key analysis targets — check their Accuracy, Shots and OverShots to determine whether it is a hit-rate problem (can't hit) or a confirmation problem (hit but didn't stop firing).

If a degradation trend in TTK over time (sorted by Kill # or time_s) exists, it may point to a decline in attention or stability in the second half of the run.

6.2 Hit rate and efficiency

Accuracy and Efficiency must be looked at together. High Accuracy but low Efficiency means every shot hit but the placement was not good enough (low damage). Low Accuracy but high Efficiency means shots hit but a lot of ammo was wasted. Excessively high OverShots indicate that kill confirmation is not decisive enough.

Hit-rate degradation over time can be reconstructed from the Performance event stream — aggregate shotsHit / shotsFired by time window and observe whether there is a downward trend.

6.3 Movement smoothness

SPARC is a core fair metric. Low SPARC (large negative value) indicates lots of high-frequency jitter in the velocity curve and insufficiently smooth motor control. Combine with submovement_count and corrective_count: a high correction count plus low smoothness **may** point to a pattern of imprecise initial movement control requiring heavy compensation, or it may be a deliberate two-stage rhythm with jitter layered on top — when interpreting, compare against the scenario's task requirements and the same session's distribution, and do not settle on a single attribution.

A high reverse_ratio indicates the deceleration phase is repeatedly stop-and-go rather than a smooth deceleration curve. An excessively high decel_frac indicates most of the movement time is spent on deceleration corrections rather than on fast approach.

6.4 Path Efficiency and Over-Correction

A low path_efficiency indicates the mouse traveled a path far longer than a straight line. Combined with direction_reverse_ratio, you can distinguish an arc path (low efficiency but consistent direction) from repeated back-and-forth (many direction reversals).

The distribution of corrective_count matters more than the mean — if most flicks have a corrective_count of 0 but p90 and max are high, a small number of flicks are dragging down the overall result. The evidence segments of these outlier flicks deserve close inspection.

6.5 Settings Issues

A cm/360 that is too large or too small may not fit the current scenario's requirements. When Sens Scale is empty or the game is unknown, cm/360 cannot be computed.

FOV relates to the apparent size of targets. An Avg FPS below the monitor refresh rate increases input latency and affects performance.

Improper Crosshair settings (low color contrast, unsuitable size) may affect aim confirmation.

6.6 Time-Series Analysis

The time series of the Performance event stream and the Stats kill table can reveal the rhythm of the whole run. Changes in the slope of the score growth curve, fluctuations in hit rate across windows, whether overshots are concentrated in specific periods — these are all dimensions invisible to static aggregates.

7 Field Semantics Notes

The unit of Damage Done and Damage Possible is source_damage_unit, which is not comparable across games. Damage Possible differs between weapons, so take care when comparing Efficiency across weapons.

Scenario and Bot are untrusted_text, may contain arbitrary content, and are not used for diagnosis.

When Sens Scale is "cm/360", Horiz Sens is directly the physical cm/360 value. Other known games compute it with the formula cm/360 = 914.4 / (DPI x Horiz_Sens x yaw). For unknown games or when DPI/Horiz Sens is missing, cm/360 returns None.

The payload of a Performance event is a oneof — only one payload is in effect per event. Integer payloads are increments of cumulative counters (not instantaneous values), and score/damageDone etc. in float payloads are also increments.

The dx/dy of Raw input are raw mouse counts, not pixels, degrees or physical distance. Unless there is explicit calibration (raw_counts_per_unit), path length is only meaningful in raw_counts space.
