# Flicking AI Coach: From Kinematic Principles to Diagnostic Advice

> A complete introduction to the flicking analysis + advice module: what it measures, why it measures it this way, and how to go from metrics to training prescriptions.
> For theoretical details see `docs/aim-kinematics-research.md`; for development history and decisions see `docs/PROGRESS.md`.

## 1. What It Is

It is not a scorer; it is a **diagnoser**. Input a KovaaK flicking recording, and it outputs three things:

1. **Diagnosis**: in which dimensions your flicks deviate from healthy kinematics
2. **Attribution**: the physical cause behind each problem (why)
3. **Prescription**: targeted training scenarios (how to practice)

The benchmark is an aiming coach who can watch recordings, understands kinematics, and assigns personalized homework. The core value is not in scoring, but in the explainable chain "metric → diagnostic signal → prescription" — every piece of advice can be traced back to a kinematic theory or a community consensus.

## 2. Three Design Principles

1. **The deceleration phase is the key to success or failure** (Becker 2020): the flick velocity profile is an asymmetric bell curve, with the deceleration phase longer than the acceleration phase (due to hit-accuracy demands), and deceleration-phase kinematics are the strongest signal for predicting a hit. All core metrics revolve around deceleration-phase quality.
2. **Fair cross-person comparison**: all diagnostic metrics are dimensionless and independent of peak speed/resolution/sensitivity. This is the core of the 2026-06-28 methodology correction — the old metric `decel_smoothness` was deprecated because its strong correlation with peak_speed (corr=0.76) made it inherently unfair to high-speed players.
3. **Dual theoretical support**: every diagnostic rule is anchored to both the kinematic gold standard (academic) and Voltaic/KovaaK community consensus (practical).

## 3. Data Flow (Recording → Prescription)

```
                        KovaaK flicking recording
                                │
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
  [no CSV] analyze_flicking_reference         [with CSV] analyze_flicking_video
   lock_challenge_window                      parse_stats_csv + frame lock + alignment
   compute_pan_trajectory                     (currently still uses old segmentation/old metrics,
   segment_by_valleys                          fair-metric integration is a TODO, see §7)
   compute_fair_metrics
   _summarize_reference  → {metric: {med,p75,p90}}
          │                                           │
          └───────────────────┬───────────────────────┘
                              ▼
           self_summary  (+ optional reference_summary)
                              │
              ┌───────────────┴────────────────┐
              ▼                                ▼
      advice.advise()                  advice.compare_table()
      → findings[{signal,              → [{metric, self, ref,
         severity, diagnosis,             verdict}]  comparison table
         prescriptions}]
```

**Two entry points**:
- **No CSV** (`analyze_flicking_reference`): analyzes from just a recording, using velocity-valley segmentation + fair metrics. Suitable for downloading expert recordings as a reference for comparison.
- **With CSV** (`analyze_flicking_fair_summary`, the main entry point): recording + KovaaK stats CSV, which provides kill timestamps/accuracy/sensitivity metadata; it now uniformly uses `segment_by_valleys` + `compute_fair_metrics` to produce a fair summary (PROGRESS [A], completed). The original `analyze_flicking_video` (old `run_flicking_analysis` stationary-gap segmentation + `decel_smoothness`) is a legacy entry point and is no longer recommended.

**The advice module currently consumes the fair summary produced by reference mode** — this is the fully working pipeline.

## 4. Theoretical Foundation

### 4.1 Kinematic Gold Standard

- **Minimum-jerk** (Flash & Hogan 1985): the velocity of point-to-point movement is a symmetric bell curve, peaking at the midpoint (50%). This is the mathematical optimum "without accuracy pressure".
- **Becker 2020** (mouse reach measurements + machine learning): aim velocity is an **asymmetric** bell curve, with deceleration phase > acceleration phase; deceleration-phase kinematic parameters are the strongest signal for predicting success/failure; deceleration is adaptive (jointly determined by peak velocity + time of peak).

Reconciliation: min-jerk is the ideal; aim extends the deceleration phase due to hit demands.

### 4.2 Theoretical Lineage

```
Woodworth 1899 ──→ Flash&Hogan 1985 ──→ Meyer 1988 ──→ Novak 2002 ──→ Becker 2020
  two-stage model   min-jerk            optimized       overlapping      decel phase=success
  (initial+         symmetric bell      submovements    =fluid/discrete  strongest signal
   corrective)                          +Fitts link     =two-stage
```

The three theories we added (min-jerk deceleration curve, submovement, Fitts) **are all core citations of Becker 2020** — what we added is not external theory, but things that belonged in the Becker lineage all along and were previously missing.

