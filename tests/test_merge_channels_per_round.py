# -*- coding: utf-8 -*-
"""merge_channels per-round partial acceptance check unit tests (pure logic).

[fix 2026-10-04] With session-level dual attach, each round fails closed independently: rounds that passed acceptance write the sidecar, dirty rounds get
alignment_rejected. This covers the threshold behavior of the per-round criterion function _per_round_aim_verdicts.
"""
import pytest

from telemetry_capture import merge_channels as mc


def pr(round_no, n, median, share10):
    return {
        "round": round_no,
        "n": n,
        "median_deg": median,
        "share_lt_5deg": max(0.0, share10 - 0.2),
        "share_lt_10deg": share10,
    }


def test_per_round_accepts_clean_round():
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(1, 12, 1.2, 0.8)]})
    assert verdicts == {"1": True}


def test_per_round_rejects_dirty_round():
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(2, 39, 26.6, 0.256)]})
    assert verdicts == {"2": False}


def test_per_round_partial_mix_picks_clean_only():
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(1, 12, 1.2, 0.8), pr(2, 39, 26.6, 0.256)]})
    assert verdicts == {"1": True, "2": False}


def test_per_round_n_gate_rejects_tiny_sample():
    # n < PER_ROUND_MIN_N: a single-sample coincidence cannot serve as acceptance evidence.
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(1, mc.PER_ROUND_MIN_N - 1, 0.2, 1.0)]})
    assert verdicts == {"1": False}


def test_per_round_share_gate_rejects_split_distribution():
    # Median passes but <10° share is insufficient (half the samples fully collapse) ⇒ reject.
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(1, 8, 3.0, 0.49)]})
    assert verdicts == {"1": False}


def test_per_round_median_gate_rejects_elevated_median():
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [pr(1, 3, mc.AIM_MEDIAN_MAX_DEG + 0.1, 0.667)]})
    assert verdicts == {"1": False}


def test_per_round_none_median_rejected():
    verdicts = mc._per_round_aim_verdicts(
        {"per_round": [{"round": 1, "n": 3, "median_deg": None,
                        "share_lt_5deg": None, "share_lt_10deg": None}]})
    assert verdicts == {"1": False}


def test_per_round_empty_input_yields_no_verdicts():
    # No per_round (old receipt shape) ⇒ empty dict ⇒ any()=False ⇒ falls to overall rejection.
    assert mc._per_round_aim_verdicts({}) == {}
    assert mc._per_round_aim_verdicts(None) == {}


def test_click_semantics_guard_threshold():
    # Scenario guard criterion: death-click pairing rate <50% ⇒ click semantics do not hold.
    assert (9 / 129 >= mc.CLICK_SEMANTICS_MIN_SHARE) is False   # measured on a tracking round
    assert (21 / 42 >= mc.CLICK_SEMANTICS_MIN_SHARE) is True    # measured on a click round
