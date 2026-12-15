# -*- coding: utf-8 -*-
"""merge_channels acceptance-check stability unit tests (immunity of precise-anchor tiered acceptance check to reshuffle drift).

[fix 2026-10-06] Production case (1.3.9 cut-run51): same round data, three runs, two outcomes — first run
tracking_aim 2.446° accepted; after rounds_index reshuffle (incremental→full) the sample set drifted to
5.95°/6.58°, consecutive exit=2. Behavioral contract of the two fixes:
  A. Same-source data verdict reuse: a passed-acceptance manifest matching the game fingerprint (source artifact name + t0_epoch + camera anchor + input delta)
     must not overturn the verdict when rerun after a reshuffle;
  B. tracking_aim buffer band: median ∈ (5°, 7°] and share meets threshold ⇒ degraded grade=
     tracking_aim_degraded allowed through (observable, not silent); >7° still fail-closed.
"""
import json
import math
import os
import sys

import pytest

from telemetry_capture import merge_channels as mc

YEAR = 2026
STEM = "target_poll_out_1006_120000"
T0_EPOCH = 1791300000.0


# ---------------- Synthetic session construction ----------------

def _az_deg(i):
    """Azimuth (degrees) of target i: staggered from each other, so a crosshair flick off target yields a designable angular error."""
    return 10.0 + 2.0 * i


def _target_pos(i):
    az = math.radians(_az_deg(i))
    return [round(1000.0 * math.cos(az), 1), round(1000.0 * math.sin(az), 1), 0.0]


def _build_camera(path, locked_err_deg, swung_deg, life_ends, span_s=30.0):
    """Camera file: locked within the death window (error locked_err_deg), flicked off target outside the window (swung_deg).

    yaw timeline segmented by life_ends: window [te-0.25, te] points at target i + locked error;
    afterwards points at target i + flick angle (tracking semantics of having already flicked elsewhere after death).
    """
    rows = [{"ev": "clock_map", "t": T0_EPOCH}]
    t = 0.0
    while t <= span_s:
        yaw = None
        for i, te in enumerate(life_ends):
            if te - 0.25 <= t <= te:
                yaw = _az_deg(i) + locked_err_deg
                break
            if t > te:
                yaw = _az_deg(i) + swung_deg
        if yaw is None:
            yaw = _az_deg(0)
        rows.append({"ev": "cam", "t": round(t, 3), "pos": [0.0, 0.0, 0.0],
                     "rot": [0.0, yaw, 0.0], "fov": 103.0})
        t += 0.05
    _write_jsonl(path, rows)


def _build_input(path):
    _write_jsonl(path, [
        {"ev": "clock_map", "t": T0_EPOCH, "t_unix": T0_EPOCH},
        {"ev": "m", "t": T0_EPOCH + 0.1, "dx": 3, "dy": 1, "btn": []},
        {"ev": "m", "t": T0_EPOCH + 0.2, "dx": 2, "dy": 0, "btn": []},
    ])


def _build_round_file(path, n_targets, span_s=30.0):
    rows = []
    t = 0.0
    while t <= span_s:
        rows.append({"ev": "frame", "t": round(t, 3),
                     "targets": [[100 + i] + _target_pos(i) for i in range(n_targets)]})
        t += 0.1
    _write_jsonl(path, rows)


def _build_index(path, life_ends, t0_epoch=T0_EPOCH):
    targets = [
        {"tid": i, "addr": 100 + i,
         "lives": [{"t_start": round(max(0.0, te - 3.0), 4), "t_end": round(te, 4)}]}
        for i, te in enumerate(life_ends)
    ]
    index = {
        "format_version": 1,
        "generator": "cleaner.py",
        "sources": [{
            "source": STEM + ".jsonl",
            "outdir": STEM,
            "t0_epoch": round(t0_epoch, 4),
            "rounds": [{
                "round": 1, "file": "round_01.jsonl",
                "t_start": 0.0, "t_end": round(max(life_ends), 4),
                "n_targets": len(targets), "targets": targets,
            }],
        }],
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)


