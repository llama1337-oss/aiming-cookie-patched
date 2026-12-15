# -*- coding: utf-8 -*-
"""test_camera_check_serial.py — regression self-test for camera_probe.check_serial BP subclass validation (no running game required).

Background (FORMAT.md §2.4-1): in this build the live PCM instance is often a native subclass (e.g. MetaGameplayCameraManager,
which reaches native PlayerCameraManager in one SuperStruct(+0x40) hop). Before 2026-08-30, check_serial only compared against
the native UClass(pcm_cls) - discovery succeeded, but per-frame validation was always False → entire file null (evidence: 0830 file, 7900 nulls).
After the fix, check_serial compares against cal["pcm_set"] (the class family reachable via the same SuperStruct chain used in discovery).

This test uses a minimal mock process (implementing only the u64 reads check_serial uses) to lock down three semantics:

  ① subclass instance + pcm_set contains subclass → True (the §2.4-1 failure mode no longer recurs)
  ② foreign instance (slot reuse / scenario change) → False (the original intent of coarse slot-reuse protection still holds)
  ③ legacy cal (no pcm_set field) falls back to single-class {pcm_cls} comparison (backward-compatible semantics)

Usage: python test_camera_check_serial.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import camera_probe


class _MockProc:
    """Duck-typed process: object address → ClassPrivate pointer (check_serial only reads obj+0x10)."""

    def __init__(self, obj_cls_map):
        self._obj_cls = obj_cls_map

    def u64(self, addr):
        return self._obj_cls.get(addr)


def _cal(pcm_set, insts, pcm_cls=0x1110):
    return {"pcm_cls": pcm_cls, "pcm_set": pcm_set, "insts": insts}


def main():
    native = 0x1110      # native PlayerCameraManager UClass
    subclass = 0x2220    # BP/engine subclass UClass (e.g. MetaGameplayCameraManager)
    foreign = 0x3330     # unrelated class (slot reused by another actor)
    inst1, inst2 = 0xAA00, 0xBB00

    # ① subclass instance + fixed cal (pcm_set contains subclass) → must be True
    p = _MockProc({inst1 + 0x10: subclass, inst2 + 0x10: subclass})
    cal = _cal({native, subclass}, [inst1, inst2])
    assert camera_probe.check_serial(p, cal, None) is True, \
        "§2.4-1 regression: subclass instance within the pcm_set family must be True (before the fix it was always False → entire file null)"

    # ② foreign instance → False (coarse slot-reuse protection semantics retained)
    p = _MockProc({inst1 + 0x10: foreign, inst2 + 0x10: subclass})
    assert camera_probe.check_serial(p, cal, None) is False, \
        "foreign instance must be False (slot-reuse protection)"

    # ③ legacy cal (no pcm_set) falls back to single-class comparison: native True, subclass False
    legacy = {"pcm_cls": native, "insts": [inst1]}
    p = _MockProc({inst1 + 0x10: native})
    assert camera_probe.check_serial(p, legacy, None) is True, \
        "legacy cal falls back to {pcm_cls}: native instance is True"
    p = _MockProc({inst1 + 0x10: subclass})
    assert camera_probe.check_serial(p, legacy, None) is False, \
        "legacy cal falls back to {pcm_cls}: subclass instance is False (fallback semantics, not disguised as the fix)"

    print("[ok] check_serial all three semantics pass: ① subclass in family True ② foreign False ③ legacy cal falls back to single class")


def test_sampling_timer_release(monkeypatch):
    from unittest.mock import Mock

    import pytest

    winmm = Mock()
    monkeypatch.setattr(camera_probe.sys, "platform", "win32")
    monkeypatch.setattr(camera_probe.ctypes, "WinDLL", lambda name: winmm, raising=False)
    winmm.timeBeginPeriod.return_value = 0
    with pytest.raises(KeyError):
        camera_probe.run(None, {}, 50)
    winmm.timeBeginPeriod.assert_called_once_with(1)
    winmm.timeEndPeriod.assert_called_once_with(1)

    winmm.reset_mock()
    winmm.timeBeginPeriod.return_value = 97
    with camera_probe._sampling_timer():
        pass
    winmm.timeBeginPeriod.assert_called_once_with(1)
    winmm.timeEndPeriod.assert_not_called()


if __name__ == "__main__":
    main()
