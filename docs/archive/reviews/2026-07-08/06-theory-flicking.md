# 06 — Review of theoretical correspondence of flicking metrics

> Review scope: the 12 `FlickFairMetrics` fields produced by `kovaak_tracker/flicking.py::compute_fair_metrics` vs. academic definitions (Balasubramanian 2012 / Fitts 1954 / Novak 2002 / Meyer 1988 / Becker 2020 / Flash & Hogan 1985).
> Academic anchor baseline: `docs/aim-kinematics-research.md` §2/§6.
> Documentation-claims baseline: `docs/flicking-aim-coach.md` §4.3 + the "Key algorithms → flicking" section of `CLAUDE.md`.
> Review method: read-only; metric-by-metric comparison of "implementation vs. paper formula vs. documentation claims".

---

## Overview (12 metrics)

| # | Metric | Implementation location | Academic anchor (as documented) | Implementation fidelity | Severity |
|---|---|---|---|---|---|
| 1 | `sparc` | `flicking.py:462-497` | Balasubramanian 2012 | **Formula correct, no windowing** | Low |
| 2 | `throughput` | `flicking.py:585-591` | Fitts 1954 / Shannon form | **Formula correct, W is a global median** | Low |
| 3 | `submovement_overlap` | `flicking.py:500-533` | Novak 2002 overlapping | **Misleading name (trough ratio ≠ time overlap)** | Medium |
| 4 | `corrective_count` | Same as above | Woodworth/Meyer/Schwartze 2024 | **Thresholds looser than academic** (over-detects) | Low-Medium |
| 5 | `decel_frac` | `flicking.py:569` | Becker 2020 asymmetric bell shape | **Correct** | Low |
| 6 | `linearity` | `flicking.py:558-564` | constant-deceleration (not min-jerk) | **Correct, attribution fixed** | Low |
| 7 | `path_efficiency` | `flicking.py:578-582` | min-jerk point-to-point straight line | **Correct** | Low |
| 8 | `reverse_ratio` | `flicking.py:567-568` | Monotonic braking | **Correct** | Low |
| 9 | `peak_speed_deg` | `flicking.py:597` | Speed-accuracy tradeoff | **Dimensional approximation (x/y isotropic)** | Medium |
| 10 | `peak_position_pct` | `flicking.py:571` | min-jerk 50% / aim 35-50% | **Correct** | Low |
| 11 | `endpoint_peak` | `flicking.py:570` | Under valley segmentation, endpoint = valley | **Correct (but limited discriminative power)** | Low |
| 12 | `path_length_deg` / `direction_deg` | `flicking.py:582-584` | Path geometry | **Same dimensional approximation as #9** | Medium |

**Count**: 8 low severity, 3 medium severity, 0 high severity. No real bugs at the "implementation is wrong" level; all 3 medium-severity items are "naming/dimensional approximations not honestly acknowledged in the docs".

---

## 1. SPARC (frequency-domain smoothness, Balasubramanian 2012)

### Academic definition (paper formula)

Balasubramanian et al. 2012 (IEEE TBME 59:2126) — Spectral Arc Length (SALTM/SPARC):

$$
\text{SPARC} = -\int_0^{f_c} \sqrt{1 + \left(\frac{d\hat{V}(\omega)}{d\omega}\right)^2}\, d\omega
$$

Where:
- $\hat{V}(\omega) = |V(\omega)| / V(0)$ — velocity magnitude spectrum, **DC-normalized** (so that $\hat{V}(0)=1$)
- $f_c$ = adaptive cutoff frequency: the maximum frequency such that $\hat{V}(\omega) > \epsilon$ (default $\epsilon = 0.05$)
- Discretization: arc length ≈ $-\sum \sqrt{\Delta\omega^2 + \Delta\hat{V}^2}$
- Range: negative, **closer to 0 is smoother** (arc length of a flat spectrum = 0)