def _write_jsonl(path, rows):
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def _run_merge(tmp_path, monkeypatch, swung_deg, drift_s, t0_epoch=T0_EPOCH):
    """Build a synthetic one-round session and run merge once; drift_s>0 simulates life-boundary drift after a re-wash.

    Returns (exit_code, manifest_dict|None)."""
    cleaned = tmp_path / "cleaned"
    round_dir = cleaned / STEM
    round_dir.mkdir(parents=True)
    life_ends = [2.0 + 3.0 * i for i in range(8)]        # 8 targets, 1 life each
    washed_ends = [te + drift_s for te in life_ends]
    _build_camera(round_dir / "camera.jsonl", 0.3, swung_deg, life_ends)
    _build_input(round_dir / "input_log.jsonl")
    _build_round_file(round_dir / "round_01.jsonl", 8)
    _build_index(cleaned / "rounds_index.json", washed_ends, t0_epoch)
    argv = ["merge_channels.py", "--round-dir", str(round_dir),
            "--camera", str(round_dir / "camera.jsonl"),
            "--input", str(round_dir / "input_log.jsonl"),
            "--year", str(YEAR)]
    return _invoke(round_dir, argv, monkeypatch)


def _invoke(round_dir, argv, monkeypatch):
    monkeypatch.setattr(sys, "argv", argv)
    code = mc.main()
    mf = round_dir / "merge_manifest.json"
    manifest = None
    if mf.is_file():
        manifest = json.loads(mf.read_text(encoding="utf-8"))
    return code, manifest


def _rewash(tmp_path, drift_s, t0_epoch=T0_EPOCH, n_targets=8):
    """Re-wash: rewrite rounds_index (life-boundary drift) + rewrite the round file (content may be equivalent)."""
    cleaned = tmp_path / "cleaned"
    round_dir = cleaned / STEM
    life_ends = [2.0 + 3.0 * i for i in range(n_targets)]
    _build_index(cleaned / "rounds_index.json",
                 [te + drift_s for te in life_ends], t0_epoch)
    _build_round_file(round_dir / "round_01.jsonl", n_targets)


# ---------------- Buffer band pure logic ----------------

def aim(n, median, share10):
    return {"n": n, "median_deg": median, "share_lt_10deg": share10}


def test_aim_session_grade_full_pass_unchanged():
    assert mc._aim_session_grade(aim(95, 2.446, 0.55)) == "tracking_aim"


def test_aim_session_grade_degraded_band_covers_wash_drift():
    # cut-run51 re-wash drift measured at 5.95/6.58°: inside buffer band ⇒ degraded pass (observable).
    assert mc._aim_session_grade(aim(101, 5.95, 0.52)) == "tracking_aim_degraded"
    assert mc._aim_session_grade(aim(101, 6.58, 0.52)) == "tracking_aim_degraded"


def test_aim_session_grade_band_upper_is_fail_closed():
    # Case 2 magnitude (7.5~14.7°) is outside the band: still rejected. Same for the wrong-anchor negative control at 34°+.
    assert mc._aim_session_grade(aim(101, 7.5, 0.52)) is None
    assert mc._aim_session_grade(aim(101, 34.3, 0.10)) is None


def test_aim_session_grade_share_gate_holds_in_band():
    assert mc._aim_session_grade(aim(101, 6.0, 0.45)) is None


def test_aim_session_grade_n_and_median_gates():
    assert mc._aim_session_grade(aim(mc.AIM_CHECK_MIN_N - 1, 1.0, 0.9)) is None
    assert mc._aim_session_grade(aim(10, None, 0.9)) is None


# ---------------- Game fingerprint ----------------

def test_fingerprint_exact_match():
    fp = {"source": "a.jsonl", "t0_epoch": 1.0,
          "camera_epoch_anchor": 2.0, "input_delta_epoch_perf": 3.0}
    assert mc._fingerprint_match(fp, dict(fp)) is True


def test_fingerprint_input_delta_tolerates_window_drift():
    fp = {"source": "a.jsonl", "t0_epoch": 1.0,
          "camera_epoch_anchor": 2.0, "input_delta_epoch_perf": 3.0}
    cur = dict(fp, input_delta_epoch_perf=3.012)   # drift magnitude of frozen window cut vs full
    assert mc._fingerprint_match(fp, cur) is True
    cur = dict(fp, input_delta_epoch_perf=3.5)     # beyond tolerance: different data
    assert mc._fingerprint_match(fp, cur) is False


