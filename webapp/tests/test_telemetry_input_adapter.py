"""Contract tests for the telemetry input adapter (telemetry_input_adapter).

Covers the gap located tonight: telemetry-only runs (no raw input trace, no video) crashing in the native
analyzer. Sidecar data is a hand-built minimal fixture (no dependency on real large files or
cv2); the real data pipeline is covered by on-site verification against a copy of the dev data root.

① Telemetry-only: frozen inputs sidecar → synthesize an equivalent trajectory point list (structure/timebase/button edges),
   run_native_analysis completes and the trajectory channel carries the mouse_trajectory_from_external_telemetry
   source annotation;
② Sidecar unavailable (missing file/fingerprint mismatch/alignment not accepted/no telemetry source/bad rows) → (None, unavailable)
   controlled degradation; run_native_analysis records unavailable + limitation and never raises;
③ Existing path with a raw trace behaves unchanged (regression: points come from the trace, no telemetry annotation).
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from webapp.backend import file_store, worker
from webapp.backend.telemetry_input_adapter import (
    MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
    MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE,
    MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED,
    telemetry_mouse_trace_points,
)


def _data_root() -> Path:
    """Isolated test data root from conftest (reset per test)."""
    return file_store._data_root()


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


# Alignment anchor and canonical window at real-machine magnitudes (epoch ms).
ANCHOR_EPOCH_S = 1_788_536_697.7387
START_MS = 1_788_537_436_285
END_MS = START_MS + 30_048
# t in the sidecar t-domain corresponding to the canonical window start (epoch = s_epoch_of_t0 + t).
T0_S = START_MS / 1000.0 - ANCHOR_EPOCH_S

CANONICAL_WINDOW = {
    "schema_version": "canonical_time_window.v1",
    "timebase_version": "time_alignment.v2",
    "start_ms": START_MS,
    "end_ms": END_MS,
    "duration_ms": END_MS - START_MS,
    "start_source": "stats_challenge_start",
    "end_source": "stats_event",
    "stats_anchor_status": "missing",
    "stats_time_of_day_ms": None,
    "stats_local_to_utc_mapping": None,
    "warnings": [],
    "window_semantics": "half_open",
}

EXTERNAL_RUN_ID = "ext-inputadapter01"


def _input_records() -> list[dict]:
    """(t offset in seconds relative to the canonical window start, dx, dy, btn) -- covers outside-window/inside-window/button edges."""
    return [
        (-10.0, 1, 0, []),
        (-0.5, 0, 0, []),
        (0.05, 5, 0, []),
        (0.45, 3, 4, []),
        (0.65, 0, 0, ["L_down"]),
        (0.95, 1, 0, ["L_up"]),
        (31.0, 0, 0, []),
    ]


def _inputs_payload(*, epoch_anchor: float | None = ANCHOR_EPOCH_S) -> bytes:
    if epoch_anchor is not None:
        t0 = START_MS / 1000.0 - epoch_anchor
    else:
        t0 = T0_S
    lines = []
    for offset, dx, dy, btn in _input_records():
        record = {"t": round(t0 + offset, 4), "dx": dx, "dy": dy, "btn": btn}
        lines.append(json.dumps(record))
    return ("\n".join(lines) + "\n").encode("utf-8")


def _write_frozen_external_run(
    *,
    with_inputs: bool = True,
    alignment_accepted: bool = True,
    manifest_anchor: float | None = ANCHOR_EPOCH_S,
    t_start: float | None = None,
) -> Path:
    """Write a minimal frozen ext directory under DATA_ROOT (views/round/bb follow
    the test_worker_telemetry conventions; inputs may carry a dx/dy trajectory)."""
    ext_dir = _data_root() / "external" / EXTERNAL_RUN_ID
    ext_dir.mkdir(parents=True)
    views = b"".join(
        (
            '{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    frames = b"".join(
        (
            '{"ev": "frame", "t": %.3f, "targets": [[0, 4000.0, 0.0, 0.0]]}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    inputs = _inputs_payload(epoch_anchor=manifest_anchor)
    bb = (
        b'{"challenges": [{"window_t": [0.0, 1.0], '
        b'"bots": [{"character": {"bb": {"radius": 60.0}}}]}]}\n'
    )
    for name, payload in (
        ("round.jsonl", frames),
        ("views_01.jsonl", views),
        ("bb.json", bb),
    ):
        (ext_dir / name).write_bytes(payload)
    if with_inputs:
        (ext_dir / "inputs_01.jsonl").write_bytes(inputs)
    else:
        inputs = b""
    alignment: dict = {"method": "fixture", "accepted": alignment_accepted}
    if manifest_anchor is not None:
        alignment["s_epoch_of_t0"] = manifest_anchor
    manifest = {
        "schema_version": "merge_manifest.v1",
        "generated": "2026-09-04T00:00:00",
        "round_dir": str(ext_dir),
        "alignment": alignment,
    }
    (ext_dir / "merge_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False), encoding="utf-8",
    )
    meta = {
        "schema_version": "external_run.v1",
        "external_run_id": EXTERNAL_RUN_ID,
        "user_id": "u1",
        "origin": {
            "source_file": "fixture_0904_000000.jsonl",
            "round": 1,
            "round_file": "upstream/fixture/round_01.jsonl",
            "index_file": "upstream/fixture/rounds_index.json",
            "generator": "fixture",
            "format_version": 1,
            "params": {},
        },
        "fingerprints": {
            "round_sha256": _sha256(frames),
            "round_size": len(frames),
            "round_mtime_ns": 0,
            "import_parser_version": "external_run_import.v1",
        },
        "time": {"t_start": t_start if t_start is not None else T0_S, "t_end": T0_S + 32.0},
        "scenario_proposal": {"source": "pending"},
        "pairing": {"matched_run_ids": [42], "pair_confidence": "coarse"},
        "sidecars": {
            "views": {"present": True, "sha256": _sha256(views), "size": len(views)},
            "inputs": {"present": True, "sha256": _sha256(inputs), "size": len(inputs)},
            "bb": {"present": True, "sha256": _sha256(bb), "size": len(bb)},
            "merge_manifest": {
                "present": True,
                "sha256": _sha256(
                    (ext_dir / "merge_manifest.json").read_bytes(),
                ),
                "size": (ext_dir / "merge_manifest.json").stat().st_size,
            },
        },
        "frames_path": f"external/{EXTERNAL_RUN_ID}/round.jsonl",
        "imported_at": "2026-09-04T00:00:00Z",
        "revisions": [],
    }
    (ext_dir / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False), encoding="utf-8",
    )
    return ext_dir


def _telemetry_source(ext_dir: Path, *, inputs_sha: str | None = None) -> dict:
    sidecars: dict = {}
    if inputs_sha is not None:
        inputs_payload = (ext_dir / "inputs_01.jsonl").read_bytes()
        sidecars["inputs"] = {
            "present": True,
            "sha256": inputs_sha or _sha256(inputs_payload),
            "size": len(inputs_payload),
        }
    return {
        "artifact_ref": f"external:{EXTERNAL_RUN_ID}",
        "availability": "available",
        "external_run_id": EXTERNAL_RUN_ID,
        "round": 1,
        "frames_path": str(ext_dir / "round.jsonl"),
        "sidecars": sidecars,
        "pairing_confidence": "coarse",
        "reason": None,
    }


def _snapshot(ext_dir: Path | None) -> dict:
    """Snapshot with complete stats/performance + optional telemetry source + absolutely no raw trace."""
    sources: dict = {
        "stats": {
            "artifact_ref": "run:42:stats",
            "availability": "available",
            "path": "/db-private/runs/42/stats.csv",
        },
        "performance": {
            "artifact_ref": "run:42:performance",
            "availability": "available",
            "path": "/db-private/runs/42/performance.perf",
        },
    }
    if ext_dir is not None:
        sources["external_telemetry"] = _telemetry_source(
            ext_dir, inputs_sha=None,
        )
    return {
        "schema_version": "analysis_input_snapshot.v3",
        "run_id": 42,
        "canonical_time_window": dict(CANONICAL_WINDOW),
        "sources": sources,
        "trace": None,
    }


# ---------------------------------------------------------------- ① Synthesis path


def test_synthesizes_points_with_manifest_epoch_anchor():
    """merge_manifest alignment anchor (s_epoch_of_t0) → epoch ms point list; button edges maintain the
    buttons bitmask; trajectory carries source annotation."""
    ext_dir = _write_frozen_external_run()
    points, limitations = telemetry_mouse_trace_points(_snapshot(ext_dir))

    assert limitations == [MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY]
    assert points is not None and len(points) == len(_input_records())
    for point, (offset, dx, dy, _btn) in zip(points, _input_records()):
        assert set(point) == {"timestamp_ms", "dx", "dy", "buttons"}
        assert point["timestamp_ms"] == round((T0_S + ANCHOR_EPOCH_S + offset) * 1000.0)
        assert point["timestamp_ms"] == START_MS + int(offset * 1000.0)
        assert point["dx"] == dx and point["dy"] == dy
    # Button edges: L_down record sets bit0, L_up record clears it; subsequent records keep the state.
    buttons = [point["buttons"] for point in points]
    assert buttons == [0, 0, 0, 0, 1, 0, 0]
    # Timestamps are monotonically non-decreasing (same millisecond allowed).
    assert all(
        a["timestamp_ms"] <= b["timestamp_ms"]
        for a, b in zip(points, points[1:])
    )


def test_synthesizes_points_with_round_relative_anchor_fallback():
    """Anchor missing (alignment still accepted) → fall back to round-relative mapping (same convention as the
    telemetry visual producer: meta.time.t_start → canonical window_start)."""
    ext_dir = _write_frozen_external_run(manifest_anchor=None)
    points, limitations = telemetry_mouse_trace_points(_snapshot(ext_dir))

    assert limitations == [MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY]
    assert points is not None
    for point, (offset, *_rest) in zip(points, _input_records()):
        assert point["timestamp_ms"] == START_MS + int(offset * 1000.0)


def test_skips_bad_and_non_monotonic_records_observably():
    """Bad lines and time-backtrack records are skipped observably (skipped limitation); valid records are kept."""
    ext_dir = _write_frozen_external_run()
    inputs_path = ext_dir / "inputs_01.jsonl"
    lines = inputs_path.read_text(encoding="utf-8").splitlines()
    # Append one bad JSON line and one time-backtrack line (t far below the anchor domain).
    lines.append("{not-json")
    lines.append(json.dumps({"t": 1.0, "dx": 9, "dy": 9, "btn": []}))
    inputs_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    source = _snapshot(ext_dir)
    source["sources"]["external_telemetry"]["sidecars"]["inputs"] = {
        "present": True,
        "sha256": _sha256(inputs_path.read_bytes()),
        "size": inputs_path.stat().st_size,
    }

    points, limitations = telemetry_mouse_trace_points(source)

    assert points is not None and len(points) == len(_input_records())
    assert limitations == [
        MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
        MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED,
    ]


# ---------------------------------------------------------------- ② Degraded path


def test_unavailable_without_telemetry_source():
    _write_frozen_external_run()
    points, limitations = telemetry_mouse_trace_points(_snapshot(None))
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def test_unavailable_when_telemetry_source_marked_unavailable():
    ext_dir = _write_frozen_external_run()
    snapshot = _snapshot(ext_dir)
    snapshot["sources"]["external_telemetry"]["availability"] = "unavailable"
    points, limitations = telemetry_mouse_trace_points(snapshot)
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def test_unavailable_when_inputs_sidecar_missing():
    ext_dir = _write_frozen_external_run(with_inputs=False)
    points, limitations = telemetry_mouse_trace_points(_snapshot(ext_dir))
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def test_unavailable_when_frozen_inputs_fingerprint_mismatch():
    ext_dir = _write_frozen_external_run()
    snapshot = _snapshot(ext_dir)
    snapshot["sources"]["external_telemetry"]["sidecars"]["inputs"] = {
        "present": True,
        "sha256": "0" * 64,
        "size": 1,
    }
    points, limitations = telemetry_mouse_trace_points(snapshot)
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def test_unavailable_when_alignment_not_accepted():
    ext_dir = _write_frozen_external_run(alignment_accepted=False)
    points, limitations = telemetry_mouse_trace_points(_snapshot(ext_dir))
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def test_unavailable_when_meta_missing():
    _write_frozen_external_run()
    (_data_root() / "external" / EXTERNAL_RUN_ID / "meta.json").unlink()
    points, limitations = telemetry_mouse_trace_points(
        _snapshot(_data_root() / "external" / EXTERNAL_RUN_ID),
    )
    assert points is None
    assert limitations == [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


# ------------------------------------------------- run_native_analysis assembly


def _parsed_stats_stub() -> MagicMock:
    stub = MagicMock(cm_per_360=None, fov=None, kills=MagicMock(index=[]))
    # stats dict goes into evidence (JSON-persisted): replace all attributes with serializable values.
    stub.summary = {}
    stub.config = {}
    stub.scenario = "Fixture"
    stub.weapon_aggregates = []
    stub.field_presence = {}
    return stub


def _patch_frozen_sources(mapping: dict[str, bytes]):
    """Stub worker._read_frozen_source_bytes by kind; an unregistered kind fails."""

    def _read(kind: str, _source: object) -> bytes:
        assert kind in mapping, f"unexpected frozen source read: {kind}"
        return mapping[kind]

    return patch(
        "webapp.backend.worker._read_frozen_source_bytes",
        side_effect=_read,
    )


def test_run_native_analysis_completes_from_telemetry_inputs_with_marker():
    """① Telemetry-only: no raw trace, the trajectory channel comes from the frozen inputs sidecar, the source marker goes into
    limitations, click anchors produce flick events - no exception raised."""
    ext_dir = _write_frozen_external_run()
    snapshot = _snapshot(ext_dir)

    with _patch_frozen_sources({
        "stats": b"stats-bytes",
        "performance": b"perf-bytes",
    }), patch(
        "kovaak_tracker.csv_parser.parse_stats_bytes",
        return_value=_parsed_stats_stub(),
    ), patch(
        "kovaak_tracker.performance_parser.parse_performance_bytes",
        return_value=object(),
    ):
        result = worker.run_native_analysis(snapshot)

    assert result["status"] in {"available", "partial"}
    trajectory = result["deterministic"]["trajectory"]
    assert trajectory["unit"] == "raw_counts"
    assert trajectory["point_count"] == len(_input_records())
    assert MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY in result["limitations"]
    # L_down edge → click anchor → flick event with movement.
    flicks = [
        item for item in result["deterministic"]["timeline"]
        if item.get("event_type") == "flick"
    ]
    assert len(flicks) == 1
    assert result["deterministic"]["metrics"]["flick_count"]["value"] == 1.0


def test_run_native_analysis_degrades_when_telemetry_inputs_unusable():
    """② Sidecar unusable: controlled degrade to unavailable + limitation, never raises."""
    snapshot = _snapshot(None)  # no telemetry source → synthesis unavailable
    with _patch_frozen_sources({
        "stats": b"stats-bytes",
        "performance": b"perf-bytes",
    }), patch(
        "kovaak_tracker.csv_parser.parse_stats_bytes",
        return_value=_parsed_stats_stub(),
    ), patch(
        "kovaak_tracker.performance_parser.parse_performance_bytes",
        return_value=object(),
    ):
        result = worker.run_native_analysis(snapshot)

    assert result["status"] == "unavailable"
    assert result["deterministic"]["metrics"] == {}
    assert result["limitations"] == [
        "raw_input_missing",
        MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE,
    ]


def test_run_native_analysis_raw_trace_path_unchanged(tmp_path: Path):
    """③ Regression: when a raw trace is present, the frozen trace is consumed first; behavior and markers match pre-change."""
    from webapp.backend.kovaak_snapshot_codec import write_mouse_snapshot

    start = CANONICAL_WINDOW["start_ms"]
    trace_path = tmp_path / "trace.bin"
    raw_points = [
        {"timestamp_ms": start + 10, "dx": 5, "dy": 0, "buttons": 0},
        {"timestamp_ms": start + 20, "dx": 3, "dy": 4, "buttons": 1},
        {"timestamp_ms": start + 30, "dx": 0, "dy": 0, "buttons": 0},
        {"timestamp_ms": start + 40, "dx": 0, "dy": 2, "buttons": 0},
    ]
    write_mouse_snapshot(trace_path, raw_points)
    snapshot = _snapshot(_write_frozen_external_run())
    snapshot["trace"] = {
        "artifact_ref": "run:42:trace",
        "path": str(trace_path),
        "availability": "available",
        "format_version": 2,
        "fingerprint": {
            "sha256": _sha256(trace_path.read_bytes()),
            "size": trace_path.stat().st_size,
            "mtime_ns": trace_path.stat().st_mtime_ns,
        },
    }

    with _patch_frozen_sources({
        "stats": b"stats-bytes",
        "performance": b"perf-bytes",
        "raw_input": trace_path.read_bytes(),
    }), patch(
        "kovaak_tracker.csv_parser.parse_stats_bytes",
        return_value=_parsed_stats_stub(),
    ), patch(
        "kovaak_tracker.performance_parser.parse_performance_bytes",
        return_value=object(),
    ):
        result = worker.run_native_analysis(snapshot)

    assert result["status"] in {"available", "partial"}
    # The point list comes from the raw trace (bytes canonicalized at write-to-disk time, decoded as-is), not the telemetry sidecar.
    from webapp.backend.kovaak_snapshot_codec import decode_mouse_snapshot_bytes

    expected_points = decode_mouse_snapshot_bytes(trace_path.read_bytes())
    assert len(expected_points) != len(_input_records())
    assert result["deterministic"]["trajectory"]["point_count"] == len(expected_points)
    assert MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY not in result["limitations"]
    assert MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE not in str(result)


# ------------------------------------------------- process_one session level (tmp)


@pytest.mark.asyncio
async def test_process_one_telemetry_only_session_completes_with_trajectory():
    """① Session level: a telemetry-only job goes through the real run_native_analysis, the session lands as done,
    and the trajectory channel is present with source annotation (regression anchor: before the change, worker.py:842 hard-raised here →
    internal_unknown/analysis_failed)."""
    from webapp.backend import queue

    # E2E fixture: window [1000, 2000), t domain [0, 1), epoch anchor 1.0s.
    ext_dir = _data_root() / "external" / EXTERNAL_RUN_ID
    ext_dir.mkdir(parents=True)
    views = b"".join(
        (
            '{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    frames = b"".join(
        (
            '{"ev": "frame", "t": %.3f, "targets": [[0, 4000.0, 0.0, 0.0]]}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    bb = (
        b'{"challenges": [{"window_t": [0.0, 1.0], '
        b'"bots": [{"character": {"bb": {"radius": 60.0}}}]}]}\n'
    )
    inputs = "".join(
        json.dumps(record) + "\n"
        for record in (
            {"t": 0.0, "dx": 0, "dy": 0, "btn": []},
            {"t": 0.1, "dx": 6, "dy": 0, "btn": []},
            {"t": 0.15, "dx": 2, "dy": 8, "btn": []},
            {"t": 0.2, "dx": 0, "dy": 0, "btn": ["L_down"]},
            {"t": 0.3, "dx": 1, "dy": 1, "btn": ["L_up"]},
            {"t": 1.0, "dx": 0, "dy": 0, "btn": []},
        )
    ).encode("utf-8")
    for name, payload in (
        ("round.jsonl", frames),
        ("views_01.jsonl", views),
        ("bb.json", bb),
        ("inputs_01.jsonl", inputs),
    ):
        (ext_dir / name).write_bytes(payload)
    manifest = {
        "schema_version": "merge_manifest.v1",
        "generated": "2026-09-04T00:00:00",
        "round_dir": str(ext_dir),
        "alignment": {
            "method": "fixture",
            "accepted": True,
            "s_epoch_of_t0": 1.0,
        },
    }
    (ext_dir / "merge_manifest.json").write_text(
        json.dumps(manifest), encoding="utf-8",
    )
    meta = {
        "schema_version": "external_run.v1",
        "external_run_id": EXTERNAL_RUN_ID,
        "user_id": "u1",
        "origin": {
            "source_file": "fixture_0904_000000.jsonl",
            "round": 1,
            "round_file": "upstream/fixture/round_01.jsonl",
            "index_file": "upstream/fixture/rounds_index.json",
            "generator": "fixture",
            "format_version": 1,
            "params": {},
        },
        "fingerprints": {
            "round_sha256": _sha256(frames),
            "round_size": len(frames),
            "round_mtime_ns": 0,
            "import_parser_version": "external_run_import.v1",
        },
        "time": {"t_start": 0.0, "t_end": 1.0},
        "scenario_proposal": {"source": "pending"},
        "pairing": {"matched_run_ids": [42], "pair_confidence": "coarse"},
        "sidecars": {
            "views": {"present": True, "sha256": _sha256(views), "size": len(views)},
            "inputs": {"present": True, "sha256": _sha256(inputs), "size": len(inputs)},
            "bb": {"present": True, "sha256": _sha256(bb), "size": len(bb)},
            "merge_manifest": {
                "present": True,
                "sha256": _sha256(
                    (ext_dir / "merge_manifest.json").read_bytes(),
                ),
                "size": (ext_dir / "merge_manifest.json").stat().st_size,
            },
        },
        "frames_path": f"external/{EXTERNAL_RUN_ID}/round.jsonl",
        "imported_at": "2026-09-04T00:00:00Z",
        "revisions": [],
    }
    (ext_dir / "meta.json").write_text(
        json.dumps(meta), encoding="utf-8",
    )

    window = {
        "schema_version": "canonical_time_window.v1",
        "timebase_version": "time_alignment.v2",
        "start_ms": 1_000,
        "end_ms": 2_000,
        "duration_ms": 1_000,
        "start_source": "test_start",
        "end_source": "test_end",
        "stats_anchor_status": "missing",
        "stats_time_of_day_ms": None,
        "stats_local_to_utc_mapping": None,
        "warnings": [],
        "window_semantics": "half_open",
    }
    snapshot = {
        "schema_version": "analysis_input_snapshot.v3",
        "run_id": 42,
        "canonical_time_window": window,
        "scenario_resolution": {
            "schema_version": "scenario_resolution.v1",
            "scenario_hash": "fixture-hash",
            "display_name": "Fixture Static",
            "registry_version": "scenario_registry.test.v1",
            "manifest_version": "scenario_manifest.test.v1",
            "scenario_profile_ref": "scenario:static.fixture@1",
            "classification_source": "reviewed_registry",
            "classification_confidence": "confirmed",
            "profile_status": "active",
            "reviewed_at": "2026-07-20T00:00:00Z",
            "source_refs": ["review:fixture"],
            "supersedes": [],
            "manifest_status": "active",
            "fixture_ref": "fixture:scenario",
            "review_source_ref": "review:scenario",
            "manifest_reviewed_at": "2026-07-20T00:00:00Z",
            "family_gate_refs": ["gate:family"],
            "aim_family": "static_clicking",
            "subdomains": ["precision"],
            "target_motion": {"model": "static", "target_count_model": "single"},
            "allowed_analyzers": [worker.NATIVE_ANALYSIS_VERSION],
            "allowed_metric_families": ["static_clicking"],
            "claim_ceiling": "family_specific",
            "family_analyzer_dispatch": "allowed",
            "limitations": [],
        },
        "sources": {
            "stats": {
                "artifact_ref": "run:42:stats",
                "availability": "available",
                "path": "/db-private/runs/42/stats.csv",
            },
            "performance": {
                "artifact_ref": "run:42:performance",
                "availability": "available",
                "path": "/db-private/runs/42/performance.perf",
            },
            "video": {
                "artifact_ref": "run:42:video",
                "availability": "unavailable",
                "reason": "video_window_invalid",
                "ownership": "run",
            },
            "external_telemetry": _telemetry_source(ext_dir),
        },
        "trace": None,
    }
    sid = await queue.enqueue("u1", "", "", input_mode="telemetry_multimodal")
    # Real lease + backfill kovaak_run_id on the session side (to match the run_ref validated by persistence).
    session_path = file_store._data_root() / "sessions" / f"{sid}.json"
    session = json.loads(session_path.read_text(encoding="utf-8"))
    session["kovaak_run_id"] = 42
    session_path.write_text(json.dumps(session), encoding="utf-8")
    assert await queue.claim_next(worker.WORKER_ID) is not None
    job = {
        "id": sid,
        "user_id": "u1",
        "analysis_type": "flicking",
        "input_mode": "telemetry_multimodal",
        "kovaak_run_id": 42,
        "input_snapshot": snapshot,
        "video_path": None,
        "csv_path": "",
        "cm_per_360": 30.0,
        "fov": 90.0,
        "created_at": "2026-09-04 12:00:00",
    }

    def _read_frozen(kind: str, _source: object) -> bytes:
        assert kind in {"stats", "performance"}, f"unexpected frozen read: {kind}"
        return f"{kind}-bytes".encode("utf-8")

    from contextlib import ExitStack

    with ExitStack() as stack:
        stack.enter_context(patch(
            "webapp.backend.queue.claim_next",
            new=AsyncMock(return_value=job),
        ))
        stack.enter_context(patch(
            "webapp.backend.queue.heartbeat",
            new=AsyncMock(return_value=True),
        ))
        stack.enter_context(patch(
            "webapp.backend.worker._read_frozen_source_bytes",
            side_effect=_read_frozen,
        ))
        stack.enter_context(patch(
            "kovaak_tracker.csv_parser.parse_stats_bytes",
            return_value=_parsed_stats_stub(),
        ))
        stack.enter_context(patch(
            "kovaak_tracker.performance_parser.parse_performance_bytes",
            return_value=object(),
        ))
        stack.enter_context(patch(
            "webapp.backend.worker._maybe_commit_analysis_evidence",
            side_effect=lambda _job, result, **_kwargs: result,
        ))
        assert await worker.process_one() is True

    session = file_store.read_json(f"sessions/{sid}.json")
    assert session["status"] == "done", session.get("error")
    result = session["result"]
    deterministic = result["deterministic"]
    assert deterministic["status"] == "available"
    # The mouse trajectory channel comes from telemetry inputs (6 synthetic points) and carries a source annotation.
    assert deterministic["trajectory"]["point_count"] == 6
    assert MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY in deterministic["limitations"]
    assert deterministic["metrics"]["flick_count"]["value"] == 1.0
    path_length = deterministic["metrics"]["path_length"]
    assert path_length["availability"] == "available"
    assert path_length["limitations"] == [
        MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
    ]