### 4.3 Metric → Theory Mapping

| Metric | What it measures | Theoretical anchor | Healthy range | Meaning of deviation |
|---|---|---|---|---|
| `decel_frac` | Deceleration phase as fraction of flick duration | Becker asymmetric bell curve | 0.50–0.65 | >0.7 dragging the deceleration; <0.4 insufficient deceleration/slamming into the wall |
| `peak_position_pct` | Time of peak velocity % | min-jerk 50% / aim 35–50% | 35–50 | <30 acceleration too abrupt; >60 acceleration sluggish |
| `linearity` | Deviation of deceleration-phase velocity from a uniform-deceleration line | **constant-deceleration** (not min-jerk, §6.1 of research) | <0.12 | >0.13 uneven braking |
| `sparc` | Frequency-domain arc length of the whole-flick velocity | **SPARC** (Balasubramanian 2012) | >−5 | <−5 deceleration jitter, unsmooth tension release |
| `reverse_ratio` | Fraction of reverse-acceleration frames in deceleration phase | Monotonic braking | <0.18 | >0.22 sawtooth/repeated correction |
| `path_efficiency` | Start-to-end straight line / actual path | min-jerk point-to-point straight line | >0.85 | <0.85 path detours |
| `corrective_count` | Number of corrective submovements | Woodworth/Meyer | Few | Many = repeated correction |
| `submovement_overlap` | Overlap between corrective and primary | Novak 2002 overlapping | High = fluid | Low = two-stage (Bardpill) |
| `peak_speed_deg` | Peak angular velocity °/s | Speed-accuracy tradeoff (relative to reference) | — | <reference×0.7 insufficient force |
| `throughput` | Fitts TP = log₂(D/W+1)/MT | **Fitts 1954** | — | <reference×0.7 insufficient force across distances |

> The division of labor between `linearity` and `sparc` is a key conclusion of the 2026-06-28 theoretical deepening: linearity measures "whether the braking rhythm is even" (anchor: constant-deceleration), while sparc is the theoretically correct answer for "deceleration jitter/tension release" (frequency-domain, dimensionless). The two are not the same dimension.

## 5. Analysis Module

Code: `kovaak_tracker/pan_tracker.py` + `kovaak_tracker/flicking.py`.

### 5.1 Why Track "Global Pan" Instead of a Single Target

CSRT single-target tracking loses the target during fast flicking segments, and forward-fill creates fake velocity spikes where tracking recovers from gaps (48000 px/s in a single frame), ruining all metrics. This is not a threshold problem; it is a tracking-paradigm problem.

**Core insight**: in clicking scenarios like 1w6ts, targets are stationary in world coordinates, so a player's flick = view pan, and **flick velocity = view pan amount = on-screen target velocity**. Therefore:
- `detect_targets`: adaptively detects **all** targets per frame (color-agnostic background subtraction)
- `compute_pan_trajectory`: nearest-neighbor matching between frames, taking the **median displacement** = view pan (losing/spawning 1–2 targets has no effect), integrated into a synthetic trajectory

### 5.2 Valley Segmentation (`segment_by_valleys`)

Stationary-gap segmentation fails for experts (continuous flicking with no stationary gaps → flicks get merged into overly long segments, with 2/3 fewer flicks). Switched to **velocity-valley segmentation**: one flick = the span between adjacent velocity valleys. Robust to high-speed continuous flicks.

### 5.3 Fair Metrics (`compute_fair_metrics`)

Per-metric design notes (fairness = dimensionless / cross-speed):

- `linearity`: normalized RMSE of a linear (uniform-deceleration) fit to deceleration-phase velocity, /peak
- `sparc`: SPARC of the **whole** velocity curve (a half bell fragments the spectrum and inflates the value, so it must be the whole curve)
- `reverse_ratio` / `decel_frac` / `endpoint_peak` / `peak_position_pct`: dimensionless deceleration-phase shape quantities
- `corrective_count` / `submovement_overlap`: scan for corrective submovements in a **fixed window after the main peak** — independent of valley segmentation (two-stage hard-stop micros get split into separate segments by valley segmentation, but in the velocity sequence they still sit right next to the main peak, so the window method catches them)
- `path_efficiency` / `path_length_deg` / `direction_deg`: path geometry; angular quantities use `deg = px × FOV / width` to be comparable across resolutions
- `throughput`: Fitts TP, requires target width W (reference mode currently has no W → NaN; for wiring see §7)

## 6. Advice Module

