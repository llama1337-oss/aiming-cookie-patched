# -*- coding: utf-8 -*-
"""input_logger KovaaK's gate and retention (security fix).

RIDEV_INPUTSINK receives mouse input from every application, so the logger may
only register it while FPSAimTrainer-Win64-Shipping.exe runs, and raw input logs
are kept for at most 7 days.
"""
from __future__ import annotations

import os
import sys
import time

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32",
    reason="input_logger depends on Win32 Raw Input (ctypes WinDLL); importable on Windows only",
)


def test_nothing_is_recorded_while_kovaak_is_not_running(tmp_path):
    from telemetry_capture import input_logger as il

    out = tmp_path / "session-260101-000000" / "input_log.jsonl"
    out.parent.mkdir()
    il.run_raw(seconds=0.3, path=str(out), game_running=lambda: False)
    il.run_poll(seconds=0.3, path=str(out), game_running=lambda: False)

    assert not out.exists(), "no input may be recorded while the game is not running"


def test_retention_deletes_only_input_logs_older_than_7_days(tmp_path):
    from telemetry_capture.input_logger import cleanup_old_input_logs

    now = time.time()

    def make(rel: str, age_days: float):
        path = tmp_path / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}\n", encoding="utf-8")
        stamp = now - age_days * 86400
        os.utime(path, (stamp, stamp))
        return path

    old = make("session-260101-000000/input_log.jsonl", 8)
    old_cut = make("session-260101-000000/cuts/cut-run1-1/input_log.jsonl", 9)
    fresh = make("session-260110-000000/input_log.jsonl", 1)
    other = make("session-260101-000000/target_poll_out_0101_000000.jsonl", 30)

    current = tmp_path / "session-260112-000000" / "input_log.jsonl"
    assert cleanup_old_input_logs(str(current), now=now) == 2
    assert not old.exists() and not old_cut.exists()
    assert fresh.exists() and other.exists()
