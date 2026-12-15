# Tracking + CV Review

> **Date** 2026-07-08 · **reviewer** tracking+CV agent · **scope** `analysis.py` / `tracking.py` / `vision.py` / `video.py` / `calibration_cli.py`

## Health: B- (usable, but with clear gaps in resource management and boundary guards)

The 07-07 fixes to the tracking + CV toolchain (VideoCapture try/finally × 5, inferred_fps bias, dimension validation, etc.) covered the most severe resource-leak paths. However, three resource/control-flow issues remain (VideoWriter leak, get_video_metadata without try/finally, sys.exit killing the host process), plus one NaN propagation path (analysis has no guard when cross_x is None on the calibration_cli route), and the CSRT recovery state machine lacks false-detection confirmation.

The PTC formula implementation matches what CLAUDE.md documents. The Savitzky-Golay edge-pad + np.gradient + chunk splitting logic is correct. HSV wraparound handling is implemented correctly at the `_make_mask` level, but `get_hsv_range` never produces a wraparound range (dead path).

---

## Critical

None. The 07-07 fixes closed the most severe VideoCapture leak (calibration_cli ESC path).

---

## High

### H-1 · `calibration_cli.py:121` — VideoWriter is outside try/finally, leaks on exception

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

**Issue**: `writer = cv2.VideoWriter(...)` is created inside the try block (line 70), but `writer.release()` is outside the finally block (line 121). If any frame in the for loop (line 83-117) throws an exception (e.g. an internal cv2 error in `detect_ball_by_color`, or `frame.copy()` crashing when frame is None), cap is released by finally, but writer is **never released**.

**Impact**: VideoWriter holds the output mp4 file handle. On Windows, an unreleased VideoWriter locks `calibration_check.mp4`; the user cannot delete/overwrite the file, and it is only reclaimed by the OS after the process ends (sometimes requiring a forced process kill). Same class as the ESC issue fixed on 07-07.

**Recommendation**: Move `writer.release()` into the finally block. Handle the case where writer has not yet been created (writer is not created when select_color_interactive raises SystemExit at line 50/53):
```python
    finally:
        cap.release()
        if 'writer' in locals():
            writer.release()
```
Or initialize writer to None, and in finally use `if writer is not None: writer.release()`.

---

### H-2 · `video.py:27-46` — `get_video_metadata` has no try/finally (gap in the 07-07 coverage of 5 sites)

```python
cap = cv2.VideoCapture(str(video_path))       # line 27
if not cap.isOpened():                         # line 28
    raise FileNotFoundError(...)               # line 29 — cap not released (cap still needs release when isOpened=False)
width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) # line 31
height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))# line 32
if width <= 0 or height <= 0:                  # line 33
    cap.release()                              # line 34 — has manual release ✓
    raise ValueError(...)                      # line 35
metadata = VideoMetadata(                      # line 39
    fps=float(cap.get(cv2.CAP_PROP_FPS) or 60),
    ...
)
cap.release()                                  # line 45 — normal path ✓
return metadata
```

**Issue**:
1. When `isOpened()` returns False, `raise FileNotFoundError` — at this point the cap object has been created but not released. VideoCapture holds resources even when isOpened=False.
2. Any exception between line 31-43 (e.g. `cap.get()` returning an unusual type causing `int()` to fail, or an exception constructing the `VideoMetadata` frozen dataclass — albeit extremely rare) will leak cap. The dimension guard at line 33-35 only covers one exception path.

**Impact**: `get_video_metadata` is the most frequently called VideoCapture entry point in the whole module (tracking.py, start_frame.py×2, calibration_cli.py, and pan_tracker.py all call it). Any leak accumulates in high-frequency call scenarios.

**Recommendation**: Wrap the entire function body in try/finally:
```python
cap = cv2.VideoCapture(str(video_path))
try:
    if not cap.isOpened():
        raise FileNotFoundError(...)
    ...
    return metadata
finally:
    cap.release()
```

**07-07 verification of the 5 sites**: tracking.py:51 ✓ / calibration_cli.py:43 ✓ / start_frame.py:69 ✓ / start_frame.py:186 ✓ / video.py:63(read_frame) ✓ — these 5 sites are correct. But `get_video_metadata` (video.py:27) is the 6th call site and was not covered.

---

### H-3 · `analysis.py:197-198` — `sys.exit(1)` inside a library function kills the host process