def test_fingerprint_rejects_different_recording():
    fp = {"source": "a.jsonl", "t0_epoch": 1.0,
          "camera_epoch_anchor": 2.0, "input_delta_epoch_perf": 3.0}
    assert mc._fingerprint_match(fp, dict(fp, t0_epoch=1.0 + 5.0)) is False
    assert mc._fingerprint_match(fp, dict(fp, camera_epoch_anchor=2.0 + 1.0)) is False
    assert mc._fingerprint_match(fp, dict(fp, source="b.jsonl")) is False


# ---------------- End-to-end: same data, three runs, two outcomes (red→green main case) ----------------

def test_rewash_drift_in_band_degrades_not_rejects(tmp_path, monkeypatch):
    """cut-run51 shape: first run 2.4° passed acceptance → re-wash drifts to 6.3°, must not overturn the verdict into exit=2."""
    code, m1 = _run_merge(tmp_path, monkeypatch, swung_deg=6.3, drift_s=0.0)
    assert code == 0
    assert m1["alignment"]["accepted"] is True
    assert m1["alignment"]["accept_grade"] == "tracking_aim"
    assert m1["alignment"].get("verdict_reuse") is None

    _rewash(tmp_path, drift_s=0.6)                  # life boundary +600ms ⇒ 6.3° gray zone
    round_dir, argv = _invoke_args(tmp_path)
    code, m2 = _invoke(round_dir, argv, monkeypatch)
    assert code == 0                                # before fix: 2 (verdict overturned)
    aln = m2["alignment"]
    assert aln["accepted"] is True
    assert aln["accept_grade"] == "tracking_aim_degraded"   # degradation is observable
    assert m2["aim_check"]["median_deg"] > mc.AIM_MEDIAN_MAX_DEG  # drift evidence kept as audit trail


def _invoke_args(tmp_path):
    cleaned = tmp_path / "cleaned"
    round_dir = cleaned / STEM
    argv = ["merge_channels.py", "--round-dir", str(round_dir),
            "--camera", str(round_dir / "camera.jsonl"),
            "--input", str(round_dir / "input_log.jsonl"),
            "--year", str(YEAR)]
    return round_dir, argv


def test_rewash_hard_drift_reuses_prior_verdict(tmp_path, monkeypatch):
    """Drift exceeds buffer band (9.5°) but same-source data: reuse the first-run verdict, must not overturn it."""
    code, m1 = _run_merge(tmp_path, monkeypatch, swung_deg=9.5, drift_s=0.0)
    assert code == 0
    assert m1["alignment"]["accept_grade"] == "tracking_aim"

    _rewash(tmp_path, drift_s=0.6)                  # ⇒ 9.5° > band upper bound
    round_dir, argv = _invoke_args(tmp_path)
    monkeypatch.setattr(sys, "argv", argv)
    code = mc.main()
    assert code == 0                                # before fix: 2 (verdict overturned)
    m2 = json.loads((round_dir / "merge_manifest.json").read_text(encoding="utf-8"))
    aln = m2["alignment"]
    assert aln["accepted"] is True
    assert aln["accept_grade"] == "tracking_aim"    # inherit the same-source grade that passed acceptance
    reuse = aln.get("verdict_reuse")
    assert reuse and reuse["prior_grade"] == "tracking_aim"
    assert m2["aim_check"]["median_deg"] > mc.AIM_MEDIAN_DEGRADED_MAX_DEG


def test_hard_drift_without_prior_still_fail_closed(tmp_path, monkeypatch):
    """No prior passed-acceptance record (first run already 9.5°) ⇒ fail-closed, refuse to write sidecar, exit=2.
    [fix 2026-10-09] On rejection write an accepted=false manifest (machine-readable cause codes) instead of no artifact."""
    code, manifest = _run_merge(tmp_path, monkeypatch, swung_deg=9.5, drift_s=0.6)
    assert code == 2
    aln = manifest["alignment"]
    assert aln["accepted"] is False
    causes = aln["reject"]["causes"]
    assert "aim_median_above_band" in causes       # 9.5° > degraded band upper bound 7°
    assert "no_prior_verdict_reuse" in causes       # no prior record to reuse


