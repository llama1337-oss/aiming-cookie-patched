# -*- coding: utf-8 -*-
"""Acceptance check for tp1.Proc OpenProcess access narrowing and structured cause codes (root issue B1).

Root cause of field reports: Proc opened the game process with PROCESS_ALL_ACCESS; the excessive rights were rejected by antivirus/restricted
tokens (err=5 Access Denied) → target/camera trajectories entirely empty. Red lines:
a. Default mask = ACCESS_RO (QUERY_INFORMATION|VM_READ, consistent with the read-only precedent
   in reoffset.py; _module_base depends on EnumProcessModulesEx/GetModuleFileNameExW, whose docs require
   full QUERY_INFORMATION, so QUERY_LIMITED_INFORMATION cannot be used);
b. err=5 → exception text contains the stable token ``cause=open_process_denied`` (machine-readable by the diagnosis bundle);
c. Other err → ``cause=open_process_failed``;
d. The original ``OpenProcess(pid) failed err=N`` prefix format is unchanged (existing logs/parsers depend on it).

Tests only replace tp1.k32.OpenProcess (no real handle is created); err is injected via ctypes.set_last_error.
"""
import ctypes
import os
import sys

import pytest

_SCRIPTS_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "telemetry_capture",
)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

import tp1  # noqa: E402


def _install_fake_open(monkeypatch: pytest.MonkeyPatch, err: int):
    """Replace tp1.k32.OpenProcess: record arguments, inject last_error, return a null handle (failure)."""
    calls: list[tuple[int, bool, int]] = []

    def fake_open(access_mask: int, inherit: bool, pid: int) -> int:
        calls.append((access_mask, bool(inherit), pid))
        ctypes.set_last_error(err)
        return 0

    monkeypatch.setattr(tp1.k32, "OpenProcess", fake_open)
    return calls


def test_default_access_mask_is_read_only(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _install_fake_open(monkeypatch, err=5)
    with pytest.raises(OSError):
        tp1.Proc(1234)
    assert calls, "OpenProcess should be called once"
    assert calls[0][0] == (0x0400 | 0x0010), (
        "Default mask must be ACCESS_RO (QUERY_INFORMATION|VM_READ), "
        f"actual 0x{calls[0][0]:x}"
    )


def test_access_denied_carries_stable_cause_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _install_fake_open(monkeypatch, err=5)
    with pytest.raises(OSError, match="cause=open_process_denied"):
        tp1.Proc(1234)


def test_other_error_carries_generic_cause_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _install_fake_open(monkeypatch, err=87)
    with pytest.raises(OSError, match="cause=open_process_failed"):
        tp1.Proc(1234)


def test_original_message_prefix_preserved(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _install_fake_open(monkeypatch, err=5)
    with pytest.raises(OSError, match=r"OpenProcess\(1234\) failed err=5"):
        tp1.Proc(1234)