```python
def run_analysis(csv_path, fps=None, output_dir=OUTPUT_DIR):
    if fps is None:
        config_path = Path("output/calib_config.json")
        if config_path.exists():
            ...
        else:
            print("ERROR: FPS not specified ...")
            sys.exit(1)   # ← line 198
```

**Issue**: `run_analysis` is a library function (called by the `Analyze.py` CLI and also by the webapp worker). `sys.exit(1)` raises `SystemExit`; in the CLI this behaves as expected, but in Streamlit / FastAPI worker / any embedded scenario it **kills the entire host process**. If the webapp worker calls this function directly (or a future desktop sidecar does), the process exits outright.

**Impact**: In embedded scenarios, a single analysis failure = the whole service crashes. The Streamlit app restarts entirely.

**Recommendation**: Change to `raise FileNotFoundError("FPS not specified and output/calib_config.json not found. Pass fps= explicitly.")` or `raise ValueError(...)`. The CLI entry `Analyze.py` can catch it and then `sys.exit(1)`, leaving the exit decision to the caller.

---

## Medium

### M-1 · `analysis.py:16` — `load_tracking_data` only filters `ball_x` NaN; NaN propagates when cross_x is None

```python
df["is_valid"] = df["ball_x"].notna()   # line 16 — only checks ball_x
valid_df = df[df["is_valid"]]            # line 17
```

**Issue**: In the CSV output by `calibration_cli.py`, `cross_x`/`cross_y` can be None (when `detect_point_by_color` fails to detect the crosshair, line 113-114). The `tracking.py` path does not have this problem (cross_pos is always the screen center or a detected value, line 57+130). But `load_tracking_data` only filters rows by `ball_x` — rows where ball is detected but cross is not pass the filter and enter `extract_kinematics`.

In `extract_kinematics`:
```python
cx = apply_smoothing(group["cross_x"].values, window_size)  # contains NaN
```
NaN goes through savgol_filter → calc_derivative → `dx = bx - cx` (NaN propagates) → `error_px = np.hypot(dx, dy)` = NaN → in the `is_miss` check `np.abs(NaN) > threshold` = False → miss_mask=0 but error=NaN → metrics like `avg_error_px` and `ptc` end up polluted by NaN.

**Impact**: On the calibration_cli → Analyze.py route, if the crosshair detection rate is low (color not distinctive), all metrics become NaN garbage values with no error raised. The Streamlit (tracking.py) route is unaffected.

**Recommendation**: Change the filter condition to also check cross_x:
```python
df["is_valid"] = df["ball_x"].notna() & df["cross_x"].notna()
```

---

### M-2 · `calibration_cli.py:27-36` — `select_color_interactive` loops forever when the window is closed by the OS

```python
while True:
    key = cv2.waitKey(20) & 0xFF
    if key == 13 and param["picked"]:   # Enter
        ...
    if key == 27:                        # ESC
        ...
```

**Issue**: The loop only responds to Enter and ESC. If the user closes the OpenCV window via the OS window close button (×), `cv2.waitKey` on Windows keeps returning -1 (or 255), matches no exit condition, and enters an infinite loop. The CPU spins idle and the process hangs. There is no check whether the window still exists (e.g. `cv2.getWindowProperty(title, cv2.WND_PROP_VISIBLE)`).

**Impact**: User accidentally closes the window → calibration_cli hangs indefinitely; the process can only be force-killed.

**Recommendation**: Add a window liveness check:
```python
while True:
    if cv2.getWindowProperty(title, cv2.WND_PROP_VISIBLE) < 1:
        raise SystemExit("Window closed.")
    key = cv2.waitKey(20) & 0xFF
    ...
```

---

### M-3 · `vision.py:37-56` — `get_hsv_range` never produces an H wraparound range; the `_make_mask` wraparound handling is dead code

`_make_mask` (line 12-26) correctly implements H-channel wraparound: when `hsv_lo[0] > hsv_hi[0]` it splits into two masks and ORs them. But the lo/hi produced by `get_hsv_range` (line 37-56) clamp H:
```python
np.array([max(0, h - tolerance_h), ...])     # lo
np.array([min(179, h + tolerance_h), ...])   # hi
```
When h=2, tolerance_h=10: lo_h=0, hi_h=12 — no wraparound.
When h=178, tolerance_h=15: lo_h=163, hi_h=179 — no wraparound.
When h=0, tolerance_h=15: lo_h=0, hi_h=15 — only covers 0-15, **missing same-color regions at 165-179**.

