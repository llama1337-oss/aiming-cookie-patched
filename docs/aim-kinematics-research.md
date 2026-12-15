# Aiming Kinematics & Community Consensus Research (advice.py Knowledge Foundation)

> **Status and boundaries**: This document explains kinematic evidence and the sources of existing rules; it is not a product scope, architecture contract, current implementation status or active implementation plan. The actual behavior of `advice.py` is defined by the current code and tests; the community conclusions, thresholds and old experimental results in this document must be re-validated before being used for new implementations.
> Purpose: records the kinematics research, real-data observations and community evidence that the `advice.py` rule engine relies on, and provides traceable rationale for the diagnostic signal → prescription mapping.
> Historical background: the early `flicking-analysis-plan.md` (not currently part of the active documentation set) once included Becker 2020 neuroscience, community schools and a pathological pattern table; this document supplements it with the methodology corrections and training prescription gaps found during real-data validation at that time.

## 1. Methodology Corrections (2026-06-28 Real-Data Validation)

The original plan's metrics exposed two problems on real 1w6ts data and must be corrected:

| Deprecated | Reason | Replacement |
|---|---|---|
| Deceleration-phase acceleration std (`decel_smoothness`) as a cross-person/cross-speed metric | Strongly correlated with peak_speed (measured corr=0.76); acceleration grows superlinearly with speed, so dividing by peak once is not enough → inherently higher for fast players, unfair | **Deceleration-phase linearity** `linearity`: normalized RMSE (/peak) of the deceleration-phase speed curve's deviation from a "uniform-deceleration straight line"; dimensionless and fair across speeds |
| Rest-gap segmentation (`extract_flicks` lookback merging) | Skilled players flick continuously with no rest gap between flicks → merged into overly long segments, 2/3 fewer flicks, peak_pos/two_stage fully distorted | **Speed-valley segmentation** `segment_by_valleys`: flick = span between adjacent speed valleys; robust to fast continuous flicks |
| `endpoint/peak` (old segmentation)| Large drift when the endpoint is not a valley | Under valley segmentation endpoint = valley, so endpoint/peak loses discriminative power; deceleration quality is judged by linearity/reverse instead |

New dimensions (missing from the original plan):
- **Deceleration-phase fraction `decfrac`**: deceleration-phase length / flick length. Measured "sharp acceleration + long deceleration" type has decfrac≈0.75, a core efficiency problem.
- **Path geometry**: `path_efficiency` (start-end straight line / actual path length, 1 = perfectly straight), `path_length_deg`, `direction` distribution.

## 2. Kinematic Gold Standard

- **Minimum-jerk trajectory** (Flash & Hogan): point-to-point movement speed is a **symmetric bell shape peaking at the midpoint (50%)**, the mathematical gold standard for movement smoothness.
- **Becker 2020** (measured aiming): the aim speed curve is an **asymmetric bell shape, deceleration phase > acceleration phase** — due to the endpoint precision required to hit accurately. Deceleration-phase kinematics are the **strongest signal** for predicting success or failure.
- Reconciliation: min-jerk is the "no precision pressure" ideal; aiming extends the deceleration phase because of hit requirements.
- **Healthy metric ranges** (advice thresholds are set from these):

| Metric | min-jerk ideal | Healthy aim | Deviation = problem |
|---|---|---|---|
| peak_position % | 50 | 35–50 | <30 acceleration too abrupt/deceleration too long; >60 sluggish acceleration |
| decfrac | 0.50 | 0.50–0.65 | >0.7 creeping in the deceleration phase; <0.4 insufficient deceleration/crashing in |
| linearity (uniform-deceleration linearity)| Low | <0.12 | >0.15 uneven braking (for deceleration jitter see sparc)|
| sparc (deceleration-phase smoothness, §6.1)| High (≈0)| No general healthy range in v2 yet | Only view individual trends under the same input mode + metric version; absolute thresholds pending calibration on real data |
| reverse fraction | 0 | <0.18 | >0.22 sawtooth/repeated corrections in the deceleration phase |

## 3. Diagnostic Signal → Prescription (advice.py Core Rules)

Community consensus sources: r/FPSAimTrainer, r/aimlab, Voltaic VDIM guide, Steam KovaaK discussions.

