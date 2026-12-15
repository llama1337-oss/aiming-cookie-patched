# Tracking + CV Review

> **Date** 2026-07-09 · **reviewer** tracking+CV agent · **scope** `analysis.py` / `tracking.py` / `vision.py` / `video.py` / `calibration_cli.py` / `advice_tracking.py` / `app.py` / `Analyze.py` / `calibrate.py`

## Health: B- (core usable; 3 high-priority issues remain unfixed + 1 theoretical contradiction needs a ruling)

The two key fixes from yesterday (07-08) (`sys.exit(1)` → `raise`, `get_video_metadata` try/finally) have both been verified as correct. However, three high-priority issues (VideoWriter leak, NaN propagation, HSV wraparound not working) and multiple medium/low-priority issues remain unfixed.

The tracking-coach spec §1.1-1.3 rebuttal of `v_c=0` has a gap in its reasoning: the spec claims "per-frame sampling ≠ constant" to deny CLAUDE.md's `v_c=0` assertion, but on the common path (app.py) cross_pos in the code really is a constant center, and the comment at advice_tracking.py:155 also admits that the dominant term of v_rel is target velocity.

The theoretical debt concerning the relationship between the PTC/speed_mismatch/accel_mismatch implementations and their names is recorded in CLAUDE.md; J/E Ratio / TBR have no residual implementation in the code (confirmed clean).

---

## Fix Verification (5a5bb84)

| Fix item | Verification result |
|---|---|
| `analysis.py:194-197` `sys.exit(1)` → `raise FileNotFoundError` | ✓ Fixed. The library function no longer kills the host process; `import sys` has been removed. |
| `video.py:28-46` `get_video_metadata` try/finally | ✓ Fixed. `cap.release()` moved into the finally block; all exception paths are covered. |

---

## Critical

None. Yesterday's fixes closed the most severe paths: host-process kill in embedded scenarios and the VideoCapture leak.

---

## High

### H-1 · `calibration_cli.py:121` — VideoWriter is outside finally and leaks on exception (not fixed yesterday)

```python
# line 70-75 (inside try block)
writer = cv2.VideoWriter(str(out_path), ...)
# line 83-117 (inside try block, loop body)
for idx in range(max_frames):
    ...
    writer.write(vis)
# line 118-119 (finally)
    finally:
        cap.release()
# line 121 (outside finally!)
writer.release()
```

**Problem**: `writer = cv2.VideoWriter(...)` is created inside the try block (line 70), but `writer.release()` is outside the finally block (line 121). If any frame in the for loop (line 83-117) throws an exception (e.g. an internal cv2 error in `detect_ball_by_color`, or `frame.copy()` crashing when frame is None), cap is released by finally, but writer is **never released**.

**Impact**: VideoWriter holds the output mp4 file handle. On Windows an unreleased VideoWriter locks `calibration_check.mp4`; the user cannot delete/overwrite the file, and it is only reclaimed by the OS after the process exits.

**Recommendation**: Move `writer.release()` into the finally block. Handle the case where writer has not yet been created (writer is not created when select_color_interactive raises SystemExit at line 50/53):
```python
    finally:
        cap.release()
        if 'writer' in locals():
            writer.release()
```
Or initialize writer to None, and in finally do `if writer is not None: writer.release()`.

---

### H-2 · `analysis.py:15` — `load_tracking_data` only filters `ball_x` NaN; NaN propagates when cross_x is None (not fixed yesterday)

```python
df["is_valid"] = df["ball_x"].notna()   # line 15 — only checks ball_x
valid_df = df[df["is_valid"]]            # line 16
```

**Problem**: In the output CSV of `calibration_cli.py`, `cross_x`/`cross_y` can be None (when `detect_point_by_color` fails to detect the crosshair). But `load_tracking_data` only filters rows by `ball_x` — rows where the ball is detected but the cross is not pass the filter.

In `extract_kinematics`:
```python
cx = apply_smoothing(group["cross_x"].values, window_size)  # contains NaN
```
NaN goes through savgol_filter → calc_derivative → `dx = bx - cx` (NaN propagates) → `error_px = np.hypot(dx, dy)` = NaN → in the `is_miss` check `np.abs(NaN) > threshold` = False → ultimately metrics such as `avg_error_px` and `ptc` are polluted by NaN.

**Impact**: On the calibration_cli → Analyze.py route, if the crosshair detection rate is low, all metrics become NaN garbage values with no error raised. The tracking.py route (cross_pos defaults to center) is unaffected.

**Recommendation**: Change the filter condition to also check cross_x:
```python
df["is_valid"] = df["ball_x"].notna() & df["cross_x"].notna()
```