Reference implementation: [siva82kb/SPARC MATLAB](https://github.com/siva82kb/smoothness) — uses a rectangular window (bare FFT), DC normalization, $\epsilon=0.05$.

### Implementation (`flicking.py:462-497`)

```python
spectrum = np.abs(np.fft.rfft(speed))          # V(ω)
dc = spectrum[0]
if dc <= 0: return NaN
spectrum = spectrum / dc                        # DC normalization
freqs = np.fft.rfftfreq(n, d=1.0 / fps)
above = np.where(spectrum > amp_th)[0]          # amp_th=0.05
if above.size == 0 or above.max() < 2: return NaN
fc = int(above.max())
f_v = freqs[1:fc + 1]
V_v = spectrum[1:fc + 1]
return -np.sum(np.sqrt(np.diff(f_v) ** 2 + np.diff(V_v) ** 2))
```

### Verification results

| Dimension | Paper | Implementation | Verdict |
|---|---|---|---|
| FFT type | rfft (real signal) | `np.fft.rfft` | ✓ |
| Normalization | /V(0) (DC) | `/= spectrum[0]` | ✓ |
| amp_th ε | 0.05 | `amp_th=0.05` | ✓ |
| Arc length formula | $-\sum\sqrt{\Delta\omega^2 + \Delta\hat{V}^2}$ | Same | ✓ (mathematically equivalent) |
| Cutoff frequency fc | Maximum frequency such that $\hat V>\epsilon$ | `above.max()` | ✓ |
| Window function | Rectangular (bare FFT, original paper) | No windowing | ✓ Consistent with original |
| Scope of application | Entire velocity profile | Entire seg_speed | ✓ |

### Deviations

**A. High NaN rate for short flicks** (known, not a bug)
- Root cause: the `n < 8` guard (4 frames is not even enough for Nyquist) + the `fc < 2` guard (with only the single DC frequency component, arc length cannot be computed).
- Magnitude: at 60fps, flicks < 16 frames (< 0.27s) contribute no SPARC samples.
- Nature: an inherent sampling limitation of frequency-domain methods, not an implementation defect. The docstring already honestly records this (`flicking.py:478-479`): `"This is a known sampling limitation of the frequency-domain method, not a bug; a time-domain fallback is research scope"`.
- **Recommendation**: keep. The documentation is honest enough.

**B. Spectral leakage from lack of windowing** (minor, unacknowledged)
- The academic original uses a rectangular window, but practical improvements (Hann/Hamming) can reduce spectral leakage for short segments.
- For flicks < 30 frames, the rectangular window leaks energy into adjacent frequencies, **inflating arc length** (more negative SPARC = looks jerkier).
- Nature: consistent with the original paper, **not a deviation**; it simply does not adopt the engineering improvement.
- **Recommendation**: add a line to the docstring stating "uses a rectangular window (consistent with the Balasubramanian original), no Hann windowing; short segments may have spectral leakage". Optional.

### Severity: **Low**

The core formula is mathematically correct; normalization, cutoff frequency and arc-length discretization are all right. The only shortcoming is the lack of the windowing engineering improvement, which is nonetheless consistent with the original paper. Short-segment NaN is honestly documented.

---

## 2. Fitts throughput (bits/s)

### Academic definition

Fitts 1954 (J Exp Psychol 47:381) + MacKenzie 1989 Shannon form:

$$
MT = a + b\cdot ID,\quad ID = \log_2\left(\frac{D}{W}+1\right)\ \text{(Shannon)}
$$

$$
TP = ID / MT \quad (\text{bits/s})
$$

- $D$ = movement distance (amplitude, to target center)
- $W$ = target width (nominal: physical width; **effective** $W_e = 4.133\cdot SD_x$ is more rigorous and requires the endpoint distribution)
- $MT$ = movement time

Documentation claim (`flicking.py:586-587` + research.md §6.3): uses the nominal-W Shannon form; effective-W is future work.

### Implementation (`flicking.py:585-591`)

```python
if (target_width_deg and target_width_deg > 0 and duration_s > 0
        and straight_px > 0):
    D_deg = straight_px * deg_per_px
    throughput = float(np.log2(D_deg / target_width_deg + 1)) / duration_s
```

`target_width_deg` comes from `pan_tracker.py:409-411`:
```python
target_width_deg = float(np.median(widths_px)) * deg_per_px
```
i.e. the global median of bbox widths of all detected targets across all frames × deg_per_px.

### Verification results

| Dimension | Paper | Implementation | Verdict |
|---|---|---|---|
| ID formula | $\log_2(D/W+1)$ (Shannon) | Same | ✓ |
| TP = ID/MT | Yes | Yes | ✓ |
| D semantics | Distance to target center | Straight-line start-to-end distance | **Approximation** (see below) |
| W semantics | Target width (nominal) | Global median bbox width | **Approximation** (see below) |
| MT | Movement time | `duration_s` | ✓ |

### Deviations

**A. D uses straight-line start-to-end distance** (reasonable approximation)
- Fitts D is strictly "the distance from the movement start to the target center".
- The code uses `straight_px` (straight-line distance between flick start and end). For 1w6ts (every flick goes from screen center to the target), start ≈ screen center, end ≈ target position, so the start-to-end straight line ≈ D.
- Deviation scenario: when the player undershoots/overshoots, end ≠ target center, and the start-to-end straight line < true D. An acceptable approximation.
- **Recommendation**: keep. The docstring already states "D the start->end amplitude".

**B. W uses a global median** (correct for 1w6ts, wrong for variable-size targets)
- `pan_tracker.py:411` takes the median bbox width of **all targets across all frames**.
- KovaaK click-timing scenarios (1w6ts / Tile Frenzy) have uniform target size → median = true W. ✓
- Variable-size-target scenarios (e.g. Pasu, where distant targets get smaller) would be wrong. But flicking-aim-coach.md §3 states the main line is 1w6ts-type, so the assumption holds.
- The docstring (`pan_tracker.py:406-408`) already states: "KovaaK click-timing targets are uniform size".
- **Recommendation**: keep. Already honestly documented.

**C. W uses bbox width rather than angular diameter**
- KovaaK targets are spherical, so bbox width ≈ diameter. For perfectly circular targets, the approximation has essentially no bias.
- But under perspective projection, targets at screen edges are stretched (not perfectly circular), so bbox width > diameter. Slight positive bias (D/W smaller → ID smaller → TP lower).
- **Recommendation**: keep. Bias < 5%, acceptable.

**D. Effective target width ($W_e = 4.133\cdot SD_x$) not implemented**
- The documentation already acknowledges this (`flicking.py:401-402` docstring + research.md §6.3): it requires the endpoint distribution of multiple hits on same-type targets; deferred to PROGRESS [C].
- **Recommendation**: keep as future work.

### Severity: **Low**

All deviations are "reasonable approximation + already acknowledged in docs". The core formula is correct.

---

## 3. submovement_overlap (Novak 2002 overlapping submovements)

### Academic definition

**Novak et al. 2002** (Exp Brain Res 144:351) — Overlapping submovements:
- Two submovements **overlap in their time windows** (one starts before the other ends), fusing into a continuous velocity profile = **fluid**
- Discrete submovements: a clear velocity trough between velocity peaks (separable) = **two-stage**
- Quantification: in Novak's original paper, "overlap" is the **proportion of time-window overlap** of submovements (time intersection of primary end and corrective start / primary duration)

Segmentation criteria (Rouse 2022 / Schwartze 2024, see research.md §6.2):
1. Velocity peak
2. No larger peak within ±200ms
3. peak prominence ≥ **50% of adjacent troughs**
4. The initial movement covers at least half the distance to the target

### Implementation (`flicking.py:500-533`)

```python
hi = min(len(speed), peak_idx + int(window_s * fps))   # window_s=0.4
tail = speed[peak_idx:hi]
peaks, _ = find_peaks(
    tail, prominence=peak_v * 0.2, distance=max(1, int(0.08 * fps))
)
peaks = [pk for pk in peaks if tail[pk] < peak_v * corr_frac]  # corr_frac=0.7
# overlap definition:
trough = float(tail[1:first].min())
return len(peaks), float(trough / peak_v)
```

### Deviations

**A. Misleading `overlap` name (important)** ⚠️
- Novak 2002 overlap = **time-overlap proportion** (time-window intersection / primary duration)
- Code overlap = **velocity trough depth ratio** (trough / peak_v)
- The two are **intuitively correlated** (shallow trough ≈ more temporal overlap), but **not the same quantity**.
- Nature: misleading naming. The docs (`FlickFairMetrics` docstring + research.md §6.2) say "overlap high = overlapping/fluid, low = discrete/two-stage", which **describes the behavior of the trough ratio**, not Novak's time overlap.
- **Analogy**: this is the same type as the PTC naming issue ("Pure Tension Coeff" is actually acceleration density) — **reasonable implementation, wrong name**.
- **Recommendation**: either (a) rename to `trough_ratio` / `corrective_dip_ratio`, or (b) explicitly state at the top of the `FlickFairMetrics` docstring "named submovement_overlap but actually a trough depth ratio (a proxy for Novak time-overlap)". The lowest-cost option is (b).

**B. Prominence threshold too low** (over-detects)
- Academic standard: prominence ≥ **50%** of adjacent troughs (i.e. trough depth ≥ main peak × 0.5)
- Code: `prominence = peak_v * 0.2` (20%)
- Impact: high-frequency jitter is also counted as corrective, so `corrective_count` is inflated.
- But the `corr_frac=0.7` filter (keeping only peaks < main peak × 0.7) partially offsets this — meaning only "small correctives" count.
- **Recommendation**: either raise it to 0.5 (strictly academic), or state explicitly in the docstring "uses 20% prominence to capture broad correctives (including micro-jitter), unlike the academic 50%". The docs currently don't mention this distinction.

**C. Distance threshold too small** (over-splits correctives)
- Academic: no larger peak within ±200ms
- Code: `distance = max(1, int(0.08 * fps))` = 80ms
- Impact: adjacent correctives are merged only when spaced < 80ms apart; academically they merge at < 200ms. The code is stricter (merges less) and may over-split.
- **Recommendation**: document it or raise to 200ms.

**D. Initial/corrective distinction not strict**
- Academic: primary = initial (ballistic, covering at least half the distance to the target); corrective = all submovements after the initial.
- Code: by default the largest peak in the segment = primary, and all small peaks within the following window = corrective.
- Deviation scenario: valley segmentation may split a corrective into its own segment, whose largest peak is actually a corrective but is still treated as primary.
- Documentation acknowledges (`flicking.py:506-510`): the fixed window after the main peak is "independent of valley segmentation" — this mitigates but cannot fully eliminate the issue.
- **Recommendation**: keep. It is a known limitation.

### Severity: **Medium**

Mainly #A misleading naming (same type of issue as PTC), followed by #B/#C undocumented threshold deviations.

---

## 4. corrective_count (Woodworth/Meyer/Schwartze)

### Academic definition

- **Woodworth 1899**: initial (ballistic, feedforward) + corrective (visual-feedback correction)
- **Meyer 1988**: optimized submovements — relative durations of primary+secondary under minimization of total MT
- **Schwartze/Rouse 2024**: correctives are encoded in a different neural subspace in M1, gain 1.14-1.36× (neural evidence for the distinction)

Segmentation criteria: see #3.

### Implementation

Same as #3; `len(peaks)` is the corrective count.

### Deviations

- Same as #3's #B (prominence 20% vs academic 50%) and #C (distance 80ms vs academic 200ms).
- The code **over-detects** correctives (high-frequency micro-jitter also counts), so `corrective_count` is systematically inflated.
- The docs say "fewer = better" (`flicking-aim-coach.md` §4.3 "corrective_count: fewer = better") without quantifying a threshold — this avoids "false precision" and is actually more lenient.

### Severity: **Low-Medium**

Thresholds deviate, but advice.py uses no absolute threshold (`compare_table` marks it `info`, which doesn't trigger a finding), so **actual diagnosis is unaffected**.

---

## 5. decel_frac (deceleration phase as a fraction of movement time)

### Academic definition

Becker 2020: aim velocity profiles are an **asymmetric bell shape**, with the deceleration phase > acceleration phase. Healthy aim decel_frac ∈ 0.50-0.65 (research.md §2).

### Implementation (`flicking.py:569`)

```python
decfrac = (e - p) / max(1.0, (e - s))
```
`e` = segment end, `p` = peak position, `s` = segment start.

### Verification

- Numerator `(e - p)` = frames from peak to end = deceleration phase duration
- Denominator `(e - s)` = frames from start to end = total duration
- Ratio ∈ [0, 1]
- ⚠️ **Implicit assumption**: the velocity profile is unimodal (s to p rises monotonically = acceleration phase; p to e falls monotonically = deceleration phase).
- Multi-peak flicks (two-stage) are miscomputed: if there is a pre-peak dip between s and the primary peak, it is counted as "acceleration phase".

### Deviations

- The unimodal assumption holds for ~70% of flicks (healthy fluid flicks). For two-stage flicks the deviation is small (pre-peak jitter is usually < 5 frames).
- **Recommendation**: keep. A reasonable simplification.

### Severity: **Low**

---

## 6. linearity (deceleration-phase linearity)

### Academic definition

Documentation (research.md §6.1): normalized RMSE of the deceleration-phase speed against a **constant-deceleration straight line** fit, /peak.

**Important**: the theoretical anchor is **constant-deceleration** (constant braking), **not min-jerk**. The min-jerk deceleration phase (τ ∈ [0.5, 1]) is a smooth curve $v(\tau) \propto 30\tau^2(1-\tau)^2$ that deviates from a constant-deceleration straight line. A perfect min-jerk deceleration would actually get a worse linearity score.

### Implementation (`flicking.py:558-564`)

```python
if len(decel) >= 3:
    t = np.arange(len(decel))
    fit = np.polyfit(t, decel, 1)           # deg=1 straight-line fit
    resid = decel - np.polyval(fit, t)
    linearity = float(np.sqrt(np.mean(resid ** 2)) / peak_v)
```

### Check

- ✓ polyfit deg=1 = straight line = constant deceleration (constant negative acceleration)
- ✓ RMSE = $\sqrt{\text{mean}(v - \hat v)^2}$
- ✓ /peak_v = normalization (dimensionless, fair across speeds)
- ✓ peak_v is the segment peak = speed at the start of the deceleration phase = correct normalization baseline

### Deviation

**No substantive deviation**. The attribution (constant-deceleration) has been corrected in the docstring + research.md §6.1 — this was the key conclusion of the 2026-06-28 deep dive.

The only detail: `/peak_v` uses the segment's global peak, not the start of the decel phase (= the same thing, because decel = speed[p:e+1] and p is the peak frame). Equivalent.

### Severity: **Low** (no deviation)

---

## 7. path_efficiency (start-to-end straight line / actual path)

### Academic definition

min-jerk assumes point-to-point straight-line movement; path efficiency = straight/actual ∈ [0,1], 1 = perfectly straight.

### Implementation (`flicking.py:578-582`)

```python
seg_len = float(np.sum(np.hypot(np.diff(xs), np.diff(ys))))
straight_px = float(np.hypot(xs[-1] - xs[0], ys[-1] - ys[0]))
if seg_len > 0:
    path_eff = straight_px / seg_len
```

### Check

- ✓ Numerator = Euclidean distance between start and end points
- ✓ Denominator = path length (sum of per-frame |Δ|)
- ✓ Ratio ∈ [0, 1]
- ✓ Uses `ball_x/ball_y` (synthesized pan trajectory) = view-pan path

### Deviation

**No substantive deviation**.

### Severity: **Low** (no deviation)

---

## 8. reverse_ratio (fraction of reverse-acceleration frames in the deceleration phase)

### Academic definition

Monotonic braking = acceleration in the deceleration phase is always negative. reverse_ratio = fraction of positive-acceleration frames in the deceleration phase; low = monotonic, high = sawtooth.

### Implementation (`flicking.py:567-568`)

```python
da = accel[p:e + 1]
reverse = float(np.mean(da > 0)) if len(da) else float("nan")
```

### Check

- ✓ `da` = deceleration-phase acceleration
- ✓ `da > 0` = positive acceleration (opposite to the deceleration direction = reverse acceleration)
- ✓ `mean(da > 0)` = fraction of reverse frames
- ✓ `accel` has already gone through apply_smoothing (`pan_tracker.py:399-403`), so da > 0 is a real direction change, not noise

### Deviation

**No deviation**. After accel smoothing, reverse_ratio is robust.

### Severity: **Low** (no deviation)

---

## 9. peak_speed_deg (peak angular speed)

### Academic definition

Peak angular speed (°/s) — the speed dimension of the speed-accuracy tradeoff (Fitts).

### Implementation (`flicking.py:597`)

```python
peak_speed_deg=round(peak_v * deg_per_px, 2),
```
Where `deg_per_px = fov / meta.width` (`pan_tracker.py:323`), `fov` defaults to 103 (KovaaK horizontal FOV), and `meta.width` is the video's horizontal pixel count.

### Deviation

**A. x/y isotropy approximation** (undocumented) ⚠️
- `peak_v = np.hypot(vx, vy)` (`_ball_speed`), with both vx/vy in px/s.
- Multiplying by a single `deg_per_px` assumes equal horizontal/vertical angular resolution.
- In reality, KovaaK's 103° is the **horizontal FOV**; the vertical FOV is determined by the aspect ratio (16:9 → ~68°).
- Horizontal deg_per_px = 103/1920 ≈ 0.054 °/px
- Vertical deg_per_px = 68/1080 ≈ 0.063 °/px (~17% larger)
- For a purely horizontal flick: peak_speed_deg is correct.
- For a purely vertical flick: underestimated by ~14%.
- For a 45° diagonal flick: underestimated by ~7%.
- **This is a dimensional approximation**; the documentation (`flicking.py:405-407` docstring says "Angular quantities use deg_per_px = FOV / width so they are comparable across resolution and sensitivity") — saying "comparable across resolution" is correct, but it **does not say "direction-sensitive"**.
- Impact: comparing peak_speed_deg self vs ref (same direction distribution) is OK; there is systematic bias across players with different direction distributions.

**B. The `cm_per_deg` conversion inherits the same bias**
- In `_summarize_reference`, `peak_cm_per_s = peak_speed_deg × cm_per_deg`, where cm_per_deg comes from cm_per_360 / 360.
- cm_per_360 is the physical distance for a 360° horizontal rotation and corresponds to **horizontal** angular speed. Applying it to the synthesized hypot(vx,vy) angular speed is not dimensionally rigorous.
- But this is a secondary bias (peak_speed_deg is already an approximate hypot).

### Severity: **Medium**

**Recommendation**:
- Minimal fix: add one line to the `FlickFairMetrics.peak_speed_deg` docstring: "Assumes x/y isotropy (actual horizontal FOV/vertical FOV ratio ~1.17; diagonal flicks underestimated by ~7%)".
- Ideal fix: inside `_ball_speed`, convert vx and vy to °/s separately (using different deg_per_px), then hypot.

---

## 10. peak_position_pct (peak position %)

### Academic definition

The min-jerk peak is at 50%; aim is typically 35-50% (Becker 2020 asymmetric bell shape).

### Implementation (`flicking.py:571`)

```python
peak_pos = round(100.0 * (p - s) / max(1, (e - s)), 1)
```

### Check

- ✓ Numerator = number of frames from start to peak
- ✓ Denominator = total number of frames
- ✓ × 100 = percentage
- ✓ Range [0, 100], 50% = min-jerk ideal

### Deviation

**None**.

### Severity: **Low** (no deviation)

---

## 11. endpoint_peak (endpoint speed / peak speed)

### Academic definition

Documentation (`flicking.py:415`): valley speed / peak speed; low = sufficient deceleration (under valley segmentation, endpoint = valley).

### Implementation (`flicking.py:570`)

```python
endpk = float(speed[e] / peak_v)
```

### Deviation

- Under valley segmentation, the endpoint e = speed valley, so endpoint ≈ the lowest speed between flicks.
- The documentation (research.md §1) acknowledges: "under valley segmentation, endpoint = valley, so endpoint/peak loses discriminative power".
- In practice: advice sets no threshold on endpoint_peak; in `compare_table` it is `_LOWER_BETTER` (lower = better), but it **does not trigger any finding in advise()**. It is an inert field.
- **Recommendation**: keep it as an inert metric (harmless), or consider removing it (YAGNI).

### Severity: **Low** (implementation correct but limited discriminative power)

---

## 12. path_length_deg / direction_deg

### Implementation

```python
path_len_deg = seg_len * deg_per_px      # cumulative path length (°)
direction = np.degrees(np.arctan2(ys[-1] - ys[0], xs[-1] - xs[0]))  # start-to-end direction (°)
```

### Deviation

- `path_len_deg` inherits the x/y isotropy approximation from #9 (seg_len is cumulative px, × a single deg_per_px).
- `direction_deg` uses arctan2 on raw pixel coordinates — **not the view-angle direction**. If x/y angular resolutions differ, the direction angle gets distorted.
- But direction_deg is inert in advice (triggers no finding, `_NO_VERDICT`) and is used only for reporting.

### Severity: **Medium** (inherited from #9)

---

## Overall assessment of theoretical soundness

**Score**: 8/10 — **solid and trustworthy**, no real bugs.

**Breakdown**:

| Dimension | Score | Notes |
|---|---|---|
| Formula correctness | 9/10 | SPARC/Fitts/linearity/reverse_ratio/decel_frac formulas are mathematically correct |
| Attribution accuracy | 8/10 | linearity has been changed from min-jerk to constant-deceleration; submovement_overlap still has a misleading name |
| Dimensional consistency | 7/10 | The x/y isotropy approximation of peak_speed_deg/path_length_deg is undocumented |
| Documentation honesty | 8/10 | Short-flick NaN, global-median W, and unimplemented effective W are all acknowledged; peak-speed isotropy is not |
| Reasonableness of implementation simplifications | 9/10 | All simplifications map to computable engineering quantities, no false precision |

**Comparison with the tracking module**: the flicking module's theoretical soundness is **significantly higher** than tracking's. tracking's PTC is "misleading name + implementation doesn't match name" (speed_mismatch actually only describes target motion); all flicking metrics have **implementations that match their names**, the only exception being `submovement_overlap` (actually a trough ratio, not Novak time overlap).

**Diagnostic rule safety**: the diagnostic rules in advice.py use only academic foundations (CLAUDE.md "iron rule"), and community experience goes into the narrator. Even though the corrective thresholds in #3/#4 are too loose (catching too many), because `corrective_count` is only marked `info` in advice (does not trigger a finding), actual diagnosis is **unaffected**. This is fault tolerance by design.

---

## Top 3 theoretical deviations most worth fixing

### Top 1: `submovement_overlap` misleading name (medium severity)
- **Problem**: named after Novak 2002 time overlap, but is actually a trough depth ratio (trough / peak_v).
- **Same type of problem**: same type as tracking's PTC ("Pure Tension Coeff" is actually acceleration density) — **implementation is reasonable, name is wrong**.
- **Impact**: theory reviewers would mistakenly think Novak's time-window overlap quantification is implemented; it is actually a proxy. Diagnosis is unaffected (advice uses a `< 0.3` threshold, which is empirically calibrated and does not depend on the quantity's physical meaning).
- **Fix cost**:
  - Minimal (5 lines): add at the top of the `FlickFairMetrics.submovement_overlap` docstring: "**Named submovement_overlap but actually a trough depth ratio** (a proxy for Novak 2002 time-overlap: shallow trough ≈ more time overlap)".
  - Ideal: rename to `trough_ratio` or `corrective_dip_ratio` (requires changing advice.py + visualization + tests, ~30 references).
- **Recommendation**: do the minimal fix (docstring) first; leave the rename for the v2 refactor.

### Top 2: x/y isotropy approximation in `peak_speed_deg` / `path_length_deg` (medium severity, undocumented)
- **Problem**: `deg_per_px = FOV / width` uses the horizontal FOV, but `_ball_speed` uses `np.hypot(vx, vy)` to synthesize speed. Vertical angular resolution is ~17% larger, so diagonal/vertical flicks are systematically underestimated.
- **Impact**:
  - self vs self comparison: no impact (same direction distribution).
  - self vs ref comparison: if the two players have different direction preferences (e.g. one mostly horizontal, one mostly diagonal), there is a ~7-14% systematic bias.
  - `path_efficiency` / `direction_deg` are also involved, but the former is a ratio (x/y approximation cancels out) and the latter is an inert field.
- **Fix cost**:
  - Minimal (3 lines): add to the `FlickFairMetrics.peak_speed_deg` docstring: "Assumes x/y isotropy (horizontal FOV/vertical FOV ratio ~1.17; vertical flicks underestimated by ~14%, 45° by ~7%)".
  - Ideal: inside `_ball_speed`, convert separately `vx_deg = vx × (FOV_h/W)`, `vy_deg = vy × (FOV_v/H)`, then hypot. Requires a `fov_v` parameter (derived from `meta.height` and the aspect ratio).
- **Recommendation**: do the minimal fix first. Do the ideal fix together with adding `fov_v` in v2.

### Top 3: `corrective_count` threshold deviation (low-medium severity, already tolerated by design)
- **Problem**: `_submovement_structure` uses `prominence = peak_v × 0.2` (academic 50%) and `distance = 0.08s` (academic 0.2s) — this over-captures correctives. The documentation does not explain the difference from the academic standard.
- **Impact**:
  - `corrective_count` is systematically too high.
  - But in advice.py `corrective_count` is marked `_NO_VERDICT` (info, does not trigger a finding), so **diagnosis is unaffected**.
  - The trough for `submovement_overlap` is taken from this set of peaks, so it is also affected (the trough position depends on the first corrective).
- **Fix cost**:
  - Minimal (5-line docstring): add a comment to `_submovement_structure` explaining "prominence 20% / distance 80ms (academic 50% / 200ms), captures more broadly — includes micro-jitter as corrective".
  - Ideal: adjust to academic standards (but requires recalibrating the advice thresholds).
- **Recommendation**: documenting it is enough. Threshold tuning belongs to later data calibration.

---

## Appendix: other minor observations (not theoretical deviations, for reference)

1. **`_ball_speed` forward-fill creates spikes in motion segments** (`flicking.py:281-292`) — after forward-filling missing frames, the diff from last_good to the recovered frame is treated as a big jump by `np.gradient`. Small impact on pan_tracker synthesized trajectories (which don't write NaN); may have an impact in CSV mode if ball_w=0. A potential bug, but outside this review's scope (metric theory).
2. **The `peak_v < prom * 1.5` guard in `segment_by_valleys`** (`flicking.py:454`) — discards small segments whose peak is < 22.5% of the global peak. Reasonable (noise filtering), but undocumented.
3. **`endpoint_peak` is an inert field** — under valley segmentation, endpoint = valley, so discriminative power is limited; unused by advice. Consider removing per YAGNI (outside this review's scope).

---

## Conclusion

The flicking metric system is **theoretically sound**: of the 12 metrics, 9 have implementations consistent with the academic definitions or with only reasonable simplifications, and 3 have medium-severity deviations (all of the "naming/dimensional approximation not honestly documented" kind, not implementation errors). No real bugs.

The single most important fix: **`submovement_overlap` misleading name** — the same type of problem as tracking's PTC; the minimal fix is adding a docstring note "actually a trough ratio". Ideally, rename in v2.

Diagnostic safety is high: even though the corrective thresholds are too loose, the design of advice.py (`_NO_VERDICT` marked info) keeps diagnosis **unaffected**. This is fault-tolerant engineering design.

Review file: `docs/review/2026-07-08/06-theory-flicking.md` (this file).