| Diagnostic signal | Threshold (preliminary) | Diagnostic statement | Prescription |
|---|---|---|---|
| High decfrac | >0.65 | Sharp acceleration + long deceleration; creeping in the deceleration phase | Decelerate decisively in one go; pasu / 1w4ts to practice full acceleration-deceleration; mindset: flick→confirm |
| High linearity | >0.13 | Uneven braking (poor linearity relative to uniform deceleration; check jitter separately via sparc)| clean lines; pasu; slow down to practice braking; treat the deceleration phase as one motion |
| Low sparc | No absolute threshold enabled in v2 | Only show same-version descriptive values/trends; do not infer current user anomalies from the old `-5.0` or draft `-0.5` | Enable after calibration; currently only provide definition, limitations and controlled retests |
| High reverse | >0.20 | Sawtooth/repeated corrections in the deceleration phase | Switch to the fluid school (deceleration phase is the correction); pasu; don't readjust |
| two_stage (low overlap)| overlap<0.3 | discrete corrective submovements (two-stage), delay in primary→stop→corrective (§6.2)| Fluid school: corrective overlaps with primary (overlapping submovements); micro-adjustment happens during deceleration |
| peak °/s far below reference | <reference×0.7 | Flicking too slow, insufficient force/wrist-dominated | Practice arm power and dynamic speed; Tile Frenzy / speed-type |
| Low throughput | <reference×0.7 | Insufficient force generation across distances (already normalized by D/W, §6.3)| Practice arm power; Tile Frenzy / speed-type; speed first, then precision |
| peak °/s far above reference + poor accuracy | — | Speed out of control | speed management; trade speed for accuracy; accuracy focus |
| Low path_efficiency | <0.85 | Flick path not straight, detours | linetrace; clean lines; take the shortest path |
| Overshoot (requires target position)| — | Insufficient braking | Lower sens 5–10% + keep arm speed; clean lines |
| peak_position too early | <30% | Acceleration too abrupt, sluggish deceleration | Balance acceleration and deceleration, peak near the middle |
| peak_position too late | >60% | Sluggish acceleration, no time to decelerate | Accelerate decisively |

## 4. Sensitivity Decision Framework (cm/360)

Community consensus: general recommendation **28–43 cm/360** (aiming.pro); tracking leans faster at 20–25 (aimer7); ~45 cm = arm flicking, ~24 cm = wrist.

| cm/360 | Category | Implication for flicking |
|---|---|---|
| <25 | Fast (wrist)| Hard to brake, hand tremor amplified; persistent overshoot → suggest +5–10% cm/360 |
| 25–45 | Mainstream healthy | Generally no change needed |
| >50 | arm aimer | High control precision, little overshoot; speed relies on arm ability, if slow, practice power |

**Principle**: sens is an amplifier/attenuator, not a root cause. The root cause of uncontrolled braking is a technical problem of asymmetric force application and release; adjusting sens is an auxiliary experiment and **must be verified by retesting** (after lowering sens, linearity/reverse should drop; otherwise revert).

## 5. Scenario Prescription Library (Voltaic)

| Scenario | What it trains | Usage |
|---|---|---|
| 1w4ts Voltaic | Overall static + deceleration + pathing (benchmark)| Target acc 90%+ |
| 1w4ts 30% larger | Deceleration precision | Focused on deceleration-phase quality |
| Pasu | Completeness and cleanliness of acceleration + deceleration | Single-target switching, practice complete flicks |
| Multiclick | Click precision, micro correction | Landing precision |
| linetrace | Straight-line flicks, path efficiency | When path_efficiency is low |
| Tile Frenzy | Fundamentals, speed | Speed/power |
| Voltaic weakness-specific playlist | Targeted flick weaknesses | Choose after comprehensive diagnosis |

Core mantra (Voltaic VDIM): **Clean lines. Clean movements. Deceleration after a big flick.**

## 6. Theoretical Deepening (2026-06-28 deep research)

Deep research addressing three theoretical gaps in the flicking metrics. **All three theories are core citations of Becker 2020**, so the theoretical lineage is consistent. The conclusions directly guide the metric implementation in `flicking.py` and the rules in `advice.py`.

### 6.1 Ideal Deceleration-Phase Curve: min-jerk ≠ Uniform Deceleration (linearity Attribution Correction + SPARC)

**Problem**: `linearity` fits the normalized RMSE of the deceleration-phase speed against a **first-order straight line** (`polyfit deg=1`), and was originally attributed to min-jerk. But the two are not the same thing.

**min-jerk speed curve** (Flash & Hogan 1985, confirmed from the original paper):

$$v(\tau) \propto 30\tau^2(1-\tau)^2,\quad \tau=t/D$$

Symmetric bell shape, peaking at τ=0.5. **The deceleration phase (τ∈[0.5,1]) is a smooth curve, not a straight line.**

**Uniform deceleration (the implicit ideal of a straight-line fit)** = constant negative acceleration = acceleration step = **jerk discontinuity**, which in the smoothness spectrum is actually a less smooth form of deceleration.