---

### H-3 · `vision.py:37-56` — `get_hsv_range` never produces an H wraparound range; the wraparound handling in `_make_mask` is dead code (not fixed yesterday)

`_make_mask` (line 12-26) correctly implements H-channel wraparound: when `hsv_lo[0] > hsv_hi[0]` it splits into two masks and ORs them. But the lo/hi produced by `get_hsv_range` (line 37-56) clamps H:
```python
np.array([max(0, h - tolerance_h), ...])     # lo
np.array([min(179, h + tolerance_h), ...])   # hi
```
When h=2, tolerance_h=10: lo_h=0, hi_h=12 — no wraparound.
When h=178, tolerance_h=15: lo_h=163, hi_h=179 — no wraparound.
When h=0, tolerance_h=15: lo_h=0, hi_h=15 — **misses same-color regions at 165-179**.

**Impact**: For red/magenta targets (H≈0 or H≈179), the HSV range always covers only one side of the 0/179 boundary. The wraparound branch of `_make_mask` is never triggered. KovaaK's targets are usually not red, so the impact is limited, but users may hit this when manually picking colors.

**Recommendation**: In `get_hsv_range`, when `h - tolerance_h < 0` or `h + tolerance_h > 179`, actively produce a wraparound range (make lo_h > hi_h) so that the `_make_mask` wraparound branch takes effect.

---

## Medium

### M-1 · `tracking.py:87-94` — After CSRT failure, re-initializes from single-frame HSV detection with no false-positive confirmation (not fixed yesterday)

```python
if not tracking_active:
    detected_pos, detected_w, detected_h = detect_ball_by_color(...)
    if detected_pos and detected_w and detected_h:
        ...
        tracker = get_tracker(warn_callback)
        tracker.init(frame, bbox)
        tracking_active = True
```

**Problem**: After CSRT tracking fails, the next frame is used to re-initialize via HSV detection. If that frame contains same-color interference (UI elements, background objects), HSV detection returns a false-positive position, CSRT locks onto the wrong target, and all subsequent frames track the wrong target. There is no confirmation mechanism such as "only switch back to tracking after N consecutive frames of consistent detection".

**Impact**: In color-interference scenarios, a single HSV false positive shifts the entire tracking segment, and wrong data silently flows into CSV → analysis → coach diagnosis. No warning.

**Recommendation** (low cost): Before re-initializing, require 2-3 consecutive frames with consistent HSV detection positions (distance < ball_w/2) before switching back to tracking. Or at least report "CSRT re-initialized from HSV detection at frame X" via warn_callback.

---

### M-2 · `calibration_cli.py:27-36` — `select_color_interactive` loops forever when the window is closed by the OS (not fixed yesterday)

```python
while True:
    key = cv2.waitKey(20) & 0xFF
    if key == 13 and param["picked"]:   # Enter
        ...
    if key == 27:                        # ESC
        ...
```

**Problem**: The loop only responds to Enter and ESC. If the user closes the OpenCV window via the OS window close button (×), `cv2.waitKey` on Windows keeps returning -1, matches no exit condition, and enters an infinite loop.

**Impact**: User accidentally closes the window → calibration_cli hangs indefinitely and the process can only be force-killed.

**Recommendation**: Add a window liveness check:
```python
while True:
    if cv2.getWindowProperty(title, cv2.WND_PROP_VISIBLE) < 1:
        raise SystemExit("Window closed.")
    key = cv2.waitKey(20) & 0xFF
    ...
```

---

### M-3 · `tracking-coach spec §1.1-1.3` — The rebuttal of `v_c=0` has a gap in its reasoning

spec §1.3 claims:
> `cross_x/y` in the CSV is sampled per frame (not a constant scalar), **so `v_c` is usually ≠ 0** — the previous draft's judgment that "the center is a constant" holds for raw data, but the derivative after Savitzky-Golay smoothing + numerical differentiation is non-zero at noise level.

**Problem analysis**:
1. `tracking.py:57` defaults to `cross_pos = (metadata.width // 2, metadata.height // 2)` — indeed a constant center
2. cross_pos is only updated when `crosshair_hsv_lo/hi` is provided (lines 72-78)
3. `app.py` does not provide crosshair HSV bounds (explicitly commented at lines 165-168), so **on the app.py path cross_pos is a constant center**
4. `advice_tracking.py:155` comment: `"v_rel includes crosshair noise; the dominant term is target velocity"` — the code admits the dominant term of v_rel is target velocity, i.e. `v_c ≈ 0`