Code: `kovaak_tracker/advice.py`. A rule engine, summary-driven and source-agnostic (you can feed it the summary from `analyze_flicking_reference` or any summary of the same shape).

### 6.1 Rule Engine `advise(self_summary, reference_summary?, cm_per_360?)`

Outputs a set of `Finding`s, each containing:
- **signal**: the triggering signal (e.g. `sparc low`)
- **severity**: `info` / `watch` / `fix`
- **diagnosis**: a plain-language diagnostic statement
- **prescriptions**: training scenarios + why they work

For the rule table (signal → threshold → diagnosis → prescription) see `aim-kinematics-research.md §3`, covering: decel_frac / linearity / sparc / reverse / two_stage / peak_position / path_efficiency / peak_speed / throughput / sensitivity. Each is anchored to the theoretical anchors in §4.

### 6.2 Comparison `compare_table(self_summary, reference_summary)`

Per-metric self vs reference `better/worse/same/info`:
- Monotonic metrics: `sparc`/`throughput`/`peak_speed` are higher-better; `linearity`/`reverse_ratio`/`decel_frac`/`endpoint_peak` are lower-better
- Non-monotonic metrics (`peak_position`/`path_length`/`submovement_overlap`/`corrective_count`) are marked `info` — fluid vs two-stage is a matter of style, not absolute superiority, so it is left to the range diagnosis in `advise`

> SPARC is negative (closer to 0 is smoother); higher-better still holds for negative values (−4 is "higher" than −7 = smoother = better).

### 6.3 Prescription Library (Voltaic Scenarios)

| Scenario | What it trains | When to prescribe |
|---|---|---|
| 1w4ts Voltaic | Overall static + deceleration + pathing (benchmark) | Comprehensive diagnosis |
| Pasu | Acceleration→deceleration completeness, clean | decel_frac / linearity / sparc issues |
| Multiclick | Landing accuracy, micro correction | reverse / two-stage issues |
| linetrace | Straight-line flicks, path efficiency | Low path_efficiency |
| Tile Frenzy | Speed, arm force | Low peak_speed / throughput |

Core mantra (Voltaic VDIM): **Clean lines. Clean movements. Deceleration after a big flick.**

## 7. Current Status and Next Steps

### Ready ✅
- **`kovaak_tracker.coach.build_report`**: complete single-run coaching output (profile + three-layer root-cause chain + 5 types of visualizations + LLM explanation), consuming the fair summary produced by `analyze_flicking_fair_summary` (PROGRESS [A], completed). Design in `docs/superpowers/specs/2026-06-28-ai-aim-coach-design.md`, all 25 tests pass
- No-CSV reference mode (`analyze_flicking_reference`): recording → fair metrics → summary, fully working
- `advise` / `compare_table`: consume the fair summary to output diagnoses + comparison table
- Real-world validation: 1w6ts comparison of you (48 cm/360) vs an expert (80 cm/360), producing 4+ findings

### Known Gaps (Honest Record)
1. **With-CSV mode — completed**: `analyze_flicking_fair_summary` (in `pan_tracker.py`) now uniformly uses `segment_by_valleys` + `compute_fair_metrics` to produce a fair summary; the webapp backend worker (Phase 1A) has switched to this entry point. The original `analyze_flicking_video` (old `run_flicking_analysis` stationary-gap segmentation + `decel_smoothness`) remains a legacy entry point and is no longer recommended.
2. **Throughput wiring**: reference mode (no CSV) cannot obtain target width W → NaN. Full wiring requires the target size from `detect_targets` → `compute_fair_metrics(target_width_deg=...)`.
3. **Threshold calibration**: `sparc_low` / `two_stage_overlap` are theoretical initial values and need calibration on real data (following the same path as linearity / decel_frac did originally).
4. **Target-detection metrics not implemented**: overshoot / reaction / target_selection — these require single-target landing-point tracking, are noisy, and belong to a later phase two.

## 8. Theoretical Sources

For full citations see `aim-kinematics-research.md §7`. Core:
- **Kinematics**: Flash & Hogan 1985 (min-jerk), Becker et al. 2020 (deceleration phase = strongest signal of success/failure), Balasubramanian 2012 (SPARC, the gold standard for smoothness)
- **Submovement**: Woodworth 1899, Meyer et al. 1988 (optimized submovements), Novak et al. 2002 (overlapping), Schwartze/Rouse 2024 (initial vs corrective encoding + segmentation criteria)
- **Fitts**: Fitts 1954, MacKenzie/Zhai (effective target width)
- **Community consensus**: r/FPSAimTrainer, Voltaic VDIM guide, aiming.pro (sensitivity)
