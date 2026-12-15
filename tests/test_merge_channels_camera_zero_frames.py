# -*- coding: utf-8 -*-
"""Fix-C regression: when the incremental frozen artifact's camera channel has zero frames, merge_channels must fail-closed and reject the sidecar
(exit=2 + cause=camera_zero_frames), and must not crash with IndexError (exit=1).

00:19 failure pattern reported on the Administrator machine: incr/cut-run3, cut-run4 twice in a row
kill_click_check cam["frames"][c] IndexError (v1.3.9:562) - with empty cam_ts,
the clamp min(max(c,0), len(cam_ts)-1) yields -1, a negative index out of range. Fixes A/B/1.4.1 do not cover this.
"""
import json
import os
import sys

import pytest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)

from telemetry_capture import merge_channels  # noqa: E402


def _write(path, rows):
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


@pytest.fixture()
def zero_camera_scene(tmp_path):
    """rounds_index with t0_epoch + round file + zero-frame camera (clock_map only) + normal input."""
    t0 = 1791128865.1261
    round_dir = tmp_path / "incr" / "cut-run3-000" / "target_poll_out_1006_001500"
    round_dir.mkdir(parents=True)
    entry = {
        "source": "target_poll_out_1006_001500.jsonl",
        "outdir": "target_poll_out_1006_001500",
        "t0_epoch": t0,
        "rounds": [{
            "round": 1, "file": "round_01.jsonl",
            "t_start": 1.0, "t_end": 8.0,
            "targets": [{
                "addr": 1234, "tid": 0,
                "lives": [{"t_start": k + 0.5, "t_end": k + 1.0}
                          for k in range(1, 7)],
            }],
        }],
    }
    (round_dir / "rounds_index.json").write_text(json.dumps({
        "format_version": 1, "generator": "cleaner.py",
        "params": {"epoch_window": [t0, t0 + 75.0]},
        "sources": [entry],
    }, ensure_ascii=False), encoding="utf-8")
    # Round file: frames covering the lives (normal target trajectory)
    frames = []
    for i in range(140):
        t = 1.0 + i * 0.05
        frames.append({"ev": "frame", "t": t, "targets": [[1234, 100.0, 50.0, 10.0]]})
    _write(str(round_dir / "round_01.jsonl"), frames)
    # Camera: only clock_map, zero cam rows (00:19 case pattern)
    _write(str(tmp_path / "camera.jsonl"), [{"ev": "clock_map", "t": 88.0}])
    # Input: clock_map + mouse events + L_down clicks (paired within ≤250ms before death - prerequisite for the 00:19 case
    # to reach the cam["frames"][c] crash point: kill_click_check's click↔death pairing holds)
    inp = [{"ev": "clock_map", "t_unix": t0 + 88.0, "t": 88.0}]
    for i in range(10):
        inp.append({"ev": "m", "t": 100.0 + i, "dx": 0, "dy": 0, "btn": []})
    for k in range(1, 7):   # one paired click per life (t_end-0.1)
        inp.append({"ev": "m", "t": k + 0.9, "dx": 0, "dy": 0, "btn": ["L_down"]})
    _write(str(tmp_path / "input_log.jsonl"), inp)
    return {"round_dir": str(round_dir), "camera": str(tmp_path / "camera.jsonl"),
            "input": str(tmp_path / "input_log.jsonl"), "t0": t0}


def test_zero_frame_camera_fails_closed_not_crash(zero_camera_scene, capsys, monkeypatch):
    """Empty camera channel: exit=2 + cause code, never IndexError."""
    s = zero_camera_scene
    monkeypatch.setattr(sys, "argv", [
        "merge_channels.py",
        "--round-dir", s["round_dir"],
        "--camera", s["camera"],
        "--input", s["input"],
    ])
    rc = merge_channels.main()
    assert rc == 2
    out = capsys.readouterr().out
    assert "camera_zero_frames" in out


def test_zero_frame_camera_writes_no_sidecar(zero_camera_scene):
    """The reject path writes no sidecar artifacts to disk; [fix 2026-10-09] the rejection itself writes an accepted=false
    manifest (machine-readable cause code), while still writing none of the sidecar data artifacts."""
    s = zero_camera_scene
    monkeypatch = pytest.MonkeyPatch()
    monkeypatch.setattr(sys, "argv", [
        "merge_channels.py",
        "--round-dir", s["round_dir"],
        "--camera", s["camera"],
        "--input", s["input"],
    ])
    try:
        merge_channels.main()
    finally:
        monkeypatch.undo()
    rd = s["round_dir"]
    assert not os.path.isfile(os.path.join(rd, "views_01.jsonl"))
    assert not os.path.isfile(os.path.join(rd, "inputs_01.jsonl"))
    manifest = json.loads(
        open(os.path.join(rd, "merge_manifest.json"), encoding="utf-8").read())
    aln = manifest["alignment"]
    assert aln["accepted"] is False
    assert aln["reject"]["causes"] == ["camera_zero_frames"]


def test_nonempty_camera_still_passes(zero_camera_scene, monkeypatch, tmp_path):
    """A healthy camera (with cam rows) in the same scenario is not wrongly rejected by the new guard, and aim passes acceptance → exit 0."""
    import math
    s = zero_camera_scene
    cam_path = str(tmp_path / "camera_ok.jsonl")
    rows = [{"ev": "clock_map", "t": 88.0}]
    t0 = s["t0"]
    # cam frames oriented at the target (100,50,10); frame t = relative seconds within the file, cam_ts=epoch+t-s,
    # take t = t0-86+i*0.02 ⇒ cam_ts = 2+i*0.02, covering the death windows and round window
    yaw = math.degrees(math.atan2(50.0, 100.0))
    pitch = math.degrees(math.atan2(10.0, math.hypot(100.0, 50.0)))
    for i in range(200):
        rows.append({"ev": "cam", "t": t0 - 86.0 + i * 0.02,
                     "pos": [0.0, 0.0, 0.0], "rot": [pitch, yaw], "fov": 90.0})
    _write(cam_path, rows)
    monkeypatch.setattr(sys, "argv", [
        "merge_channels.py",
        "--round-dir", s["round_dir"],
        "--camera", cam_path,
        "--input", s["input"],
    ])
    rc = merge_channels.main()
    assert rc == 0
    assert os.path.isfile(os.path.join(s["round_dir"], "merge_manifest.json"))