The HSV range for red/magenta targets (H≈0 or H≈179) always covers only one side of the 0/179 boundary. The wraparound branch of `_make_mask` is never triggered (unless an HSV range is constructed manually).

**Impact**: Low detection recall for red targets (only half the hue space is detected). KovaaK's targets are usually not red, so the impact is limited, but users may hit this when manually sampling colors.

**Recommendation**: In `get_hsv_range`, when `h - tolerance_h < 0` or `h + tolerance_h > 179`, actively produce a wraparound range (making lo_h > hi_h) so that the `_make_mask` wraparound branch takes effect. Alternatively, degrade to an all-H wildcard when the tolerance expands to the full 0-179 range.

---

### M-4 · `tracking.py:87-94` — After CSRT failure, re-initializes from single-frame HSV detection with no false-detection confirmation

```python
if not tracking_active:
    detected_pos, detected_w, detected_h = detect_ball_by_color(...)
    if detected_pos and detected_w and detected_h:
        ...
        tracker = get_tracker(warn_callback)
        tracker.init(frame, bbox)
        tracking_active = True
```

**Issue**: After CSRT tracking fails, the next frame re-initializes using HSV detection. If that frame has same-color interference (UI elements, background objects), HSV detection returns a false-positive position, CSRT locks onto the wrong target, and all subsequent frames track the wrong target. There is no confirmation mechanism like "switch back to tracking only after N consecutive frames of consistent detection".

**Impact**: In color-interference scenarios, a single HSV false positive shifts the entire tracking segment, and erroneous data silently flows into CSV → analysis → coach diagnosis. No warning.

**Recommendation** (low cost): Before re-initializing, require 2-3 consecutive frames of consistent HSV detection positions (distance < ball_w/2) before switching back to tracking. Or at least report "CSRT re-initialized from HSV detection at frame X" via warn_callback.

---

### M-5 · `analysis.py:189` — FPS fallback uses a relative path `Path("output/calib_config.json")`

```python
config_path = Path("output/calib_config.json")   # relative to CWD
```

**Issue**: The `output_dir` parameter defaults to `OUTPUT_DIR` (settings.py: `Path("output")`, also a relative path). But `run_analysis` hardcodes `"output/calib_config.json"` when reading config instead of `output_dir / "calib_config.json"`. If CWD is not the project root (e.g. called from the webapp/ directory), the config is never found.

**Impact**: When called from outside the project root, the fallback path fails and triggers `sys.exit(1)` (compounding with H-3).

**Recommendation**: `config_path = output_dir / "calib_config.json"`.

---

## Low

### L-1 · `analysis.py:177` — `_print_report` label "Pure Tension Coeff (PTC)" propagates misleading naming

```python
print(f"  Pure Tension Coeff (PTC) : {metrics['ptc']:>8.1f} Hz²")
```

The "Theoretical Status" section of CLAUDE.md explicitly records that the PTC name is misleading (it is actually miss-frame acceleration-error density and does not directly measure muscle tension). `_print_report` and the metrics.json structure of `export_analysis` (`"tension": {...}`) continue to use the old naming. This is **documented theoretical debt** (to be handled in the v2 refactor), not a new finding, but flagged so it is not overlooked.

**Recommendation**: Rename uniformly during the v2 refactor (e.g. `miss_accel_density`), and change the metrics.json key to `"kinematics"`. Not blocking for current v1.

---

### L-2 · `video.py:40` — FPS has no lower-bound validation

```python
fps=float(cap.get(cv2.CAP_PROP_FPS) or 60),
```

When `cap.get(cv2.CAP_PROP_FPS)` returns 0.0, `or 60` falls back to 60. But if it returns a tiny nonzero value (e.g. 0.001, from a corrupted video container), it is passed through directly. Subsequently `calc_derivative(series, 1.0/0.001)` = `np.gradient(series, 1000.0)` drives all derivatives toward 0, distorting metrics without any error.

**Recommendation**: Add an `if fps < 1.0: fps = 60.0` lower-bound guard.

---

### L-3 · `app.py:85-104` — VideoCapture without try/finally (out of scope, note)

