# KovaaK's External Telemetry Data Format Specification v2 — All Channels Unified

> Formal data format specification for downstream projects (Aiming-cookie, etc.).
> Data source: KovaaK's training telemetry captured via external memory reads (`ReadProcessMemory`, zero injection, zero writes) + OS-level Raw Input
> capture. Coordinates are **UE4 world coordinates (cm)**, right-handed, z up; rotations are **angles (°)**, FRotator
> order Pitch/Yaw/Roll.
>
> **v1 → v2 changes**: v1 covered only the target channel + cleaning layer; v2 expands into a unified four-channel specification (target / camera / OS input /
> weapon field observation, plus a planned shot event channel), and adds a **dual-clock alignment section (empirical)** and a **cross-channel inconsistency list**.
> Cleaning layer rules are compatible with v1 (cleaner.py unchanged).
>
> **Evidence labeling convention**: `[confirmed]` = verifiable via recorder code / decompilation / measured data;
> `[inferred]` = reasonably inferred from evidence; **[to be verified]** = no runtime data support yet.
> Each assertion cites its source wherever possible (file name + field / behavioral basis).

---

## 0. Channel Overview

| # | Channel | Recorder | Output file pattern | Record `ev` | Nominal frequency | Timestamp domain | In-file absolute anchor | Data status |
|---|---|---|---|---|---|---|---|---|
| A | Target pose | `target_poll2.py` | `target_poll_out_<MMDD_HHMMSS>.jsonl` | `frame` | 50 Hz (actual ≈32 Hz) | Session-relative (epoch difference) | **None** | Real data (5 capture files + 3 validation copies) |
| B | Camera POV | `camera_probe.py` | `camera_probe_out_<MMDD_HHMMSS>.jsonl` | `clock_map` / `cam` / `null` | 50 Hz | Relative + epoch anchor | First-line `clock_map` (epoch) | 1 file, **all null frames, see §2.4** |
| C | OS raw input | `input_logger.py` | User-specified path (default `input_log.jsonl`, **append**) | `clock_map` / `m` | Mouse polling rate (125/500/1000 Hz) | perf_counter (QPC) | First-line `clock_map` (perf+epoch) | Real data (396,194 events / 2129 s) |
| D | Weapon field observation | `weapon_field_watch.py` | `weapon_watch_log.jsonl` (fixed name, **append**) | **No ev field** | 20 Hz (50 ms polling, writes a line only on change) | Session-relative (epoch difference) | **None** | Real data (289 lines / 2 sessions) |
| E | Shot events (planned) | `shot_probe.py` | `shot_probe_out_<MMDD_HHMMSS>.jsonl` | `state` / `shot` | ≥100 Hz | Session-relative (epoch difference) | **None** | **No real data yet, schema [to be verified]** |

Common conventions:

- All files are JSONL (UTF-8, one JSON object per line); recorders write in append mode and flush periodically.
- The `ev` field distinguishes line types; **channel D has no such field** (inconsistency list §7-3).
- See §5 for the three timestamp clock domains and their conversions (must read before alignment).
- Recorders are read-only toward the game (RPM); the input logger has zero contact with the game process [confirmed: each script].

---

## 1. Channel A: Target Pose (target_poll2.py)

### 1.1 File Naming

`target_poll_out_<MMDD_HHMMSS>.jsonl`, where the timestamp is the local time when `run()` starts,
`time.strftime("%m%d_%H%M%S")` [confirmed: target_poll2.py run()]. Each attach (including automatic re-attach after a game restart)
produces a **new file**; within a file, `t` is strictly monotonic (measured 62800 frames with no regression).
The old `target_poll.py` (pre-v2) wrote the fixed name `target_poll_out.jsonl` (legacy files still exist).

### 1.2 Record Schema

One JSON object per line:

```json
{"ev": "frame", "t": 22.336, "targets": [[2061603336336, 1953.7, 1313.2, 850.2], ...]}
```

| Field | Type | Unit/domain | Semantics and source |
|---|---|---|---|
| `ev` | string | — | Always `"frame"` |
| `t` | float | Seconds, session-relative (`time.time() − t0`, 4 decimal places ≈0.1 ms resolution) | Frame timestamp. **Difference in the epoch domain**, no in-file anchor (§5) [confirmed: run() `t0=time.time()`] |
| `targets` | list | — | List of targets in this frame, may be empty |
| targets[i][0] `addr` | int | — | UObject pointer of the target actor (decimal). **Not a stable identity**: actors are pooled and reused (§6.5, §1.3) |
| targets[i][1..3] `x,y,z` | float | cm | Translation component of `actor → RootComponent(+0x130) → ComponentToWorld(+0x1c0)` (FTransform quaternion @+0, translation @+0x10, read as float32×3) [confirmed: constants validated against two rounds of ground-truth trajectories on this build, target_poll2.py] |

Memory chain for field sources [confirmed: target_poll2.py / tp1.py]:

- Object array: `GUObjectArray` RVA `0x53B4508` (+ module base), chunked, item stride `0x18`,
  slot serial at item+0x10; `UObject.ClassPrivate`=+0x10, `OwnerPrivate`=+0x20.
- Target discovery: scan instances of the `TargetHudComponent` class → `OwnerPrivate` is the target actor; while running, every 0.5 s a
  full-array chunk diff discovers new targets / removes reused slots (serial change = original object destroyed).
- Class names are resolved via FNamePool (`names.py`).

### 1.3 Sampling Rate and Known Pitfalls

