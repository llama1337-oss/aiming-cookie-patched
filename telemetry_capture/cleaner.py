#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""cleaner.py — KovaaK's external telemetry (ReadProcessMemory sampling) target trajectory cleaner + round splitter.

Input: JSONL captured by target_poll2.py ({"ev":"frame","t":seconds,"targets":[[addr,x,y,z],...]})
Output: <outdir>/<input name>/round_NN.jsonl (cleaned frames per round) + <outdir>/rounds_index.json (round metadata + discard report)

Cleaning rules (all thresholds measured on three validation datasets from 2026-08-30, see FORMAT.md):
  1. Drop NaN/Inf points; |coord| > 8192 is treated as an outlier point (scenario domain ≤±4096);
  2. Tracks are rebuilt by object address; split segments where single-frame displacement >2000 or single-frame speed >5000 u/s
     (= teleport/kill respawn; the speed threshold catches small-distance respawn jumps of 676~1923 u and is robust to sampling stalls);
  2b. [fix 2026-08-30] Secondary short-distance respawn criterion: an inter-frame jump with speed 2100~5000 u/s and displacement 60~2000 u,
     if directionally a "lane-change jump" (angle >78° vs. mean glide direction of the previous 3 steps in the segment, i.e. cos<0.2; static targets require
     displacement >100 u; excluding steps forming a "jump-up/fall-back" arc pair with neighbors), also counts as a respawn split. Fixes the issue found in cross-checking:
     "death + short-distance respawn within one frame's sampling gap merged into a single life" (beanClick Valorant measured respawn jumps
     v≈2330~3019 u/s, d≈72~97 u, below the main threshold; see analysis/external/cleaner_fix_0830.md).
     The directional condition exempts two kinds of legitimate movement of the same magnitude: same-direction lurches from sampling/engine stutter (cos≈+1) and
     the up/down arc of jump animations (adjacent steps opposite to the jump with equal magnitude).
  3. Drop all-origin segments (death residue); drop tracks with total lifetime <2s and total displacement ≈0;
  4. Remove phantom tracks (present from the first frame + present in >95% of frames + near-zero movement, e.g. CDO/preview actors);
     [fix 2026-10-04] In window mode (--epoch-min/max per-round window cut), tracks matching all three get an extra real-target lifecycle
     recheck (multi-segment/splits, origin residue, bbox span — any hit keeps it, fail-open): the window cut makes real targets still present from the previous round/
     pool-reused also match the triple criterion; deleting whole tracks outright would give assign_rounds empty targets → 0 rounds.
  5. Round splitting: cluster by "a batch of new targets born simultaneously" — birth events spaced >10s apart, or all dead for >0.05s
     (about 2 frames) followed by a birth → new round (births within the same 10s window count as the same round; pooled address reuse also counts as birth).
  6. [flags 2026-10-05] Three gates (apply to all data; threshold calibration in the constants block comments):
     consecutive-bad-point hysteresis (single outlier/origin points don't split), min segment duration 0.15s, track valid-ratio<40%
     with ≥3 segments drops the whole track; when ev=="death" rows exist (target_poll2 flag bit), a life's t_end
     uses the death row as the authoritative boundary; without death rows (old files) fall back to the current coordinate-derived behavior.
  7. [flags 2026-10-05b] deaths_summary (subtractive basis, source-level): total deaths per slot = diff of dc between
     source window start and end (observation sources = dc column of frame entries + ev=="flag" supplementary rows, immune to sampling holes),
     clean-prefix trust rule (rebind/cross-identity accumulation steps truncate, prefix remains trustworthy); death rows are only
     responsible for life boundaries and timestamps, not counted in totals.
  8. [lives 2026-10-05d] Death-ledger-driven life window rebuild (root fix for false splits in flag data): when death
     rows exist, split_track's coordinate segments are regrouped by authoritative death times — all coordinate segments between two adjacent deaths
     = one life (coordinate jumps/bad points degrade to intra-segment data gaps), each life's t_end
     = death time; ending at round end without death = survived. Death rows are first vetted by the ledger: artifact rows without a dc +1 step as evidence
     (rebind transients/re-read edges) and carryover rows of identities left over from round start (in window-cut mode the identity
     segment ledger closes before the birth wave, same carryover baseline philosophy as dc_slot_deaths) are not used as boundaries, only logged
     for audit. Without death rows (old files) fall back to the current coordinate-derived behavior, byte-for-byte unchanged.

Usage:
    PYTHONIOENCODING=utf-8 ~/AppData/Local/Programs/Python/Python39/python cleaner.py <input.jsonl> [more.jsonl ...]
    Optional: --outdir cleaned  --jump-dist 2000  --jump-speed 5000  --bound 8192
                       --birth-gap 10  --dead-gap 0.2  --min-life 2
Purely local read-only tool: only reads input JSONL, never touches the game process.
"""
import argparse
import bisect
import json
import math
import os
import sys

JUMP_DIST = 2000.0
JUMP_SPEED = 5000.0     # single-frame speed threshold u/s (measured min respawn jump speed ≈8450 u/s; normal movement ≤~2000 u/s)
# ---- [fix 2026-08-30] Secondary short-distance respawn criterion constants (evidence in analysis/external/cleaner_fix_0830.md) ----
RESPAWN2_SPEED = 2100.0   # secondary criterion min speed u/s (measured short respawn jumps 2330~4156; glide/strafe ≤~2000)
RESPAWN2_DIST = 60.0      # secondary criterion min displacement u (measured respawn jumps 68~128; glide steps ≤36, stutter lurches 60~69)
LANE_COS = 0.2            # jump direction vs. in-segment glide direction: cos < this (angle>78°) means lane-change respawn
                          # (measured lane-change respawn cos −0.64~−0.99; same-direction stutter lurch cos≈+1; jump animation +0.34)
AMBIENT_STATIC_SPEED = 50.0   # mean speed of previous 3 steps in segment < this means "static target" (measured static track steps always 0)
RESPAWN2_STATIC_DIST = 100.0  # secondary criterion min displacement u for static targets (wall target respawn measured 128; animation jump ≤90)
BOUND = 8192.0          # coordinate out-of-bounds threshold (KovaaK's scenario domain measured ≤±4608, with margin)
ORIGIN_EPS = 1.0
MIN_MOVE = 1.0
MIN_LIFE = 2.0
MIN_SAMPLES = 3
BIRTH_GAP = 10.0
DEAD_GAP = 0.05
                        # Measured: in-round respawn gap ≤1 frame (0.031s), round-change gap ≥2 frames (0.063s); take the middle.
PHANTOM_RATIO = 0.95
PHANTOM_SPEED = 10.0    # phantom track max speed u/s (measured phantoms 0~2.8 u/s; real targets ≥90 u/s)
# [fix 2026-10-04] Window-mode phantom exemption (D2 criterion): net bbox span ≥ this value means real target, keep.
# Slow real targets also drift monotonically (5 u/s × 60s = 300u), while CDO/preview actor transforms are frozen with span ≈0 — the two are distinguishable.
PHANTOM_SPAN_KEEP = 50.0
# Thresholds based on three-round calibration in .zcode/anchor-research-1005/REPORT.md (54075 31Hz healthy /
# 54077 200Hz mild pooling / 54078 200Hz pooling incident):
BAD_STREAK_CUT = 2        # Gate 1 consecutive-bad-point hysteresis: split only on ≥2 consecutive outlier/origin points, not single points.
                          # 200Hz samples the death transient state by state as valid→origin→garbage;
                          # splitting on a single point cuts one death cycle into many segments (54078: 315 lives/215 garbage,
                          # only 41 at 31Hz in the same scenario); real deaths' origin residue lasts multiple frames, unaffected.
MIN_SEG_DUR = 0.15        # Gate 2 min segment duration s: replaces Hz-dependent MIN_SAMPLES=3 (at 200Hz
                          # 3 frames=15ms flicker micro-segments all become valid lives; 54078 garbage micro-segments
                          # median 18 samples/0.09s); real strafing life p25≥1.2s, ample margin.
TRACK_VALID_RATIO = 0.40  # Gate 3 track-level valid-ratio: share of valid points (non-outlier/origin) < this value and
                          # segment count ≥ TRACK_MIN_SEGMENTS → drop the whole track into audit. Calibration: pooled
                          # ghost tid15 valid 2331/13046=18%, real targets >80% (REPORT E7).
TRACK_MIN_SEGMENTS = 3    # Gate 3 joint condition "many segments": 54078 ghost tracks have 13~84 segments,
                          # real targets occasionally 1~2 segments (end-of-round clear/out of window) are unaffected.
DEATH_PAIR_AFTER = 0.25   # Trailing pad pairing window (s) for authoritative life boundaries when death rows exist: death-frame coordinates
                          # may already be corrupt, ending the coordinate segment 1~2 frames early; window value is in the same family as merge's
                          # CLICK2DEATH_MAX(0.25); E2 measured pairing residual within ±150ms.
DC_MAX = 1000000         # [flags 2026-10-05c] sane upper bound for dc: after identity rebind, float bits
                          # read as i32 give garbage values ≥0x3F800000(=1065353216, bits of 1.0f),
                          # a 1e6 cap covers them all (real death counts within a session are far below this); over-limit observations
                          # are dropped as no observation (evidenced by mini#2 corpus 0x23c3b19e020/0x53020100/
                          # 0x5302c040). Same value as target_poll2.DC_MAX; do not change one side only.
RESYNC_MIN_RUN = 3       # [flags 2026-10-05c] lookahead for anomaly resync: after a bad step (jump≥2/rollback)
                          # if consecutive clean +1 steps reach this value → bad step is judged an identity boundary (accumulated read
                          # gaps/rebind reset), continue counting from a new baseline after the bad step; otherwise → truncate.
                          # Calibrated on full corpus (smoke1/2/3, 14 rounds total): the only real jump needing backtracking
                          # (mini#2 e020 gap +10) has a post-jump +1 run=33; all phantom jumps
                          # (158/572/126/59 frozen type) have post-jump run=0 -- ample separation.
DEATH_ROW_TOL = 0.1      # [lives 2026-10-05d] time-match tolerance (s) between death rows and ledger +1 steps:
                          # both share source and tick (measured identical time per entry); 0.1 only covers slow sampling steps.
CARRYOVER_PRE_MARGIN_S = 10.0
COORD_DP = 3


def fmt_addr(a):
    return "0x%x" % a


def load_frames(path, epoch_window=None):
    """Read JSONL → time-sorted frame list [{t, targets:[(addr,x,y,z)]}].
    [v2.1] Skip rows whose ev is not frame/None (target_poll2's clock_map/scale side lines),
    and carry out clock_map's epoch anchor (→ t0_epoch of rounds_index source).
    Note: an old cleaner reading new recordings will sort clock_map's epoch value as t to the end --
    both patches must be upgraded together.
    [v2.2] epoch_window=(lo, hi) (absolute epoch seconds): keep only frames with epoch(t)=clock_map.t+t
    inside the window (used for incremental per-round window cut); returns empty if file lacks clock_map anchor (source records zero rounds).
    [flags 2026-10-05] Carry out ev=="death" event rows (target_poll2 flag-based death edges)
    → [{t, addr, dc}], also filtered by epoch_window; columns 5/6 of frame targets entries
    (hp/dc) are not consumed here -- authoritative boundaries use only death rows; hp column is left for damage/TTK analysis.
    Returns (frames, bad, clock_map, deaths); empty deaths = old file, uses coordinate-derived
    current behavior (byte-for-byte unchanged).
    [flags 2026-10-05b] Column 6 dc of frame entries and ev=="flag" observation rows (dc backfill for
    frames lacking coordinates, paired with target_poll2) → dc_obs: {addr: [(t, dc)] ascending}, for
    deaths_summary subtraction method (dc diff between window start/end, immune to sampling gaps)."""
    frames = []
    deaths = []
    dc_obs = {}
    bad = 0
    clock_map = None
    with open(path, encoding="utf-8") as f:
        for ln, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                bad += 1
                continue
            if rec.get("ev") not in (None, "frame"):
                if rec.get("ev") == "clock_map" and clock_map is None and "t" in rec:
                    clock_map = rec
                elif rec.get("ev") == "death":
                    try:
                        deaths.append({"t": float(rec["t"]),
                                       "addr": int(rec["addr"]),
                                       "dc": int(rec["dc"])})
                    except (KeyError, TypeError, ValueError):
                        bad += 1
                elif rec.get("ev") == "flag":
                    try:
                        dcv = int(rec["dc"])
                        if 0 <= dcv <= DC_MAX:
                            dc_obs.setdefault(int(rec["addr"]), []).append(
                                (float(rec["t"]), dcv))
                    except (KeyError, TypeError, ValueError):
                        bad += 1
                continue
            t = rec.get("t")
            ents = rec.get("targets") or []
            pts = []
            seen = set()
            for e in ents:
                try:
                    a = int(e[0])
                    x, y, z = float(e[1]), float(e[2]), float(e[3])
                except (TypeError, ValueError, IndexError):
                    bad += 1
                    continue
                if a in seen:
                    continue
                seen.add(a)
                pts.append((a, x, y, z))
                if len(e) >= 6 and e[5] is not None:
                    try:
                        dcv = int(e[5])
                        if 0 <= dcv <= DC_MAX:
                            dc_obs.setdefault(a, []).append((float(t), dcv))
                    except (TypeError, ValueError):
                        bad += 1
            frames.append({"t": float(t), "targets": pts})
    frames.sort(key=lambda fr: fr["t"])
    deaths.sort(key=lambda d: d["t"])
    for a in dc_obs:
        dc_obs[a].sort()
    if epoch_window is not None:
        if clock_map is None:
            return [], bad, None, [], {}
        lo, hi = epoch_window
        t0 = float(clock_map["t"])
        frames = [fr for fr in frames if lo <= t0 + fr["t"] <= hi]
        deaths = [d for d in deaths if lo <= t0 + d["t"] <= hi]
        dc_obs = {a: [(t, d) for t, d in s if lo <= t0 + t <= hi]
                  for a, s in dc_obs.items()}
        dc_obs = {a: s for a, s in dc_obs.items() if s}
    return frames, bad, clock_map, deaths, dc_obs


def is_bad_coord(x, y, z, bound):
    """Outlier check: NaN/Inf or out of bounds."""
    for v in (x, y, z):
        if math.isnan(v) or math.isinf(v) or abs(v) > bound:
            return True
    return False


def is_origin(x, y, z, eps):
    return (x * x + y * y + z * z) < eps * eps


def build_tracks(frames):
    tracks = {}
    for fr in frames:
        for a, x, y, z in fr["targets"]:
            tracks.setdefault(a, []).append((fr["t"], x, y, z))
    return tracks


def _is_lane_shift(cur, jump_vec, jump_d, cfg):
    """[fix 2026-08-30] Directional check for the secondary short-distance respawn criterion: is the jump a "lane-switch jump"?

    cur is the current segment (last point = the point before the jump); jump_vec/jump_d are the jump displacement vector/length.
    Ambient motion uses the last ≤3 steps within the segment:
      - mean speed < ambient_static_speed (static target, e.g. wall target): displacement > respawn2_static_dist means respawn
        (measured wall-target short-distance respawn 128 u; jump animation rise/fall ≤90 u, no split);
      - otherwise (sliding target): cos between the jump direction and mean sliding direction < lane_cos (angle >78°) means respawn
        (measured lane-switch respawn cos −0.64~−0.99; same-direction stutter lunge cos≈+1, no split).
    No history steps in the segment, or degenerate mean sliding vector (|mean| < 2 u, direction unreliable, e.g. decelerating to a stop) → False.
    """
    n = min(3, len(cur) - 1)
    if n < 1:
        return False
    sx = sy = sz = 0.0
    path = 0.0
    dts = 0.0
    for i in range(len(cur) - n, len(cur)):
        p0, p1 = cur[i - 1], cur[i]
        vx, vy, vz = p1[1] - p0[1], p1[2] - p0[2], p1[3] - p0[3]
        path += math.sqrt(vx * vx + vy * vy + vz * vz)
        sx += vx
        sy += vy
        sz += vz
        dts += max(p1[0] - p0[0], 1e-6)
    if path / dts < cfg["ambient_static_speed"]:
        return jump_d > cfg["respawn2_static_dist"]
    mv = math.sqrt(sx * sx + sy * sy + sz * sz)
    if mv < 2.0:
        return False
    cosang = (sx * jump_vec[0] + sy * jump_vec[1] + sz * jump_vec[2]) / (mv * jump_d)
    return cosang < cfg["lane_cos"]


def _is_hop_arc(pts, i, jump_d):
    """[fix 2026-08-30] Jump-animation guard: if the step immediately before/after a jump is antiparallel to the jump with similar magnitude,
    treat it as the second/first leg of a "jump up - land" arc (measured arc-leg pairs: |73~80| u, both legs paired within 31 ms, dot product <0),
    not a respawn. After a lane-change respawn, the following step glides along the new direction (dot product with the jump >0), so it is unaffected.
    """
    def _vec(k):
        return (pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2], pts[k][3] - pts[k - 1][3])
    jv = _vec(i)
    if i + 1 < len(pts):
        nv = _vec(i + 1)
        nm = math.sqrt(nv[0] * nv[0] + nv[1] * nv[1] + nv[2] * nv[2])
        if nm > 0.5 * jump_d and (jv[0] * nv[0] + jv[1] * nv[1] + jv[2] * nv[2]) < 0:
            return True
    if i >= 2:
        pv = _vec(i - 1)
        pm = math.sqrt(pv[0] * pv[0] + pv[1] * pv[1] + pv[2] * pv[2])
        if pm > 0.5 * jump_d and (pv[0] * jv[0] + pv[1] * jv[1] + pv[2] * jv[2]) < 0:
            return True
    return False


def split_track(pts, cfg):
    """Single-address track → (list of valid segments, stats).

    Segment split triggers: outliers/origin points, per-frame displacement > jump_dist, per-frame speed > jump_speed,
    [fix 2026-08-30] secondary short-distance respawn criterion (speed/displacement below the main threshold but directionally a lane-change jump, see 2b).
    Returned segments contain only valid points; all-origin/all-outlier segments are discarded entirely (counted in stats).
    [flags 2026-10-05] Gates 1 and 2 of three (apply to all data):
      Gate 1, bad-point streak hysteresis: split only after ≥ bad_streak_cut consecutive outliers/origin points; a single point does not split --
          bad points are skipped, segment and prev are kept, and the next valid point still goes through the jump criterion (respawn jumps across bad points are not missed,
          and a single-frame sensor glitch no longer splits one life into two segments);
      Gate 2, minimum segment duration: kept requires duration ≥ min_seg_dur (MIN_SAMPLES kept as fallback).
    """
    lives = []
    cur = []
    n_bad = 0
    n_origin = 0
    n_jump_cut = 0
    n_respawn2_cut = 0
    prev = None
    bad_streak = 0
    cut_streak = max(1, int(cfg.get("bad_streak_cut", BAD_STREAK_CUT)))
    for pi, p in enumerate(pts):
        t, x, y, z = p
        if is_bad_coord(x, y, z, cfg["bound"]):
            n_bad += 1
            bad_streak += 1
            if bad_streak >= cut_streak and cur:
                lives.append(cur)
                cur = []
                prev = None
            continue
        if is_origin(x, y, z, cfg["origin_eps"]):
            n_origin += 1
            bad_streak += 1
            if bad_streak >= cut_streak and cur:
                lives.append(cur)
                cur = []
                prev = None
            continue
        bad_streak = 0
        cut = False
        if prev is not None and cur:
            d = math.dist(prev[1:4], (x, y, z))
            dt = max(t - prev[0], 1e-6)
            v = d / dt
            if d > cfg["jump_dist"] or v > cfg["jump_speed"]:
                cut = True
                n_jump_cut += 1
            elif v > cfg["respawn2_speed"] and d > cfg["respawn2_dist"] \
                    and not _is_hop_arc(pts, pi, d):
                if _is_lane_shift(cur, (x - prev[1], y - prev[2], z - prev[3]), d, cfg):
                    cut = True
                    n_respawn2_cut += 1
        if cut:
            lives.append(cur)
            cur = []
        cur.append(p)
        prev = p
    if cur:
        lives.append(cur)
    kept = []
    n_noise = 0
    n_short = 0
    min_dur = float(cfg.get("min_seg_dur", MIN_SEG_DUR))
    for seg in lives:
        if len(seg) < cfg["min_samples"]:
            n_noise += 1
            continue
        if seg[-1][0] - seg[0][0] < min_dur:
            n_short += 1
            continue
        kept.append(seg)
    stats = {"nan_or_bound_points": n_bad, "origin_points": n_origin,
             "jump_cuts": n_jump_cut, "noise_segments": n_noise,
             "respawn2_cuts": n_respawn2_cut,
             "short_segments": n_short}
    return kept, stats


def _dc_walk(series, resync_run=RESYNC_MIN_RUN):
    """[lives 2026-10-05d] Shared walk over the dc ledger: the step/resync state machine of dc_slot_deaths
    extracted verbatim (one walk, two consumers, to prevent definition drift), plus death steps and identity-segment structure
    for consumption by death-row screening (_reorganize_addr).

    Returns dict:
      deaths/trusted/untrusted_from/start_dc/end_dc/first_t/last_t/n_obs -- same
      meaning as in dc_slot_deaths (untrusted_from is not rounded; formatting happens in dc_slot_deaths);
      steps: [(t_step, dc_after, ctx_clean_end, weight)] -- every counted death step (clean +1
        and resync jumps; a jump is recorded once at the bad step's observation time, with deaths counting the jump delta),
        ctx_clean_end = time at which the clean ledger of the step's identity segment is closed; weight = number of deaths
        carried by the step (+1 step = 1; [fix 2026-10-09] jump step > 1: individual death times during the blind window were
        not observed by capture, so the weight is only booked and cannot be traced back as a boundary);
      contexts: [{t0, clean_end, trusted_close, tainted, deaths}] -- identity segments:
        observation intervals between adjacent successfully resynced bad steps; bad steps that fail lookahead also close the ledger (trusted_close
        =False; the frozen zone after them keeps the same identity until the next successful resync); last segment clean_end=
        last observation. t0 lets the spawn-wave anchor (W) take the "start of the final identity segment".
    Returns None if series is empty."""
    if not series:
        return None
    n = len(series)
    t0, d0 = series[0]
    base = d0
    last_dc = d0
    last_t = t0
    deaths = 0
    trusted = True
    cut = None
    steps = []
    contexts = []
    ctx = {"t0": t0, "clean_end": t0, "trusted_close": True,
           "tainted": False, "deaths": 0, "n_step_entries": 0}

    def _count_step(t, dc, weight):
        nonlocal deaths
        deaths += weight
        steps.append((t, dc, None, weight))
        ctx["deaths"] += weight
        ctx["n_step_entries"] += 1

    def _close(bad_t, trusted_close):
        ctx["clean_end"] = bad_t
        ctx["trusted_close"] = trusted_close
        contexts.append(ctx)

    i = 1
    while i < n:
        t, dc = series[i]
        step = dc - last_dc
        if step in (0, 1):
            if step == 1:
                _count_step(t, dc, 1)
            last_dc, last_t = dc, t
            i += 1
            continue
        run = 0
        j = i + 1
        while j < n:
            s2 = series[j][1] - series[j - 1][1]
            if s2 == 1:
                run += 1
                j += 1
            elif s2 == 0:
                j += 1
            else:
                break
        if run >= resync_run:
            if step >= 2:
                _count_step(t, dc, step)
            _close(t, True)
            ctx = {"t0": t, "clean_end": t, "trusted_close": True,
                   "tainted": False, "deaths": 0, "n_step_entries": 0}
            base = dc
            last_dc, last_t = dc, t
            i += 1
            continue
        trusted = False
        if cut is None:
            cut = t
        _close(t, False)
        ctx = {"t0": t, "clean_end": t, "trusted_close": False,
               "tainted": True, "deaths": 0, "n_step_entries": 0}
        if j > i:
            last_dc, last_t = series[j - 1][1], series[j - 1][0]
            i = j
        else:
            i += 1
    _close(series[-1][0], True)
    pos = 0
    for c in contexts:
        for k in range(pos, pos + c["n_step_entries"]):
            steps[k] = (steps[k][0], steps[k][1], c["clean_end"], steps[k][3])
        pos += c["n_step_entries"]
    return {"deaths": deaths, "trusted": trusted, "untrusted_from": cut,
            "start_dc": d0, "end_dc": series[-1][1],
            "first_t": t0, "last_t": last_t, "n_obs": n,
            "steps": steps, "contexts": contexts}


def dc_slot_deaths(series, resync_run=RESYNC_MIN_RUN):
    """[flags 2026-10-05b/c] Single-slot subtraction basis: segmented diff summation (immune to sampling holes).

    series: [(t, dc)] ascending (same slot, within source window). The ledger accumulates over "trusted segments":
      step ∈ {0, +1} = clean (immune to observation holes -- dc is a monotonic counter, so first/last within a segment gives the diff);
      bad step (jump ≥2 or backward step <0) = identity change/type misalignment/rebind reset, handled by lookahead:
        +1 run after the bad step (0 steps don't break it) ≥ resync_run → the bad step is an identity boundary; continue counting from
          a new baseline after the bad step (new segment) --
          continue after jump = accumulated same-slot read discontinuity (mini#2 e020: discontinuity +10, all 33 steps after the jump +1);
          continue after backward step = clean climb at the same address after rebind reset (TF180/1wall: carryover base value
          drops to 0, then the whole round +N all +1, 6 targets 22+18+17+17+18+14=106 matches exactly);
        run too short → truncate (trusted=False, prefix segments still counted) -- all phantom jumps
          (smoke1 dc=158 frozen, 572, smoke2 0→126, mini#2 1→59) have run=0 after the jump,
          zero revivals across the entire corpus.
    deaths = Σ over trusted segments (segment end - segment base); trusted=False means a bad step failed the lookahead
    (untrusted_from=truncation time); prefix segments are already counted. Returns a dict, or None (series empty).
    [lives 2026-10-05d] The walk was extracted into the shared _dc_walk; this function only formats the result --
    output is field-for-field equivalent to the 2026-10-05b/c version."""
    walk = _dc_walk(series, resync_run)
    if walk is None:
        return None
    return {"start_dc": walk["start_dc"], "end_dc": walk["end_dc"],
            "deaths": walk["deaths"],
            "trusted": walk["trusted"],
            "prefix_only": not walk["trusted"],
            "untrusted_from": round(walk["untrusted_from"], 4)
            if walk["untrusted_from"] is not None else None,
            "first_t": round(walk["first_t"], 4), "last_t": round(walk["last_t"], 4),
            "n_obs": walk["n_obs"]}


def _regroup_lives(segs, boundaries, pair_after=DEATH_PAIR_AFTER):
    """[lives 2026-10-05d] Regroup split_track's coordinate segments into life windows by authoritative death boundaries.

    boundaries: vetted, accepted death times. Pairing rule inherited from the old bind_deaths: boundary d is
    supported by coordinate segment s iff s.t_start <= d <= s.t_end + pair_after (the trailing pad absorbs
    cases where death-frame coordinates are already bad and the segment ends 1~2 frames early); boundaries with no supporting segment don't act as boundaries
    (counted in unpaired -- death rows falling in sampling holes/gaps between lives). Grouping: all coordinate points between two adjacent deaths
    = one life (coordinate segment splits are merged back; jumps/bad points degrade to in-segment data gaps,
    and views sampling at gaps returns None from the interpolation layer = target not visible); when the death is later than the last coordinate,
    append a death endpoint at the same position, keeping the last observation time; trailing coordinate content with no death ending = life surviving at round end
    (t_end=natural end of coordinates, death_event=False). No coordinate points between adjacent boundaries
    (death-respawn same-frame gap) produces no empty life, only advances the boundary. Returns (lives, n_unpaired).
    """
    bounds = sorted(set(boundaries))
    intervals = sorted((min(p[0] for p in seg), max(p[0] for p in seg))
                       for seg in segs if seg)
    paired = []
    seg_i = 0
    for d in bounds:
        while seg_i < len(intervals) and intervals[seg_i][1] + pair_after < d:
            seg_i += 1
        if seg_i < len(intervals) and intervals[seg_i][0] <= d:
            paired.append(d)
    unpaired = len(bounds) - len(paired)
    all_pts = [p for seg in segs for p in seg]
    times = [p[0] for p in all_pts]
    if any(a > b for a, b in zip(times, times[1:])):
        all_pts.sort(key=lambda p: p[0])
        times = [p[0] for p in all_pts]
    lives = []
    lo = 0
    for d in paired:
        hi = bisect.bisect_right(times, d, lo)
        pts = all_pts[lo:hi]
        if pts:
            if d > pts[-1][0]:
                pts.append((d,) + pts[-1][1:])
            lives.append(pts)
        lo = hi
    tail = all_pts[lo:]
    if tail:
        lives.append(tail)
    return lives, unpaired


def _reorganize_addr(lives, rows, series, cfg, anchor):
    """[lives 2026-10-05d][carryover v2 2026-10-09] Single-addr death-ledger-driven life window
    reorganization (core of the flag path).

    lives: segments output by split_track; rows: [(t, dc)] death rows for this addr; series:
    dc observation ledger (None = no ledger); anchor: carryover anchor in window-cut mode (stats anchor, source-
    relative t domain; None = full-file mode, no carryover screening). Returns
    (new_lives, boundaries, audit).

    Two-level screening (screened-out rows go only to the audit and do not act as boundaries):
      R1 step evidence: row (t, dc) must hit a counted death step (t_step, dc_after) in the ledger:
        dc_after==dc and |t-t_step|<=death_row_tol. No step evidence = capture artifact
        (rebind transient re-read/edge - e.g. the dc=0 rows at t=0.102 and 59.974 in the TF180 corpus).
        Exempt when there is no ledger (degrades to old row-pairing semantics: rows directly become candidate boundaries).
      R2 carryover (window-cut mode): identity segment of the hit step has clean_end < anchor = leftover
        identity from the previous round - the account closed before the stats anchor (the front padding is the previous round's tail), same
        truncation philosophy as dc_slot_deaths for the carryover base value; its death is not a life boundary of this round. Deaths whose account closes after the anchor
        are allowed regardless of when the identity segment opened (carried over from round start / mid-round rebind respawn).
    No rows, no ledger → fall back to coordinate splitting (audit["fallback"]=True, same behavior as the old file path);
    no rows but ledger → merge all back into a single life (ledger vouches "never died").
    audit["ok"]: in-round ledger death count == accepted row count, no unpaired, life count ∈
    {boundary count, boundary count+1} (0/1 lives alive at round end) - consumed by ingest known_issues semantics and
    per-addr audit."""
    audit = {"death_rows": len(rows), "bound": 0, "unbacked": 0, "carryover": 0,
             "unpaired": 0, "deaths_unresolved_jump": 0}
    resync_run = int(cfg.get("resync_min_run", RESYNC_MIN_RUN))
    tol = float(cfg.get("death_row_tol", DEATH_ROW_TOL))
    walk = _dc_walk(series, resync_run) if series else None
    steps = walk["steps"] if walk else []
    accepted = []
    jump_weight_total = 0
    matched_jump_rows = 0
    for t, dc in rows:
        if walk is not None:
            hit = next((s for s in steps if s[1] == dc and abs(s[0] - t) <= tol), None)
            if hit is None:
                audit["unbacked"] += 1
                continue
            if anchor is not None and hit[2] < anchor:
                audit["carryover"] += 1
                continue
            if hit[3] > 1:
                jump_weight_total += hit[3]
                matched_jump_rows += 1
        accepted.append(t)
    if walk is None and not rows:
        audit["fallback"] = True
        return lives, [], audit
    new_lives, unpaired = _regroup_lives(
        lives, accepted,
        pair_after=float(cfg.get("death_pair_after", DEATH_PAIR_AFTER)))
    audit["unpaired"] = unpaired
    audit["bound"] = len(accepted) - unpaired
    audit["deaths_unresolved_jump"] = max(0, jump_weight_total - matched_jump_rows)
    audit["ledger_deaths"] = (sum(1 for s in steps if anchor is None or s[2] >= anchor)
                              if walk is not None else None)
    audit["lives"] = len(new_lives)
    audit["ok"] = (
        (audit["ledger_deaths"] is None or audit["ledger_deaths"] == len(accepted))
        and unpaired == 0
        and len(new_lives) in (audit["bound"], audit["bound"] + 1)
    )
    return new_lives, accepted, audit


def seg_stats(seg):
    path = 0.0
    for i in range(1, len(seg)):
        path += math.dist(seg[i - 1][1:4], seg[i][1:4])
    xs = [p[1] for p in seg]
    ys = [p[2] for p in seg]
    zs = [p[3] for p in seg]
    dur = seg[-1][0] - seg[0][0]
    return {
        "t_start": seg[0][0], "t_end": seg[-1][0],
        "n": len(seg), "path": path, "duration": dur,
        "domain": [min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)],
    }


def find_phantoms(frames, cleaned, cfg, cut_stats=None):
    """Phantom tracks: present from the first frame (first non-empty frame) + appearance-frame ratio > threshold + near-zero movement.

    Mechanism: the TargetHudComponent owner scan also scoops up non-target objects such as CDOs/preview actors;
    they exist from the start of sampling, span all frames, and barely move.
    [fix 2026-10-04] In window mode (epoch_window non-empty), the premise that "a real target cannot span the inter-round gap"
    does not hold: the window cut trims multiple rounds into the same track segment, and a real target still present from the previous round / pooled for reuse (the target_poll2
    calibration notes model exactly this assumption) matches the triple criterion with the same features; deleting the whole track would give assign_rounds
    empty targets → 0 rounds. So in window mode, tracks matching the triple criterion get an extra "real-target lifecycle recheck",
    and any hit keeps the track (fail-open), returning (phantoms, kept_ambiguous); in full-session mode the recheck branch
    is not entered and behavior is unchanged. Discrimination principle: CDOs/preview actors are class default objects with frozen transforms that never die:
      D1a multiple segments (len(lives)>1) or a jump/secondary-respawn segment split occurred: a killed real target always has a segment split,
          a CDO is always a single segment with zero splits;
      D1b origin residual points appeared: when a real target dies, RootComponent reads back 0, leaving origin residuals
          (FORMAT §1.3.4); a CDO never reads the origin;
      D2  bbox net span ≥ phantom_span_keep: even slow real targets drift monotonically (5 u/s × 60s = 300u),
          while a frozen CDO's span is ≈0.
    cut_stats: clean_file's per_addr_stats (addr → {jump_cuts, respawn2_cuts,
    origin_points, ...}), giving the D1 criteria segment statistics; when None, the criteria degrade to using only the shape of lives.
    """
    total = len(frames)
    if total == 0:
        return {}, {}
    first_addrs = set()
    for fr in frames:
        if fr["targets"]:
            first_addrs = {e[0] for e in fr["targets"]}
            break
    counts = {a: 0 for a in cleaned}
    for fr in frames:
        for a, *_ in fr["targets"]:
            if a in counts:
                counts[a] += 1
    window_mode = cfg.get("epoch_window") is not None
    span_keep = cfg.get("phantom_span_keep", PHANTOM_SPAN_KEEP)
    phantoms = {}
    kept_ambiguous = {}
    for a, lives in cleaned.items():
        if not lives:
            continue
        path = sum(s["path"] for s in (seg_stats(l) for l in lives))
        life = lives[-1][-1][0] - lives[0][0][0]
        speed = path / life if life > 0 else 0.0
        ratio = counts.get(a, 0) / total
        if not (a in first_addrs and ratio > cfg["phantom_ratio"] and speed < cfg["phantom_speed"]):
            continue
        info = {"presence_ratio": round(ratio, 4),
                "speed_ups": round(speed, 2), "path": round(path, 1)}
        if not window_mode:
            phantoms[a] = info
            continue
        st = (cut_stats or {}).get(a, {})
        xs = [p[1] for seg in lives for p in seg]
        ys = [p[2] for seg in lives for p in seg]
        zs = [p[3] for seg in lives for p in seg]
        span = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
        n_cuts = st.get("jump_cuts", 0) + st.get("respawn2_cuts", 0)
        reasons = []
        if len(lives) > 1 or n_cuts > 0:
            reasons.append("D1a")
        if st.get("origin_points", 0) > 0:
            reasons.append("D1b")
        if span >= span_keep:
            reasons.append("D2")
        if reasons:
            info.update({"n_lives": len(lives),
                         "jump_cuts": st.get("jump_cuts", 0),
                         "respawn2_cuts": st.get("respawn2_cuts", 0),
                         "origin_points": st.get("origin_points", 0),
                         "bbox_span": round(span, 1), "reason": "+".join(reasons)})
            kept_ambiguous[a] = info
        else:
            phantoms[a] = info
    return phantoms, kept_ambiguous


def assign_rounds(targets, cfg):
    """Cluster by spawn wave. targets: {addr: [life_seg,...]} (already cleaned, phantoms removed).

    A new round starts if either condition holds:
      a) gap since the previous spawn event > birth_gap (task rule: spawns within the same 10s window count as the same round);
      b) all prior segments have ended for ≥ dead_gap ("all eliminated" → new round; catches two consecutive spawn waves within 10s,
         e.g. in validation file 1 the previous round's tail at 20.68s / new round at 22.34s).
    Returns rounds: [ {t_start, t_end, {addr: lives}} ] (sorted by t_start ascending).
    """
    births = []
    for a, lives in targets.items():
        for i, seg in enumerate(lives):
            births.append((seg[0][0], a, i))
    births.sort()
    rounds = []
    cur = None
    prev_birth = None
    max_end = None
    for t, a, i in births:
        new_round = False
        if cur is None:
            new_round = True
        else:
            if prev_birth is not None and t - prev_birth > cfg["birth_gap"]:
                new_round = True
            elif max_end is not None and t - max_end > cfg["dead_gap"]:
                new_round = True
        if new_round:
            cur = {}
            rounds.append(cur)
        cur.setdefault(a, []).append(targets[a][i])
        seg = targets[a][i]
        end = seg[-1][0]
        max_end = end if max_end is None else max(max_end, end)
        prev_birth = t
    return rounds


def clean_file(path, outdir, cfg):
    name = os.path.splitext(os.path.basename(path))[0]
    frames, bad_recs, t0_map, deaths, dc_obs = load_frames(
        path, epoch_window=cfg.get("epoch_window"))
    deaths_by_addr = {}
    for d in deaths:
        deaths_by_addr.setdefault(d["addr"], []).append((d["t"], d["dc"]))
    flag_path = bool(deaths)
    tracks = build_tracks(frames)
    carryover_anchor = None
    if (flag_path and dc_obs and cfg.get("epoch_window") is not None
            and t0_map is not None):
        lo = cfg["epoch_window"][0]
        carryover_anchor = lo - float(t0_map["t"]) + float(
            cfg.get("carryover_pre_margin", CARRYOVER_PRE_MARGIN_S))

    discarded = {
        "malformed_records": bad_recs,
        "phantom_tracks": {},
        "origin_ghost_tracks": {},
        "static_ghost_tracks": {},
        "low_valid_tracks": {},
        "garbage_points": 0,
        "noise_segments": 0,
        "short_segments": 0,
    }

    cleaned = {}
    per_addr_stats = {}
    n_death_unpaired = 0
    boundaries_by_addr = {}
    reorg_totals = {"unbacked": 0, "carryover": 0, "addrs": 0, "violations": [],
                    "unresolved_jump": 0}
    for a, pts in tracks.items():
        lives, st = split_track(pts, cfg)
        st["split_segments"] = len(lives)
        per_addr_stats[a] = st
        discarded["garbage_points"] += st["nan_or_bound_points"] + st["origin_points"]
        discarded["noise_segments"] += st["noise_segments"]
        discarded["short_segments"] += st["short_segments"]
        if flag_path:
            rows = deaths_by_addr.get(a) or []
            series = dc_obs.get(a)
            new_lives, bounds, aud = _reorganize_addr(lives, rows, series, cfg, carryover_anchor)
            lives = new_lives
            boundaries_by_addr[a] = bounds
            st["death_rows"] = aud["death_rows"]
            st["death_events_bound"] = aud["bound"]
            st["death_events_unpaired"] = aud["unpaired"]
            st["death_rows_rejected_unbacked"] = aud["unbacked"]
            st["death_rows_rejected_carryover"] = aud["carryover"]
            st["deaths_unresolved_jump"] = aud["deaths_unresolved_jump"]
            n_death_unpaired += aud["unpaired"]
            reorg_totals["unbacked"] += aud["unbacked"]
            reorg_totals["carryover"] += aud["carryover"]
            reorg_totals["unresolved_jump"] += aud["deaths_unresolved_jump"]
            if aud.get("fallback"):
                st["reorg_fallback"] = True
            else:
                reorg_totals["addrs"] += 1
                st["reorg_deaths_ledger"] = aud["ledger_deaths"]
                st["reorg_deaths_bound"] = aud["bound"]
                st["reorg_lives"] = aud["lives"]
                st["reorg_ok"] = aud["ok"]
                if not aud["ok"]:
                    reorg_totals["violations"].append(fmt_addr(a))
        if lives:
            cleaned[a] = lives
        elif st["origin_points"] > 0:
            discarded["origin_ghost_tracks"][fmt_addr(a)] = {"points": len(pts)}

    for a in list(cleaned):
        lives = cleaned[a]
        track_path = sum(seg_stats(l)["path"] for l in lives)
        track_life = lives[-1][-1][0] - lives[0][0][0]
        if track_life < cfg["min_life"] and track_path < cfg["min_move"]:
            discarded["static_ghost_tracks"][fmt_addr(a)] = {
                "life": round(track_life, 3), "path": round(track_path, 1)}
            del cleaned[a]

    for a in list(cleaned):
        st = per_addr_stats[a]
        total = len(tracks[a])
        valid = total - st["nan_or_bound_points"] - st["origin_points"]
        ratio = (valid / total) if total else 0.0
        if total and ratio < float(cfg.get("track_valid_ratio", TRACK_VALID_RATIO)) \
                and st.get("split_segments", len(cleaned[a])) >= int(
                    cfg.get("track_min_segments", TRACK_MIN_SEGMENTS)):
            discarded["low_valid_tracks"][fmt_addr(a)] = {
                "valid_ratio": round(ratio, 4), "valid_points": valid,
                "total_points": total, "n_lives": len(cleaned[a])}
            del cleaned[a]

    phantoms, kept_ambiguous = find_phantoms(frames, cleaned, cfg, cut_stats=per_addr_stats)
    for a, info in phantoms.items():
        info["addr"] = fmt_addr(a)
        discarded["phantom_tracks"][fmt_addr(a)] = info
        cleaned.pop(a, None)
    discarded["phantom_gate"] = {
        "mode": "window" if cfg.get("epoch_window") is not None else "full",
        "rule_version": 2,
        "kept_ambiguous": {fmt_addr(a): info for a, info in kept_ambiguous.items()},
    }

    rounds = assign_rounds(cleaned, cfg)
    os.makedirs(os.path.join(outdir, name), exist_ok=True)

    index_rounds = []
    for ri, rmap in enumerate(sorted(rounds, key=lambda m: min(s[0][0] for ls in m.values() for s in ls)), 1):
        t_start = min(s[0][0] for ls in rmap.values() for s in ls)
        t_end = max(s[-1][0] for ls in rmap.values() for s in ls)
        addrs = sorted(rmap, key=lambda a: rmap[a][0][0])
        tid_of = {a: i for i, a in enumerate(addrs)}

        tmeta = []
        n_moving = 0
        for a in addrs:
            lives = rmap[a]
            segs = [seg_stats(l) for l in lives]
            total_path = sum(s["path"] for s in segs)
            life = segs[-1]["t_end"] - segs[0]["t_start"]
            move_speed = sum(s["path"] for s in segs if s["duration"] > 0) / \
                max(sum(s["duration"] for s in segs), 1e-9)
            moving = move_speed > 50.0   # displacement ≈0 within static-round segments; moving rounds ≥~600 u/s
            n_moving += moving
            xs = [s["domain"] for s in segs]
            tm = {
                "tid": tid_of[a],
                "addr": a,
                "addr_hex": fmt_addr(a),
                "motion": "moving" if moving else "static",
                "birth": round(segs[0]["t_start"], 4),
                "death": round(segs[-1]["t_end"], 4),
                "alive_window": [round(segs[0]["t_start"], 4), round(segs[-1]["t_end"], 4)],
                "n_samples": sum(s["n"] for s in segs),
                "n_lives": len(segs),
                "path_length": round(total_path, 1),
                "domain": {"x": [round(min(d[0] for d in xs), 1), round(max(d[1] for d in xs), 1)],
                           "y": [round(min(d[2] for d in xs), 1), round(max(d[3] for d in xs), 1)],
                           "z": [round(min(d[4] for d in xs), 1), round(max(d[5] for d in xs), 1)]},
            }
            if flag_path:
                dmom = boundaries_by_addr.get(a, ())
                tm["lives"] = [
                    {"t_start": round(s["t_start"], 4), "t_end": round(s["t_end"], 4),
                     "n": s["n"], "path": round(s["path"], 1),
                     "death_event": any(abs(d - s["t_end"]) < 1e-6 for d in dmom)}
                    for s in segs]
            else:
                tm["lives"] = [{"t_start": round(s["t_start"], 4), "t_end": round(s["t_end"], 4),
                                "n": s["n"], "path": round(s["path"], 1)} for s in segs]
            if a in kept_ambiguous:
                tm["phantom_ambiguous"] = True
            tmeta.append(tm)

        fname = "round_%02d.jsonl" % ri
        fpath = os.path.join(outdir, name, fname)
        n_frames = 0
        with open(fpath, "w", encoding="utf-8") as f:
            for fr in frames:
                t = fr["t"]
                if t < t_start - 1e-9 or t > t_end + 1e-9:
                    continue
                ents = []
                for a, x, y, z in fr["targets"]:
                    if a in tid_of and not is_bad_coord(x, y, z, cfg["bound"]) \
                            and not is_origin(x, y, z, cfg["origin_eps"]):
                        ents.append([a, round(x, COORD_DP), round(y, COORD_DP), round(z, COORD_DP)])
                ents.sort(key=lambda e: tid_of[e[0]])
                f.write(json.dumps({"ev": "frame", "t": round(t, 4),
                                    "tr": round(t - t_start, 4), "targets": ents},
                                   ensure_ascii=False) + "\n")
                n_frames += 1

        index_rounds.append({
            "round": ri,
            "file": fname,
            "t_start": round(t_start, 4),
            "t_end": round(t_end, 4),
            "duration": round(t_end - t_start, 4),
            "n_frames": n_frames,
            "n_targets": len(addrs),
            "n_moving_targets": n_moving,
            "motion_mix": "moving" if n_moving == len(addrs) else
                          ("static" if n_moving == 0 else "mixed"),
            "targets": tmeta,
        })


    n_frames_with_targets = sum(1 for fr in frames if fr["targets"])
    first_targets = next((fr["targets"] for fr in frames if fr["targets"]), [])
    src_meta = {
        "source": os.path.basename(path),
        "outdir": name,
        "t_min": round(frames[0]["t"], 4) if frames else None,
        "t_max": round(frames[-1]["t"], 4) if frames else None,
        "frames_total": len(frames),
        "frames_with_targets": n_frames_with_targets,
        "first_frame_target_count": len(first_targets),
        "n_rounds": len(index_rounds),
        "rounds": index_rounds,
        "discarded": discarded,
        "per_addr_cut_stats": {fmt_addr(a): st for a, st in per_addr_stats.items()},
    }
    if t0_map is not None:
        src_meta["t0_epoch"] = round(float(t0_map["t"]), 4)
        src_meta["deaths_source"] = "flag" if flag_path else "coords"
        src_meta["n_death_events"] = len(deaths)
        src_meta["n_death_events_unpaired"] = n_death_unpaired
        if flag_path:
            src_meta["n_death_rows_rejected_unbacked"] = reorg_totals["unbacked"]
            src_meta["n_death_rows_rejected_carryover"] = reorg_totals["carryover"]
            src_meta["n_deaths_unresolved_jump"] = reorg_totals["unresolved_jump"]
            src_meta["reorg_audit"] = {
                "mode": "window" if carryover_anchor is not None else "full",
                "carryover_rule": 2,
                "spawn_wave": (round(carryover_anchor, 4)
                               if carryover_anchor is not None else None),
                "addrs": reorg_totals["addrs"],
                "violations": reorg_totals["violations"],
                "ok": not reorg_totals["violations"] and n_death_unpaired == 0,
            }
        if isinstance(t0_map.get("flag_reflection"), str):
            src_meta["flag_reflection"] = t0_map["flag_reflection"]
        if dc_obs:
            slots = {}
            total = 0
            for a, series in dc_obs.items():
                info = dc_slot_deaths(series)
                if info is None:
                    continue
                slots[fmt_addr(a)] = info
                total += info["deaths"]
            src_meta["deaths_summary"] = {
                "method": "dc_subtraction",
                "window": [round(frames[0]["t"], 4) if frames else None,
                           round(frames[-1]["t"], 4) if frames else None],
                "note": "Total deaths per slot = dc diff between source window start and end (clean-prefix: rebind/cross-identity "
                        "cumulative steps are truncated; the prefix remains a trusted ledger); death rows are not counted in the total",
                "total": total,
                "n_slots": len(slots),
                "n_slots_tainted": sum(1 for s in slots.values() if not s["trusted"]),
                "slots": slots,
            }
            src_meta["deaths_total"] = total
            death_event_lives = sum(
                1 for r in index_rounds for tm in r["targets"]
                for lv in tm.get("lives", ())
                if lv.get("death_event") is True)
            collapsed = total >= 10 and death_event_lives < 0.5 * total
            unresolved = reorg_totals.get("unresolved_jump", 0)
            if unresolved > 0:
                cause = "capture_blind_window"
            elif collapsed:
                cause = "cleaner_life_starvation"
            else:
                cause = ""
            src_meta["survivor_check"] = {
                "status": "collapsed" if collapsed else "ok",
                "cause": cause,
                "ledger_deaths": total,
                "death_event_lives": death_event_lives,
                "deaths_unresolved_jump": unresolved,
            }
    if index_rounds:
        detail = ", ".join(
            "R%d:%d targets[%.1f~%.1fs]" % (r["round"], r["n_targets"], r["t_start"], r["t_end"])
            for r in index_rounds)
    else:
        detail = (
            "no rounds[frames=%d with_targets=%d malformed=%d garbage=%d "
            "phantom=%d origin_ghost=%d static_ghost=%d low_valid=%d "
            "clock_map=%s]"
            % (
                len(frames),
                n_frames_with_targets,
                discarded["malformed_records"],
                discarded["garbage_points"],
                len(discarded["phantom_tracks"]),
                len(discarded["origin_ghost_tracks"]),
                len(discarded["static_ghost_tracks"]),
                len(discarded["low_valid_tracks"]),
                "yes" if t0_map is not None else "missing",
            )
        )
    print("[ok] %s → %d rounds, %s" % (name, len(index_rounds), detail))
    check = src_meta.get("survivor_check")
    if check and check["status"] == "collapsed":
        print("[warn] survivor collapse: lives=%d vs ledger_deaths=%s [cause=%s]"
              % (check["death_event_lives"], check["ledger_deaths"],
                 check["cause"]))
    return src_meta


def main():
    ap = argparse.ArgumentParser(description="KovaaK's telemetry cleaner")
    ap.add_argument("inputs", nargs="+", help="input JSONL (output of target_poll2.py)")
    ap.add_argument("--outdir", default=None, help="output directory (default <first input dir>/cleaned)")
    ap.add_argument("--jump-dist", type=float, default=JUMP_DIST)
    ap.add_argument("--jump-speed", type=float, default=JUMP_SPEED)
    ap.add_argument("--bound", type=float, default=BOUND)
    ap.add_argument("--birth-gap", type=float, default=BIRTH_GAP)
    ap.add_argument("--dead-gap", type=float, default=DEAD_GAP)
    ap.add_argument("--min-life", type=float, default=MIN_LIFE)
    ap.add_argument("--epoch-min", type=float, default=None,
                    help="incremental per-round window cut: keep only frames with epoch(t)≥this value (absolute epoch seconds)")
    ap.add_argument("--epoch-max", type=float, default=None,
                    help="incremental per-round window cut: keep only frames with epoch(t)≤this value (absolute epoch seconds)")
    ap.add_argument("--carryover-pre-margin", type=float, default=CARRYOVER_PRE_MARGIN_S,
                    help="window-cut carryover anchor pre-padding width in s (window lo = stats anchor − this padding)")
    args = ap.parse_args()
    if (args.epoch_min is None) != (args.epoch_max is None):
        ap.error("--epoch-min and --epoch-max must be used together")
    outdir = args.outdir or os.path.join(os.path.dirname(os.path.abspath(args.inputs[0])), "cleaned")
    os.makedirs(outdir, exist_ok=True)
    cfg = {"jump_dist": args.jump_dist, "jump_speed": args.jump_speed, "bound": args.bound,
           "origin_eps": ORIGIN_EPS, "min_life": args.min_life, "min_move": MIN_MOVE,
           "min_samples": MIN_SAMPLES, "birth_gap": args.birth_gap,
           "dead_gap": args.dead_gap, "phantom_ratio": PHANTOM_RATIO,
           "phantom_speed": PHANTOM_SPEED,
           "phantom_span_keep": PHANTOM_SPAN_KEEP,
           "respawn2_speed": RESPAWN2_SPEED, "respawn2_dist": RESPAWN2_DIST,
           "lane_cos": LANE_COS, "ambient_static_speed": AMBIENT_STATIC_SPEED,
           "respawn2_static_dist": RESPAWN2_STATIC_DIST,
           "bad_streak_cut": BAD_STREAK_CUT, "min_seg_dur": MIN_SEG_DUR,
           "track_valid_ratio": TRACK_VALID_RATIO,
           "track_min_segments": TRACK_MIN_SEGMENTS,
           "death_pair_after": DEATH_PAIR_AFTER,
           "resync_min_run": RESYNC_MIN_RUN, "death_row_tol": DEATH_ROW_TOL,
           "carryover_pre_margin": args.carryover_pre_margin,
           "epoch_window": (args.epoch_min, args.epoch_max)
           if args.epoch_min is not None else None}
    index = {
        "format_version": 1,
        "generator": "cleaner.py",
        "note": "Coordinates are UE4 world coordinates (cm). addr = object pointer may be reused; identity within a round is determined by tid. "
                "See FORMAT.md for cleaning and splitting rules.",
        "params": {k: v for k, v in cfg.items()},
        "sources": [clean_file(p, outdir, cfg) for p in args.inputs],
    }
    ipath = os.path.join(outdir, "rounds_index.json")
    with open(ipath, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
    print("[done] %s" % ipath)


if __name__ == "__main__":
    main()