```python
cap_play = cv2.VideoCapture(video_path)   # line 85
...
for i in range(0, process_length, step):
    ret, p_frame = cap_play.read()
    ...
    cv2.putText(p_frame, ...)              # if p_frame format is abnormal → crash → leak
cap_play.release()                         # line 104
```

app.py is a thin Streamlit wrapper (not in this review's scope), but it is the 7th VideoCapture call site in the repo and has no try/finally. If operations like `cv2.putText` in the loop body throw (e.g. the edge case where read returns None but does not break), cap leaks.

---

### L-4 · `tracking.py:57` — `cross_pos` initialized to the frame center (theoretical debt, already documented in CLAUDE.md)

```python
cross_pos = (metadata.width // 2, metadata.height // 2)
```

This is a known design limitation recorded in the "Notes" section of CLAUDE.md: hardcoding the crosshair at the frame center means speed_mismatch / accel_mismatch only describe target motion. **Not an implementation bug**; the theoretical debt belongs to the tracking-coach spec. Flagged for distinction.

---

## 07-07 Fix Verification

| Fix item | Verification result |
|---|---|
| inferred_fps bias → pass fps parameter | ✓ `run_analysis` accepts the `fps` parameter (line 187); `run_tracking_analysis` writes `metadata.fps` to config (line 149) |
| start_frame sliding window minimum length guard | ✓ `start_frame.py:104-106` `continue` when window length < hold_frames+1; `tracking.py:48` raises on `process_length==0` |
| **VideoCapture try/finally (5 sites)** | **See table below** |
| aligner NaN guard | (out of scope, skip) |
| csv_parser TTK coerce | (out of scope, skip) |
| video dimension validation | ✓ `video.py:33-38` raises ValueError when width/height <= 0 |

### VideoCapture try/finally Coverage Table

| # | File:line | try/finally | release location | Status |
|---|---|---|---|---|
| 1 | `tracking.py:51` | ✓ (line 52 try / 140 finally) | line 141 | ✓ Fixed |
| 2 | `calibration_cli.py:43` | ✓ (line 44 try / 118 finally) | line 119 | ✓ Fixed (ESC path now covered) |
| 3 | `start_frame.py:69` | ✓ (line 70 try / 86 finally) | line 87 | ✓ Fixed |
| 4 | `start_frame.py:186` | ✓ (line 187 try / 222 finally) | line 223 | ✓ Fixed |
| 5 | `video.py:63` (read_frame) | ✓ (line 64 try / 70 finally) | line 72 | ✓ Fixed |
| **6** | **`video.py:27` (get_video_metadata)** | **✗ No try/finally** | line 34/45 (scattered) | **Gap → H-2** |
| 7 | `app.py:85` | ✗ | line 104 | Out of scope (L-3) |
| 8 | `pan_tracker.py:141` | ✗ | line 184 | flicking scope |

**Conclusion**: All 5 sites fixed on 07-07 are correctly covered. But `get_video_metadata` (the most frequently called site in the whole module) was missed (H-2). The calibration_cli VideoWriter is also outside finally (H-1).

---

## Top 3 (by fix priority)

1. **H-3** `analysis.py:197 sys.exit(1)` — kills the host process in embedded scenarios. Simplest fix (1-line change to raise), biggest payoff.
2. **H-1** `calibration_cli.py:121 VideoWriter leak` — Windows file lock, user-visible. 2-line fix.
3. **H-2** `video.py:27 get_video_metadata without try/finally` — resource gap at a high-frequency call site. 5-line fix.

---

## Test Coverage Observations

- `tests/coach/test_advice_tracking.py`: 21 tests, covering the advice engine (signal triggering / flatten / build_report routing). Sufficient.
- `analysis.py` / `tracking.py` / `vision.py` / `video.py` / `calibration_cli.py`: **zero unit tests**. The core logic of the CV pipeline (PTC computation, smoothing, derivatives, chunk splitting, HSV detection, CSRT state machine) has no regression protection at all. The 5 VideoCapture try/finally sites fixed on 07-07 also have no test verification (resource management tests are hard to write but can be covered with mocks).
- **Gaps**: `apply_smoothing` boundary (len < window_length), `load_tracking_data` chunk splitting, and `evaluate_mechanics` loss_count handling across chunk boundaries (a comment states it was fixed, but no test locks it in) are worth adding regression tests for.
