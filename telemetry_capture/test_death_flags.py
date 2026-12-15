# -*- coding: utf-8 -*-
"""test_death_flags.py — offline self-test for target death-flag telemetry (no running game required).

[flags 2026-10-05] Covers two parts:
  A. target_poll2-side death-flag state machine (direct pure-logic tests):
     sanitize_flags misread guard ① (hp finite/non-negative, dc non-negative) +
     update_flag_state (dc increment primary criterion / hp == 0 for 2 consecutive frames secondary criterion / dc monotonic regression
     drops flags / hp revival re-arms / first-frame seeding does not fire). Misread guard ③ (pointer validity)
     is covered by read failure → None plus the existing serial check as fallback; the full chain is covered by test_poll_perf's sampling loop.
  B. cleaner-side death row consumption + three gates (synthetic JSONL fed to the real clean_file):
     life t_end takes the death row's authoritative boundary, death_event marking, deaths_source,
     single-bad-point hysteresis, minimum segment duration gate, track valid-ratio gate, zero impact on legacy-file fallback path.
  C. deaths_summary subtraction convention ([flags 2026-10-05b]).
  D. [lives 2026-10-05d] death-ledger-driven life window regrouping: merging multiple segments into one, alive at round end,
     opening carryover screening (window cut carryover / no screening for full file), no-step falsified artifact screening,
     no-death addr falls back to coordinate splitting, ledger without rows merges back to a single life, single segment single death,
     legacy data has no regrouping audit keys.

Same style as test_poll_perf.py: no pytest dependency, run directly with python test_death_flags.py;
test_* functions take no args and can also be collected by pytest.
"""
import json
import os
import sys
import tempfile

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)                      # import target_poll2 (module in same directory)
sys.path.insert(0, os.path.dirname(_HERE))     # from telemetry_capture import cleaner

from telemetry_capture import cleaner  # noqa: E402
import target_poll2 as tp2             # noqa: E402

ADDR = 0x7FF600000001
T0 = 1790000000.0
CHR_LF = chr(10)   # newline (avoid embedding escape literals in source)
DT = 0.02          # 50Hz synthetic step


# ---------------- Shared helpers ----------------

def make_cfg():
    """Isomorphic to cleaner.main()'s cfg (same as test_cleaner_window_phantom.make_cfg,
    plus [flags 2026-10-05] three-gate/pairing-window constants)."""
    return {"jump_dist": cleaner.JUMP_DIST, "jump_speed": cleaner.JUMP_SPEED,
            "bound": cleaner.BOUND, "origin_eps": cleaner.ORIGIN_EPS,
            "min_life": cleaner.MIN_LIFE, "min_move": cleaner.MIN_MOVE,
            "min_samples": cleaner.MIN_SAMPLES, "birth_gap": cleaner.BIRTH_GAP,
            "dead_gap": cleaner.DEAD_GAP, "phantom_ratio": cleaner.PHANTOM_RATIO,
            "phantom_speed": cleaner.PHANTOM_SPEED,
            "phantom_span_keep": cleaner.PHANTOM_SPAN_KEEP,
            "respawn2_speed": cleaner.RESPAWN2_SPEED,
            "respawn2_dist": cleaner.RESPAWN2_DIST,
            "lane_cos": cleaner.LANE_COS,
            "ambient_static_speed": cleaner.AMBIENT_STATIC_SPEED,
            "respawn2_static_dist": cleaner.RESPAWN2_STATIC_DIST,
            "epoch_window": None,
            "bad_streak_cut": cleaner.BAD_STREAK_CUT,
            "min_seg_dur": cleaner.MIN_SEG_DUR,
            "track_valid_ratio": cleaner.TRACK_VALID_RATIO,
            "track_min_segments": cleaner.TRACK_MIN_SEGMENTS,
            "death_pair_after": cleaner.DEATH_PAIR_AFTER}


def write_jsonl(path, frames, deaths=(), flag_reflection=None):
    """frames: [(t, [[addr,x,y,z,(hp,dc)],...]), ...]; deaths: [(t,addr,dc)]."""
    cm = {"ev": "clock_map", "t": T0}
    if flag_reflection:
        cm["flag_reflection"] = flag_reflection
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(cm) + "\n")
        for t, targets in frames:
            f.write(json.dumps({"ev": "frame", "t": t, "targets": targets}) + "\n")
        for t, addr, dc in deaths:
            f.write(json.dumps({"ev": "death", "t": t, "addr": addr, "dc": dc}) + "\n")


def clean_tmp(tmp_path, frames, deaths=(), epoch_window=None, name="synth"):
    path = os.path.join(tmp_path, name + ".jsonl")
    write_jsonl(path, frames, deaths)
    outdir = os.path.join(tmp_path, "out")
    cfg = make_cfg()
    cfg["epoch_window"] = epoch_window
    return cleaner.clean_file(path, outdir, cfg)


def run_frames(duration, pos_at, targets_at=None):
    """duration seconds, 50Hz frame stream; pos_at(t) → [x,y,z] or None (target absent in that frame)."""
    frames = []
    t = 0.0
    while t <= duration + 1e-9:
        ents = []
        p = pos_at(t)
        if p is not None:
            ents.append([ADDR, p[0], p[1], p[2]])
        if targets_at:
            ents.extend(targets_at(t))
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    return frames


# ---------------- A. Capture-side state machine ----------------

def test_sanitize_flags_gates():
    # hp: NaN/Inf/negative/out of range → None; normal values pass through
    assert tp2.sanitize_flags(float("nan"), 3) == (None, 3)
    assert tp2.sanitize_flags(float("inf"), 3) == (None, 3)
    assert tp2.sanitize_flags(-0.5, 3) == (None, 3)
    assert tp2.sanitize_flags(1e7, 3) == (None, 3)
    assert tp2.sanitize_flags(54.0, 3) == (54.0, 3)
    assert tp2.sanitize_flags(0.0, 3) == (0.0, 3)
    # dc: negative → None; read-failure None passes through
    assert tp2.sanitize_flags(1.0, -5) == (1.0, None)
    assert tp2.sanitize_flags(1.0, None) == (1.0, None)
    # [flags 2026-10-05c] dc upper-bound gate: float bit misalignment (1.0f=0x3F800000, 448.0f)
    # garbage read as i32 → None (untrusted freeze, evidenced by mini#2 corpus)
    assert tp2.sanitize_flags(1.0, 1065353216) == (1.0, None)
    assert tp2.sanitize_flags(1.0, 1135869952) == (1.0, None)
    assert tp2.sanitize_flags(1.0, 10 ** 6) == (1.0, 10 ** 6)      # within bound, allowed
    assert tp2.sanitize_flags(1.0, 10 ** 6 + 1) == (1.0, None)