def test_hard_drift_different_recording_no_reuse(tmp_path, monkeypatch):
    """Fingerprint mismatch (t0_epoch/camera anchor both changed = a different round) ⇒ prior record not applicable, exit=2."""
    code, m1 = _run_merge(tmp_path, monkeypatch, swung_deg=9.5, drift_s=0.0)
    assert code == 0
    # Re-wash into a different round: t0_epoch +5s, camera/input anchors shifted +5s too (cam_ts unchanged, geometry still 9.5°)
    round_dir, argv = _invoke_args(tmp_path)
    _rewash(tmp_path, drift_s=0.6, t0_epoch=T0_EPOCH + 5.0)
    _shift_anchors(round_dir, 5.0)
    monkeypatch.setattr(sys, "argv", argv)
    code = mc.main()
    assert code == 2


def _shift_anchors(round_dir, shift_s):
    cam_path = round_dir / "camera.jsonl"
    rows = [json.loads(l) for l in cam_path.read_text(encoding="utf-8").splitlines() if l]
    for r in rows:
        if r.get("ev") == "clock_map":
            r["t"] += shift_s
    _write_jsonl(cam_path, rows)
    inp_path = round_dir / "input_log.jsonl"
    rows = [json.loads(l) for l in inp_path.read_text(encoding="utf-8").splitlines() if l]
    for r in rows:
        if r.get("ev") == "clock_map":
            r["t"] += shift_s
            r["t_unix"] += shift_s
    _write_jsonl(inp_path, rows)


def test_prior_manifest_lookup_prefers_same_dir(tmp_path):
    """Same-dir prior record takes precedence; passed-acceptance manifests under incr/cut-run*/<stem>/ can also be matched."""
    cleaned = tmp_path / "cleaned"
    fp = {"source": STEM + ".jsonl", "t0_epoch": T0_EPOCH,
          "camera_epoch_anchor": T0_EPOCH, "input_delta_epoch_perf": 0.0}
    cut_dir = cleaned / "incr" / "cut-run51-1791300000000" / STEM
    cut_dir.mkdir(parents=True)
    (cut_dir / "merge_manifest.json").write_text(json.dumps({
        "generated": "2026-10-06T12:00:00",
        "game_fingerprint": fp,
        "alignment": {"accepted": True, "accept_grade": "tracking_aim"},
    }), encoding="utf-8")
    hit = mc._find_prior_accepted_manifest(str(cleaned / STEM), fp)
    assert hit is not None and hit["prior_grade"] == "tracking_aim"
    other = dict(fp, t0_epoch=T0_EPOCH + 9.0)
    assert mc._find_prior_accepted_manifest(str(cleaned / STEM), other) is None


def test_prior_manifest_old_schema_fingerprint_synthesized(tmp_path):
    """Existing prior records (pre-fix manifests without a game_fingerprint key) can also be reused.

    The four identity fields already exist in schema v1, so synthesize from them - otherwise the fix is useless for all existing
    accepted rounds (replay evidence: 152319's 9R manifest rescues the 54100 degraded clean)."""
    cleaned = tmp_path / "cleaned"
    round_dir = cleaned / STEM
    round_dir.mkdir(parents=True)
    (round_dir / "merge_manifest.json").write_text(json.dumps({
        "generated": "2026-10-05T15:24:00",
        "source": STEM + ".jsonl",
        "alignment": {"accepted": True, "accept_grade": "click_geom",
                      "t0_epoch_from_index": T0_EPOCH},
        "camera": {"epoch_anchor": T0_EPOCH},
        "input": {"delta_epoch_perf": 0.004},
    }), encoding="utf-8")
    fp = {"source": STEM + ".jsonl", "t0_epoch": T0_EPOCH,
          "camera_epoch_anchor": round(T0_EPOCH, 4),
          "input_delta_epoch_perf": 0.006}      # delta drift of window-cut freeze vs full
    hit = mc._find_prior_accepted_manifest(str(round_dir), fp)
    assert hit is not None and hit["prior_grade"] == "click_geom"


def test_rejected_prior_manifest_not_reused(tmp_path):
    """A rejected manifest is not a prior record (exit=2 never writes a manifest anyway; defensive double safeguard)."""
    round_dir = tmp_path / "cleaned" / STEM
    round_dir.mkdir(parents=True)
    (round_dir / "merge_manifest.json").write_text(json.dumps({
        "alignment": {"accepted": False, "accept_grade": None},
    }), encoding="utf-8")
    fp = {"source": STEM + ".jsonl", "t0_epoch": T0_EPOCH,
          "camera_epoch_anchor": T0_EPOCH, "input_delta_epoch_perf": 0.0}
    assert mc._find_prior_accepted_manifest(str(round_dir), fp) is None