1. **Actual ≈32 Hz, not 50 Hz**: memory read time eats into sleep; inter-frame dt median 31.0 ms, p95 32.0 ms,
   longest measured single-frame stall 1.05 s (full-array discovery scan on the session's first frame). Per-target effective sampling rate ≈31 Hz.
   **Downstream must not assume a fixed dt**; compute all velocity/acceleration from the `t` difference between adjacent frames [confirmed: measured over 62800 frames].
2. **addr ≠ target identity**: pooled reuse means one addr sequence contains multiple logical targets; use the cleaned output `tid` for cross-frame identity (§6.4).
3. **No in-file absolute time anchor**: `t` is relative to session start; cross-file alignment requires the registration procedure in §5.3.
   *Recommendation*: future recorder versions should write `clock_map` on the first line (§7 inconsistency list; the recorder is not changed this time).
4. **Death residue**: after a target dies, RootComponent briefly reads back exactly `(0,0,0)` (tolerance 1.0), after which that addr disappears from frames
   or gets reused [confirmed: FORMAT v1 validation + this batch's 030352 data, 3 addrs with ~7800 origin frames each].
5. **NaN/outliers**: when the pointer points to freed memory, reads return NaN or out-of-range values (one measured case `z=-48039`) [confirmed].
6. **Ghost tracks**: the TargetHudComponent owner scan mistakenly picks up CDOs/preview objects: present from the first frame, persisting throughout
   (presence≈100%), speed 0~2.8 u/s, position `(0,0,0)` or a fixed point [confirmed]. Removed by cleaner (§6.6 rule 7).
7. **Multiple runs mixed in one capture**: one file may cover multiple runs (this batch's 030352 file contains 9 rounds, 92~1872 s); measured all-dead gap between rounds
   112 s. Round segmentation is done by cleaner (§6.6 rule 8).
8. **Automatic attach on restart**: the main loop has built-in "game exits → look for new pid every 10 s → recalibrate → continue capturing into a new file";
   `--wait` only extends the first-calibration retries to 40×15 s [confirmed: main()].

---

## 2. Channel B: Camera POV (camera_probe.py)

### 2.1 File Naming

`camera_probe_out_<MMDD_HHMMSS>.jsonl` (local time at `--run` start). Each `--run` creates a new file.

### 2.2 Record Schema

First-line `clock_map` (**exactly one**, written at run start):

```json
{"ev": "clock_map", "t": 1788031946.5150318, "povs": ["0x2804f353980"],
 "offsets": {"cache": 3740, "loc": 0, "rot": 12, "fov": 24}}
```

| Field | Type | Unit/domain | Semantics |
|---|---|---|---|
| `t` | float | **Unix epoch absolute seconds** | Sampling start anchor (note: **semantically different** from the "relative seconds" of frame `t`, §7-1) |
| `povs` | list[string] | — | Absolute POV addresses (hex) of each PCM instance |
| `offsets.cache` | int | — | Offset of `CameraCachePrivate` within PCM (uses measured constant 0xe9c=3740 if reflection fails) [confirmed: measured via --scan diff] |
| `offsets.loc/rot/fov` | int | — | Location/Rotation/FOV offsets within FMinimalViewInfo (reflection, or 4.26 standard fallback 0x0/0xC/0x18) |

Data frames (one line per tick):

```json
{"ev": "cam", "t": 12.3457, "i": 0, "pos": [x, y, z], "rot": [pitch, yaw, roll], "fov": 103.0}
```

Or, on read failure, the whole line is `null` (JSON null literal).

| Field | Type | Unit/domain | Semantics and source |
|---|---|---|---|
| `t` | float | Seconds, **session-relative** (`time.time() − t0`, 4 decimal places) | Epoch value ≈ `clock_map.t + t` (<1 ms deviation, because clock_map is written before `t0`) [confirmed: run() statement order] |
| `i` | int | — | PCM instance index (usually 0 on a single machine; with multiple instances, the first valid one is used) |
| `pos` | float×3 | cm | `FCameraCacheEntry.POV.Location`. POV address = `PCM + CameraCachePrivate + 4` (+0 is TimeStamp, not read) [confirmed: FCameraCacheEntry layout {float TimeStamp; FMinimalViewInfo POV}] |
| `rot` | float×3 | degrees | `POV.Rotation` (Pitch/Yaw/Roll, FRotator degrees) |
| `fov` | float | degrees | `POV.FOV`; validity filter 1<fov<179 [confirmed: read_pov()] |
| `null` line | — | — | No valid POV this tick (read failure **or instance class check failure**, see §2.4-1). **A null line has no fields at all, including no `t`** — time can only be inferred from line number × nominal dt (1/50 s) [confirmed: run() writes `json.dumps(None)`] |

### 2.3 Source Memory Chain (Self-Calibrating)

1. Enumerate GUObjectArray to find the UClass of `PlayerCameraManager` by class name (exec thunks all go through the vtable, and the UPROPERTY
   registration struct has no Offset field ⇒ offsets cannot be obtained statically and must be reflected at runtime) [confirmed: event_layer_notes §1.1].
2. **Location of FField.Offset_Internal**: follow the PCM UClass's SuperStruct(+0x40) chain to the `Actor` class, and among candidates
   {0x40, 0x44, 0x3C, 0x2C} anchor on `RootComponent == 0x130` (0x130 = this build's constant validated by channel A).
   4.26 expects 0x40 [confirmed anchor; event_layer_notes §1.2].
3. Read the `CameraCachePrivate` offset from the PCM property chain; on failure fall back to the measured constant 0xe9c.
   Location/Rotation/FOV within FMinimalViewInfo are reflected via the `MinimalViewInfo` UScriptStruct; on failure fall back to
   the 4.26 standard layout 0x0/0xC/0x18 [confirmed code; fallback values [inferred→standard layout]].
4. `--scan`: diffs PCM memory over 0.5 s to find POV segments with "three consecutive rotation changes + plausible fov", for manual review.

### 2.4 Known Pitfalls

1. **Camera instance discovery must include BP subclasses (SuperStruct+0x40 chain) — but the per-frame check at run time does not**. The discovery logic (`calibrate`/`scan`)
   counts any class that reaches native PCM within ≤8 hops along the SuperStruct chain (e.g. `BP_PlayerCameraManager_C`) as a PCM class
   [confirmed: camera_probe.py comment "includes BP subclasses — counts if reachable via the SuperStruct(+0x40) chain"]; but `run()`'s
   `check_serial()` only compares `ClassPrivate == native PCM UClass`. **When the actual instance is a BP subclass, discovery succeeds,
   every per-frame check fails → the whole file is null**. Evidence: `camera_probe_out_0830_033226.jsonl` = 1 clock_map +
   **7900 nulls + 0 cam frames** (158 s @50 Hz), consistent with this mechanism [confirmed data; causation [inferred,
   another possibility is that the game was not in a scenario/had exited during sampling — to distinguish: the return value of `check_serial` during the nulls, which the recorder
   does not print, [to be verified]]. *Fix direction*: check_serial should compare against "pcm_set (including BP subclasses)".
   **[Implemented 2026-08-30]**: check_serial now compares against `cal["pcm_set"]` (the same family of classes reachable via the SuperStruct chain
   as the discovery logic, see the `[fix 2026-08-30]` comment in camera_probe.py); regression self-test
   `test_camera_check_serial.py` locks down three semantics; on 2026-10-04 both the packaged runtime
   (resources/runtime) and the installed runtime copy were verified to be byte-for-byte identical to the repository version.
2. **Null frames have no timestamp** (§2.2): for files with a high null ratio, the timeline can only be rebuilt from line numbers, and the line-number cadence
   is not strictly 50 Hz when reads/writes fail **[to be verified]**.
3. **clock_map is only a single first-line entry**, never refreshed afterward; epoch anchor precision is affected by the `t0` capture order, <1 ms [confirmed code].
4. Coordinate system note: `pos` is the camera (viewpoint) world coordinate, in the same domain as channel A's target coordinates (UE4 world cm), so viewpoint-target
   geometry can be computed directly [confirmed same-source reads]; `rot` is the engine FRotator (degrees), **not** the aim ray direction itself
   (it must be constructed yourself according to UE rotation conventions).
5. `--wait` (40×15 s) only covers the **first** calibration wait; there is **no** re-attach loop after sampling is interrupted (after the game exits it keeps writing
   null and does not recover automatically) [confirmed: main() has no outer wait loop]. This differs from channel A's behavior (§7-8).

---

## 3. Channel C: OS Raw Input (input_logger.py)

**Zero contact** with the game process. Windows Raw Input (WM_INPUT, `RIDEV_INPUTSINK`) — receives input whether the game is foreground or fullscreen,
and does not interfere with the game's own Raw Input registration (multiple windows can receive the same device stream simultaneously) [confirmed: Win32 semantics].

### 3.1 File Naming

The path is given on the command line (default `input_log.jsonl`), **append mode**. When multiple launches write into the same file, clock_maps
appear in pairs (one leading map per session) — the current `input_log.jsonl` is a single session + a prefix copy (§7-8).
`--test` only prints statistics without writing a file; `--poll` is a degraded fallback (different semantics, see §3.4-5).

### 3.2 Record schema

`clock_map` line (code sets a first line + one every 10 s; **for the measured cadence see §3.4-3**):

```json
{"ev": "clock_map", "qpc": 3834480981, "t": 383.4480981, "t_unix": 1788030090.6340141}
```

| Field | Type | Unit/domain | Semantics |
|---|---|---|---|
| `qpc` | int | QPC count (100 ns tick) | Raw `QueryPerformanceCounter` value |
| `t` | float | Seconds, perf_counter domain (**relative to boot, not epoch**) | ≡ `qpc / 1e7` (QPF=10 MHz, measured identical, error <5e-8 s) [confirmed: full check of 396,194 lines] |
| `t_unix` | float | Unix epoch seconds | `t0_unix + (perf − t0_perf)` — **derived from a single anchor pair taken at startup, not time.time() sampled per line** [confirmed: Logger.map_line(); for implications see §3.4-4] |

Mouse event line (one line per WM_INPUT packet, event rate = mouse report rate):

```json
{"ev": "m", "t": 383.460154, "qpc": 3834601540, "dx": 1, "dy": -1, "btn": ["L_down"]}
```

| Field | Type | Unit/domain | Semantics and source |
|---|---|---|---|
| `t` | float | Seconds, perf_counter domain | Time the event was enqueued (message dispatch), ≡ qpc/1e7 |
| `qpc` | int | 100 ns tick | Raw count at the same instant |
| `dx`,`dy` | int | **Raw device counts** (not cm, not degrees, not pixels) | `RAWMOUSE.lLastX/lLastY` (x64 buffer offsets +36/+40), relative deltas. Meaning of the values depends on mouse DPI/polling rate; the game then converts them by sensitivity [inferred: standard Raw Input semantics] |
| `btn` | list[string] | — | Button edges, from `usButtonFlags` (+28): `L_down/L_up/R_down/R_up/M_down/M_up`; `[]` when no button |

x64 RAWINPUT buffer layout [confirmed: input_logger.py constants]: header 24 B; `usFlags`@24
(`&1`=MOUSE_MOVE_ABSOLUTE — absolute-mode devices are skipped, rare), `usButtonFlags`@28, `lLastX`@36, `lLastY`@40.
Packets with `dx=dy=0` and no button are not written [confirmed: emit() condition].

### 3.3 Measured overview (input_log.jsonl, 2026-08-30 session)

396,194 events / 2129.4 s; `t` ∈ [383.460, 2512.818], strictly monotonic; dt median 53 µs, p1 18 µs,
longest gap 189.98 s (period with no input; no lines is expected). L_down/L_up 853 each; move packets 394,488;
cumulative |dx|=1,012,266, |dy|=607,230 [confirmed: full parse].

### 3.4 Known pitfalls

1. **Only real hardware input is recorded**: moves/clicks synthesized by SendInput do not produce WM_INPUT (measured 2026-08-29: LL hook saw
   65 moves, WM_INPUT saw 0) [confirmed by experiment]. For telemetry this is a feature (only human input is recorded); when doing replay-injection validation,
   do not expect this channel to see synthesized input.
2. **Timestamps are not in the epoch domain**: `t`/`qpc` are in the boot-relative QPC domain; to convert to epoch use clock_map's
   `t_unix − t` (in this session all 6/6 maps were constant at 1788029707.185916, drift 0.000000 s) [confirmed]. See §5.
3. **Measured clock_map cadence does not match the code**: code sets one every 10 s, but only 6 were measured / 2129 s, interval
   ≈393.31 s (383.4 / 776.8 / 1170.1 / 1563.4 / 1956.7 / 2350.0) [confirmed by data; mechanism not located,
   [to be verified]]. **Do not rely on map density for alignment**: the `t ≡ qpc/1e7` identity + the first map is sufficient.
4. **The epoch anchor is a "single-point reconstruction"**: `t_unix` is derived from one (time.time, perf_counter) pair at startup, and the wall clock is never sampled
   again. If an NTP step/manual clock change happens mid-session, drift is **not visible** between maps (the identity is constructive)
   [confirmed in code → risk [inferred]. In this session the 6 maps had 0 drift, no anomalies seen].
   Channels A/D use time.time() per frame, so an NTP step shows up directly as a frame dt jump — the two channels have different mechanisms; take care when aligning.
5. **`--poll` degraded mode has different semantics**: GetAsyncKeyState 500 Hz polling + GetCursorPos differencing — loses raw delta
   precision, and click edges are quantized to the polling period. **Must be distinguished before mixing into production data** (the file itself has no mode marker, [to be verified] — recommend
   recording it manually).
6. The input recorder is independent of the game lifecycle: a game restart requires no action [confirmed: OS layer].

---

## 4. Channel D: weapon field watch (weapon_field_watch.py) + planned channel E (shot_probe.py)

### 4.1 File naming (D)

Fixed name `weapon_watch_log.jsonl`, **append mode**; `t0 = time.time()` is reset on every launch ⇒ **the same file may contain multiple
sessions, and t jumps backward**. Evidence: the current file has 289 lines containing 2 sessions, at record #141 `t: 92.046 → 5.665`
[confirmed by data]. Before consuming, you must first split sessions at t backward-jump points.

### 4.2 Record schema (D)

```json
{"t": 0.436, "click": 1, "changed": {"608": 1, "672": 256}}
```

| Field | Type | Unit/domain | Semantics and source |
|---|---|---|---|
| `t` | float | Seconds, session-relative (`time.time() − t0`, 3 decimals ≈1 ms) | **No `ev` field** (§7-3); polling period 50 ms, a line is written only "when a slot changed or there was a click edge" ⇒ idle periods have entirely missing lines (measured longest t gap 50.8 s) |
| `click` | 0/1 | — | `GetAsyncKeyState(VK_LBUTTON) & 0x8000` level (**not an edge**; edges must be derived by differencing yourself), quantized ±50 ms [confirmed: lbtn()] |
| `changed` | object | — | int32 slots that changed this tick: **key = byte offset within the weapon handler object (decimal string)**, value = new value. Watch window = all int32 slots from handler+0x0 … +0x1500 [confirmed: SCAN_LO/HI] |

Watched object: the `WeaponHandler` instance (class-name family includes BP subclasses — counts if the native class is reachable via the SuperStruct+0x40 chain;
takes the first non-`Default__` instance) [confirmed: find_weapon()]. **Note that what is watched is the handler, not the weapon object**:
weapon object fields (ammo 0x13a4, etc.) live in the TArray elements at `handler+0x288`, **not within this window** [confirmed].

### 4.3 Fields observed in measurement (weapon_watch_log, 2 sessions / 119 clicks)

| Offset | Observed values | Behavior | Interpretation |
|---|---|---|---|
| **+0x260** | {0, 1} | Toggles in pairs on the same edge as +0x2a0 (172 times, 0 out of sync). Fixed pulse width: mainly 63 ms (measured 61~128 ms, = 1~2 ticks of 63 ms); median pulse interval 0.50~0.56 s (min 0.187); **pulse rise is on the same tick as L_down** (median delay 0.000 s, max 0.063 s), but in session B **47% of clicks (25/53) have no pulse**; during sustained fire it shows ~0.5 s chained throttling (session A: 58 pulses linked into 1 chain vs 66 clicks) | **Periodic toggle/throttled pulse, cannot be used as a fire event** (this row is the pitfall given in the task brief; data supports "misses nearly half of clicks") [confirmed counts; mechanism [inferred]: a blink pair gated by a ~0.5 s internal timer; "hit flash" hypothesis [to be verified], discriminating experiment = fire at a wall and see whether it still pulses] |
| **+0x2a0** | {0, 256} | Always on the same edge as 0x260 | Same as above (UI parameter pair) |
| +0xda0 | float (int32 bit pattern) | Countdown: 0.5587 → 0.0037, steps −0.06 every ~63 ms, wraps around after reaching zero; only 4 bursts totaling 37 changes | Float countdown with period ≈0.56 s, same period as the 0x260 pulse [confirmed values; semantics unknown] |
| +0xbc0 | {0x03000100, 0x01000100} | Two-state toggle 8 times | unknown |
| +0x2a8 | 1580876928 | Single change | unknown |

### 4.4 Known pitfalls (D)

1. **0x260/0x2a0 are not fire markers** (§4.3). For fire detection use handler offsets: +0x398 `bIsOnCooldown` (set to 1 on fire,
   reset on tick [confirmed AttemptShot actual body / reset [inferred]]), +0x1498 `TimeBetweenShots` f32
   (reset to full value on fire then decrements; the discontinuity is the shot [inferred]) [source: event_layer_notes §2].
2. **Miss-counting (accuracy) scenarios have no ammo decrement**: the weapon is InfiniteUse / a no-ammo-deduction path, so the ammo-decrement signal does not exist,
   and shot detection must fall back to the cooldown/interval signal from pitfall 1 [inferred: event_layer_notes §2.3 "CooldownType=InfiniteUse
   (most KovaaK's scenarios) does not deduct ammo"; consistent with no ammo-type decrement seen in the weapon_watch sessions].
   Discrimination: `weapon+0x1384 CooldownType` (==1 takes the ammo path) [inferred→likely] or measure with `shot_probe --detect`.
3. **No absolute time anchor, 20 Hz change-triggered line writes, multi-session append** (§4.1/4.2) — this channel is only suitable for field-behavior research,
   not for a production event stream.
4. **Cannot self-heal on game restart**: on read failure it only retries the same process handle every 30 s and never re-finds the pid [confirmed: main() loop].
5. click level sampling is quantized ±50 ms; it must not be mixed with channel C's Raw Input edges (µs level).

### 4.5 Planned channel E: shot events (shot_probe.py, schema based only on code, **[to be verified] — no real data yet**)

- Naming: `shot_probe_out_<MMDD_HHMMSS>.jsonl`; `--run --hz 100` (default 100 Hz).
- `state` line (every tick): `{"ev":"state","t","cd","interval","ammo","idx"}` — handler+0x398 u8,
  +0x1498 f32, weapon+0x13a4 i32 (addressed via handler+0x288 Data[+0x298 idx], upper bound +0x290) [confirmed offsets:
  two independent actual bodies; **correction**: the old reading in shooting_system.md §7 (0x290=idx) is void].
- `shot` line (ammo decrement edge): `{"ev":"shot","t","ammo","prev_ammo","weapon"}`. InfiniteUse scenarios have no shot
  lines (§4.4-2); a different signal is needed.
- `--detect`: 5 s of live fire auto-locks the decrementing field within [0x1300,0x1420) (self-calibration).
- `--wait` only covers the first calibration (40×15 s); no re-attach if sampling is interrupted [confirmed: main()].

---

## 5. Dual-clock alignment and cross-channel registration (empirical)

### 5.1 Clock source of each channel's timestamps (code basis)

| Channel | Source of per-line `t` (code) | Clock domain | In-file anchor |
|---|---|---|---|
| A target | `round(time.time() − t0, 4)`, t0=wall clock at run() start [target_poll2.py run()] | epoch difference (relative) | **None** |
| B camera | `round(time.time() − t0, 4)` [camera_probe.py run()]; first-line clock_map `t = time.time()` (absolute epoch) | relative + epoch anchor | First line (only one) |
| C input | `qpc / QPF` (QPC=QueryPerformanceCounter) [input_logger.py now()] | **perf_counter (boot-relative QPC)** | clock_map: `t_unix = t0_unix + (perf − t0_perf)`, first line + periodic (measured §3.4-3) |
| D weapon | `round(time.time() − t0, 3)` [weapon_field_watch.py] | epoch difference (relative) | **None** |
| E shot | Same as A (`time.time() − t0`) [shot_probe.py run()] | epoch difference (relative) | **None** |

Key points [confirmed, unless noted]:

- **QPF = 10⁷ (100 ns tick)**: 396,194 lines satisfy `t ≡ qpc/1e7` (|error|<5e-8 s) [measured].
- **QPC is monotonic** and unaffected by NTP/clock changes (Windows semantics); `time.time()` is the wall clock and is subject to NTP steps.
  Channels A/D/B use time.time() per frame ⇒ an NTP step shows up as a frame dt jump; channel C's t_unix is a single-point reconstruction ⇒
  mid-session steps are invisible (§3.4-4). No jumps were seen in this batch of data.
- **The epoch ↔ perf_counter difference is constant** (within a session): the `t_unix − t` drift across the input channel's 6 maps = 0.000000 s
  (over 2129 s) [measured; note that the constancy is partly by construction].
- Channel B's clock_map `t` is **epoch**, while frame `t` is **relative** — two semantics for the same-named field in one file (§7-1).

### 5.2 Measured timestamp statistics per channel (2026-08-30, same-round data)

Subjects: `target_poll_out_0830_030352.jsonl` (A), `camera_probe_out_0830_033226.jsonl` (B),
`input_log.jsonl` (C), `weapon_watch_log.jsonl` (D). The two `validation_fullstack_*` files are same-round
(03:01–03:08) captures: targets is a **byte-level prefix** of the first 7800 lines of file A; input is a prefix of the first 72400 lines of file C
[confirmed: line-by-line comparison].

| Channel | n | t range | Resolution | Monotonicity | dt characteristics |
|---|---|---|---|---|---|
| A | 62,800 frames | 0 → 1961.65 s | 0.1 ms (round4) | Strictly monotonic (0 regressions) | median 31.0 ms / p95 32.0 ms / max 1.05 s |
| B | 1 map + 7,900 null | relative 0→≈158 s (estimated as line number × 20 ms) | 0.1 ms | — (no valid frames) | nominal 50 Hz |
| C | 396,194 events | 383.460 → 2512.818 s (perf domain) | 100 ns (QPC) | Strictly monotonic (0 regressions) | median 53 µs / p1 18 µs / max 189.98 s (no-input gap) |
| D | 289 lines / **2 sessions** | 0.436→92.046 + 5.665→403.440 s | 1 ms (round3) | **Backward jump of −86.4 s at session boundary** | 50 ms polling, change-triggered |

### 5.3 Alignment algorithm (executable pseudocode)

Principle: **channels with an anchor are converted directly; anchorless channels use "coarse anchor (file-name wall clock, ±1 s) + common-event cross-correlation refinement (±5 ms)"**.

```text
# ---- Constants (read from each file's header) ----
# input_log.jsonl first line: {"ev":"clock_map","qpc":Q0,"t":P0,"t_unix":E0}
DELTA_IN = E0 - P0                       # perf → epoch; measured constant within a session (§5.1)
in_to_epoch(t)        = t + DELTA_IN      # channel C line → epoch
in_perf_of_epoch(e)   = e - DELTA_IN      # epoch → channel C line

# camera_probe_out_*.jsonl first line: {"ev":"clock_map","t":E1,...} (epoch); frame t is relative
cam_to_epoch(t_rel)   = E1 + t_rel       # channel B frame → epoch (<1ms offset, clock_map written before t0)
# ⇒ B↔C alignment = convert each to epoch, then compare directly (B has an anchor, no cross-correlation needed)

# ---- Anchorless channels (A/D/E) → channel C domain (two steps) ----
def align_target_to_input(target_jsonl, input_jsonl, coarse_epoch):
    # Step 1: coarse anchor (±1s). target recorder file name <MMDD_HHMMSS> ≈ t0 wall clock (strftime precedes t0, within a sub-second)
    s0 = (coarse_epoch - local_timezone_offset) - DELTA_IN     # so that input_perf ≈ target_t + s0

    # Step 2: common-event cross-correlation (click ↔ kill)
    deaths = [ for each addr, "time of the frame before the jump" where adjacent valid points satisfy d>2000u or v>5000u/s ]
             # = kill/pooled-respawn times (same criterion as cleaner segmentation, §6.5)
    clicks = [ line.t  where "L_down" ∈ btn ]           # channel C, perf domain

    best = argmax over s ∈ [s0-3, s0+3], step 1ms:
        count{ e ∈ deaths : ∃ c ∈ clicks, 0 ≤ (e + s) − c ≤ 0.200 }
    # Meaning: find the shift s that maximizes the number of deaths "occurring within 0~200ms after some click"

    # Acceptance criterion: best_count ≥ 5 × random baseline (baseline = score distribution of random s within [50,950]s)
    return s_best    # afterwards input_perf(t) = t + s_best; epoch(t) = t + s_best + DELTA_IN
```

### 5.4 Empirical results (validation_fullstack_targets ↔ validation_fullstack_input, same round)

- Event extraction: target side 2 addr × 58 lives = **116 jump deaths** (consistent with the lives count in cleaned rounds_index);
  input side 176 L_down [confirmed].
- **Cross-correlation peak: s* = 525.455 s** (`input_perf = target_t + 525.455`), **115/116 deaths matched**
  (the single miss likely corresponds to a click not captured by the input recorder) [confirmed].
- Peak shape: plateau [s*−4 ms, s*+49 ms] full score (115); steep left-edge drop (−6 ms:108 → −22 ms:57 → −48 ms:1);
  **right edge = maximum click→death latency**. Random-offset baseline (200 samples): median 0, p95=24, max=52
  ⇒ peak ≈ 5×p95, judgment reliable. **Registration accuracy ≈ ±5 ms** [confirmed].
- click→death latency (at s*): median **21.9 ms**, range [4.7, 48.8] ms — physically plausible (convolution of input recording latency +
  game tick processing + channel A 31 ms polling quantization); **event-level sync accuracy is limited by the 31 ms quantization, ≈±40 ms**.
- Control group: spawn events (frame after jump) only 11/116 lock to clicks at s* (spawns are not click-locked) [confirmed].
- Cross-validation: the filename wall-clock method gives s0 = 524.814 (03:03:52 truncated to whole seconds), differing from cross-correlation s* by 0.64 s;
  back-computed epoch of target t=0 = 1788030232.64 = local 03:03:52.64, consistent with filename 03:03:52
  [confirmed, the two methods are self-consistent].
- Clock consistency: after alignment `t_unix(target t=0) = DELTA_IN + 525.455 + 1788029707.186`; three independent pieces of evidence
  (filename, cross-correlation, map anchor) close to <1 s [confirmed].

### 5.5 Camera ↔ input registration (pseudocode, **[to be verified]** — no valid cam frames yet, see §2.4-1)

```text
# B and C both have anchors: first convert each to epoch (§5.3), then refine with a lag scan
bins = 20 ms
X[i] = Σ dx (channel C, epoch-bin i)
Y[i] = Δyaw (channel B, yaw unwrapped in radians then differenced, epoch-bin i)
τ* = argmax over τ ∈ [−100, +100] ms of corr(X, shift(Y, τ))
# Expect τ* ≈ 0~30 ms (pipeline latency: game samples input → render updates CameraCache → 50Hz external polling)
# Acceptance: |τ*| has a clear single peak; re-check sign consistency using pos.x/y against dx/dy
```

### 5.6 Alignment recommendations (conservative)

1. Prefer direct conversion between anchored channels (B/C); aligning A/D/E with them always goes through the §5.3 two-step method.
2. Re-solve s for every session (**do not** reuse offsets across sessions: perf_counter is relative to boot, target t0 resets every session).
3. When persisting alignment results to disk, also record: `{channel_pair, s, method, matched/total, latency_stats, baseline}`,
   to facilitate auditing.
4. When the criterion fails to peak (e.g. a run with no kills), fall back to "filename wall clock ±1 s" and explicitly label the accuracy.

### 5.7 Operational note: Timelimit is in game seconds — always cut reconciliation windows by wall-clock duration (Timescale)

- Scenarios can set `Timescale≠1` (measured 1wall5targets_pasu = 0.7): Timelimit 60 **game seconds** = 85.7 **wall-clock seconds**
  (60/0.7). `.perf` per-tick values are wall-clock seconds: last tick 85.702 ≈ 60/0.7, duration 86.202, and the filename time
  (= run-end wall clock) all three close [confirmed: crosscheck_morning_report.json / morning_session_0830.md,
  first discovered in the 2026-08-30 morning session].
- **Reconciliation/window cutting always uses wall-clock duration = time_limit / timescale** (the .perf header contains a timescale field).
  Cutting pasu-type runs at a flat 60 s misclassifies events in the last 26 s of the run as outside the window (measured: that run's 60 s window undercounted deaths by 26;
  after correcting to the 86.2 s wall-clock window, total gap −12/289).

---

## 6. cleaned/ layer (cleaner.py, v1 rules unchanged)

```
cleaned/
├── rounds_index.json                  # Round metadata for all input files + discard report
└── <input filename without extension>/
    ├── round_01.jsonl                 # One frame file per round (schema same as raw format + tr field)
    └── ...
```

> **[2026-08-31] Round sidecar extension**: for the contracts of sidecar artifacts such as views/inputs/bb/merge_manifest see
> [`SIDECARS.md`](SIDECARS.md) (camera/input merged into rounds + target sizes + alignment receipts; the recorder's
> clock_map/sentinel/reattach companion changes are also in §6 of that document). Sidecar filenames do not start with `round_`.

`cleaned/` currently contains 4 sources: 3 v1 validation files + `target_poll_out_0830_030352` (9 rounds,
92~1872 s, 1 phantom + 2 origin-ghost tracks removed, 121,463 garbage points) [confirmed: rounds_index.json].

### 6.1 round_NN.jsonl

Isomorphic to the raw format: `{"ev":"frame","t":<raw absolute seconds>,"tr":<seconds relative to this round's t_start>,"targets":[[addr,x,y,z],...]}`

- `t`: same as input (for cross-round tracing); `tr`: first frame of this round =0 (for downstream alignment).
- `targets` sorted _by tid ascending_; coordinates to 3 decimals (float32 resolution at the 4096 magnitude ≈0.0005, lossless);
  outliers/origin/ghosts already removed; empty-target frames within the round's time span are kept as `"targets": []`. No interpolation.

### 6.2 rounds_index.json

Structure (see v1 and the current file for full examples, fields unchanged): `format_version=1`, `generator`, `params` (all cleaning thresholds),
`sources[]`: one entry per input file — `source / outdir / t_min / t_max / frames_total / n_rounds / rounds[] /
discarded{} / per_addr_cut_stats{}`. `rounds[]` entry: `round (1-based), file, t_start, t_end, duration,
n_frames, n_targets, n_moving_targets, motion_mix(moving/static/mixed), targets[]`.
`targets[]` entry (per-target metadata):

| Field | Semantics |
|---|---|
| `tid` | **In-round target identity, 0-based, numbered by spawn order. Always use it for cross-frame/cross-life tracking**; addr is only for reconciling with raw capture |
| `addr` / `addr_hex` | UObject pointer (may be pooled and reused) |
| `motion` | `moving` (single-life speed >50 u/s) / `static` |
| `birth` / `death` / `alive_window` | First spawn ~ last death (across pooled respawns) |
| `n_samples` / `n_lives` | Sample count; life count = number of spawns (including pooled respawns, ≈ kills+1) |
| `path_length` | Sum of cumulative displacement within lives, **excluding** respawn jump distance |
| `lives[]` | Per segment `{t_start,t_end,n,path}`; flag path (with death rows) additive `death_event` (True = t_end closed by the authoritative death boundary after vetting; old files lack this key) |
| `domain` | min/max of the position domain over the union of all lives (basis for scenario normalization) |

`discarded`: `malformed_records / phantom_tracks{} / origin_ghost_tracks{} / static_ghost_tracks{} /
garbage_points / noise_segments` (for auditing); `phantom_gate` ([fix 2026-10-04]) records the phantom gate decision
`{mode: window|full, rule_version, kept_ambiguous{addr: re-check diagnostics}}` — in window mode, the list of tracks that hit the phantom triple
criterion but were **kept** by the real-target lifecycle re-check (not discarded; the gate decision is self-describing under the discard report's semantics;
the ingest side passes it through verbatim into meta.quality.discarded).

Source-level audit keys (flag path additive, [lives 2026-10-05d]/[carryover v2 2026-10-09]):
`n_death_events / n_death_events_unpaired / n_death_rows_rejected_unbacked /
n_death_rows_rejected_carryover`; `reorg_audit{mode: window|full, carryover_rule=2,
spawn_wave, addrs, violations[], ok}` — **spawn_wave v2 semantics = carryover anchor (the time of the stats anchor in
the source-relative t domain)**, not a spawn wave: in window-cut mode, deaths whose ledger closes before the anchor are judged leftovers from the previous run
(window lo = anchor − pre-padding `carryover_pre_margin` seconds), and deaths whose ledger closes after the anchor, regardless of when the identity segment opened,
are all life boundaries of this run; full-file mode has no anchor and does no vetting. ingest reads only `ok`. `deaths_summary /
deaths_total` (dc subtraction ledger) and `survivor_check{status: ok|collapsed, cause,
ledger_deaths, death_event_lives, deaths_unresolved_jump}` ([carryover v2] survivor
sanity floor: D≥10 and L<0.5D is judged `collapsed` + cause=`cleaner_life_starvation`;
[fix 2026-10-09] when jump residual >0, cause=`capture_blind_window` (individual death times within a capture-side blind window
cannot be traced back; record the loss truthfully without minting boundaries, takes precedence over collapse semantics); fail-open only annotates;
ingest passes cause through to meta.quality.known_issues and stores `quality.survivor_check`).
`n_deaths_unresolved_jump` (source-level aggregate) and per_addr `deaths_unresolved_jump`: number of deaths carried by jumps
but that could not be turned into life boundaries. Capture-side side-channel line `blind_watch` (suspect/rescan/
recovered): [fix 2026-10-09] blind-window watchdog (serial registered but hp/dc both None for 2 s consecutively →
triggers out-of-band rescan, recovery upper bound ~4 s); cleaner skips it and does not consume it.

### 6.3 Edge case: respawn jump vs outlier

| Feature | Kill respawn jump (**legitimate**, life boundary) | Teleport/outlier (**impurity**, discarded) |
|---|---|---|
| New position domain | Within scenario domain (\|coord\| ≤ ~4096) | Out of bounds (>8192, measured z=−48039) or (0,0,0) |
| Grid/plane constraint | Static runs align to 128 grid, wall targets constant x=3840, etc. | No structure |
| Post-jump behavior | New life continues normally | Track terminates or keeps emitting outliers |
| Speed | Same order of magnitude, **indistinguishable by speed, distinguished by position domain** | — |

cleaner cuts segments uniformly, then decides keep/drop by "new segment position legitimacy + segment length" ⇒ life boundaries = spawn/death events, no outliers.

### 6.4 tid semantics (explicit)

- tid is unique and stable **within a round** (including pooled respawns: respawning does not change tid); meaningless across rounds or files.
- Numbering = order of first spawn within the round (cleaner sorts by `rmap[a][0][0]` and assigns 0..n−1) [confirmed: sorted after assign_rounds].
- Downstream trajectory/kill statistics for "the same target" must use tid; comparisons across rounds use the (source, round, tid) triple.

### 6.5 Respawn detection rules (segment-cut thresholds)

- Criterion: single-frame displacement **>2000 u** or single-frame speed **>5000 u/s** → cut segment (= spawn/death boundary, including pooled reuse).
- Basis: normal target movement ≤~2000 u/s; **measured minimum respawn jump 676 u, equivalent speed ≥8450 u/s**
  (v1 once wrote "676u/31ms", which at 31 ms should be ≈21800 u/s; both measures far exceed the 5000 threshold, conclusion unchanged;
  exact denominator [to be verified]). The speed threshold is robust to sampling stalls (normal movement during stalls does not trigger) [confirmed: cleaner.py constant comments].
- **Secondary short-distance respawn criterion (rule 2b) [fix 2026-08-30, source analysis/external/cleaner_fix_0830.md]**:
  An inter-frame jump with v∈(2100, 5000] u/s and d∈(60, 2000) u, if its angle to the average glide direction of the previous 3 steps in the segment is >78°
  (cos<0.2; static targets require d>100 u; exempt if it forms a "jump-up/fall-back" arc pair with an adjacent step) → judged respawn, segment cut.
  Basis: measured merged jumps v 2330~4156 u/s, d 68~128 u, while gliding/strafing ≤~2000 u/s, stutter lurches 60~69 u
  (same direction cos≈+1), jump-animation arcs ≤90 u — with the three gates of speed/displacement/direction stacked, all 5 real merges are caught,
  and both kinds of legitimate movement are fully exempt (030352 ×3, 235309 ×2; zero change in the three validation directories and the morning file).
  Cut counts are persisted to disk in `per_addr_cut_stats.respawn2_cuts` (`params` adds 5 criterion parameters accordingly, an additive change;
  old consumers are unaffected).
- **Fundamental limit (merge type B, cannot be fixed by cleaner)**: when death + respawn fall within the same 31 ms sampling gap,
  and the respawn point is ≤31.5 u from the death point with the same direction and speed, the position sequence is completely indistinguishable from "target did not die" — a pure position channel
  information-theoretically cannot recover this event (measured 1 case each in 030352 R03/R02; for scenarios with a higher share of same-position respawns see
  the gap list in reports/PIPELINE_ACCEPTANCE.md). When downstream infers kills from disappearance counts, single-pool/same-position-respawn scenarios
  keep a ±1 calibration margin per run, or cross-calibrate with .perf kills.
- Other point-level rules: remove NaN/Inf/\|coord\|>8192 outliers; remove death leftovers <1.0 from origin; drop segments <3 samples as noise;
  discard whole tracks with lifetime <2 s and displacement <1.
- Phantom track removal: present from the first non-empty frame ∧ presence ratio >95% ∧ speed <10 u/s (measured phantoms 0~2.8 u/s,
  real targets ≥90 u/s) [confirmed: v1 validation data]. **[fix 2026-10-04] Window-mode exemption**: per-run incremental window cutting
  (epoch_window) also trims real targets still on the field from the previous run / pooled and reused into "present from first frame, ratio >95%, speed <10 u/s",
  so the triple criterion's premise (a real target cannot span the inter-run gap) does not hold, and deleting whole tracks would yield 0 rounds; therefore window mode adds
  a real-target lifecycle re-check for hit tracks, **keep if any one matches (fail-open)**: multiple segments or a cut occurred (a killed real target always has a cut;
  CDO transforms are frozen, always a single segment with zero cuts) / origin leftover points appeared (a dead real target's RootComponent reads back 0; CDO never reads
  origin) / bbox net span ≥50 u (a slow real target drifting monotonically 5 u/s×60s=300u; CDO frozen span ≈0). Kept tracks are recorded in
  `discarded.phantom_gate.kept_ambiguous`, and tmeta is tagged `phantom_ambiguous: true`; in full mode the re-check
  is not entered, behavior unchanged.
- Round splitting: spawn event interval >10 s, or a spawn after an all-dead empty gap >0.05 s → new round (measured in-run respawn gap ≤1 frame
  0.031 s, run change ≥2 frames 0.063 s, inter-run interval up to 112 s) [confirmed: v1 validation].

### 6.6 cleaned layer limitations (v1 retained + new)

- Respawn jumps smaller than the jump threshold (≈155 u @31 ms) do not trigger a segment split (measured impact is negligible).
- In single-target scenarios, a run-change gap <0.05 s gets wrongly merged; in multi-target runs, ≥2 frames with all targets missing from capture get wrongly split (did not occur in this batch).
- Position only, no orientation/size/health; player-side data (crosshair/shooting/hits) must be filled in by aligning channels B/C/E.
- **New**: the cleaner sorts globally by `t` — **feeding a multi-session appended file (t resets) to the cleaner interleaves the sessions**
  [confirmed: load_frames `frames.sort`]. First split sessions on t jumping backward, then clean session by session (the channel D file is empirically shown to contain 2 sessions).

---

## 7. Inconsistencies found (cross-channel schema conflict list)

1. **Same name `t`, three semantics**: A/B/D/E = session-relative seconds (epoch difference); C = perf_counter seconds (relative to boot);
   B's `clock_map.t` is in turn **absolute epoch seconds** (coexisting in the same file with its own frames' relative `t`). Downstream is strictly forbidden from directly comparing `t` across channels;
   it must go through §5.
2. **Two schemas for `clock_map` rows**: B = `{t(epoch), povs, offsets}`; C = `{qpc, t(perf), t_unix}`.
   Same `ev` name with different structures; parsing must dispatch by channel.
3. **Incomplete `ev` field coverage**: channel D records have **no** `ev` field; B's `null` rows have neither `ev` nor `t`.
4. **Incomplete anchor coverage**: B/C have in-file absolute anchors; A/D/E have none at all (§5.3 two-step method as fallback). *Recommendation*: recorder v2.1
   should uniformly write clock_map as the first line (the recorders are not changed this time; this is only a spec recommendation).
5. **Three tiers of time resolution**: 100 ns (C) / 0.1 ms (A/B) / 1 ms (D); polling quantization: C = device report rate, A/B ≈ 31 ms,
   D = 50 ms, E ≈ 10 ms. Event-level alignment precision is limited by the **coarsest channel** (§5.4: ±40 ms).
6. **Different unit domains**: target/camera pos = cm; rot = degrees; input dx/dy = **device counts** (dependent on DPI and sensitivity,
   neither cm nor degrees); fov = degrees. Computing "velocity" is only allowed in the cm domain (channels A/B).
7. **Inconsistent session/file relationship**: A/B/E create a new file on every attach; C/D **append** to a fixed/user path ⇒ D is empirically shown to contain 2 sessions with
   t jumping backward, and C contains a prefix copy. The cleaner cannot directly consume multi-session files (§6.6).
8. **Inconsistent restart behavior**: A auto-reattaches (new file); B/E `--wait` only handles the initial calibration and does not reattach after interruption
   (B keeps writing null); D retries the same handle in an infinite loop; C is independent of the game [confirmed in each main()].
   ⇒ **For sessions spanning a game restart, the number of sessions differs per channel; alignment is done per session pair**.
9. **Inconsistent offset notation**: D's `changed` keys are decimal strings ("608"=0x260), while the other docs/channels use hexadecimal
   notation. Convert uniformly to int when parsing.
10. **Legacy incorrect conventions (beware when citing)**: the weapon-slot reading in shooting_system.md §7 (+0x290=idx) has been overturned by two independent
    real instances; the correct reading is `weapon = [h+0x288] + [h+0x298]×8`, `idx < [h+0x290]` [confirmed:
    event_layer_notes §2 correction]; the `CurrentAmmo` UPROPERTY (uint8) belongs to a UI widget class and is not the ammo storage
    [confirmed: event_layer_notes §1.3].

---

## 8. Downstream usage recommendations

1. Use `tid` for target identity; addr is only for reconciliation. For time alignment within a round use `tr`; across rounds/files use the §5 procedure to solve s and then convert.
2. Convert input channels to the epoch domain first (`t + DELTA_IN` → epoch) before comparing with other channels; for clicks keep using `L_down` (µs-level), do not use
   channel D's `click` (±50 ms level).
3. Check the null ratio before using camera data (the §2.4-1 pitfall can invalidate an entire file); valid frames' pos/rot are in the same domain as targets,
   so viewpoint-target geometry can be done directly.
4. Take kill/spawn events from the `lives[]` boundaries in cleaned (= segment boundaries); if extracting from the raw side yourself, use the §5.3 criteria to stay consistent.
5. Static runs: a life = one "appear → killed" window (annotate reaction time); moving runs: velocity can be computed by differencing within a life, differencing across lives
   is meaningless. Use `rounds_index.domain` for scenario normalization.
6. Round integrity check: `n_targets` should match the scenario configuration (e.g. 1wall5targets=5); a mismatch indicates a segmentation error, report it.

## 9. Known limitations and TODOs

- Channel B does not yet have a single valid cam frame (BP subclass check pitfall, §2.4-1) — camera-input lag τ* [to be verified].
- Channel E (shot events) schema has not been validated with real data; InfiniteUse scenarios have no ammo signal (§4.4-2).
- Channel C's clock_map measured interval of ~393 s does not match the 10 s in the code; mechanism [to be verified] (does not affect alignment).
- Mechanism interpretation of 0x260/0x2a0 (throttle flicker vs hit flicker) [to be verified]: discriminating experiment = fire at a wall (guaranteed miss) and observe pulses.
- The single-point reconstruction of the input channel's epoch anchor is unprotected against NTP steps (§3.4-4); for long sessions, it is recommended to periodically read
  `time.time()` in addition to the anchor (requires changing the recorder; not done currently).
- Unify clock_map across recorders, unify the `ev` enum, add session separator rows to channel D — listed as recorder v2.1 spec recommendations (this document
  only specifies data consumption and does not change the recorders).

---

## 2026-10-04 speed-up note (target_poll2.py sampling loop refactor, zero schema changes)

> This section is append-only and does not modify any schema definition or existing conclusion above. For the change list and item-by-item correctness arguments see
> `C:\Users\Wazi\.zcode\replay-spike-1004\task1-hz-upgrade.md`.

- **Root cause of the ≈32 Hz in §1.3-1 identified**: Windows `time.sleep` defaults to 15.625 ms timer quantization —
  a nominal 50 Hz sleep(20 ms) actually lands on 2 ticks (≈31.25 ms), matching the measured dt median of 31.0 ms /
  p95 32.0 ms; per-frame RPM itself takes only ~0.3 ms (5 targets, 30 small reads) and is not the main bottleneck.
- **Changes** (row format `{"ev":"frame","t":...,"targets":[[addr,x,y,z],...]}`, memory chain,
  and discovery/removal semantics are all unchanged):
  1. `timeBeginPeriod(1)` during sampling (process-wide, restored on exit) + perf_counter absolute ticks +
     hybrid wait (coarse sleep until ~1.5 ms remain, then spin to finish); frame timestamps still use `time.time()-t0`.
  2. The 0.5 s differential discovery moved from inline in the sampling loop (n%25) into a background thread: snap/items migrate along to become private to the diff thread,
     adding targets still funnels through st_lock (same protocol as the rescan thread); diffing only adds and never removes; removal is still handled by per-frame serial
     checks + background rescan.
  3. Per-target translation 3×f32(4B) RPMs merged into one 12B read (FTransform translation is 12B contiguous, same address
     same bytes, `<3f` ≡ individual `<f`); per-frame per-target RPMs 6→3.
  4. Diff/liveness probe/flush/scale side paths changed from "modulo frame count" to "time-gated" (0.5 s/2 s/1 s
     semantics preserved; the original modulo periods were tied to 50 Hz and would be amplified 4× at 200 Hz).
  5. main() default `--hz` 50→200 (`--hz` can override).
- **Impact on existing pitfalls**: the longest single-frame stall of 1.05 s in §1.3-1 (first-frame seed scan inline in the sampling loop)
  disappears — the seed scan moved to a background thread, and the first frame samples with calibrate targets. Other pitfalls (addr ≠ identity,
  death residue, NaN/outliers, ghost tracks, mixed capture across runs, restart reattach) behave unchanged.
- **Nominal rate update**: channel A's nominal rate is henceforth **200 Hz (default, adjustable)**; the "50 Hz (actual ≈32 Hz)" in the §0 table and
  §1.3-1 is kept as the historical convention. Downstream should still not assume a fixed dt
  (§1.3-1 conclusion unchanged; per-frame velocity/acceleration still use the adjacent-frame `t` difference).
- **Offline self-test**: `telemetry_capture/test_poll_perf.py` (no game: a mock memory layer runs the real
  sampling loop for ~10 s, asserting ≥200 Hz, byte-level schema compatibility, and that rescan/diff do not block sampling;
  measured on 2026-10-04: 219.9~220.0 Hz, dt median 4.5~4.6 ms, p95 5.1 ms, max 9.8 ms).