**Conclusions**:
- `linearity` measures "**braking linearity / degree of closeness to uniform deceleration**"; its theoretical anchor is **constant-deceleration (constant braking)**, **not min-jerk**. It diagnoses "whether the braking rhythm is even".
- It is **not suitable** as a proxy for "deceleration jitter / unsmooth tension release" — a truly smooth min-jerk deceleration actually deviates from the uniform-deceleration line and gets a worse linearity score.
- "Deceleration-phase jitter/smoothness" should instead use a gold-standard movement smoothness measure.

**Smoothness gold standard: SPARC (Spectral Arc Length, Balasubramanian 2012)**
- Frequency-domain measure: normalized arc length of the speed magnitude spectrum; beyond magnitude normalization, the frequency axis of the selected band must also be normalized by the cutoff span to a dimensionless scale — computing arc length directly over Hz makes the same speed profile drift proportionally with the sampling interval;
- **Dimensionless** (fair across speeds/people — exactly the right fix for the `decel_smoothness` corr=0.76 unfairness problem; linearity solves "linearity fairness", SPARC solves "smoothness fairness")
- Robust to noise, sensitive to smoothness changes, superior to dimensionless jerk (DLJ); the gold standard in modern motor control/rehabilitation

**Metric changes**: keep `linearity` (braking linearity dimension), with attribution changed to constant-deceleration; **add `sparc`** as the correct deceleration smoothness measure; the advice linearity diagnosis changes from "deceleration jitter" to "uneven braking", and jitter is now judged by sparc.

### 6.2 Submovement Theory: Academic Definition of Two-Stage vs Fluid

**Problem**: `FlickFairMetrics` removed `is_two_stage` (dropped together when the old segmentation was falsified), but "two-stage vs fluid" is a real theoretical dimension, originally supported only by community school terms (Bardpill/Zeonlo).

**Theoretical lineage** (core citations of Becker 2020):
- **Woodworth 1899** two-phase: initial submovement (ballistic, feedforward) + corrective submovement (visual-feedback correction)
- **Meyer 1988** optimized submovements (Psychological Review 95:340): optimizes the relative durations of primary+secondary to minimize total movement time while maintaining accuracy → **directly linked to Fitts' Law**
- **Novak 2002** overlapping submovements: in fast movements submovements overlap and merge = **fluid**; separable = two-stage
- **Flash & Hogan 1985**: each submovement has a bell-shaped speed curve
- **Schwartze/Rouse 2024 (PMC11427045)**: corrective and initial are encoded in different neural subspaces in M1, with higher corrective gain (1.14–1.36×) — neural evidence for the distinction

**Academic standard for submovement segmentation** (Rouse 2022 / Schwartze 2024):
1. A speed peak, and
2. No larger peak within ±200ms
3. peak prominence ≥ **50% of adjacent speed troughs** (note: the old `is_two_stage` used 40%×peak, close to but not equivalent to this)
4. They used a 250 px/s absolute threshold; we switch to **adaptive = a proportion of peak**, fair across resolutions
- **initial**: the large initial reach, moving at least half the distance to the target
- **corrective**: all submovements after the initial

**"Two-stage vs fluid" academic mapping**:
- Bardpill (two-stage) = **discrete corrective submovements**: there is a clear trough between the primary and corrective velocity peaks, so they are separable
- Zeonlo (fluid) = **overlapping submovements** (Novak 2002): the corrective merges with the primary, single peak / continuous deceleration

**Metric changes**: rebuild submovement segmentation using academic criteria; `corrective_count` records subsequent peaks, while the current product's `submovement_overlap` is still a trough-depth ratio proxy between the primary peak and the first corrective (high = shallow trough / fluid, low = deep trough / two-stage), not a literal decomposition of Novak temporal overlap. Native results keep both the honest name `trough_depth_ratio` and the downstream-compatible key `submovement_overlap`, and both must carry the `trough_depth_ratio_not_temporal_overlap` limitation; true temporal overlap is deferred to a new metric version after validation.

### 6.3 Fitts's Law: distance normalization of peak_speed (throughput)

**Problem**: `peak_speed` is not distance-normalized; long-distance flicks are inherently faster, so comparing "fast vs slow" across distances/scenarios is unfair (the same class of fairness problem as `decel_smoothness`).

**Fitts's Law** (Fitts 1954, a core citation in Becker):

$$MT = a + b\cdot ID,\quad ID=\log_2(D/W+1)\ \text{(Shannon form)}$$

- D = movement distance, W = target width, ID in bits
- **Throughput TP = ID / MT** (bits/s): a composite measure of the speed-accuracy tradeoff, **comparable across distances/devices**