def test_update_flag_state_dc_edge_primary():
    fs = {}
    # First-frame seeding: does not fire (prevents pre-attach stale value being taken as an edge)
    assert tp2.update_flag_state(fs, 1, 1.0, 137) == (1.0, 137, False)
    # Primary criterion: dc increment → death
    assert tp2.update_flag_state(fs, 1, 0.0, 138) == (0.0, 138, True)
    # hp staying 0 does not fire again (fired gate)
    assert tp2.update_flag_state(fs, 1, 0.0, 138) == (0.0, 138, False)
    # hp revival → re-arm
    assert tp2.update_flag_state(fs, 1, 1.0, 138) == (1.0, 138, False)
    # Single-frame hp 0 after respawn (transient) does not fire
    assert tp2.update_flag_state(fs, 1, 0.0, 138) == (0.0, 138, False)
    # 2nd consecutive frame hp=0: no dc increment, secondary criterion fires
    assert tp2.update_flag_state(fs, 1, 0.0, 138) == (0.0, 138, True)


def test_update_flag_state_dc_regression_drops():
    fs = {}
    tp2.update_flag_state(fs, 1, 1.0, 100)
    # dc regression + trusted hp = counter reset (map change/restart): reseed baseline, not a death
    assert tp2.update_flag_state(fs, 1, 1.0, 42) == (1.0, 42, False)
    assert fs[1][0] == 42
    # dc regression + untrusted hp (None) = freed-memory reread: discard all flags this frame, state frozen
    tp2.update_flag_state(fs, 1, 1.0, 50)
    assert tp2.update_flag_state(fs, 1, None, 7) == (None, None, False)
    assert fs[1][0] == 50
    # Restore to prev value: no regression, no edge
    assert tp2.update_flag_state(fs, 1, 1.0, 50) == (1.0, 50, False)
    # Flagless frame (read failure) leaves state unchanged
    assert tp2.update_flag_state(fs, 1, None, None) == (None, None, False)
    assert fs[1][0] == 50


def test_update_flag_state_dc_jump_rebaselines_not_fires():
    """1005 smoke-test phantom (pooled object discovered midway, dc 3→158): jump >1 reseeds, not a death."""
    fs = {}
    tp2.update_flag_state(fs, 1, 1.0, 3)
    assert tp2.update_flag_state(fs, 1, 1.0, 158) == (1.0, 158, False)
    assert fs[1][0] == 158
    # After reseeding, real deaths of the new identity fire as usual
    assert tp2.update_flag_state(fs, 1, 0.0, 159) == (0.0, 159, True)


def test_update_flag_state_first_frame_zero_primes_not_fires():
    fs = {}
    # Newly attached target with hp=0 on first frame: seed streak=1, does not fire
    assert tp2.update_flag_state(fs, 1, 0.0, 7) == (0.0, 7, False)
    # Still 0 on 2nd frame: secondary criterion holds
    assert tp2.update_flag_state(fs, 1, 0.0, 7) == (0.0, 7, True)


# ---------------- B. cleaner: death row authoritative boundary + three gates ----------------

def _moving(t):
    """300 u/s constant glide (> phantom speed cap 10, avoids phantom criterion)."""
    return [100.0 + 300.0 * t, 500.0, 100.0]


def _respawned(t):
    """Respawn position (+2000 u shift): distance from t≤2 track >2000 → respawn jump splits segment;
    |x|<8192 throughout, stays within scenario bounds."""
    return [2100.0 + 300.0 * t, 500.0, 100.0]


