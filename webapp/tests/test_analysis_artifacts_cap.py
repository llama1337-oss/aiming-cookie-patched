"""Behavior tests for analysis_artifacts_cleaner ([ac P0-5 2026-10-11] layers 2/3 of the three-layer cleanup).

Locks down: default 10GB and settings roundtrip, LRU (oldest-first) selection, active workspaces and Run-owned
evidence never touched, orphan workspaces participate in oldest-first, zero side effects when disabled, trigger audit trail (snapshot +
log).
"""

from __future__ import annotations

from pathlib import Path

import pytest

from webapp.backend import analysis_artifacts_cleaner as cleaner
from webapp.backend import config, file_store
from webapp.backend.workspace import session_dir, workspace_size_bytes


def _make_workspace(session_id: int, *, status: str, created_at: str, payload: bytes) -> int:
    """Directly write a session record + workspace (bypassing enqueue's active constraint)."""
    file_store.write_json(f"sessions/{session_id}.json", {
        "id": session_id,
        "user_id": "u1",
        "status": status,
        "created_at": created_at,
    })
    directory = session_dir(session_id)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "video.mp4").write_bytes(payload)
    return workspace_size_bytes(session_id)


def _make_orphan(session_id: int, payload: bytes) -> int:
    directory = session_dir(session_id)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "stats.csv").write_bytes(payload)
    return workspace_size_bytes(session_id)


def test_default_settings_enabled_10gb_and_roundtrip() -> None:
    settings = cleaner.get_cleanup_settings()
    assert settings == {"enabled": True, "limit_bytes": cleaner.DEFAULT_LIMIT_BYTES}
    assert cleaner.DEFAULT_LIMIT_BYTES == 10 * 1024**3  # Diandian's call: default 10GB

    saved = cleaner.save_cleanup_settings(enabled=False, limit_bytes=64 * 1024**3)
    assert saved == {"enabled": False, "limit_bytes": 64 * 1024**3}
    assert cleaner.get_cleanup_settings() == saved


def test_save_settings_rejects_out_of_range_limit() -> None:
    with pytest.raises(ValueError):
        cleaner.save_cleanup_settings(enabled=True, limit_bytes=1024)  # < 1GB
    with pytest.raises(ValueError):
        cleaner.save_cleanup_settings(enabled=True, limit_bytes=2 * 1024**4 * 1024**3)
    with pytest.raises(ValueError):
        cleaner.save_cleanup_settings(enabled="yes", limit_bytes=cleaner.DEFAULT_LIMIT_BYTES)  # type: ignore[arg-type]