**Conclusion**: The spec uses "per-frame sampling ≠ constant" to deny CLAUDE.md's `v_c=0` assertion, but:
- It does not hold for the app.py path (the common Streamlit UI); cross_pos really is constant
- It may hold for the calibration_cli path (detection enabled), but depends on detection success rate
- The code comment (advice_tracking.py:155) supports CLAUDE.md's position

**Recommendation**: The spec should acknowledge the implementation reality:
1. app.py path (UI mode): `v_c = 0` (center default), speed_mismatch ≈ target_speed
2. calibration_cli path (detection mode): `v_c` may be ≠ 0 (if detection succeeds)
3. The conclusion remains unchanged: on the **common path** (app.py), speed_mismatch/accel_mismatch mainly describe target motion, not player tracking error

**Or**: change the implementation rather than the spec — in tracking.py, even when crosshair HSV is not provided, estimate crosshair motion some other way (e.g. infer view rotation inversely from target motion), so that v_c truly reflects player tracking error. But this is a v2-level change.

---

### M-4 · `analysis.py:188` — FPS fallback uses relative path `Path("output/calib_config.json")`

```python
config_path = Path("output/calib_config.json")   # relative to CWD
```

**Problem**: The `output_dir` parameter defaults to `OUTPUT_DIR` (`Path("output")`, also a relative path). But when `run_analysis` reads the config it hardcodes `"output/calib_config.json"` rather than `output_dir / "calib_config.json"`. If the CWD is not the project root (e.g. called from the webapp/ directory), the config is never found.

**Impact**: When called from outside the project root, the fallback path fails and triggers `FileNotFoundError` (changed from sys.exit(1) to raise, but still an error path).

**Recommendation**: `config_path = output_dir / "calib_config.json"`.

---

## Low

### L-1 · `app.py:85-104` — VideoCapture without try/finally (out of scope, noted)

```python
cap_play = cv2.VideoCapture(video_path)   # line 85
...
for i in range(0, process_length, step):
    ret, p_frame = cap_play.read()
    ...
cap_play.release()                         # line 104
```