def test_death_row_authoritative_t_end():
    """life t_end takes the death row (authoritative); post-death origin residue/bad points no longer decide the boundary."""
    frames = run_frames(5.0, _moving)
    # From the death frame: 3 frames of origin residue + 2 out-of-bounds bad points (all coordinate garbage degraded to ordinary bad points)
    for k in range(3):
        frames.append((round(5.02 + k * DT, 6), [[ADDR, 0.0, 0.0, 0.0]]))
    frames.append((5.10, [[ADDR, float("nan"), 1e9, 0.0]]))
    frames.append((5.12, [[ADDR, float("nan"), 1e9, 0.0]]))
    deaths = [(5.0, ADDR, 1)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_auth_"), frames, deaths)
    assert src["deaths_source"] == "flag"
    assert src["n_death_events"] == 1 and src["n_death_events_unpaired"] == 0
    tm = src["rounds"][0]["targets"][0]
    assert len(tm["lives"]) == 1
    lv = tm["lives"][0]
    assert lv["t_end"] == 5.0, lv            # authoritative boundary = death row t
    assert lv["death_event"] is True
    # Reread points after t_end are trimmed: n = valid points within 5.0s (50Hz → 251 points)
    assert lv["n"] == 251, lv


def test_death_unpaired_during_gap_audited():
    """Death falls in a gap where the target is absent (no coordinate entries) and beyond the pairing window → unpaired audit;
    other life boundaries unaffected (keep coordinate derivation + death_event=False)."""
    def pos(t):
        if t < 2.0:
            return _moving(t)
        if t < 3.5:                       # target fully absent (out of view/missed capture)
            return None
        return _respawned(t)              # reappears: position jump splits segment
    frames = run_frames(4.0, pos)
    deaths = [(3.0, ADDR, 1)]             # death occurs mid absence gap
    src = clean_tmp(tempfile.mkdtemp(prefix="df_unp_"), frames, deaths)
    assert src["n_death_events"] == 1
    assert src["n_death_events_unpaired"] == 1
    tm = src["rounds"][0]["targets"][0]
    assert all(lv["death_event"] is False for lv in tm["lives"])


def test_gate1_single_bad_point_no_cut():
    """Gate 1 hysteresis: a single origin/bad point between valid points does not split the segment."""
    def pos(t):
        if abs(t - 2.0) < 1e-6:
            return [0.0, 0.0, 0.0]        # single origin point
        if abs(t - 3.0) < 1e-6:
            return [float("nan"), float("nan"), float("nan")]   # single-point NaN
        return _moving(t)
    frames = run_frames(4.0, pos)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_g1_"), frames)
    tm = src["rounds"][0]["targets"][0]
    assert tm["n_lives"] == 1, tm["lives"]       # old behavior: cut on a single point → 3 segments
    st = src["per_addr_cut_stats"]["0x7ff600000001"]
    assert st["origin_points"] == 1 and st["nan_or_bound_points"] == 1


def test_gate1_two_consecutive_bad_points_cut():
    """Gate 1 hysteresis: ≥2 consecutive bad points still split the segment (real deaths leave multi-frame residue; semantics preserved)."""
    def pos(t):
        if 2.0 <= t <= 2.04:
            return [0.0, 0.0, 0.0]        # 3 consecutive origin frames
        return _respawned(t)              # respawn jump (>2000 → cut)
    frames = run_frames(4.0, pos)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_g1b_"), frames)
    # 3 consecutive origin frames still split the segment; all-gone gap of 0.08s between segments > dead_gap also cuts the round, so count across rounds
    assert sum(tm["n_lives"] for r in src["rounds"]
               for tm in r["targets"]) == 2


def test_gate2_min_segment_duration():
    """Gate 2: micro-segments with duration <0.15s are discarded (old MIN_SAMPLES=3 at 50Hz would keep a 4-frame=0.06s segment)."""
    def pos(t):
        if 2.0 <= t <= 2.06:              # 4-frame=0.06s "flicker" segment (separated by respawn jump)
            return _respawned(t)
        if 2.08 <= t <= 2.16:             # consecutive bad points (segment split + separation)
            return [0.0, 0.0, 0.0]
        return _moving(t)
    frames = run_frames(4.0, pos)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_g2_"), frames)
    # Both main-track segments before/after are kept (round cut, counts not merged); the flicker micro-segment is discarded by gate 2
    assert sum(tm["n_lives"] for r in src["rounds"]
               for tm in r["targets"]) == 2
    assert src["discarded"]["short_segments"] == 1


def test_gate3_track_valid_ratio():
    """Gate 3: pooled ghost tracks with valid ratio <40% and ≥3 segments are discarded whole and logged for audit.
    Period 23 frames=0.46s: 9-frame valid segment (0.16s, passes gate 2) + 14 origin frames → ratio 39.1%."""
    def targets_at(t):
        out = []
        if int(round(t / DT)) % 23 < 9:
            out.append([0x7FF600000002, 2000.0 + 5.0 * t, 800.0, 100.0])
        else:
            out.append([0x7FF600000002, 0.0, 0.0, 0.0])
        return out
    frames = run_frames(30.0, _moving, targets_at)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_g3_"), frames)
    hex2 = "0x7ff600000002"
    assert hex2 in src["discarded"]["low_valid_tracks"], src["discarded"]
    info = src["discarded"]["low_valid_tracks"][hex2]
    assert info["valid_ratio"] < 0.40
    assert info["n_lives"] >= 3
    assert all(tm["addr"] != 0x7FF600000002
               for r in src["rounds"] for tm in r["targets"])


def test_legacy_file_without_deaths_unchanged():
    """Fallback path: no death rows → current coordinate-derived behavior, no new death_event/deaths_source semantics."""
    def pos(t):
        if 2.0 <= t <= 2.04:
            return [0.0, 0.0, 0.0]        # consecutive bad points split segment (current behavior)
        return _respawned(t)
    frames = run_frames(4.0, pos)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_leg_"), frames, deaths=())
    assert src["deaths_source"] == "coords"
    assert src["n_death_events"] == 0
    assert sum(tm["n_lives"] for r in src["rounds"]
               for tm in r["targets"]) == 2
    for r in src["rounds"]:
        for tm in r["targets"]:
            for lv in tm["lives"]:
                assert "death_event" not in lv    # old schema kept byte-for-byte
    assert "n_death_events_unpaired" in src   # additive metadata present but count is 0


def test_death_rows_respect_epoch_window():
    """With epoch_window window cut, death rows outside the window are filtered → falls back to coordinate path (consistent with fail-closed)."""
    frames = run_frames(4.0, _moving)
    deaths = [(1.0, ADDR, 1)]
    # Window [T0+2, T0+8] only contains frames with t≥2; death@1.0 is outside the window
    src = clean_tmp(tempfile.mkdtemp(prefix="df_win_"), frames, deaths,
                    epoch_window=(T0 + 2.0, T0 + 8.0))
    assert src["n_death_events"] == 0
    assert src["deaths_source"] == "coords"


def test_frame_hp_dc_columns_tolerated():
    """6-column frame entries (hp/dc columns) are consumed normally by the cleaner (only e[0..3] taken); fallback semantics don't blow up."""
    frames = []
    t = 0.0
    while t <= 2.0 + 1e-9:
        frames.append((round(t, 6), [[ADDR, 100.0 + 300.0 * t, 500.0, 100.0,
                                      54.0 if t < 1.0 else 0.0, 1]]))
        t = round(t + DT, 6)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_cols_"), frames)
    tm = src["rounds"][0]["targets"][0]
    assert tm["n_lives"] == 1
    assert src["deaths_source"] == "coords"   # no death rows → coordinate path


# ---------------- C. deaths_summary subtraction method ([flags 2026-10-05b]) ----------------

def test_dc_slot_deaths_trust_rule():
    f = cleaner.dc_slot_deaths
    # empty → None
    assert f([]) is None
    # clean +1 steps → trusted, deaths=diff
    r = f([(0.0, 0), (0.1, 1), (0.2, 2), (0.3, 3)])
    assert r["trusted"] and r["deaths"] == 3
    assert r["start_dc"] == 0 and r["end_dc"] == 3
    # constant → trusted, 0 deaths
    r = f([(0.0, 158), (1.0, 158)])
    assert r["trusted"] and r["deaths"] == 0
    # jump on the first step (dc 0→7) → clean-prefix=0, deaths=0, trusted=False
    r = f([(0.0, 0), (0.3, 126)])
    assert not r["trusted"] and r["deaths"] == 0 and r["prefix_only"]
    # mid-sequence jump → clean-prefix truncation: prefix still counted (ledger before rebind is trustworthy)
    r = f([(0.0, 5), (0.1, 6), (0.2, 7), (0.3, 19), (0.4, 572)])
    assert not r["trusted"] and r["prefix_only"]
    assert r["deaths"] == 2 and r["untrusted_from"] == 0.3
    # going backwards = counter reset/rebind → truncate
    r = f([(0.0, 10), (0.1, 11), (0.2, 3)])
    assert not r["trusted"] and r["deaths"] == 1 and r["prefix_only"]


def test_dc_slot_deaths_anomaly_resync():
    """[flags 2026-10-05c] Anomaly resync: ≥3 clean +1 steps after a bad step → retroactive trust.
    Empirical shape from mini#2 e020: observation gap of 11.2s, dc 9→19 (10 deaths accumulated during the gap),
    all 33 steps after the jump are +1 — the jump delta is counted retroactively."""
    f = cleaner.dc_slot_deaths
    # jump + retroactive: deaths = jump delta + post-jump +1 steps
    r = f([(0.0, 9), (11.2, 19), (11.3, 20), (11.4, 21), (11.5, 22)])
    assert r["trusted"] and r["deaths"] == 13, r     # 10 (gap) + 3
    assert not r["prefix_only"]
    # drop resync (empirical shape from 1wall/TF180): carryover base drops to 0, then clean climb for the whole round
    r = f([(0.0, 202), (0.5, 0), (0.6, 1), (0.7, 2), (0.8, 3)])
    assert r["trusted"] and r["deaths"] == 3, r      # negative reset delta not counted
    # insufficient post-jump run (<3) → conservative truncation
    r = f([(0.0, 0), (0.1, 10), (0.2, 11), (0.3, 12)])
    assert not r["trusted"] and r["deaths"] == 0
    # trailing jump with no lookahead observations → truncate
    r = f([(0.0, 9), (5.0, 19)])
    assert not r["trusted"] and r["deaths"] == 0
    # phantom zero-revival (constraint: smoke1 dc=158 must not be revived and counted in any round):
    # frozen after jump (run 0) → truncate to 0; constant sequence → 0
    r = f([(0.0, 0), (0.1, 158), (0.2, 158), (0.3, 158)])
    assert not r["trusted"] and r["deaths"] == 0
    r = f([(0.0, 158), (1.0, 158)])
    assert r["trusted"] and r["deaths"] == 0
    # smoke2 0→126 jump on first step, no successors → 0
    r = f([(0.0, 0), (0.3, 126)])
    assert not r["trusted"] and r["deaths"] == 0
    # triple shape (empirical from TF180/200%#1): carryover base → garbage spike → drop to 0 →
    # clean climb for the whole round. Garbage spike lookahead (hits a backwards step) fails → skip frozen zone; the drop-to-0
    # backwards resync recovers the climb segment; carryover prefix (different identity) not counted.
    r = f([(0.0, 108), (0.1, 572), (0.2, 0), (0.3, 1), (0.4, 2),
           (0.5, 3), (0.6, 3), (0.7, 4)])
    assert not r["trusted"] and r["deaths"] == 4, r   # climb segment 4, spike prefix not counted
    # both bad steps fail (garbage slot) → 0
    r = f([(0.0, 199), (0.1, 100), (0.2, 20)])
    assert not r["trusted"] and r["deaths"] == 0


def test_sanitize_dc_max_in_dc_obs():
    """Cleaner-side DC_MAX: ledger discards over-limit observations (frame entries and flag rows share the same gate)."""
    A, B = 0x7FF600000001, 0x7FF600000002
    frames = []
    t = 0.0
    while t <= 3.0 + 1e-9:
        ents = []
        # A: normal +1 sequence, 1 garbage frame midway dc=1065353216 (should be discarded, ledger unbroken)
        dcv = int(t * 10)
        if abs(t - 1.5) < 1e-6:
            dcv = 1065353216
        ents.append([A, 100.0 + 300.0 * t, 500.0, 100.0, 54.0, dcv])
        # B: all garbage dc (>DC_MAX) → slot has no ledger
        ents.append([B, 2000.0, 800.0, 100.0, 54.0, 1135869952])
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_dcmax_"), frames)
    ds = src["deaths_summary"]
    sa = ds["slots"]["0x%x" % A]
    assert sa["trusted"] and sa["deaths"] == 30, sa   # steps continuous after removing garbage frame
    assert "0x%x" % B not in ds["slots"]               # all-garbage slot has no ledger


def test_deaths_summary_subtraction_end_to_end():
    """Subtraction method: per-slot deaths = dc diff between round window start/end; jumping slots are untrusted and excluded from total;
    sampling holes (flag-row backfill/sparse entries) don't affect the diff."""
    A, B, C = 0x7FF600000001, 0x7FF600000002, 0x7FF600000003
    frames, deaths = [], []
    t = 0.0
    dc_a = 0
    while t <= 10.0 + 1e-9:
        ents = []
        if t >= 0.5:   # slot A: 300u/s glide + 1 death per second (dc 0→10, with a 2s observation hole)
            ents.append([A, 100.0 + 300.0 * t, 500.0, 100.0, 54.0, dc_a])
        if t >= 0.5 and abs((t * 50) % 25) < 1e-6:
            pass
        ents.append([B, 2000.0 + t, 800.0, 100.0, 54.0, 0])   # constant dc=0
        # slot C: sparse in-window residue (all-origin coords), dc jump (single 0→7 jump), untrusted
        if 1.0 <= t <= 1.3:
            ents.append([C, 0.0, 0.0, 0.0, 0.0, 7 if t >= 1.2 else 0])
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    for k in range(10):   # 10 death rows (only as life boundaries, not counted in total)
        deaths.append((1.0 + k, A, k + 1))
    # slot A dc sequence: dc_a +1 in sync with death rows (simulates dc advancing in-game)
    frames2 = []
    for t2, ents2 in frames:
        e2 = []
        for e in ents2:
            if e[0] == A:
                k = min(10, max(0, int(t2 - 1.0) + 1)) if t2 >= 1.0 else 0
                e = [A, e[1], e[2], e[3], 54.0, k]
            e2.append(e)
        frames2.append((t2, e2))
    src = clean_tmp(tempfile.mkdtemp(prefix="df_sum_"), frames2, deaths)
    ds = src["deaths_summary"]
    assert ds["method"] == "dc_subtraction"
    hexa, hexb, hexc = "0x%x" % A, "0x%x" % B, "0x%x" % C
    sa = ds["slots"][hexa]
    assert sa["trusted"] and sa["deaths"] == 10, sa   # 0→10, immune to holes
    assert ds["slots"][hexb]["deaths"] == 0            # constant 0: trusted, 0 deaths
    assert not ds["slots"][hexc]["trusted"]            # jumping slot: clean-prefix=0
    assert ds["slots"][hexc]["deaths"] == 0
    assert ds["total"] == 10
    assert src["deaths_total"] == 10


def test_deaths_summary_absent_for_legacy_file():
    """Old files (no dc observations) don't write the deaths_summary key — 54075 current behavior unchanged."""
    frames = run_frames(3.0, _moving)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_nosum_"), frames)
    assert "deaths_summary" not in src
    assert "deaths_total" not in src


def test_flag_rows_fill_dc_holes():
    """ev=="flag" rows (dc re-capture for frames with absent coordinates) enter the subtraction ledger:
    dc diffs during periods when the entry is absent are still counted (acceptance surface of the coverage fix)."""
    A = 0x7FF600000001
    frames, flags = [], []
    t = 0.0

    def ndead(tt):          # one death per 1s: dc=k after t≥k (self-consistent ledger)
        return int(tt) if tt >= 1.0 else 0

    while t <= 6.0 + 1e-9:
        if 2.0 < t < 4.0:
            # target fully absent (out of view): poller emits flag rows to fill dc observations
            if abs((t * 50) % 25) < 1e-6:      # one flag row every 0.5s
                flags.append((round(t, 6), A, ndead(t)))
        else:
            frames.append((round(t, 6), [[A, 100.0 + 300.0 * t, 500.0, 100.0,
                                          54.0, ndead(t)]]))
        t = round(t + DT, 6)
    path = os.path.join(tempfile.mkdtemp(prefix="df_flag_"), "synth.jsonl")
    write_jsonl(path, frames,
                deaths=[(k, A, k) for k in range(1, 7)])
    with open(path, "a", encoding="utf-8") as f:
        for t2, a, d2 in flags:
            f.write(json.dumps({"ev": "flag", "t": t2, "addr": a,
                                "hp": 54.0, "dc": d2}) + CHR_LF)
    outdir = os.path.join(os.path.dirname(path), "out")
    cfg = make_cfg()
    src = cleaner.clean_file(path, outdir, cfg)
    ds = src["deaths_summary"]
    info = ds["slots"]["0x%x" % A]
    # entries fully absent in t∈(2,4), flag rows re-capture: diff still counts all 6 deaths (hole-immune)
    assert info["trusted"] and info["deaths"] == 6, info
    assert ds["total"] == 6


# ---------------- D. [lives 2026-10-05d] death-ledger-driven life window reorganization ----------------

def _frames_dc(duration, addrs):
    """Synthesize a 6-column frame stream (hp/dc complete, for the death ledger).

    addrs: {addr: (pos_at, dc_at, first_t)}; pos_at(t)→[x,y,z] or None (absent),
    dc_at(t)→int (ledger observation); frames with t < first_t do not contain that addr entry."""
    frames = []
    t = 0.0
    while t <= duration + 1e-9:
        ents = []
        for a, (pos_at, dc_at, first_t) in sorted(addrs.items()):
            if t < first_t - 1e-9:
                continue
            p = pos_at(t)
            if p is not None:
                ents.append([a, p[0], p[1], p[2], 54.0, dc_at(t)])
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    return frames


def _tm_of(src, addr):
    for r in src["rounds"]:
        for tm in r["targets"]:
            if tm["addr"] == addr:
                return tm
    raise AssertionError("target not found: 0x%x" % addr)


def test_reorg_segments_merge_into_lives():
    """Multi-segment merge + end-of-round survival: coordinate fragments between adjacent deaths (shredded by bad-point streaks) merge back into
    one life, authoritative t_end = death time; round end without death = survival (death_event=False)."""
    A = ADDR

    def pos(t):
        if t <= 2.0:
            return [100.0 + 300.0 * t, 500.0, 100.0]
        if 2.6 <= t <= 2.64 or 3.0 <= t <= 3.04:
            return [0.0, 0.0, 0.0]        # consecutive origin streak → coordinate fragment split
        if t <= 4.0:
            return [2100.0 + 300.0 * t, 500.0, 100.0]   # respawn jump (>2000 cut)
        if t <= 5.0:
            return [4100.0 + 300.0 * t, 500.0, 100.0]   # second respawn → end-of-round survival segment
        return None

    def dc(t):
        return 0 if t < 2.0 else (1 if t < 4.0 else 2)

    frames = _frames_dc(5.0, {A: (pos, dc, 0.0)})
    deaths = [(2.0, A, 1), (4.0, A, 2)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_rg_"), frames, deaths)
    assert src["deaths_source"] == "flag"
    assert src["n_death_events_unpaired"] == 0
    assert src["reorg_audit"]["mode"] == "full"
    assert src["reorg_audit"]["ok"] is True
    tm = _tm_of(src, A)
    # coordinate-split view gives 5 segments (0~2 / 2.02~2.58 / 2.66~2.98 / 3.06~4.0 / 4.02~5.0);
    # after reorg 3 lives: the three fragments between two deaths merge into one + end-of-round survival.
    assert tm["n_lives"] == 3, tm["lives"]
    lv0, lv1, lv2 = tm["lives"]
    assert lv0["t_end"] == 2.0 and lv0["death_event"] is True
    assert lv1["t_start"] == 2.02 and lv1["t_end"] == 4.0
    assert lv1["death_event"] is True
    assert lv2["t_start"] == 4.02 and lv2["t_end"] == 5.0   # natural coordinate end
    assert lv2["death_event"] is False
    st = src["per_addr_cut_stats"]["0x%x" % A]
    assert st["death_rows"] == 2 and st["reorg_deaths_bound"] == 2
    assert st["reorg_lives"] == 3 and st["reorg_ok"] is True
    assert st["split_segments"] == 5                       # gate 3 metric: segment count before reorg


def test_reorg_carryover_rejected_in_window_mode():
    """Round-start carryover screening (window-cut mode, [carryover v2 2026-10-09] stats-anchor criterion, production
    geometry): window lo = this round's stats anchor − 10s lead pad; carryover deaths closed before the anchor (previous round's tail)
    are not boundaries; mid-round deaths closed after the anchor (incl. new identity after rebind respawn) are all kept; in full-file mode
    the same row is a boundary as usual."""
    A, B = 0x7FF600000001, 0x7FF600000002

    def pos_a(t):
        if t < 2.0:
            return [100.0 + 300.0 * t, 500.0, 100.0]   # carryover identity (previous round's tail)
        return [3000.0 + 300.0 * t, 500.0, 100.0]      # rebind respawn (>2000 jump)

    def dc_a(t):
        if t < 1.0:
            return 0
        if t < 2.0:
            return 1     # carryover identity death @1.0 (ledger closed at rebind @2.0)
        if t < 5.0:
            return 0     # rebind reset @2.0 (this round starts); mid-round deaths @5.0/5.5/6.0
        if t < 5.5:
            return 1
        if t < 6.0:
            return 2
        return 3

    def pos_b(t):
        return [3000.0 + 300.0 * (t - 3.5), 900.0, 100.0]

    def dc_b(t):
        return 0 if t < 4.6 else 1

    frames = _frames_dc(6.5, {A: (pos_a, dc_a, 0.0), B: (pos_b, dc_b, 3.5)})
    deaths = [(1.0, A, 1), (5.0, A, 1), (5.5, A, 2), (6.0, A, 3), (4.6, B, 1)]
    # Production window-cut geometry: stats anchor = round start (source-relative 3.0), window lo = anchor − 10 lead pad →
    # (T0-7, T0+7); carryover anchor converted back to source-relative t = -7+10 = 3.0.
    src = clean_tmp(tempfile.mkdtemp(prefix="df_cow_"), frames, deaths,
                    epoch_window=(T0 - 7.0, T0 + 7.0))
    assert src["deaths_source"] == "flag"
    # v2 anchor = stats anchor 3.0 (spawn_wave key name kept, semantics = stats anchor)
    assert src["reorg_audit"]["spawn_wave"] == 3.0
    assert src["reorg_audit"]["carryover_rule"] == 2
    assert src["reorg_audit"]["mode"] == "window"
    assert src["n_death_rows_rejected_carryover"] == 1
    assert src["reorg_audit"]["ok"] is True
    tmA, tmB = _tm_of(src, A), _tm_of(src, B)
    # A: carryover death @1.0 screened out → 3 boundaries → 4 lives (incl. head merge + end-of-round survival)
    assert tmA["n_lives"] == 4, tmA["lives"]
    assert sum(1 for l in tmA["lives"] if l["death_event"]) == 3
    assert tmA["lives"][0]["t_start"] == 0.0 and tmA["lives"][0]["t_end"] == 5.0
    assert tmB["n_lives"] == 2
    assert sum(1 for l in tmB["lives"] if l["death_event"]) == 1

    # Full-file mode (no epoch window): no anchor, no carryover screening, @1.0 is a boundary as usual
    src2 = clean_tmp(tempfile.mkdtemp(prefix="df_cof_"), frames, deaths)
    assert src2["reorg_audit"]["mode"] == "full"
    assert src2["reorg_audit"]["spawn_wave"] is None
    assert src2["reorg_audit"]["carryover_rule"] == 2
    assert src2["n_death_rows_rejected_carryover"] == 0
    tmA2 = _tm_of(src2, A)
    assert tmA2["n_lives"] == 5
    assert tmA2["lives"][0]["t_end"] == 1.0 and tmA2["lives"][0]["death_event"] is True


def test_reorg_unbacked_row_rejected():
    """No-step artifact screening: rows whose dc never stepped (e.g. dc=0 re-read during rebind transient) are not boundaries, go to audit;
    ledger vouches 'never died' → all coordinate segments merge into a single life."""
    A = ADDR
    frames = _frames_dc(4.0, {A: (lambda t: [100.0 + 300.0 * t, 500.0, 100.0],
                                        lambda t: 0, 0.0)})
    deaths = [(1.0, A, 0)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_ub_"), frames, deaths)
    assert src["n_death_rows_rejected_unbacked"] == 1
    assert src["n_death_events_unpaired"] == 0
    tm = _tm_of(src, A)
    assert tm["n_lives"] == 1
    assert all(l["death_event"] is False for l in tm["lives"])
    st = src["per_addr_cut_stats"]["0x%x" % A]
    assert st["death_rows_rejected_unbacked"] == 1
    assert st["reorg_deaths_ledger"] == 0 and st["reorg_ok"] is True


def test_reorg_no_evidence_addr_falls_back_to_coordinate_cuts():
    """Addr without deaths falls back to coordinate split: an addr with no rows and no dc ledger (legacy 4-column entries)
    keeps split_track segment shape (no merge); neighbor addr with a ledger reorganizes as usual (drives flag_path)."""
    A, X = 0x7FF600000001, 0x7FF600000002
    frames = []
    t = 0.0
    while t <= 4.0 + 1e-9:
        ents = [[A, 100.0 + 300.0 * t, 500.0, 100.0, 54.0, 1 if t >= 2.0 else 0]]
        if 2.0 <= t <= 2.04:
            x = [0.0, 0.0, 0.0]                    # consecutive origin → coordinate segment split
        else:
            x = [5000.0 + 50.0 * t, 800.0, 100.0]  # 50 u/s glide (avoids ghost criterion)
        ents.append([X, x[0], x[1], x[2]])         # 4 columns: no dc observation
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    deaths = [(2.0, A, 1)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_fb_"), frames, deaths)
    stX = src["per_addr_cut_stats"]["0x%x" % X]
    assert stX.get("reorg_fallback") is True
    assert "reorg_ok" not in stX
    tmX = _tm_of(src, X)
    assert tmX["n_lives"] == 2, tmX["lives"]        # coordinate split kept as-is
    tmA = _tm_of(src, A)
    assert tmA["n_lives"] == 2                      # A: 1 death + end-of-round survival


def test_reorg_never_died_addr_merges_to_single_life():
    """Addr with a ledger but no death rows (ledger vouches never died): all coordinate fragments merge into a single life."""
    A, X = 0x7FF600000001, 0x7FF600000002

    def pos(t):
        if 2.0 <= t <= 2.04:
            return [0.0, 0.0, 0.0]
        return [100.0 + 300.0 * t, 500.0, 100.0]

    frames = _frames_dc(4.0, {A: (pos, lambda t: 0, 0.0)})
    # X: drives flag_path (has rows and ledger); A: no rows, ledger constant 0 → merge into single life
    frames2 = []
    for t, ents in frames:
        ents2 = list(ents)
        ents2.append([X, 3000.0 + 300.0 * t, 700.0, 100.0, 54.0,
                      1 if t >= 3.0 else 0])
        frames2.append((t, ents2))
    src = clean_tmp(tempfile.mkdtemp(prefix="df_nd_"), frames2,
                    deaths=[(3.0, X, 1)])
    tmA = _tm_of(src, A)
    assert tmA["n_lives"] == 1, tmA["lives"]
    assert tmA["lives"][0]["death_event"] is False
    stA = src["per_addr_cut_stats"]["0x%x" % A]
    assert stA["death_rows"] == 0 and stA["reorg_lives"] == 1
    assert stA["reorg_deaths_ledger"] == 0 and stA["reorg_ok"] is True


def test_reorg_single_segment_single_death():
    """Single segment single death: one life, authoritative t_end = death time, death_event=True, no end-of-round segment."""
    A = ADDR
    frames = _frames_dc(2.0, {A: (lambda t: [100.0 + 300.0 * t, 500.0, 100.0],
                                        lambda t: 0 if t < 2.0 else 1, 0.0)})
    src = clean_tmp(tempfile.mkdtemp(prefix="df_ss_"), frames,
                    deaths=[(2.0, A, 1)])
    tm = _tm_of(src, A)
    assert tm["n_lives"] == 1, tm["lives"]
    assert tm["lives"][0]["t_end"] == 2.0
    assert tm["lives"][0]["death_event"] is True
    assert tm["lives"][0]["n"] == 101               # all valid points over 0~2.0s


def test_legacy_file_has_no_reorg_audit():
    """Legacy data (no death rows) zero drift: no reorg audit keys written (schema kept byte-for-byte)."""
    frames = run_frames(3.0, _moving)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_lga_"), frames, deaths=())
    assert "reorg_audit" not in src
    assert "n_death_rows_rejected_unbacked" not in src
    assert "n_death_rows_rejected_carryover" not in src
    for st in src["per_addr_cut_stats"].values():
        assert "reorg_ok" not in st and "reorg_fallback" not in st
        assert "split_segments" in st               # additive: gate 3 metric field


# ---------------- E. [carryover v2 2026-10-09] Sixshot family collapse regression ----------------

def _piecewise_dc(events):
    """events: [(t, dc_after)] in ascending time → dc_at(t) step function."""
    def dc(t):
        value = 0
        for et, v in events:
            if t >= et - 1e-9:
                value = v
        return value
    return dc


def test_static_respawn_no_carryover_collapse():
    """Sixshot-style static continuous respawn (v2 main regression): 6 static slots with consecutive mid-round kills (dc climbs within
    the same identity, real-corpus shape), one of which rebinds once mid-round (step drop + resync new identity segment, keeps
    climbing after rebind); plus a junk slot that drops steps mid-round and only resyncs at round end (poison source of the old global wave rule
    -- it dragged wave to 60, wrongly rejecting all in-window deaths en masse and collapsing into a single life). Under the v2 stats-anchor criterion
    : deaths closed after the anchor are all kept, no collapse."""
    base = 0x7FF600000001
    addrs = {}
    deaths = []
    # 5 normal slots: spawn at 10.0 (=stats anchor), three consecutive kills from 12+i (dc climbs 1/2/3)
    for i in (0, 1, 3, 4, 5):
        a = base + i
        t1 = 12.0 + i
        addrs[a] = (
            lambda t, i=i: [2000.0 + 300.0 * i, 500.0, 100.0],
            _piecewise_dc([(t1, 1), (t1 + 1.0, 2), (t1 + 2.0, 3)]),
            10.0,
        )
        deaths += [(t1, a, 1), (t1 + 1.0, a, 2), (t1 + 2.0, a, 3)]
    # Third slot: rebind mid-round after three kills (dc drops to 0, +1 x3 resync), then three more kills after rebind
    a3 = base + 2
    addrs[a3] = (
        lambda t: [2000.0 + 300.0 * 2, 500.0, 100.0],
        _piecewise_dc([(14.0, 1), (14.2, 2), (14.4, 3), (15.0, 0),
                       (15.2, 1), (15.4, 2), (15.6, 3),
                       (16.0, 4), (16.2, 5), (16.4, 6)]),
        10.0,
    )
    deaths += [(14.0, a3, 1), (14.2, a3, 2), (14.4, a3, 3),
               (15.2, a3, 1), (15.4, a3, 2), (15.6, a3, 3),
               (16.0, a3, 4), (16.2, a3, 5), (16.4, a3, 6)]
    # Junk slot: step drop at 55, drop to 0 at 60, three +1 resyncs at 68~69.5 -- under the old rule wave=60,
    # all in-window deaths (<60) wrongly rejected en masse (source of this test's 'collapse negative sample')
    g = base + 6
    addrs[g] = (
        lambda t: [6000.0, 800.0, 100.0],
        _piecewise_dc([(55.0, 1), (60.0, 0), (68.0, 1), (69.0, 2), (69.5, 3)]),
        10.0,
    )
    deaths += [(55.0, g, 1), (68.0, g, 1), (69.0, g, 2), (69.5, g, 3)]

    frames = _frames_dc(70.0, addrs)
    src = clean_tmp(tempfile.mkdtemp(prefix="df_six_"), frames, deaths,
                    epoch_window=(T0 + 0.0, T0 + 70.0))

    assert src["reorg_audit"]["mode"] == "window"
    assert src["reorg_audit"]["carryover_rule"] == 2
    assert src["reorg_audit"]["spawn_wave"] == 10.0      # stats anchor
    assert src["n_death_rows_rejected_carryover"] == 0   # collapse gone
    assert src["n_death_rows_rejected_unbacked"] == 0
    assert src["reorg_audit"]["ok"] is True
    # Per slot lives = death count + alive at round end; each death boundary has a death_event
    for i in (0, 1, 3, 4, 5):
        tm = _tm_of(src, base + i)
        assert tm["n_lives"] == 4, (base + i, tm["lives"])
        assert sum(1 for l in tm["lives"] if l["death_event"]) == 3
    tm3 = _tm_of(src, a3)
    assert tm3["n_lives"] == 10, tm3["lives"]
    assert sum(1 for l in tm3["lives"] if l["death_event"]) == 9
    assert src["survivor_check"]["status"] == "ok"


def test_survivor_check_floor():
    """Survivor sanity floor: D≥10 and L<0.5D → collapsed+cause; low-kill rounds
    (D<10) and healthy rounds → ok (fail-open, annotate only, don't block)."""
    A = ADDR

    def synth(deaths_n, rows_n):
        step = 0.2
        events = [(round(step * k, 3), k) for k in range(1, deaths_n + 1)]
        duration = round(step * deaths_n + 0.5, 3)
        frames = _frames_dc(duration, {A: (
            lambda t: [100.0 + 300.0 * t, 500.0, 100.0], _piecewise_dc(events), 0.0)})
        rows = [(t, A, dc) for (t, dc) in events[:rows_n]]
        return clean_tmp(tempfile.mkdtemp(prefix="df_sur_"), frames, rows)

    src = synth(deaths_n=30, rows_n=2)
    check = src["survivor_check"]
    assert check["status"] == "collapsed"
    assert check["cause"] == "cleaner_life_starvation"
    assert check["ledger_deaths"] == 30 and check["death_event_lives"] == 2

    src = synth(deaths_n=8, rows_n=2)          # low-kill round: D<10 does not trigger
    assert src["survivor_check"]["status"] == "ok"
    assert src["survivor_check"]["cause"] == ""

    src = synth(deaths_n=30, rows_n=28)        # healthy round
    assert src["survivor_check"]["status"] == "ok"
    assert src["survivor_check"]["death_event_lives"] == 28


def test_blind_window_unresolved_jump_audit():
    """[fix 2026-10-09] Blind window records losses honestly: resync jump carries multiple deaths, rows hit only 1 →
    unresolved=weight−hit count, cause=capture_blind_window; no boundaries minted (lives only
    contain row-backed boundaries)."""
    A, X = 0x7FF600000001, 0x7FF600000002
    # A: +1@2.0 → drops to 0@4.0 (rebind, blind window starts: dc silent) → first recovered frame @6.0 reads directly
    # dc=3 (jump 0→3 weight 3 = 3 deaths accumulated during blind window) → +1 run triggers resync; only
    # 1 row (6.0, A, 3) hits the jump step. X: drives flag_path (has rows and ledger).
    frames = []
    t = 0.0
    while t <= 8.0 + 1e-9:
        dc_a = 0
        if 2.0 <= t < 4.0:
            dc_a = 1
        elif t >= 6.0 - 1e-9:
            dc_a = 3 + round((t - 6.0) / DT)   # +1 run after jump (resync precondition)
        ents = [[A, 100.0 + 300.0 * t, 500.0, 100.0, 54.0, dc_a]]
        ents.append([X, 3000.0 + 300.0 * t, 700.0, 100.0, 54.0,
                     1 if t >= 3.0 else 0])
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    deaths = [(2.0, A, 1), (6.0, A, 3), (3.0, X, 1)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_bw_"), frames, deaths,
                    epoch_window=(T0 - 7.0, T0 + 7.0))   # anchor = 3.0
    stA = src["per_addr_cut_stats"]["0x%x" % A]
    assert stA["deaths_unresolved_jump"] == 2, stA   # jump weight 3 − hit rows 1
    assert src["n_deaths_unresolved_jump"] == 2
    check = src["survivor_check"]
    assert check["cause"] == "capture_blind_window", check
    assert check["deaths_unresolved_jump"] == 2
    tmA = _tm_of(src, A)
    de = sum(1 for lv in tmA["lives"] if lv["death_event"] is True)
    assert de == 2                                   # only write row-backed boundaries, no fabrication


def test_survivor_blind_window_priority_over_collapse():
    """Jump residual and collapse both present → cause takes capture_blind_window (priority)."""
    A, X = 0x7FF600000001, 0x7FF600000002
    # A: after climbing 24 steps, blind window @5.0 (dc silent 0), recovers @6.0 reading 0→27 (jump weight 27,
    # rows hit only 1 at the jump) → +1 run resync; D≫L and residual>0 → collapsed + blind window takes priority.
    frames = []
    t = 0.0
    step = 0.2
    while t <= 7.0 + 1e-9:
        dc_a = 0
        if 5.0 <= t < 6.0 - 1e-9:
            dc_a = 0                       # blind window: dc silent
        elif t >= 6.0 - 1e-9:
            dc_a = 27 + round((t - 6.0) / DT)
        else:
            dc_a = int(round((t - 0.2) / step)) if t >= step else 0
        ents = [[A, 100.0 + 300.0 * t, 500.0, 100.0, 54.0, dc_a]]
        ents.append([X, 3000.0 + 300.0 * t, 700.0, 100.0, 54.0,
                     1 if t >= 3.0 else 0])
        frames.append((round(t, 6), ents))
        t = round(t + DT, 6)
    rows = [(0.2, A, 1), (0.4, A, 2), (6.0, A, 27), (3.0, X, 1)]
    src = clean_tmp(tempfile.mkdtemp(prefix="df_bp_"), frames, rows,
                    epoch_window=(T0 - 7.0, T0 + 7.0))
    check = src["survivor_check"]
    assert check["status"] == "collapsed"
    assert check["cause"] == "capture_blind_window"
    assert check["deaths_unresolved_jump"] > 0


def main():
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    for fn in fns:
        fn()
        print("[PASS] %s" % fn.__name__)
    print("[done] %d tests all passed" % len(fns))


if __name__ == "__main__":
    main()