def test_cap_deletes_oldest_first_until_under_limit(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """LRU selection locked: over limit, delete from oldest, stop once back under the cap (not a wipe)."""
    import logging

    _make_workspace(11, status="done", created_at="2026-01-01T00:00:00Z", payload=b"a" * 1000)
    _make_workspace(12, status="done", created_at="2026-01-02T00:00:00Z", payload=b"b" * 1000)
    _make_workspace(13, status="done", created_at="2026-01-03T00:00:00Z", payload=b"c" * 1000)

    with caplog.at_level(logging.INFO, logger=cleaner.log.name):
        snapshot = cleaner.enforce_analysis_artifacts_cap(
            settings={"enabled": True, "limit_bytes": 2500},
        )

    assert snapshot["triggered"] is True
    removed = snapshot["removed"]
    assert [item["session_id"] for item in removed] == [11]  # only the oldest deleted
    assert removed[0]["bytes"] == 1000 and removed[0]["orphan"] is False
    assert snapshot["total_after_bytes"] == 2000
    assert not session_dir(11).exists()
    assert session_dir(12).is_dir() and session_dir(13).is_dir()
    # Layer 3 audit trail: snapshot written to disk + one log line per deletion (which one, how much freed).
    assert cleaner.get_last_run() == snapshot
    assert "analysis artifacts cap removed session=11" in caplog.text
    assert "1000" in caplog.text


def test_cap_never_touches_active_workspaces_or_run_evidence() -> None:
    """Red line: active analysis workspaces are skipped; recording MP4s and Raw traces under runs/ are never touched."""
    _make_workspace(21, status="running", created_at="2026-01-01T00:00:00Z", payload=b"x" * 5000)
    run_video = Path(config.DATA_ROOT) / "runs" / "7" / "video.mp4"
    run_raw = Path(config.DATA_ROOT) / "runs" / "7" / "trace.bin"
    run_video.parent.mkdir(parents=True, exist_ok=True)
    run_video.write_bytes(b"run-owned-mp4")
    run_raw.write_bytes(b"run-owned-raw")

    snapshot = cleaner.enforce_analysis_artifacts_cap(
        settings={"enabled": True, "limit_bytes": 2500},
    )

    # Total over limit but the only workspace is active: zero deletions, explicitly counted as skipped_active.
    assert snapshot["removed"] == []
    assert snapshot["triggered"] is False
    assert snapshot["skipped_active"] == 1
    assert session_dir(21).is_dir()
    assert run_video.read_bytes() == b"run-owned-mp4"
    assert run_raw.read_bytes() == b"run-owned-raw"


def test_cap_includes_orphan_workspaces_oldest_first() -> None:
    """Orphan workspaces (record lost) participate in oldest-first by directory mtime and are converged together."""
    import os

    orphan_bytes = _make_orphan(31, payload=b"o" * 4000)
    _make_workspace(32, status="failed", created_at="2026-01-02T00:00:00Z", payload=b"n" * 1000)
    # Pin the orphan dir mtime older than 32's created_at: oldest-first must delete it first.
    old = 1767225600.0  # 2026-01-01T00:00:00Z
    os.utime(session_dir(31), (old, old))

    snapshot = cleaner.enforce_analysis_artifacts_cap(
        settings={"enabled": True, "limit_bytes": 2000},
    )

    # 4000 + 1000 over limit: after deleting the oldest orphan (4000), 1000 ≤ 2000 so stop; the newer artifact remains.
    removed_ids = [item["session_id"] for item in snapshot["removed"]]
    assert removed_ids == [31]
    removed = snapshot["removed"][0]
    assert removed["orphan"] is True and removed["bytes"] == orphan_bytes
    assert not session_dir(31).exists()
    assert session_dir(32).is_dir()
    assert snapshot["total_after_bytes"] == 1000


def test_cap_disabled_never_deletes_and_keeps_last_snapshot() -> None:
    """Disabled = zero side effects, and does not overwrite the last trigger's audit-trail snapshot."""
    _make_workspace(41, status="done", created_at="2026-01-01T00:00:00Z", payload=b"z" * 5000)
    first = cleaner.enforce_analysis_artifacts_cap(
        settings={"enabled": True, "limit_bytes": 1000},
    )
    assert first["triggered"] is True
    stale_snapshot = cleaner.get_last_run()

    # After disabling, a new workspace exceeds the limit again: must not delete, snapshot keeps the last trigger's audit trail.
    _make_workspace(42, status="done", created_at="2026-01-02T00:00:00Z", payload=b"y" * 5000)
    result = cleaner.enforce_analysis_artifacts_cap(
        settings={"enabled": False, "limit_bytes": 1000},
    )

    assert result == {"triggered": False, "reason": "disabled"}
    assert session_dir(42).is_dir()
    assert cleaner.get_last_run() == stale_snapshot


def test_settings_corruption_falls_back_to_defaults() -> None:
    """Corrupt config falls back to defaults (enabled+10GB): the cap is not disabled by bad JSON."""
    file_store.write_json("config/analysis-cleanup.json", {"enabled": "oops"})
    settings = cleaner.get_cleanup_settings()
    assert settings == {"enabled": True, "limit_bytes": cleaner.DEFAULT_LIMIT_BYTES}


# ---- Endpoint contract: /api/storage/analysis-cleanup GET/PUT ----


@pytest.mark.asyncio
async def test_analysis_cleanup_endpoints_roundtrip_and_enforce(monkeypatch) -> None:
    from httpx import ASGITransport, AsyncClient

    from webapp.backend.app import app

    monkeypatch.setattr(config, "DESKTOP_LAUNCH_TOKEN", "cleanup-token")
    headers = {"X-Aiming-Cookie-Desktop-Token": "cleanup-token"}
    _make_workspace(51, status="done", created_at="2026-01-01T00:00:00Z", payload=b"w" * 5000)
    # Use a sparse file to make a newer 2GiB workspace (PUT validates a 1GB minimum; the test needn't really write to disk).
    sparse_dir = session_dir(52)
    sparse_dir.mkdir(parents=True, exist_ok=True)
    file_store.write_json("sessions/52.json", {
        "id": 52, "user_id": "u1", "status": "done",
        "created_at": "2026-01-02T00:00:00Z",
    })
    with (sparse_dir / "video.mp4").open("wb") as handle:
        handle.seek(2 * 1024**3 - 1)
        handle.write(b"t")  # size exactly 2GiB: after deleting 51 it's back at the cap, 52 remains.

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test",
    ) as client:
        got = await client.get("/api/storage/analysis-cleanup", headers=headers)
        assert got.status_code == 200, got.text
        body = got.json()
        assert body["schema_version"] == "analysis_cleanup_settings.v1"
        assert body["enabled"] is True
        assert body["limit_bytes"] == cleaner.DEFAULT_LIMIT_BYTES
        assert body["last_run"] is None

        put = await client.put(
            "/api/storage/analysis-cleanup",
            headers=headers,
            json={"enabled": True, "limit_bytes": 2 * 1024**3},
        )
        assert put.status_code == 200, put.text
        put_body = put.json()
        # PUT reconciles immediately: over-limit workspaces are cleaned on the spot, last_run carries details (explicit audit trail).
        assert put_body["limit_bytes"] == 2 * 1024**3
        assert put_body["last_run"]["triggered"] is True
        assert [
            item["session_id"] for item in put_body["last_run"]["removed"]
        ] == [51]
        assert not session_dir(51).exists()

        bad = await client.put(
            "/api/storage/analysis-cleanup",
            headers=headers,
            json={"enabled": True, "limit_bytes": 1024},
        )
        assert bad.status_code == 422
