"""Tests for file_store.write_json atomic write behavior (system review 2026-10-16 #1).

Review evidence: all writers shared the fixed name ``.{name}.tmp``; when the window-cut thread and the event loop concurrently wrote the same
run meta, 120 controlled concurrent runs produced 46 file-in-use/permission errors. This file locks in two behaviors:
concurrent writes to the same target do not clobber each other, and a failed replace leaves no tmp residue. DATA_ROOT is
isolated by conftest; all paths are relative to DATA_ROOT.
"""

from __future__ import annotations

import os
import threading
from pathlib import Path

import pytest

from webapp.backend import config, file_store


def _abs(rel: str) -> Path:
    return Path(config.DATA_ROOT) / rel


def test_write_json_roundtrip_and_no_tmp_residue() -> None:
    file_store.write_json("probe/shared.json", {"n": 1, "text": "caf\u00e9 \u2192 \u2713"})
    assert file_store.read_json("probe/shared.json") == {"n": 1, "text": "caf\u00e9 \u2192 \u2713"}
    assert list(_abs("probe").glob(".*.tmp")) == []


def test_write_json_concurrent_writers_to_one_path_do_not_collide(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Two threads concurrently write the same target: overlapping write/replace on a shared tmp must collide; unique tmps are unaffected.

    Real race shape (review: 46 file-in-use/permission errors in 120 concurrent runs): while thread A still holds the write handle of the shared
    tmp, thread B has already reached os.replace. The test uses role gates to pin thread 1 inside
    the write_text handle and thread 2 at os.replace, forcing them to overlap. The old implementation, sharing
    the same ``.{name}.tmp``, inevitably raises a sharing violation/file not found; the new implementation gives each its own unique
    tmp, so both succeed with zero residue.
    """
    rel = "probe/shared.json"
    target = _abs(rel)
    real_replace = os.replace
    real_write_text = Path.write_text
    real_fdopen = os.fdopen
    barrier = threading.Barrier(2)
    t1_ident: dict[str, int] = {}
    t1_in_gate = threading.Event()

    def holding_write_text(self, data, *args, **kwargs):
        # Role 1 (old write path Path.write_text): holds its own tmp's open handle and waits at the barrier.
        if (str(self).endswith(".tmp") and target.name in self.name
                and threading.get_ident() == t1_ident.get("id")):
            t1_in_gate.set()
            barrier.wait(timeout=5.0)
        return real_write_text(self, data, *args, **kwargs)

    def holding_fdopen(fd, *args, **kwargs):
        # Role 1 (mkstemp write path os.fdopen): handle already open, waits at the barrier before writing.
        # Within this test window only write_json uses fdopen, so thread identity suffices to pin role 1.
        stream = real_fdopen(fd, *args, **kwargs)
        if ("id" in t1_ident
                and threading.get_ident() == t1_ident["id"]):
            t1_in_gate.set()
            barrier.wait(timeout=5.0)
        return stream

    def gated_replace(src, dst, *args, **kwargs):
        # Role 2: the replacer waits at the barrier, overlapping with role 1's write handle.
        src_path = Path(src)
        if (str(src_path).endswith(".tmp") and target.name in src_path.name
                and threading.get_ident() != t1_ident.get("id")
                and "id" in t1_ident):
            barrier.wait(timeout=5.0)
        return real_replace(src, dst, *args, **kwargs)

    monkeypatch.setattr(Path, "write_text", holding_write_text)
    monkeypatch.setattr(os, "fdopen", holding_fdopen)
    monkeypatch.setattr(os, "replace", gated_replace)

    errors: list[BaseException] = []

    def writer(index: int) -> None:
        try:
            if index == 0:
                t1_ident["id"] = threading.get_ident()
            file_store.write_json(rel, {"writer": index})
        except BaseException as error:  # noqa: BLE001 - collect, then assert together
            errors.append(error)

    thread1 = threading.Thread(target=writer, args=(0,), daemon=True)
    thread1.start()
    assert t1_in_gate.wait(timeout=5.0), "Role 1 must enter the write gate first"
    thread2 = threading.Thread(target=writer, args=(1,), daemon=True)
    thread2.start()

    for thread in (thread1, thread2):
        thread.join(timeout=10.0)
        assert not thread.is_alive()

    assert errors == [], f"Concurrent writes raised errors: {errors!r}"
    final = file_store.read_json(rel)
    assert final in ({"writer": 0}, {"writer": 1})
    assert list(target.parent.glob(".*.tmp")) == []


def test_write_json_cleans_up_tmp_when_replace_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failed replace must remove this write's tmp, leaving no residue and not corrupting the old target file."""
    rel = "probe/replace-fail.json"
    target = _abs(rel)
    file_store.write_json(rel, {"generation": "old"})
    real_replace = os.replace

    def failing_replace(src, dst, *args, **kwargs):
        src_path = Path(src)
        if str(src_path).endswith(".tmp") and target.name in src_path.name:
            raise OSError(80, "simulated replace failure")
        return real_replace(src, dst, *args, **kwargs)

    monkeypatch.setattr(os, "replace", failing_replace)

    with pytest.raises(OSError):
        file_store.write_json(rel, {"generation": "new"})

    assert list(target.parent.glob(".*.tmp")) == [], "The failed tmp must be cleaned up"
    assert file_store.read_json(rel) == {"generation": "old"}
