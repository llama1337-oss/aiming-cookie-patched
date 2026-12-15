# -*- coding: utf-8 -*-
"""Unit tests for the quantile cluster gate under merge_channels click_geom (pure logic).

[fix 2026-10-19] High fire-rate + instant respawn-on-kill scenarios (1w1ts Advanced, e0d6721b 1019 bug report case)
have the median polluted by miss clicks/target respawns while the anchor is healthy; add a cluster gate fallback at the click_geom level:
share_lt_3deg ≥ CLICK_SHARE3_MIN ⇒ grade=click_geom_cluster (not silent).
All numbers are taken from the three rounds' real receipts in that case and existing negative controls (2156 R3 wrong anchor, garbage death stream).
"""
from telemetry_capture import merge_channels as mc


def _check(n, median, share3=None, share1=None):
    out = {"n": n, "median_deg": median}
    if share3 is not None:
        out["share_lt_3deg"] = share3
    if share1 is not None:
        out["share_lt_1deg"] = share1
    return out


# ---------------- Real case: e0d6721b 1019, three rounds (1w1ts Advanced) ----------------

def test_cluster_gate_passes_e0d6721b_three_cuts():
    # cut-run993/994/995: median 17.6/16.7/18.0°, <3° share 0.32/0.31/0.21
    # (xcorr deviation 1ms, score 72/72, click→death median 3.7ms = anchor healthy)
    for share3 in (0.32, 0.31, 0.21):
        assert mc._click_geom_grade(
            _check(72, 17.6, share3=share3), True) == "click_geom_cluster"


def test_cluster_gate_minimum_sample_just_above_threshold():
    # 0.21 is the smallest empirical sample in the case: the 0.15 floor leaves 0.06 margin; exactly at the threshold also passes
    assert mc._click_geom_grade(
        _check(72, 18.0, share3=mc.CLICK_SHARE3_MIN), True) == "click_geom_cluster"


# ---------------- Negative controls do not regress ----------------

def test_cluster_gate_rejects_wrong_anchor_negative_control():
    # 2156 R3 wrong anchor ±1.125s: median 34~44°, <10° share 3~10% ⇒ <3°≈0
    assert mc._click_geom_grade(_check(72, 34.3, share3=0.02), True) is None


def test_cluster_gate_rejects_garbage_death_stream():
    # Garbage death stream 37°+
    assert mc._click_geom_grade(_check(72, 37.0, share3=0.0), True) is None


def test_cluster_gate_rejects_virtual_screen_domain_offset():
    # Virtual-screen domain misalignment: angular error near-uniform, 3°/180°≈2%
    assert mc._click_geom_grade(_check(72, 88.0, share3=0.02), True) is None


# ---------------- Original median gate path has zero drift ----------------

def test_median_gate_unchanged():
    # 0901 validation round shape: median 0.233°/<1° share 98% ⇒ original grade click_geom
    assert mc._click_geom_grade(
        _check(118, 0.233, share3=0.98), True) == "click_geom"


def test_median_gate_still_rejects_when_share_missing():
    # Old schema check has no share key: only the median gate runs, behavior same as before the fix
    assert mc._click_geom_grade(_check(72, 17.6), True) is None
    assert mc._click_geom_grade(_check(72, 0.4), True) == "click_geom"


def test_gates_still_require_semantics_and_n_and_median():
    assert mc._click_geom_grade(_check(72, 0.4, share3=0.9), False) is None
    assert mc._click_geom_grade(
        _check(mc.CLICK_CHECK_MIN_N - 1, 0.4, share3=0.9), True) is None
    assert mc._click_geom_grade(_check(72, None, share3=0.9), True) is None
    assert mc._click_geom_grade(None, True) is None


# ---------------- Rejection detail recorded ----------------

def test_reject_causes_detail_records_share3():
    # When rejected for median over limit and insufficient cluster share, detail carries check_share_lt_3deg for triage
    causes, detail = mc._reject_causes(
        _check(72, 34.3, share3=0.02),
        {"n": 73, "median_deg": 34.0, "share_lt_10deg": 0.1},
        True, {}, 1.125, round_verdicts=None, verdict_reuse=None, game_fp=None)
    assert "click_geom_median_above_max" in causes
    assert detail["check_share_lt_3deg"] == 0.02
    assert detail["check_median_deg"] == 34.3
