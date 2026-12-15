# -*- coding: utf-8 -*-
"""_session_output_counts fingerprint tests (robustness audit P1-15, written before the implementation).

Root issue: the input channel fingerprint is only is_file() -- after input_logger fails to write to disk and stops the channel, the file still exists
(always True), so a zombie channel where the "process is alive but produces nothing" is invisible to the fingerprint. Fix contract: additive field
input_log_bytes carries the byte size (no growth across two samples + process alive = zombie); the existing boolean
field stays unchanged (zero breakage for consumers).
"""
from __future__ import annotations

from pathlib import Path

from webapp.backend.telemetry_capture_service import TelemetryCaptureService


def _svc_with_session_dir(session_dir: Path | None) -> TelemetryCaptureService:
    # _session_output_counts only reads _session_dir: object.__new__ bypasses the heavy initialization.
    svc = object.__new__(TelemetryCaptureService)
    svc._session_dir = session_dir
    return svc


def test_input_log_fingerprint_carries_byte_size(tmp_path: Path) -> None:
    payload = '{"ev":"m","t":1.0}\n'
    # newline="\n": Windows translates \n to \r\n by default, which would disturb the byte-count assertion.
    (tmp_path / "input_log.jsonl").write_text(payload, encoding="utf-8", newline="\n")
    counts = _svc_with_session_dir(tmp_path)._session_output_counts()
    assert counts["input_log"] is True
    assert counts["input_log_bytes"] == len(payload.encode("utf-8"))


def test_input_log_bytes_zero_when_file_missing(tmp_path: Path) -> None:
    counts = _svc_with_session_dir(tmp_path)._session_output_counts()
    assert counts["input_log"] is False
    assert counts["input_log_bytes"] == 0


def test_counts_default_without_session_dir() -> None:
    counts = _svc_with_session_dir(None)._session_output_counts()
    assert counts == {
        "target_files": 0,
        "camera_files": 0,
        "input_log": False,
        "input_log_bytes": 0,
    }