app.py is a Streamlit UI wrapper, not core library code. But this is the 7th VideoCapture call site in the repo, and it has no try/finally. If operations in the loop body such as `cv2.putText` throw (e.g. the edge case where read returns None but doesn't break), cap leaks.

**Impact**: VideoCapture may leak when a Streamlit page errors, but the Streamlit process model restarts periodically, so the impact is limited.

**Recommendation**: Wrap in try/finally, consistent with other VideoCapture call sites. Or add a comment stating "the Streamlit process model cleans up; low priority".

---

### L-2 · `video.py:40` — No lower-bound check on FPS

```python
fps=float(cap.get(cv2.CAP_PROP_FPS) or 60),
```

When `cap.get(cv2.CAP_PROP_FPS)` returns 0.0, `or 60` falls back to 60. But if it returns a tiny non-zero value (e.g. 0.001, corrupted video container), it is passed straight through. Subsequently `calc_derivative(series, 1.0/0.001)` = `np.gradient(series, 1000.0)` causes all derivatives to approach 0.

**Recommendation**: Add an `if fps < 1.0: fps = 60.0` lower-bound guard.

---

### L-3 · `analysis.py:176` — `_print_report` label "Pure Tension Coeff (PTC)" propagates a misleading name

```python
print(f"  Pure Tension Coeff (PTC) : {metrics['ptc']:>8.1f} Hz²")
```

The "Theoretical Status" section of CLAUDE.md explicitly records that the PTC name is misleading (it is actually a miss-frame acceleration-error density). `_print_report` and the metrics.json structure of `export_analysis` (`"tension": {...}`) continue to use the old name.

**This is recorded theoretical debt** (to be handled in the v2 refactor), not a new finding. Flagged to prevent it from being missed.

---

### L-4 · `tracking.py:57` — `cross_pos` initialized to the screen center (theoretical debt, already recorded in CLAUDE.md)

```python
cross_pos = (metadata.width // 2, metadata.height // 2)
```

This is a known design limitation recorded in the "Notes" section of CLAUDE.md. **Not an implementation bug**; the theoretical debt belongs to the tracking-coach spec. Flagged to distinguish it.

---

## Theoretical Status Confirmation

### PTC / speed_mismatch / accel_mismatch implementation status

| Metric | Implementation fact | Name vs implementation | Status |
|---|---|---|---|
| PTC | `mean(a_rel\|miss) / max(mean(error_px\|miss), 1.0)` (analysis.py:120) | "Pure Tension Coeff" is a misleading name; it is actually a miss-frame acceleration-error density and does not directly measure muscle tension | Recorded debt (CLAUDE.md, spec §2.1) |
| speed_mismatch | `mean(v_rel\|miss)` (analysis.py:118), `v_rel = ‖v_c − v_t‖` (line 74) | On the app.py path `v_c ≈ 0`, so `v_rel ≈ v_t`; it mainly describes target velocity rather than player tracking error | Recorded debt (CLAUDE.md, spec §6.4) |
| accel_mismatch | `mean(a_rel\|miss)` (analysis.py:119), `a_rel = ‖a_c − a_t‖` (line 75) | On the app.py path `a_c ≈ 0`, so `a_rel ≈ a_t`; it mainly describes target acceleration rather than player tracking error | Recorded debt (CLAUDE.md, spec §6.4) |

### J/E Ratio / TBR residue confirmation

**Conclusion: no residual implementation in the code.**

Yesterday's theory review (07-08 #7) already confirmed:
- No variables/functions/classes such as `jitter_error`, `JitterError`, `TBR`, `tension_balance` in the code
- No `1.8` / `0.6` used as TBR thresholds (all numbers are the SPARC threshold -5.0, cm/360 ranges, etc.)
- advice_tracking.py does not emit TBR-related signals
- profiles.py / knowledge.py / agent_kb.py have no TBR entries

This grep scan confirms: no J/E Ratio / TBR implementation in the code. All documentation mentions are in a "deprecated/rejected/historical" context.

---

## advice_tracking Rule Engine Verification

### Correctness of the 7 signal paths

| Signal | Trigger condition | Severity | Threshold source | Status |
|---|---|---|---|---|
| `accuracy_low` | `on_target_pct < 70.0` | fix | spec §3.1 A | ✓ Correct |
| `loss_count_high` | `loss_count > 60` | fix | spec §3.1 B | ✓ Correct |
| `off_target_long` | `total_off_time/loss_count > 0.05` | watch | spec §3.1 C | ✓ Correct |
| `avg_error_high` | `avg_error_px/ball_w > 0.5` or `avg_error_px > 30.0` | fix | spec §3.1 D | ✓ Correct |
| `speed_mismatch_high` | `speed_mismatch > None` | - | spec §3.1 E (uncalibrated) | ✓ Not emitted (threshold=None) |
| `accel_mismatch_high` | `accel_mismatch > None` | - | spec §3.1 F (uncalibrated) | ✓ Not emitted (threshold=None) |
| `ptc_high` | `ptc > None` | - | spec §3.1 G (uncalibrated) | ✓ Not emitted (threshold=None) |

**Verification results**:
- The 4 calibrated signals (accuracy/loss_count/off_time/avg_error) correctly emit as `fix`/`watch`
- The 3 uncalibrated signals (speed/accel/ptc) correctly do not emit (threshold=None)
- Once thresholds are set, speed/accel emit as `watch` and ptc emits as `info` — consistent with the interpretation-hypothesis grading in spec §7

### Test coverage

`tests/coach/test_advice_tracking.py`: 29 tests, all passing. Coverage:
- Various input shapes for flatten_metrics
- Trigger/no-trigger boundaries for the 7 signals
- build_report routing (explicit summary_type + fallback heuristic)
- Prescription completeness

---

## Algorithm Detail Verification

### Savitzky-Golay smoothing boundaries

`apply_smoothing` (analysis.py:27-35):
- `window_length = max(5, fps * 0.1)` (line 44) ✓
- edge padding uses `mode='edge'` (line 33) ✓
- truncated back to the original length on return (line 35) ✓

**Verification**: Correct.

### Chunk splitting

`load_tracking_data` (analysis.py:22):
```python
valid_df["chunk_id"] = (valid_df["frame_diff"] > max(3, fps * 0.01)).cumsum()
```
Frame gap > max(3, fps*0.01) → new chunk. **Verification**: Correct.

### HSV detection H-channel wraparound

`_make_mask` (vision.py:12-26): the wraparound logic is correct. But `get_hsv_range` never produces a wraparound range (see M-3). **Verification**: The algorithm is correct but the call path is ineffective.

### CSRT hybrid tracking failure fallback

`tracking.py:87-112`:
- CSRT fails → `tracking_active = False` (line 110)
- Next frame `if not tracking_active` → HSV detection (line 88)
- HSV detection succeeds → `tracker.init(frame, bbox)` + `tracking_active = True` (lines 92-94)

**Verification**: The fallback mechanism exists, but there is no false-detection confirmation (see M-1).

---

## CLI input validation + error message quality

### Analyze.py

- `--csv` required: ✓ argparse enforce
- `--fps` optional, falls back to `output/calib_config.json`: ✓ but the path is relative (see M-4)
- When the CSV does not exist, `pd.read_csv` raises `FileNotFoundError`: ✓ kept, let the caller handle it

### calibrate.py

- `--video` required: ✓ argparse enforce
- `--frames` optional, default 100: ✓
- When the video cannot be opened, `get_video_metadata` raises `FileNotFoundError`: ✓

### app.py (Streamlit UI)

- File upload: ✓ `st.file_uploader` enforce
- ROI coordinate validation (lines 126-128):
  ```python
  if x2 <= x1 or y2 <= y1:
      st.warning("Invalid ROI: x2 must be > x1 and y2 > y1.")
      st.stop()
  ```
  ✓ Validation present
- No bounds validation for color sampling: ⚠️ If the user enters x1/x2/y1/y2 beyond the frame width/height, the slice in `sample_median_bgr` goes out of bounds (but Python slicing does not crash; it just returns empty/partial data)

**Recommendation**: Add bounds validation `0 <= x1 < x2 <= width`, `0 <= y1 < y2 <= height`.

---

## VideoCapture coverage summary (tracking+CV domain)

| File:line | try/finally | release location | Status |
|---|---|---|---|
| `tracking.py:51` | ✓ (line 52 try / 140 finally) | line 141 | ✓ Correct |
| `calibration_cli.py:43` | ✓ (line 44 try / 118 finally) | line 119 | ⚠️ cap correct, **writer outside finally** (H-1) |
| `video.py:27` (get_video_metadata) | ✓ (line 28 try / 45 finally) | line 46 | ✓ Fixed yesterday |
| `video.py:63` (read_frame own_cap) | ✓ (line 64 try / 70 finally) | line 72 | ✓ Correct (own_cap conditional release) |
| `app.py:85` | ✗ | line 104 | ⚠️ Out of scope (L-1) |

**Conclusion**: All VideoCapture caps in the tracking+CV domain are correct. But the VideoWriter in calibration_cli is still outside finally.

---

## Top 3 (by fix priority)

1. **H-1** `calibration_cli.py:121 VideoWriter leak` — Windows file lock, user-perceivable. 2-line fix.
2. **H-2** `analysis.py:15 NaN propagation` — On the calibration_cli path, metrics become garbage values with no error reported. 1-line fix.
3. **H-3** `vision.py:37-56 H wraparound broken` — Low recall for red target detection. 5-line fix.

---

## Fix verification in one line

- **sys.exit(1) → raise**: ✓ Verified, library functions no longer kill the host process, `import sys` removed.
- **get_video_metadata try/finally**: ✓ Verified, `cap.release()` moved into the finally block.

---

## Spec §1 decision recommendation in one line

tracking-coach spec §1.3 uses "per-frame sampling ≠ constant" to deny `v_c=0`, but on the app.py path cross_pos is indeed a constant center, and advice_tracking.py:155 also admits the dominant term of v_rel is the target velocity — **recommend the spec acknowledge the implementation reality** (or change the implementation so v_c truly reflects the player's tracking error, v2 level).

---

## Statistics

- **Critical**: 0
- **High**: 3 (H-1, H-2, H-3)
- **Medium**: 4 (M-1, M-2, M-3, M-4)
- **Low**: 4 (L-1, L-2, L-3, L-4)

**Total**: 15 findings (11 new issues + 4 unfixed carryovers)

---

## Appendix: Unfixed items comparison (yesterday vs today)

| Yesterday's ID | Yesterday's finding | Today's status |
|---|---|---|
| H-1 | calibration_cli VideoWriter leak | **Unfixed** (today H-1) |
| H-2 | get_video_metadata has no try/finally | **Fixed** (5a5bb84) |
| H-3 | analysis.py sys.exit(1) | **Fixed** (5a5bb84) |
| M-1 | analysis.py NaN propagation | **Unfixed** (today H-2, escalated) |
| M-2 | calibration_cli infinite loop | **Unfixed** (today M-2) |
| M-3 | vision.py H wraparound broken | **Unfixed** (today H-3, escalated) |
| M-4 | tracking.py CSRT false detection | **Unfixed** (today M-1) |
| M-5 | analysis.py FPS relative path | **Unfixed** (today M-4) |
| L-1 | analysis.py PTC naming misleading | **Kept** (today L-3, theoretical debt) |
| L-2 | video.py FPS has no lower-bound validation | **Unfixed** (today L-2) |
| L-3 | app.py VideoCapture | **Unfixed** (today L-1) |
| L-4 | tracking.py cross_pos center | **Kept** (today L-4, theoretical debt) |

**Fix rate**: 2/12 (17%)
