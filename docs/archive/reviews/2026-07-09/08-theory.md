# 2026-07-09 Review — Theoretical Consistency

> Review date: 2026-07-09 · Review type: in-depth theoretical consistency verification + unified naming-debt list
> Review scope: flicking metric academic anchor verification, tracking theory debt check, ruling on the spec §1 v_c=0 mathematical contradiction

---

## Health Overview

### Theory Item Classification

| Category | Count | Share |
|---|---|---|
| **Implementation bug** (wrong formula / dimensions don't hold) | 0 | 0% |
| **Naming debt** (sound implementation but misleading name/docs) | 4 | 100% |
| **Documentation wording** (insufficient clarification / ambiguity) | 3 | — |

**Overall score: 8.5/10** — no implementation errors, the 4 naming-debt items are adequately flagged, diagnostic rules are safe.

---

## 5a5bb84 submovement_overlap docstring verification

### Changes

```python
# flicking.py:417 field comment
submovement_overlap: float   # actually trough depth ratio (trough depth / main peak), not the literal meaning of Novak time-overlap; high=fluid blending, low=two-phase (§6.2, see _submovement_structure naming note)

# flicking.py:513-519 docstring extension
**Naming note**: actually *trough depth ratio* (trough depth / main peak speed), not a literal implementation of Novak 2002
time-overlap — the name is kept for downstream convenience, but the semantics are "how deep the deceleration-phase trough is"
(high = clearly separated two phases, low = fluid blending), the same kind of "sound implementation
but misleading name" as tracking PTC.
```

### Verification Conclusion

**✅ Accurate and sufficient**. The change explicitly acknowledges:
1. The implementation is `trough / peak_v` (trough depth / main peak), not Novak 2002's time-window overlap
2. Keeping the name is a pragmatic decision "for downstream convenience"
3. It is the same kind as tracking PTC ("sound implementation but misleading name")

**Consistent with the code**: `flicking.py:535` `trough / peak_v` is indeed a trough depth ratio.

**Severity**: Low (fixed)

---

## Unified Naming-Debt List

### #1 submovement_overlap (flicking)

- **Location**: `kovaak_tracker/flicking.py:417, 513-519`
- **Name**: `submovement_overlap`
- **Actual**: `trough_depth_ratio = trough / peak_v` (trough depth / main peak speed)
- **Academic nominal meaning**: Novak 2002 overlapping submovements (time-window overlap ratio)
- **How misleading**: Medium — the name implies a time dimension, the implementation is a speed dimension
- **Fix status**: ✅ Fixed in 5a5bb84 (docstring explicitly annotated)
- **Blocking**: No (advice doesn't use the absolute value, only as a trend reference)
- **Recommendation**: rename to `trough_ratio` or `corrective_dip_ratio` in v2

### #2 PTC (tracking)

- **Location**: `kovaak_tracker/analysis.py:121, 138, 156`
- **Name**: `Pure Tension Coeff (PTC)`
- **Actual**: `mean(a_rel | miss) / max(mean(error_px | miss), 1.0)`
- **Academic nominal meaning**: muscle tension measurement (requires EMG validation)
- **How misleading**: High — "Pure Tension" implies directly measuring muscle tension
- **Fix status**: ✅ Docs honestly annotated (CLAUDE.md + tracking-coach spec §2.1 + README)
- **Dimensions**: `(px/s²) / px = 1/s² = Hz²` (dimensionally valid, but Hz² is semantically non-standard)
- **Blocking**: No (threshold=None, severity=info advisory diagnostic only)
- **Recommendation**: rename to `accel_error_density` or `miss_frame_accel_density` in v2

### #3 speed_mismatch (tracking)

- **Location**: `kovaak_tracker/analysis.py:118, 135`
- **Name**: `speed_mismatch`
- **Actual**: `mean(v_rel | miss)`, default mode `v_c=0` → `v_rel ≈ speed_t` (target on-screen speed)
- **Academic nominal meaning**: mismatch between player crosshair speed vs target speed
- **How misleading**: Medium-high — the name implies "player error", the implementation mainly describes "target speed"
- **Fix status**: ⚠️ Cross-document contradiction (CLAUDE.md is right, spec §1.1 is wrong)
- **Evidence**:
  - `tracking.py:57` `cross_pos = (width//2, height//2)` hardcoded center
  - `analysis.py:68-72` Savitzky-Golay smoothing + np.gradient strictly returns 0 for constants
  - `advice_tracking.py:155` copy admits "v_rel contains crosshair noise, **the dominant term is target speed**"
- **Blocking**: No (threshold=None, only a watch hint)
- **Recommendation**: spec §1.1-1.3 should acknowledge CLAUDE.md is right; keep the metric as info/watch

### #4 accel_mismatch (tracking)

- **Location**: `kovaak_tracker/analysis.py:119, 136`
- **Name**: `accel_mismatch`
- **Actual**: `mean(a_rel | miss)`, default mode `a_c=0` → `a_rel ≈ accel_t` (target acceleration)
- **Academic nominal meaning**: mismatch between player crosshair acceleration vs target acceleration
- **How misleading**: Medium — same kind as speed_mismatch
- **Fix status**: ⚠️ Cross-document contradiction (same as #3)
- **Blocking**: No (threshold=None)
- **Recommendation**: same as #3

### Naming-Debt Pattern Summary

Common traits of the four naming-debt items:
1. **Implementation algorithm is correct** — the numbers produced are meaningful in themselves
2. **Name doesn't match the academic nominal meaning** — submovement_overlap ≠ time overlap, PTC ≠ tension, mismatch ≠ player error
3. **Diagnostic rules are safe** — all use None threshold / info / watch severity, never triggering hard diagnoses
4. **Adequately flagged** — the docs all acknowledge the misleading naming

**Most worth fixing**: PTC (most misleading), but handled in the v2 refactor, not blocking v1.

---

## flicking metrics vs academic anchors (item-by-item verification)

### SPARC (frequency-domain smoothness, Balasubramanian 2012)

**Formula** (`flicking.py:462-497`):
```python
spectrum = np.abs(np.fft.rfft(speed)) / spectrum[0]  # DC normalization
above = np.where(spectrum > 0.05)[0]
fc = int(above.max())
return -np.sum(np.sqrt(np.diff(f_v) ** 2 + np.diff(V_v) ** 2))
```

| Dimension | Paper | Implementation | Verdict |
|---|---|---|---|
| FFT type | rfft | `np.fft.rfft` | ✓ |
| DC normalization | /V(0) | `/= spectrum[0]` | ✓ |
| amp_th ε | 0.05 | `0.05` | ✓ |
| Arc-length formula | $-\sum\sqrt{\Delta\omega^2 + \Delta\hat{V}^2}$ | Same | ✓ |
| Cutoff frequency fc | max freq such that $\hat{V} > \epsilon$ | `above.max()` | ✓ |

**Verification conclusion**: ✅ The formula is mathematically correct and consistent with Balasubramanian 2012.

**Known limitation**: short flicks (<16 frames) give NaN — honestly annotated in the docs (`flicking.py:473-479`).

### Fitts throughput (bits/s)

**Formula** (`flicking.py:591-594`):
```python
D_deg = straight_px * deg_per_px
throughput = float(np.log2(D_deg / target_width_deg + 1)) / duration_s
```

| Dimension | Shannon 1947 | Implementation | Verdict |
|---|---|---|---|
| ID formula | $\log_2(D/W+1)$ | Same | ✓ |
| TP = ID/MT | Yes | Yes | ✓ |
| D semantics | Movement distance | Straight-line distance from start to end | ✓ (reasonable approximation) |
| W semantics | Target width | Global median bbox width | ✓ (1w6ts assumption holds) |

**Verification conclusion**: ✅ The formula is correct and the normalization is reasonable (for the 1w6ts scenario).

### submovement (Novak 2002)

**Implementation** (`flicking.py:500-536`):
- `prominence = peak_v * 0.2` (academic: 50%)
- `distance = max(1, int(0.08 * fps))` (academic: 200ms)
- `overlap = trough / peak_v` (not Novak time-overlap)

**Verification conclusion**: ⚠️ Implementation ≠ academic standard, but **the naming debt is annotated** (5a5bb84).

### linearity (constant deceleration)

**Implementation** (`flicking.py:561-565`):
```python
fit = np.polyfit(t, decel, 1)  # deg=1 straight line
resid = decel - np.polyval(fit, t)
linearity = float(np.sqrt(np.mean(resid ** 2)) / peak_v)
```

**Verification conclusion**: ✅ Correct. The theoretical anchor is **constant-deceleration** (not min-jerk), already corrected (`research.md §6.1`).

### decel_frac (deceleration-phase share)

**Implementation** (`flicking.py:572`):
```python
decfrac = (e - p) / max(1.0, (e - s))
```

**Verification conclusion**: ✅ Correct. The healthy band [0.40, 0.65] is reasonable (Becker 2020).

### path_efficiency (path efficiency)

**Implementation** (`flicking.py:578-584`):
```python
seg_len = float(np.sum(np.hypot(np.diff(xs), np.diff(ys))))
straight_px = float(np.hypot(xs[-1] - xs[0], ys[-1] - ys[0]))
path_eff = straight_px / seg_len
```

**Verification conclusion**: ✅ Correct. Range [0, 1], 1 = perfectly straight line.

### reverse_ratio (reverse correction ratio)

**Implementation** (`flicking.py:571`):
```python
da = accel[p:e + 1]
reverse = float(np.mean(da > 0))
```

**Verification conclusion**: ✅ Correct. Measures the share of positive-acceleration frames in the deceleration phase.

### peak_speed_deg (peak angular speed)

**Implementation** (`flicking.py:600`):
```python
peak_speed_deg = round(peak_v * deg_per_px, 2)
# deg_per_px = fov / meta.width
```

**Issue**: the x/y isotropy approximation is undocumented (`deg_per_px` uses horizontal FOV only; vertical is 17% lower).

**Verification conclusion**: ⚠️ Dimensional approximation; recommend adding a docstring note.

---

## tracking theory debt + J/E+TBR residue check

### PTC formula dimensional verification

**Formula**: `ptc = mean(a_rel | miss) / max(mean(error_px | miss), 1.0)`

**Dimensional derivation**:
- `a_rel`: `‖a_c − a_t‖`, unit `px/s²`
- `error_px`: `‖b - c‖`, unit `px`
- `ptc`: `(px/s²) / px = 1/s²`

**Hz² vs s⁻²**:
- `Hz = 1/s`, so `Hz² = 1/s²` — dimensionally equivalent
- But `Hz` usually denotes cyclic frequency, and PTC is not a frequency — semantically non-standard

**Verification conclusion**: ✅ Dimensions hold; unit naming is optional (Hz² or s⁻² both acceptable).

### J/E Ratio / TBR residue check

**Code search results** (entire `kovaak_tracker/` package):
- `TBR` / `tension_balance` / `TensionBalance`: 0 hits
- `J/E` / `JitterError` / `jitter_error`: 0 hits
- `1.8` / `0.6` (TBR thresholds): 0 hits

**Documentation check**:
- All mentions are in a "deprecated/disavowed/historical" context (`CLAUDE.md L20, L118`, `README L77`, `tracking-coach spec §7.2`)
- `youtube doc L95` actively corrects: "PTC (..., **often mistakenly called** J/E Ratio)"

**Verification conclusion**: ✅ J/E Ratio / TBR cleanup is **clean**, no residue.

### Ruling on the spec §1.1-1.3 v_c=0 mathematical contradiction

**spec §1.3 argument**:
> "`cross_x/y` in the CSV is sampled per frame (not a constant scalar), **so `v_c` is usually ≠ 0**"

**Mathematical fact check**:
1. `tracking.py:57` `cross_pos = (width//2, height//2)` — **hardcoded constant**
2. `analysis.py:51-52` reads the `cross_x/y` columns → **same constant in every row**
3. `analysis.py:68` Savitzky-Golay smoothing — **linear filter, constant input → constant output**
4. `analysis.py:68` `calc_derivative = np.gradient(..., 1/fps)` — **central difference, constant array → strictly returns 0**

**Conclusion**: **The mathematical argument in spec §1.3 is wrong**.
- Savitzky-Golay does not inject noise into constants
- `np.gradient` strictly returns 0 for constant arrays
- In default mode, `v_cx = v_cy = 0` holds literally

**Verdict on CLAUDE.md**:
- CLAUDE.md "only describes target motion, not player tracking error" — ✅ **Right** (holds literally in default mode)
- spec §1.1 marks CLAUDE.md as "wrong" — ❌ **Wrong** (based on a mathematical misunderstanding)

**advice_tracking.py position** (L155):
> "v_rel contains crosshair noise, **the dominant term is target speed**" — consistent with CLAUDE.md, contradicts the spec

**Recommendations**:
- spec §1.1-1.3 needs correction, acknowledging that default-mode `v_c=0` is an implementation fact
- Keep the metric's practical conclusion (info/watch), with the rationale changed to "target speed itself is a useful contextual signal"

---

## Short-flick SPARC NaN rate

**Symptom**: at 60fps, flicks of < 16 frames (< 0.27s) return NaN.

**Root cause** (`flicking.py:482-493`):
```python
if n < 8: return NaN  # Nyquist limit
above = np.where(spectrum > 0.05)[0]
if above.size == 0 or above.max() < 2: return NaN  # only DC, cannot compute arc length
```

**Academic background**: the original Balasubramanian 2012 study used 2-2.6s reach movements.

**Nature**:
- An **inherent sampling limitation** of frequency-domain methods, not an implementation defect
- The docstring honestly annotates it (`flicking.py:473-479`)

**Recommendations**:
- Keep as a known limitation
- Research a time-domain fallback in v2 (e.g., jerk metric)

**Blocking assessment**: No (does not affect healthy flick diagnosis; only short flicks lack SPARC samples)

---

## v1 Blocking Assessment

### Blocking items: 0

| Debt item | Blocking | Reason |
|---|---|---|
| submovement_overlap misleading name | No | Annotated; advice doesn't use the absolute value |
| PTC misleading name | No | threshold=None, info hint only |
| speed_mismatch/accel_mismatch don't describe player error | No | threshold=None, watch hint only |
| Short-flick SPARC NaN | No | Known limitation, inherent to frequency-domain methods |
| spec §1 vs CLAUDE.md contradiction | No | Implementation layer already does it right (advice_tracking.py); documentation contradiction only |

### Diagnostic Rule Safety

All naming-debt items are protected by the following mechanisms:
1. **threshold = None** — never triggers (speed/accel/ptc)
2. **severity = info/watch** — advisory rather than diagnostic (ptc)
3. **compare_table marked info** — does not trigger a finding (corrective_count)

Even with misleading names, diagnostics **will not** issue prescriptions based on misinterpretation.

---

## Conclusion Summary

1. **Theory health 8.5/10**: no implementation bugs, 4 naming-debt items adequately flagged.
2. **The 4 naming-debt items, one sentence each**:
   - submovement_overlap: fixed (5a5bb84), trough ratio not time overlap
   - PTC: docs already admit "rhetorical naming, not a direct measurement of muscle tension"
   - speed_mismatch: CLAUDE.md is right (only describes target motion), spec §1.1 is wrong (mathematical misunderstanding)
   - accel_mismatch: same as speed_mismatch
3. **spec §1 fix recommendation in one sentence**: acknowledge that default-mode v_c=0 is an implementation fact, keep the metric as info/watch, with the rationale changed to "target speed is a useful contextual signal".
4. **v1 blocking assessment**: No (all debts explicitly marked for v2 refactor; advice thresholds hold the line).

---

**Reviewed file**: `docs/review/2026-07-09/08-theory.md` (this file)
**Related reports**: `docs/review/2026-07-08/06-theory-flicking.md`, `07-theory-tracking.md`
