# -*- coding: utf-8 -*-
"""input_logger zombie-channel protection tests (robustness audit P1-15, written before the implementation).

Root issue: OSError from flush() escapes through the wndproc ctypes callback and is swallowed ("Exception ignored"
goes to role.log), self.lines is never cleared → unbounded growth; self.f is always truthy → the is_file() fingerprint
goes blind and the UI always shows capturing. Fix contract:
- on a failed write to disk, flush must clear the buffer (stop buffering), disable the channel (f=None) and record a cause code;
- after the channel is disabled, emit must not keep accumulating (unbounded-growth red line);
- stats must print an input_channel_dead cause line (degradation observability contract).
"""
from __future__ import annotations

import os
import sys
import tempfile
import types

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32",
    reason="input_logger depends on Win32 Raw Input (ctypes WinDLL), importable only on Windows",
)


class _FailingFile:
    """Always-failing file handle stub: simulates disk full / antivirus lock (OSError family)."""

    def __init__(self) -> None:
        self.closed = False

    def write(self, _data: str) -> int:  # pragma: no cover - raises directly
        raise OSError(28, "No space left on device")

    def flush(self) -> None:
        raise OSError(28, "No space left on device")

    def close(self) -> None:
        self.closed = True


def _make_logger(tmp_path: str):
    from telemetry_capture.input_logger import Logger

    logger = Logger(os.path.join(tmp_path, "input_log.jsonl"))
    # Swap in an always-failing handle (bypass real disk semantics, focus on the failure path).
    logger.f.close()
    logger.f = _FailingFile()
    logger.lines = [f'{{"ev":"m","t":{i}}}' for i in range(199)]
    return logger


def test_flush_failure_clears_buffer_disables_channel_and_records_cause(tmp_path):
    logger = _make_logger(str(tmp_path))
    logger.emit(3, 4, [])  # line 200 triggers auto flush → OSError

    assert logger.lines == [], "buffer must be cleared after a failed write to disk (unbounded-growth red line)"
    assert logger.f is None, "channel disabled: a zombie must not pretend to be alive"
    assert logger.write_failures == 1
    assert logger.write_error is not None and logger.write_error.startswith("io_error:")


def test_disabled_channel_stops_buffering_new_events(tmp_path):
    logger = _make_logger(str(tmp_path))
    logger.emit(1, 2, [])  # triggers flush failure → channel disabled
    logger.emit(5, 6, ["L_down"])
    logger.emit(7, 8, [])

    assert logger.lines == [], "emit must not keep accumulating after the channel is disabled"
    assert logger.f is None
    assert logger.write_failures == 1, "subsequent emits no longer touch the dead channel"


def test_stats_line_carries_input_channel_dead_cause(capsys, tmp_path):
    from telemetry_capture.input_logger import stats

    logger = _make_logger(str(tmp_path))
    logger.emit(1, 1, [])  # flush fails → channel disabled
    stats(logger, 10.0)

    out = capsys.readouterr().out
    assert "cause=input_channel_dead" in out
    assert "io_error:OSError" in out
    # A healthy channel must not print a cause line.
    healthy = types.SimpleNamespace(
        n_move=1000, n_btn=10, write_failures=0, write_error=None)
    stats(healthy, 10.0)
    out2 = capsys.readouterr().out
    assert "input_channel_dead" not in out2


def test_healthy_flush_still_persists_and_clears(tmp_path):
    from telemetry_capture.input_logger import Logger

    path = os.path.join(str(tmp_path), "healthy.jsonl")
    logger = Logger(path)
    logger.emit(1, 2, [])
    before = len(logger.lines)
    assert before > 0
    logger.flush()
    assert logger.lines == []
    with open(path, "r", encoding="utf-8") as handle:
        content = handle.read()
    assert '"ev": "clock_map"' in content or '"ev":"clock_map"' in content
    assert logger.f is not None