**Effective target width** (MacKenzie/Zhai): `We = 4.133·SDx` (spatial standard deviation of endpoints); computing IDe with We is more rigorous, but requires the endpoint distribution from multiple hits on similar targets.

**Data feasibility** (flicking scenarios):
- MT = flick duration (available, `segment_by_valleys`)
- D = angular distance between flick start and end points (available, `path_length_deg` or start/end points)
- W = target width — **`pan_tracker.detect_targets` can already detect target bboxes**, so the target's angular width can be used as W
- The effective-width version requires the endpoint distribution → later (belongs to PROGRESS [C], requires target detection + multiple samples)

**Metric changes**: add `throughput` (nominal-W version) `TP = log₂(D/W+1) / MT` to `FlickFairMetrics`; add optional `target_width_deg` to `compute_fair_metrics`; add throughput alongside peak_speed for fair cross-distance comparison of "power output ability".

## 7. Sources

Kinematics:
- Minimum-jerk: [arXiv 2102.07459](https://arxiv.org/pdf/2102.07459), [UCSD BENG221](https://isn.ucsd.edu/courses/beng221/problems/2011/project13.pdf)
- **Flash & Hogan 1985** (original min-jerk paper, velocity v(τ)∝30τ²(1-τ)²): [J Neuroscience](https://www.jneurosci.org/content/jneuro/5/7/1688.full.pdf), [Shadmehr Lab derivation](https://courses.shadmehrlab.org/Shortcourse/minimumjerk.pdf)
- Becker et al. 2020 (aiming deceleration phase = strongest signal of success/failure): [biorxiv](https://www.biorxiv.org/content/10.1101/2020.04.24.060533v1)
- **SPARC (gold standard for movement smoothness, frequency-domain arc length, dimensionless)**: [Balasubramanian et al. 2012, IEEE TBME](https://pubmed.ncbi.nlm.nih.gov/22180502/), [MATLAB implementation](https://github.com/siva82kb/smoothness/blob/master/matlab/SpectralArcLength.m)
- **Submovement theory**: [Woodworth 1899 / Elliott 2001 centennial review, Psych Bull 127:342](https://doi.org/10.1037/0033-2909.127.3.342), [Meyer et al. 1988 optimized submovements, Psych Rev 95:340](https://doi.org/10.1037//0033-295x.95.3.340), [Novak et al. 2002 overlapping submovements, Exp Brain Res 144:351](https://doi.org/10.1007/s00221-002-1060-6), [Schwartze/Rouse 2024 initial vs corrective encoding + segmentation criteria, PMC11427045](https://pmc.ncbi.nlm.nih.gov/articles/PMC11427045/)
- **Fitts's Law / throughput**: [Fitts 1954, J Exp Psychol 47:381](https://doi.org/10.1037/h0055392), [Wikipedia overview](https://en.wikipedia.org/wiki/Fitts%27s_law), [York/Mack effective target width](https://www.yorku.ca/mack/hhci2018.html)

Community consensus:
- [r/FPSAimTrainer – Proper Static Clicking Form](https://www.reddit.com/r/FPSAimTrainer/comments/ycpcsg/proper_static_clicking_form/) (flick→micro)
- [r/FPSAimTrainer – Overflicking](https://www.reddit.com/r/FPSAimTrainer/comments/vap9uo/overflicking_even_after_constant_practice/) (lower sens by 5–10%)
- [Voltaic Static Clicking Guide (VDIM)](https://www.youtube.com/watch?v=pOSQt1UEybM) (clean lines / deceleration)
- [Fluidity, Key to Static Clicking – Ep.6](https://www.youtube.com/watch?v=mOsBjfOGMuU) (styles)
- [Give me 12 Minutes to Fix your Flicking](https://www.youtube.com/watch?v=t_FrS6qpKpw) (speed management)
- [How To Flick Faster: Efficient Pathing – Aim Basics #13](https://www.youtube.com/watch?v=ZzoEu_MCHIA) (pathing)
- [CliffsNotes – Weakness-Specific Routines](https://www.cliffsnotes.com/study-notes/22370613) (1w4ts acc 90%+, scenario tiering)
- [Voltaic Scenarios DB](https://app.voltaic.gg/scenarios)

Sensitivity:
- [Aiming.Pro – Best Sensitivity](https://aiming.pro/best-sensitivity-for-aiming) (28–43 cm/360)
- [r/FPSAimTrainer – sensitivity in aim trainers](https://www.reddit.com/r/FPSAimTrainer/comments/1jcanmw/) (precision practice -20% cm/360)
